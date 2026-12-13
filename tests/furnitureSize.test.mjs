import test from 'node:test';
import assert from 'node:assert/strict';
import {
  doorCount,
  duplicateFurniture,
  furnitureSize,
  kindOf,
  wardrobeBase,
} from '../services/furnitureSize.ts';
import { checkPlacements, fitInitialPosition } from '../services/floorPlanModel.ts';

const vertices = [
  [0, 0],
  [600, 0],
  [600, 350],
  [300, 350],
  [300, 600],
  [0, 600],
];
const layout = {
  walls: vertices.map(([x1, y1], i) => {
    const [x2, y2] = vertices[(i + 1) % vertices.length];
    return { id: String(i), x1, y1, x2, y2, thicknessCm: 16 };
  }),
  rooms: [],
  openings: [],
  bounds: { minX: 0, minY: 0, maxX: 600, maxY: 600 },
};

test('exact dimensions override only the edited axes of legacy scaled furniture', () => {
  const transform = { scale: 0.75, rotationDeg: 90, dimensions: { width: 180, height: 238.5 } };
  assert.deepEqual(furnitureSize(wardrobeBase, transform), { width: 180, depth: 33, height: 238.5 });
  assert.deepEqual(furnitureSize(wardrobeBase, { ...transform, dimensions: undefined }), {
    width: 96,
    depth: 33,
    height: 153.75,
  });
  assert.deepEqual(furnitureSize(wardrobeBase), wardrobeBase);
});
test('ignore invalid dimensions and preserve the flat rug plane', () => {
  assert.deepEqual(
    furnitureSize(
      { width: 200, height: 0, depth: 150 },
      { dimensions: { width: NaN, height: 20, depth: -30 } },
    ),
    { width: 200, height: 0, depth: 150 },
  );
});
test('wardrobe door count adapts at width boundaries', () => {
  assert.deepEqual([40, 120, 120.1, 240, 300].map(doorCount), [1, 2, 3, 4, 5]);
});
test('whole-plan furniture uses the L-shaped floor, not its bounding rectangle', () => {
  const check = (x, y) =>
    checkPlacements(layout, null, [
      { label: 'test', parts: [{ minX: x - 45, maxX: x + 45, minY: y - 25, maxY: y + 25 }] },
    ]);
  assert.ok(check(400, 430).some((m) => m.includes('超出')));
  const pt = fitInitialPosition(layout, null, 400, 430, 45, 25);
  assert.ok(!check(pt.x, pt.y).some((m) => m.includes('超出') || m.includes('碰牆')));
});
test('duplicates have distinct keys and find free space when the right side is blocked', () => {
  const current = {
    items: ['wardrobe', 'wardrobe#2'],
    transforms: { wardrobe: { scale: 1, sizeLocked: true, dimensions: { depth: 60 } } },
  };
  const measured = { wardrobe: { footprint: { minX: 420, maxX: 548, minY: 140, maxY: 200 } } };
  const { id, room } = duplicateFurniture(current, 'wardrobe', measured, layout, null);
  assert.equal(id, 'wardrobe#3');
  assert.equal(kindOf(id), 'wardrobe');
  assert.equal(room.transforms[id].sizeLocked, true);
  assert.equal(room.transforms[id].dimensions.depth, 60);
  const { x, y } = room.transforms[id].originCm;
  assert.ok(x + 64 < 592 && (y + 30 <= 137 || y - 30 >= 203 || x + 64 <= 417));
  assert.equal(current.items.length, 2);
});
