import test from 'node:test';
import assert from 'node:assert/strict';
import { traceRooms, isolatedRooms, insidePolygon } from '../services/planRooms.ts';
import { fitInitialPosition, buildFloorPlanModel } from '../services/floorPlanModel.ts';
import { collectRuns } from '../services/planLinework.ts';
import { rescaleEmptySpaceLayout } from '../services/floorPlanLayoutService.ts';
import { createWalkSpace } from '../services/walkSpace.ts';

function edges(vertices) {
  return vertices.map(([x1, y1], i) => {
    const [x2, y2] = vertices[(i + 1) % vertices.length];
    return { id: 'edge-' + i, x1, y1, x2, y2, thicknessCm: 16 };
  });
}
const shell = edges([
  [0, 0],
  [600, 0],
  [600, 400],
  [0, 400],
]);
const partition = { id: 'partition', x1: 300, y1: 400, x2: 300, y2: 0, thicknessCm: 12 };
const walls = [...shell, partition];
const bounds = { minX: 0, minY: 0, maxX: 600, maxY: 400 };

test('partitions meeting an unbroken outside wall form separate reviewable rooms', () => {
  const { rooms, outline } = traceRooms(walls);
  assert.deepEqual(
    rooms.map((r) => r.areaSqM),
    [12, 12],
  );
  assert.equal(outline.length, 4);
  assert.ok(rooms.every((r) => r.reviewStatus === 'pending'));
  const scaled = rescaleEmptySpaceLayout(
    { walls, bounds, rooms, openings: [], issues: [], scale: { cmPerPixel: 1 } },
    2,
  );
  assert.equal(scaled.rooms[0].areaSqM, 48);
  assert.deepEqual(scaled.rooms, traceRooms(scaled.walls).rooms);
});

test('concave cuts are excluded from both floor and walking space', () => {
  const l = edges([
    [0, 0],
    [600, 0],
    [600, 200],
    [300, 200],
    [300, 400],
    [0, 400],
  ]);
  const { rooms, outline } = traceRooms(l);
  const space = createWalkSpace(bounds, [], [], outline);
  assert.equal(rooms[0].areaSqM, 18);
  assert.ok(insidePolygon(outline, 100, 300) && space.clear(100, 300));
  assert.ok(!insidePolygon(outline, 500, 300) && !space.clear(500, 300));
});

test('a partial exterior cannot crop the floor to the one closed room', () => {
  const partial = traceRooms(walls.filter((w) => w.id !== 'edge-1'));
  assert.equal(partial.rooms.length, 1);
  assert.deepEqual(partial.outline, []);
});

test('a door connects adjacent rooms to the entry while a window blocks passage', () => {
  const { rooms, outline } = traceRooms(walls);
  for (const type of ['door', 'window']) {
    const openings = [
      { id: 'entry', type: 'door', x: 150, y: 0, widthCm: 90, rotation: 0 },
      { id: 'inner', type, x: 300, y: 200, widthCm: 90, rotation: 90 },
    ];
    const { pieces } = buildFloorPlanModel({ walls, openings }, 260);
    const space = createWalkSpace(bounds, pieces, [], outline);
    assert.equal(space.clear(300, 200), type === 'door');
    assert.deepEqual(isolatedRooms(rooms, pieces), type === 'door' ? [] : [rooms[1]]);
  }
});

test('initial bed position is adjusted for wall thickness inside its own room', () => {
  const { rooms } = traceRooms(walls);
  const layout = { rooms, walls, bounds, openings: [] };
  const start = fitInitialPosition(layout, rooms[1].id, 450, 105, 80, 105);
  assert.ok(start.y > 113 && start.x > 386 && start.x < 512);
  assert.deepEqual(fitInitialPosition(layout, rooms[1].id, 450, 200, 80, 105), { x: 450, y: 200 });
});

test('a thin touching dimension leader cannot extend a heavy wall', () => {
  const ink = new Uint8Array(80 * 20);
  for (let row = 1; row <= 10; row++) ink.fill(1, 80 * row + 20, 80 * row + 60);
  ink.fill(1, 80 * 11 + 5, 80 * 11 + 60);
  const horizontal = collectRuns(ink, 80, 20, 12).filter((r) => !r.vertical);
  assert.deepEqual(
    horizontal.map((r) => [r.start, r.end, r.thickness]),
    [
      [20, 59, 10],
      [5, 59, 1],
    ],
  );
});
