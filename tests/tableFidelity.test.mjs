import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { collectRuns } from '../services/planLinework.ts';
import { readLocalSymbols, applySuggestions } from '../services/planRecognition.ts';
import { coffeeTableInFront, measureDiningSet } from '../services/tableSymbols.ts';
import { buildCoffeeTable, fitDiningTop } from '../services/tableModels.ts';
import { wallContactShadow } from '../services/roomShadows.ts';
import { prepareCatalogUVs } from '../services/furnitureCatalog.ts';
import { measureFurniture, separateInstallationParts } from '../services/furnitureGeometry.ts';

const near = (x, y, tolerance = 1e-4) => assert.ok(Math.abs(x - y) < tolerance, `${x} != ${y}`);
function drawing(factor = 1, rotation = 0) {
  const w = 480 * factor;
  const mask = new Uint8Array(w * w);
  const layout = {
    scale: { cmPerPixel: 1 / factor, confidence: 'calibrated' },
    walls: [],
    openings: [],
    sourceImage: { widthPx: w, heightPx: w, drawingBoundsPx: { minX: 0, minY: 0, maxX: w, maxY: w } },
    rooms: [
      {
        id: 'r',
        name: '客廳',
        polygon: [
          { x: -240, y: -240 },
          { x: 240, y: -240 },
          { x: 240, y: 240 },
          { x: -240, y: 240 },
        ],
      },
    ],
  };
  const turn = (x, y) => {
    for (let i = 0; i < rotation; i += 90) [x, y] = [y, 480 - x];
    return { x: x * factor, y: y * factor };
  };
  function pixel(x, y, value = 1) {
    const p = turn(x, y);
    mask[Math.round(p.y) * w + Math.round(p.x)] = value;
  }
  function rect(cx, cy, width, depth, radius = 0) {
    for (let i = (-width * factor) / 2; i <= (width * factor) / 2; i++)
      for (let j = (-depth * factor) / 2; j <= (depth * factor) / 2; j++) {
        const a = Math.abs(i) - (width / 2 - radius) * factor,
          b = Math.abs(j) - (depth / 2 - radius) * factor;
        const d = Math.hypot(Math.max(a, 0), Math.max(b, 0)) + Math.min(Math.max(a, b), 0) - radius * factor;
        if (Math.abs(d) <= 0.55) pixel(cx + i / factor, cy + j / factor);
      }
  }
  const sofa = { key: 'living_sofa', center: turn(240, 345), rotation, footprint: { width: 220, depth: 90 } };
  const detect = (contains = () => true) =>
    coffeeTableInFront(sofa, mask, collectRuns(mask, w, w, 18 * factor), layout, contains);
  const scan = () => {
    const data = new Uint8Array(w * w * 4).fill(255);
    for (let i = 0; i < mask.length; i++) if (mask[i]) data[4 * i] = 0;
    return readLocalSymbols(layout, {
      width: w,
      height: w,
      getContext: () => ({ getImageData: () => ({ data }) }),
    });
  };
  return { rect, pixel, turn, detect, scan, layout };
}

test('coffee table contour follows the front of the sofa at four rotations and two raster scales', () => {
  for (const rotation of [0, 90, 180, 270])
    for (const factor of [1, 2]) {
      const d = drawing(factor, rotation);
      d.rect(240, 220, 106, 52, 16);
      const item = d.detect();
      assert.deepEqual(item.center, d.turn(240, 220));
      assert.equal(item.rotation, rotation % 180);
      assert.deepEqual(item.footprint, { width: 106, depth: 52 });
      near(item.profile.radiusFraction, 16 / 52, 0.05);
    }
});
test('do not use open lines, dividers, objects behind the sofa or cross-room outlines as tables', () => {
  const d = drawing();
  d.rect(240, 220, 106, 52, 16);
  assert.equal(
    d.detect((p) => p.x < 275),
    undefined,
  );
  for (let i = 210; i <= 270; i++) d.pixel(i, 194, 0);
  assert.equal(d.detect(), undefined);
  d.rect(240, 220, 106, 52, 16);
  for (let i = 194; i <= 246; i++) d.pixel(240, i);
  assert.equal(d.detect(), undefined);
  const back = drawing();
  back.rect(240, 430, 98, 44, 12);
  assert.equal(back.detect(), undefined);
});

test('only calibrated local matches add a measured coffee table and reapplication is idempotent', () => {
  const d = drawing();
  d.rect(240, 345, 220, 90);
  for (let i = 300; i <= 390; i++) d.pixel(240, i);
  d.rect(240, 220, 106, 52, 16);
  const groups = d.scan();
  const { furniture } = applySuggestions(d.layout, {}, groups);
  const t = furniture.r.transforms.living_coffee_table;
  assert.deepEqual(t.dimensions, { width: 106, depth: 52 });
  assert.equal(t.planProfile.kind, 'coffee');
  assert.deepEqual(applySuggestions(d.layout, furniture, groups).furniture, furniture);
  d.layout.scale.confidence = 'estimated';
  assert.equal(
    d.scan()[0].items.some((item) => item.key === 'living_coffee_table'),
    false,
  );
});

