import assert from 'node:assert/strict';
import test from 'node:test';
import { crossCheckPlan, resolveChecks } from '../services/planCrossCheck.ts';
import { reviewMatches, applySuggestions } from '../services/planRecognition.ts';
import { buildFloorPlanModel } from '../services/floorPlanModel.ts';
import { rescaleEmptySpaceLayout } from '../services/floorPlanLayoutService.ts';

const wall = { id: 'wall', x1: -400, x2: 400, y1: -200, y2: -200, thicknessCm: 16, reviewStatus: 'pending' };
const door = {
  id: 'existing',
  hostWallId: wall.id,
  type: 'door',
  x: -200,
  y: -200,
  rotation: 0,
  widthCm: 100,
  openingStyle: 'swing',
  swingSide: 1,
  reviewStatus: 'pending',
};
const room = {
  id: 'r',
  name: '區域 1',
  type: 'unknown',
  polygon: [
    { x: -400, y: -200 },
    { x: 400, y: -200 },
    { x: 400, y: 200 },
    { x: -400, y: 200 },
  ],
};
const layout = {
  rooms: [room],
  walls: [wall],
  openings: [door],
  issues: [],
  scale: { cmPerPixel: 1, confidence: 'calibrated' },
  bounds: { minX: -400, maxX: 400, minY: -200, maxY: 200 },
  sourceImage: {
    widthPx: 1000,
    heightPx: 500,
    drawingBoundsPx: { minX: 100, maxX: 900, minY: 50, maxY: 450 },
  },
};
const gap = { wall: 1, type: 'door', from: [100, 250], to: [100, 350] };
const axis = { wall: 1, from: [100, 100], to: [100, 900] };
const bed = { key: 'bedroom_bed', box: [220, 180, 620, 340], rotation: 0 };
const sofa = { ...bed, key: 'living_sofa', box: [320, 150, 520, 370] };
const closet = { key: 'wardrobe', box: [200, 500, 320, 640], rotation: 0 };
const row = { room: 1, use: 'bedroom', items: [bed], openings: [gap], wallLines: [axis] };
const base = reviewMatches(layout, [row]);
const review = (rows, plan = layout, local = base) => crossCheckPlan(plan, local, rows);
const accept = (diffs) => Object.fromEntries(diffs.map((d) => [d.id, 'ai']));
test('list only explicit discrepancies, never count omissions as confirmation', () => {
  assert.deepEqual(review([]), { agreed: 0, differences: [] });
  const both = review([
    {
      ...row,
      wallLines: [{ ...axis, from: axis.to, to: axis.from }],
      openings: [{ ...gap, to: [100, 353] }],
      items: [{ ...bed, box: [224, 181, 620, 340] }],
    },
  ]);
  assert.equal(both.agreed, 4);
  assert.deepEqual(both.differences, []);
  assert.deepEqual(review([{ room: 1, items: [] }]).differences, []);
});
test('opt in to individual changes, preserve input and apply a single replacement per symbol', () => {
  const initial = structuredClone({ layout, base });
  const { differences } = review([{ room: 1, use: 'living', items: [sofa, closet] }]);
  assert.deepEqual(
    differences.map((d) => d.kind),
    ['use', 'item', 'item'],
  );
  const pending = resolveChecks(layout, base, differences, {});
  assert.deepEqual(pending.groups, base);
  assert.equal(pending.applied, 0);
  const chosen = resolveChecks(layout, base, differences, {
    [differences[1].id]: 'ai',
    [differences[0].id]: 'local',
  });
  assert.equal(chosen.groups[0].use, 'bedroom');
  assert.deepEqual(
    chosen.groups[0].items.map((i) => i.key),
    ['living_sofa'],
  );
  const all = resolveChecks(layout, base, differences, accept(differences));
  const result = applySuggestions(all.layout, {}, all.groups);
  assert.equal(result.layout.rooms[0].name, '客廳');
  assert.deepEqual(result.furniture.r.items, ['living_sofa', 'wardrobe']);
  assert.deepEqual({ layout, base }, initial);
});
test('same-size adjacent wardrobes match one to one, including reversed order and changed faces', () => {
  const other = { ...closet, box: [200, 650, 320, 790] };
  const local = reviewMatches(layout, [{ room: 1, items: [closet, other] }]);
  const { agreed, differences } = review(
    [{ room: 1, items: [{ ...other, rotation: 180 }, closet] }],
    layout,
    local,
  );
  assert.equal(agreed, 1);
  assert.equal(differences.length, 1);
  assert.equal(differences[0].before.center.x, 720);
  const next = resolveChecks(layout, local, differences, accept(differences));
  assert.deepEqual(
    next.groups[0].items.map((i) => i.rotation),
    [0, 180],
  );
});
test('calibration distinguishes real size and location changes from raster noise', () => {
  const enlarged = { ...bed, box: [220, 150, 620, 370] };
  const resized = review([{ ...row, items: [enlarged] }]).differences;
  assert.match(resized[0].title, /尺寸/);
  assert.equal(resized[0].after.footprint.width, 220);
  const moved = review([{ ...row, items: [{ ...bed, box: [220, 220, 620, 380] }] }]).differences;
  assert.match(moved[0].title, /40 cm/);
  const scaled = rescaleEmptySpaceLayout(layout, 0.8);
  assert.equal(
    review([{ ...row, items: [enlarged] }], scaled, reviewMatches(scaled, [row])).differences[0].after
      .footprint.width,
    176,
  );
});
test('project and replace an opening without a second cut, remove incompatible swing attributes', () => {
  const wider = { ...gap, from: [100, 240], to: [100, 360] };
  const extra = { ...gap, type: 'window', from: [100, 460], to: [100, 680] };
  for (const type of ['window', 'door']) {
    const { differences } = review([{ openings: [{ ...wider, type }, extra, extra] }]);
    assert.equal(differences.length, 2);
    assert.equal(resolveChecks(layout, base, differences, {}).layout, layout);
    const next = resolveChecks(layout, base, differences, accept(differences)).layout;
    assert.equal(next.openings.length, 2);
    assert.equal(next.openings[0].id, door.id);
    assert.equal(next.openings[0].widthCm, 120);
    assert.equal(next.openings[0].swingSide, type === 'door' ? 1 : undefined);
    assert.deepEqual(buildFloorPlanModel(next, 260).warnings, []);
  }
});
test('protect locked geometry, confirmed marks, measured heights, sliding panels and placed furniture', () => {
  const data = [{ wallLines: [{ wall: 1, absent: true }], openings: [{ ...gap, type: 'window' }] }];
  assert.deepEqual(review(data, { ...layout, locked: true }).differences, []);
  for (const prop of [
    { reviewStatus: 'confirmed' },
    { heightCm: 230 },
    { panelSplit: 0.5 },
    { sillHeightCm: 0 },
  ]) {
    assert.deepEqual(
      review(data, {
        ...layout,
        walls: [{ ...wall, reviewStatus: 'confirmed' }],
        openings: [{ ...door, ...prop }],
      }).differences,
      [],
    );
  }
  const existing = { r: { items: ['bedroom_bed'], transforms: {} } };
  assert.deepEqual(
    crossCheckPlan(layout, base, [{ room: 1, items: [sofa], use: 'bedroom' }], existing).differences,
    [],
  );
});
test('wall changes create references only and are not duplicated when applied twice', () => {
  const { differences } = review([
    {
      wallLines: [
        { ...axis, to: [100, 864] },
        { wall: 0, from: [200, 500], to: [850, 500] },
      ],
    },
  ]);
  assert.equal(differences.length, 2);
  const marked = resolveChecks(layout, base, differences, accept(differences)).layout;
  assert.equal(marked.walls, layout.walls);
  assert.equal(marked.rooms, layout.rooms);
  assert.equal(marked.issues.length, 2);
  assert.deepEqual(marked.issues.find((i) => i.targetId === 'wall').referencePx[1], { x: 864, y: 50 });
  assert.equal(resolveChecks(marked, base, differences, accept(differences)).layout.issues.length, 2);
});
test('malformed evidence, conflicting cuts and unrelated wall IDs never alter geometry', () => {
  const invalid = {
    room: 7,
    items: [null],
    wallLines: [
      null,
      { wall: 2, absent: true },
      { wall: 0, absent: true },
      { ...axis, to: [800, 104] },
      { ...axis, to: [0, 1100] },
    ],
    openings: [null, { ...gap, from: [505, 99] }, { ...gap, wall: 2 }],
  };
  assert.deepEqual(review([invalid, null]), { differences: [], agreed: 0 });
  const second = { ...door, id: 'other', x: -95 };
  assert.deepEqual(
    review([{ openings: [{ ...gap, to: [100, 390] }] }], { ...layout, openings: [door, second] }).differences,
    [],
  );
});
test('a symbol alone does not count as an independent AI room classification', () => {
  const { agreed, differences } = review([{ room: 1, items: [bed] }]);
  assert.equal(agreed, 1);
  assert.equal(differences.length, 0);
  const walls = review([
    {
      wallLines: [
        { ...axis, wall: 0 },
        { wall: 0, from: [20, 30], to: [760, 30] },
      ],
    },
  ]);
  assert.equal(walls.differences.length, 0);
});
