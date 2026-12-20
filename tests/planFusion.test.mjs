import test from 'node:test';
import assert from 'node:assert/strict';
import { preparePlanFusion, fitSymbolBox } from '../services/planFusion.ts';
import { crossCheckPlan, resolveChecks } from '../services/planCrossCheck.ts';
import { reviewMatches, applySuggestions } from '../services/planRecognition.ts';

const plan = {
  scale: { cmPerPixel: 1, confidence: 'estimated' },
  sourceImage: {
    widthPx: 1000,
    heightPx: 1000,
    drawingBoundsPx: { minX: 0, minY: 0, maxX: 1000, maxY: 1000 },
  },
  rooms: [],
  walls: [],
  openings: [],
  issues: [],
};
const bed = { key: 'bedroom_bed', box: [100, 100, 310, 260], rotation: 0 };
const left = {
  room: 0,
  polygon: [
    [0, 0],
    [0, 500],
    [500, 500],
    [500, 0],
  ],
  use: 'bedroom',
  items: [bed],
};
const right = {
  room: 0,
  polygon: [
    [0, 500],
    [0, 1000],
    [500, 1000],
    [500, 500],
  ],
  use: 'living',
  items: [{ key: 'living_sofa', box: [100, 600, 185, 834], rotation: 0 }],
};
const localRoom = preparePlanFusion(plan, [left]).proposals[0];
const existing = { ...plan, rooms: [localRoom] };

test('only checked regions participate, even when selecting the last suggestion first', () => {
  const fusion = preparePlanFusion(plan, [{ ...left, wallLines: [{ wall: 1, absent: true }] }, right]);
  assert.equal(fusion.proposals.length, 2);
  assert.deepEqual(reviewMatches(plan, fusion.forRooms([])), []);
  const rooms = [fusion.proposals[1]];
  const l = { ...plan, rooms };
  const input = fusion.forRooms(rooms);
  assert.equal(input[0].wallLines[0].wall, 1);
  const [group] = reviewMatches(l, input);
  assert.equal(group.use, 'living');
  assert.deepEqual(
    group.items.map((i) => i.key),
    ['living_sofa'],
  );
  const { differences } = crossCheckPlan(l, [], input);
  const { groups } = resolveChecks(l, [], differences, {});
  assert.equal(groups[0].items.length, 0);
  const accepted = resolveChecks(
    l,
    [],
    differences,
    Object.fromEntries(differences.map((d) => [d.id, 'ai'])),
  );
  const result = applySuggestions(accepted.layout, {}, accepted.groups);
  assert.deepEqual(result.layout.walls, []);
  assert.equal(result.layout.rooms[0].name, '客廳');
  assert.equal(plan.rooms.length, 0);
  assert.equal(result.furniture[group.id].transforms.living_sofa.dimensions, undefined);
});

test('do not add missing, intersecting, oversized, invalid or locked room proposals', () => {
  for (const polygon of [
    undefined,
    [],
    [
      [0, 0],
      [0, NaN],
      [100, 100],
      [100, 0],
    ],
    [
      [0, 0],
      [0, 600],
      [500, 300],
      [500, 0],
    ],
    [
      [0, 0],
      [0, 1001],
      [500, 1001],
      [500, 0],
    ],
    [
      [0, 0],
      [0, 500],
      [400, 500],
      [400, 300],
      [0, 300],
      [0, 600],
      [500, 600],
      [500, 0],
    ],
    [
      [100, 100],
      [100, 260],
      [310, 260],
      [310, 100],
    ],
  ]) {
    const f = preparePlanFusion(plan, [{ ...left, polygon }]);
    assert.equal(f.proposals.length, 0);
    assert.equal(f.unassigned.length, 1);
  }
  assert.equal(preparePlanFusion({ ...plan, locked: true }, [left]).proposals.length, 0);
  assert.equal(
    preparePlanFusion(existing, [
      {
        ...right,
        polygon: [
          [0, 400],
          [0, 900],
          [500, 900],
          [500, 400],
        ],
      },
    ]).proposals.length,
    0,
  );
  assert.equal(preparePlanFusion(existing, [right]).proposals.length, 1);
  assert.equal(
    preparePlanFusion(plan, [
      null,
      { ...left, items: [null, { ...bed, key: 'constructor' }, { ...bed, box: [1, 2, 3, Infinity] }] },
    ]).proposals.length,
    0,
  );
});

test('a misplaced object moves by its center without transferring the wrong label or duplicating it', () => {
  const fusion = preparePlanFusion(existing, [
    { ...right, items: [...right.items, bed, bed] },
    { room: 2, items: [bed] },
  ]);
  const [group] = reviewMatches(existing, fusion.forRooms(existing.rooms));
  assert.equal(group.id, localRoom.id);
  assert.equal(group.use, 'bedroom');
  assert.equal(group.items.length, 1);
  assert.equal(fusion.proposals.length, 1);
  assert.notEqual(fusion.proposals[0].id, localRoom.id);
});