test('only four distinct, consistent chair backs extend the footprint beyond the tabletop', () => {
  for (const vertical of [false, true]) {
    const table = { key: 'dining_set', rotation: vertical ? 90 : 0, center: { x: 200, y: 200 } };
    const line = (at, start, end) => ({ at, start, end, vertical, thickness: 1 });
    const rails = [line(160, 130, 270), line(240, 130, 270)];
    const lines = [...rails, ...[130, 270].flatMap((at) => [line(at, 145, 185), line(at, 215, 255)])];
    assert.equal(measureDiningSet(table, lines.slice(0, -1), 1), table);
    const result = measureDiningSet(table, lines, 1);
    assert.deepEqual(result.footprint, { width: 140, depth: 140 });
    near(result.profile.topDepthRatio * result.footprint.depth, 80);
    assert.equal(measureDiningSet(table, [...lines, line(117, 145, 185)], 1), table);
  }
});

test('beveled coffee table uses measured envelope, has grounded legs, and includes its rounded corners', () => {
  const group = new THREE.Group(),
    mat = new THREE.MeshStandardMaterial();
  buildCoffeeTable(group, 1.14, 0.53, 0.42, mat, mat);
  const { box } = measureFurniture(group);
  near(box.min.y, 0);
  near(box.max.y, 0.38);
  near(box.max.x - box.min.x, 1.14);
  near(box.max.z - box.min.z, 0.53);
  const top = group.getObjectByName('CoffeeTop').geometry;
  const vertices = top.getAttribute('position');
  for (let i = 0; i < vertices.count; i++) {
    assert.ok(Math.abs(vertices.getX(i)) < 0.54 || Math.abs(vertices.getZ(i)) < 0.2);
  }
});
test('changing the tabletop depth on a Blender clone leaves its chair envelope and source geometry intact', () => {
  const root = new THREE.Group();
  const add = (name, z, depth) => {
    const obj = new THREE.Mesh(new THREE.BoxGeometry(1, 0.1, depth));
    obj.name = name;
    obj.position.z = z;
    root.add(obj);
  };
  add('DiningTop', 0, 0.8);
  add('Chair_N1_Seat', -0.55, 0.4);
  add('Chair_S1_Seat', 0.55, 0.4);
  add('TableLeg_0', 0.3, 0.04);
  const clone = root.clone(true);
  clone.scale.set(1.25, 1, 0.9);
  assert.equal(fitDiningTop(clone, 0.6), true);
  const dims = (obj) => new THREE.Box3().setFromObject(obj).getSize(new THREE.Vector3());
  near(dims(clone).z, 1.35);
  near(dims(clone.getObjectByName('DiningTop')).z, 1.35 * 0.6);
  near(dims(root.getObjectByName('DiningTop')).z, 0.8);
  near(clone.getObjectByName('Chair_N1_Seat').position.z, -0.55);
});
test('wall floor shadows skip doors and are omitted from measurements and exports', () => {
  const piece = { x: 0, z: 0, angle: 0, length: 200, thickness: 15, sill: 0 };
  assert.equal(wallContactShadow([{ ...piece, opening: { type: 'door' } }], []), null);
  const shadow = wallContactShadow([piece], []);
  const root = new THREE.Group();
  root.add(shadow);
  assert.equal(measureFurniture(root).box.isEmpty(), true);
  separateInstallationParts(root);
  assert.equal(shadow.visible, false);
});

test('UV projection only fills gaps in the supported catalog slots', () => {
  for (const name of ['mat_fabric', 'mat_accent', 'mat_wood', 'marble']) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 0.3, 0.8), new THREE.MeshStandardMaterial({ name }));
    const original = mesh.geometry.getAttribute('uv');
    prepareCatalogUVs(mesh);
    assert.equal(mesh.geometry.getAttribute('uv'), original);
    mesh.geometry.deleteAttribute('uv');
    prepareCatalogUVs(mesh);
    const uv = mesh.geometry.getAttribute('uv');
    if (name === 'marble') assert.equal(uv, undefined);
    else
      assert.ok(uv.count === mesh.geometry.getAttribute('position').count && uv.array.every(Number.isFinite));
  }
});

test('a centered screen and cabinet against a solid wall face the sofa, never a doorway', () => {
  const d = drawing();
  d.rect(240, 345, 220, 90);
  for (let y = 300; y <= 390; y++) d.pixel(240, y);
  d.layout.walls = [{ id: 'back', x1: -220, y1: -200, x2: 220, y2: -200, thicknessCm: 20 }];
  const find = () => d.scan()[0].items.find((i) => i.key === 'living_tv_console');
  d.rect(240, 70, 180, 40);
  assert.equal(find(), undefined);
  d.rect(240, 60, 120, 6);
  const screen = find();
  assert.deepEqual(screen.footprint, { width: 180, depth: 40 });
  assert.equal(screen.rotation, 0);
  assert.equal(screen.profile.screenWidthCm, 120);
  d.layout.openings = [
    { id: 'door', type: 'door', hostWallId: 'back', x: 0, y: -200, widthCm: 90, rotation: 0 },
  ];
  assert.equal(find(), undefined);
});
