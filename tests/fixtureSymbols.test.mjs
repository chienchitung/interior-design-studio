import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { readLocalSymbols, applySuggestions } from '../services/planRecognition.ts';
import { fitDesk } from '../services/tableModels.ts';

function drawing(type, turn = 0, k = 1) {
  const w = 400 * k + 1;
  const pixelData = new Uint8ClampedArray(w * w * 4).fill(255);
  function rotate(x, y) {
    for (let i = 0; i < turn; i++) [x, y] = [400 - y, x];
    return { x: x - 200, y: y - 200 };
  }
  const a = rotate(30, 45),
    b = rotate(370, 45);
  const layout = {
    scale: { cmPerPixel: 1 / k, confidence: 'calibrated' },
    sourceImage: { widthPx: w, heightPx: w, drawingBoundsPx: { minX: 0, minY: 0, maxX: w - 1, maxY: w - 1 } },
    openings: [],
    walls: [{ id: 'w', x1: a.x, y1: a.y, x2: b.x, y2: b.y, thicknessCm: 10 }],
    rooms: [{ id: 'r', name: '區域 1', type, polygon: [a, b, rotate(370, 370), rotate(30, 370)] }],
  };
  function rect(x0, y0, x1, y1, fill = false) {
    for (let x = x0 * k; x <= x1 * k; x++)
      for (let y = y0 * k; y <= y1 * k; y++) {
        if (!fill && x !== x0 * k && x !== x1 * k && y !== y0 * k && y !== y1 * k) continue;
        const p = rotate(x / k, y / k);
        pixelData[((p.y + 200) * k * w + (p.x + 200) * k) * 4] = 0;
      }
  }
  rect(30, 40, 370, 50, true);
  function desk(chair = true, keyboard = true) {
    rect(135, 50, 265, 110);
    rect(178, 61, 222, 64, true);
    if (keyboard) rect(181, 89, 218, 102, true);
    if (chair) {
      rect(184, 117, 226, 161);
      rect(185, 168, 225, 168);
    }
  }
  function basin(counter = true, drain = true) {
    rect(169, 54, 231, 100);
    rect(174, 59, 226, 95);
    if (drain) rect(198, 76, 202, 80);
    if (counter) rect(80, 110, 320, 110);
  }
  function fridge(label = true) {
    rect(162, 53, 238, 107);
    rect(162, 107, 238, 112, true);
    rect(162, 116, 238, 116);
    if (label) rect(191, 65, 209, 70, true);
  }
  const scan = () =>
    readLocalSymbols(layout, {
      width: w,
      height: w,
      getContext: () => ({ getImageData: () => ({ data: pixelData }) }),
    });
  return { layout, scan, desk, basin, fridge };
}

test('desk, sink, refrigerator and vanity follow the supported wall at four rotations and two scales', () => {
  for (const [type, draw, key] of [
    ['unknown', 'desk', 'office_desk'],
    ['Kitchen', 'basin', 'kitchen_sink'],
    ['Bathroom', 'basin', 'bath_vanity'],
    ['Kitchen', 'fridge', 'kitchen_fridge'],
  ]) {
    for (const k of [1, 2])
      for (let i = 0; i < 4; i++) {
        const d = drawing(type, i, k);
        d[draw]();
        const groups = d.scan();
        const items = groups.flatMap((g) => g.items);
        assert.deepEqual(
          items.map((item) => item.key),
          [key],
          key + ' at ' + i + ' × ' + k,
        );
        const item = items[0];
        assert.equal(item.rotation, [0, 270, 180, 90][i]);
        assert.equal(item.scale, 1);
        if (key === 'office_desk') {
          assert.equal(groups[0].use, 'office');
          assert.ok(Math.abs(item.footprint.depth * item.profile.topDepthRatio - 60) < 1);
          assert.ok(item.profile.seatOffset > 0);
        }
        if (key === 'kitchen_sink') assert.equal(item.footprint.depth, 60);
        if (key === 'bath_vanity') assert.equal(item.footprint.depth, 50);
      }
  }
});

test('ambiguous cabinets, unlabeled appliances, missing chairs and unsupported basins are skipped', () => {
  for (const [type, draw, args] of [
    ['Kitchen', 'basin', [false]],
    ['Bathroom', 'basin', [false, false]],
    ['unknown', 'basin', []],
    ['Kitchen', 'fridge', [false]],
    ['unknown', 'fridge', []],
    ['unknown', 'desk', [false]],
    ['unknown', 'desk', [true, false]],
  ]) {
    const d = drawing(type);
    d[draw](...args);
    assert.deepEqual(d.scan(), [], type + ' ' + draw + ' ' + args);
  }
});

test('require a calibrated scale, clear support and room containment, and keep hand edits on reapply', () => {
  const d = drawing('unknown');
  d.desk();
  const groups = d.scan();
  const { furniture } = applySuggestions(d.layout, {}, groups);
  const desk = furniture.r.transforms.office_desk;
  assert.equal(desk.planProfile.kind, 'desk');
  desk.dimensions.width = 127;
  assert.deepEqual(applySuggestions(d.layout, furniture, groups).furniture, furniture);
  d.layout.scale.confidence = 'estimated';
  assert.deepEqual(d.scan(), []);
  d.layout.scale.confidence = 'calibrated';
  d.layout.openings = [
    { id: 'door', hostWallId: 'w', type: 'door', x: 0, y: -155, widthCm: 90, rotation: 0 },
  ];
  assert.deepEqual(d.scan(), []);
  d.layout.openings = [];
  d.layout.rooms[0].polygon[2].y = d.layout.rooms[0].polygon[3].y = -60;
  assert.deepEqual(d.scan(), []);
});

test('both catalog desk variants preserve the chair, top and overall envelope when fitted', async () => {
  for (const tier of ['high', 'mobile']) {
    const bytes = readFileSync(
      new URL('../public/models/furniture/office_desk.' + tier + '.glb', import.meta.url),
    );
    const { scene } = await new GLTFLoader().parseAsync(
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length),
      '',
    );
    const clone = scene.clone(true);
    const size = (node) => new THREE.Box3().setFromObject(node).getSize(new THREE.Vector3());
    const original = size(scene);
    const profile = {
      kind: 'desk',
      topDepthRatio: 0.42,
      seatDepthRatio: 0.51,
      seatWidthRatio: 0.43,
      seatOffset: 0.05,
    };
    assert.equal(fitDesk(clone, profile), true);
    assert.ok(size(clone).distanceTo(original) < 1e-5);
    assert.ok(Math.abs(size(clone.getObjectByName('DeskTop')).z / original.z - 0.42) < 1e-5);
    const chair = new THREE.Box3();
    for (const part of clone.children) if (/^(DeskChair|Chair)/.test(part.name)) chair.expandByObject(part);
    assert.ok(Math.abs(chair.getSize(new THREE.Vector3()).x / original.x - 0.43) < 1e-5);
    assert.ok(size(scene).distanceTo(original) < 1e-6);
  }
});