test('refining a candidate requires three sides, handles different axes and leaves its input untouched', () => {
  const width = 200,
    height = 100;
  const pixels = { width, height, data: new Uint8ClampedArray(width * height * 4).fill(255) };
  const dark = (x, y) => pixels.data.fill(0, 4 * (x + y * width), 4 * (x + y * width) + 3);
  const box = Object.freeze([170, 180, 840, 720]);
  for (let y = 20; y <= 80; y++) {
    dark(40, y);
    dark(140, y);
  }
  assert.deepEqual(fitSymbolBox(box, pixels), box);
  for (let x = 40; x <= 140; x++) {
    dark(x, 20);
    dark(x, 80);
  }
  const fit = fitSymbolBox(box, pixels);
  assert.ok(
    fit.every((v, i) => (Math.abs(v - [200, 200, 810, 705][i]) * (i % 2 ? width : height)) / 1000 <= 1),
  );
});

test('trim a pale fixture on a coloured background, ignoring the full-height wall band', () => {
  const pixels = { width: 100, height: 100, data: new Uint8ClampedArray(40000) };
  for (let y = 0; y < 100; y++)
    for (let x = 0; x < 100; x++) {
      if (x < 20 || (x >= 30 && x < 80 && y >= 20 && y < 80))
        pixels.data.fill(255, (y * 100 + x) * 4, (y * 100 + x + 1) * 4);
    }
  const l = {
    ...plan,
    sourceImage: { widthPx: 100, heightPx: 100, drawingBoundsPx: { minX: 0, minY: 0, maxX: 100, maxY: 100 } },
    rooms: [
      {
        ...localRoom,
        polygon: [
          { x: -50, y: -50 },
          { x: 50, y: -50 },
          { x: 50, y: 50 },
          { x: -50, y: 50 },
        ],
      },
    ],
  };
  const rows = [{ room: 1, items: [{ key: 'bath_toilet', box: [0, 0, 1000, 1000] }] }];
  const f = preparePlanFusion(l, rows, pixels);
  assert.deepEqual(f.forRooms(l.rooms)[0].items[0].box, [180, 280, 820, 820]);
  pixels.data.fill(255);
  assert.equal(preparePlanFusion(l, rows, pixels).refined, 0);
});

test('small bed preview can use uncertain scale without turning pixels into confirmed dimensions', () => {
  const rows = [{ room: 1, items: [{ ...bed, box: [100, 100, 222, 160] }] }];
  const [diff] = crossCheckPlan(existing, [], rows).differences;
  assert.equal(diff.after.footprint, undefined);
  assert.equal(diff.proposed[1].x - diff.proposed[0].x, 60);
  const calibrated = { ...existing, scale: { cmPerPixel: 1, confidence: 'calibrated' } };
  assert.deepEqual(crossCheckPlan(calibrated, [], rows).differences, []);
});

test('accepting a desk pose retains locally measured tabletop and chair geometry', () => {
  const l = { ...existing, scale: { cmPerPixel: 1, confidence: 'calibrated' } };
  const desk = { key: 'office_desk', box: [100, 100, 220, 220], rotation: 0 };
  const local = reviewMatches(l, [{ room: 1, items: [desk] }]);
  local[0].items[0].profile = { kind: 'desk', topDepthRatio: 0.6 };
  const { differences } = crossCheckPlan(l, local, [
    { room: 1, items: [{ ...desk, rotation: 90, box: [110, 120, 250, 240] }] },
  ]);
  const { groups } = resolveChecks(l, local, differences, { [differences[0].id]: 'ai' });
  assert.equal(groups[0].items[0].rotation, 90);
  assert.equal(groups[0].items[0].profile.topDepthRatio, 0.6);
  assert.deepEqual(groups[0].items[0].footprint, { width: 120, depth: 120 });
  assert.equal(local[0].items[0].rotation, 0);
});

test('scale warnings stay distinct from missing rooms and clear with valid calibration', () => {
  const rows = [{ room: 1, items: [{ key: 'kitchen_hob', box: [100, 100, 120, 125], rotation: 90 }] }];
  const f = preparePlanFusion(existing, rows);
  assert.equal(f.sizeWarnings.length, 1);
  assert.equal(f.unassigned.length, 0);
  assert.equal(f.forRooms(existing.rooms)[0].items.length, 0);
  const calibrated = {
    ...existing,
    scale: { cmPerPixel: 2, confidence: 'calibrated' },
    rooms: [{ ...localRoom, polygon: localRoom.polygon.map(({ x, y }) => ({ x: x * 2, y: y * 2 })) }],
  };
  const checked = preparePlanFusion(calibrated, rows);
  assert.equal(checked.sizeWarnings.length, 0);
  assert.equal(checked.forRooms(calibrated.rooms)[0].items.length, 1);
});
