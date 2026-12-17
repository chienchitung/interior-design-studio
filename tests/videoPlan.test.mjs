import test from 'node:test';
import assert from 'node:assert/strict';
import { blankRoom, buildVideoPlan, floorDepthRatio, parseVideoRooms } from '../services/videoPlan.ts';
import { buildFloorPlanModel } from '../services/floorPlanModel.ts';
import { traceRooms, isolatedRooms } from '../services/planRooms.ts';
import { createWalkSpace } from '../services/walkSpace.ts';

const first = { ...blankRoom(0), use: 'living', width: 400, depth: 420, frame: 1 };
const next = { ...blankRoom(1), use: 'bedroom', width: 290, depth: 240, frame: 2, parent: 1 };
const draft = () => parseVideoRooms([first, next, { ...next, frame: 3, side: 'top', offset: 40 }], 3);

test('video rooms share walls, have traversable doorways, and stay estimated by default', () => {
  const layout = buildVideoPlan(draft());
  assert.equal(layout.scale.confidence, 'estimated');
  assert.equal(layout.walls.length, 9);
  assert.deepEqual(
    layout.rooms.map((r) => r.name),
    ['客廳', '臥室', '臥室 2'],
  );
  assert.equal(layout.openings.length, 3);
  const { pieces, warnings } = buildFloorPlanModel(layout, 260);
  assert.deepEqual(warnings, []);
  assert.deepEqual(isolatedRooms(layout.rooms, pieces), []);
  const walk = createWalkSpace(layout.bounds, pieces, [], traceRooms(layout.walls).outline);
  assert.deepEqual(walk.unreachableRooms(layout.rooms), []);
  const pose = walk.spawn();
  const entrance = layout.openings[0];
  assert.ok(Math.abs(pose.x - entrance.x) < 0.01 && pose.z < entrance.y && pose.z > entrance.y - 50);
  assert.ok(Math.cos(pose.yaw) > 0.99);
});
test('calibration scales all positions and openings and preserves the image mapping', () => {
  const rooms = draft();
  const layout = buildVideoPlan(rooms, { room: 0, axis: 'width', cm: 500 });
  assert.equal(layout.scale.confidence, 'calibrated');
  assert.equal(layout.bounds.maxX - layout.bounds.minX, 862.5);
  assert.equal(layout.rooms[0].areaSqM, 26.25);
  assert.equal(layout.openings[0].widthCm, 112.5);
  for (const o of layout.openings) {
    assert.equal((o.pixel.centerX - layout.sourceImage.widthPx / 2) * layout.scale.cmPerPixel, o.x);
    assert.equal((o.pixel.centerY - layout.sourceImage.heightPx / 2) * layout.scale.cmPerPixel, o.y);
  }
  assert.throws(() => buildVideoPlan(rooms, { room: 0, axis: 'depth', cm: 5 }), /實測/);
  assert.equal(rooms[0].width, 400);
});
test('never turn malformed or unrelated model output into a plausible home', () => {
  for (const data of [
    null,
    [],
    [null],
    [{ ...first, frame: 0 }],
    [{ ...first, width: '500' }],
    [{ ...first, frame: 4 }],
    [{ ...first, side: 'north' }],
    [first, { ...next, parent: 2 }],
    [{ ...first, windows: [{ side: 'top', at: NaN, width: 90 }] }],
    Array(11).fill(first),
  ]) {
    assert.throws(() => parseVideoRooms(data, 3));
  }
  assert.equal(parseVideoRooms([{ ...first, use: '<script>' }], 1)[0].use, 'unknown');
});
test('overlaps, missing shared segments and interior entrances are rejected', () => {
  const [a, b] = draft();
  assert.throws(() => buildVideoPlan([a, b, b]), /重疊/);
  assert.throws(() => buildVideoPlan([a, { ...b, offset: 400 }]), /空間不足/);
  assert.throws(() => buildVideoPlan([{ ...a, side: 'right' }, b]), /入口/);
  assert.throws(() => buildVideoPlan([a, { ...b, depth: NaN }]), /房間/);
  assert.throws(() => buildVideoPlan([a, { ...b, doorWidth: 0 }]), /開口/);
  assert.throws(() => buildVideoPlan([{ ...a, doorWidth: NaN }]), /開口/);
});
test('windows cannot cut a shared partition or another opening', () => {
  const [a, b] = draft();
  const layout = buildVideoPlan([
    {
      ...a,
      windows: [
        { side: 'right', at: 22, width: 90 },
        { side: 'bottom', at: 50, width: 90 },
        { side: 'left', at: 50, width: 120 },
      ],
    },
    b,
  ]);
  assert.equal(layout.openings.filter((o) => o.type === 'window').length, 1);
  assert.equal(layout.issues.filter((i) => i.targetType === 'opening').length, 2);
  assert.deepEqual(buildFloorPlanModel(layout, 260).warnings, []);
});
test('unseen entry remains unmarked and flagged, never added to the video', () => {
  const layout = buildVideoPlan([{ ...first, doorWidth: 0 }]);
  assert.equal(layout.openings.length, 0);
  assert.ok(layout.issues.some((i) => i.detail.includes('入口')));
});
test('large layouts keep a bounded drawing canvas', () => {
  const layout = buildVideoPlan([
    { ...first, width: 1450 },
    { ...next, width: 1320, parent: 0 },
  ]);
  assert.ok(layout.sourceImage.widthPx <= 1961);
  assert.equal(layout.bounds.maxX - layout.bounds.minX, 2770);
});
test('recover a rectangle aspect ratio under perspective and reject ambiguous or crossing corners', () => {
  const points = [
    [0, 0],
    [4, 0],
    [4, 3],
    [0, 3],
  ].map(([x, y]) => {
    const u = 0.8 * x - 0.6 * y,
      v = 0.6 * x + 0.8 * y;
    return { x: 500 + (780 * (u - 1)) / (6 + 0.8 * v), y: 400 + (780 * (0.6 * v - 1.8)) / (6 + 0.8 * v) };
  });
  assert.ok(Math.abs(floorDepthRatio(points, 1000, 800) - 0.75) < 1e-6);
  assert.equal(floorDepthRatio([points[0], points[2], points[1], points[3]], 1000, 800), null);
  assert.equal(floorDepthRatio(points.slice(0, 3), 1000, 800), null);
  assert.equal(
    floorDepthRatio(
      [
        { x: 0, y: 0 },
        { x: 600, y: 0 },
        { x: 600, y: 300 },
        { x: 0, y: 300 },
      ],
      1000,
      800,
    ),
    null,
  );
});
