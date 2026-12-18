import test from 'node:test';
import assert from 'node:assert/strict';
import { collectRuns, panelSplit, hasSlidingLeaf, readFramedPlan } from '../services/planLinework.ts';
import { traceRooms } from '../services/planRooms.ts';
import { accessReviews, applyAccess } from '../services/planAccess.ts';
import { hobCandidates } from '../services/hobSymbols.ts';
import { reviewMatches } from '../services/planRecognition.ts';
import { buildFloorPlanModel, clearDoorWidth } from '../services/floorPlanModel.ts';
import { createWalkSpace } from '../services/walkSpace.ts';
import { rescaleEmptySpaceLayout } from '../services/floorPlanLayoutService.ts';
import { planRoutes } from '../services/circulation.ts';

function glass(vertical, offset, stile, k) {
  const width = 260 * k,
    mask = new Uint8Array(width * width);
  const dot = (u, v) => {
    mask[vertical ? u * width + v : v * width + u] = 1;
  };
  for (let i = 30 * k; i <= 230 * k; i++) {
    for (const y of [85, 100, 115]) dot(i, y * k);
    if (offset) dot(i, (i < 130 * k ? 94 : 106) * k);
  }
  if (stile) for (let j = 85 * k; j <= 115 * k; j++) dot(130 * k, j);
  return panelSplit(mask, width, { vertical, start: 30 * k, end: 230 * k, at: 100 * k, thickness: 30 * k });
}
test('distinguish staggered panels from ordinary windows in either axis at two resolutions', () => {
  for (const vertical of [true, false])
    for (const k of [1, 2]) {
      assert.equal(glass(vertical, true, true, k), 0.5);
      assert.equal(glass(vertical, false, true, k), undefined);
      assert.equal(glass(vertical, true, false, k), undefined);
    }
});
test('a plain gap or single dimension line is not a sliding leaf', () => {
  const line = (at, start, end, thickness = 1) => ({ vertical: false, at, start, end, thickness });
  const a = line(80, 0, 200, 15),
    b = line(80, 290, 460, 15);
  const leaf = [line(77, 120, 210), line(83, 120, 210)];
  assert.ok(hasSlidingLeaf(a, b, leaf));
  assert.ok(hasSlidingLeaf(a, b, [line(77, 290, 380), line(83, 290, 380)]));
  assert.ok(!hasSlidingLeaf(a, b, []));
  assert.ok(!hasSlidingLeaf(a, b, leaf.slice(0, 1)));
  assert.ok(!hasSlidingLeaf(a, b, [line(77, 0, 90), line(83, 0, 90)]));
});
function home(transpose = false) {
  const point = (x, y) => (transpose ? { x: y, y: x } : { x, y });
  const walls = [
    [0, 0, 600, 0],
    [600, 0, 600, 400],
    [600, 400, 0, 400],
    [0, 400, 0, 0],
    [120, 0, 120, 400],
  ].map(([a, b, c, d], id) => {
    const p = point(a, b),
      q = point(c, d);
    return { id: 'w' + id, x1: p.x, y1: p.y, x2: q.x, y2: q.y, thicknessCm: 16 };
  });
  const glazing = {
    id: 'g',
    type: 'window',
    reviewStatus: 'pending',
    hostWallId: 'w4',
    ...point(120, 200),
    widthCm: 187,
    rotation: transpose ? 0 : Math.PI / 2,
    panelSplit: 0.49,
    pixel: { centerX: transpose ? 200 : 120, centerY: transpose ? 120 : 200, spanPx: 187 },
  };
  const outside = {
    ...glazing,
    id: 'outside',
    hostWallId: 'w3',
    ...point(0, 200),
    widthCm: 288,
    pixel: { centerX: transpose ? 200 : 0, centerY: transpose ? 0 : 200, spanPx: 288 },
  };
  const entry = {
    id: 'entrance',
    hostWallId: 'w1',
    type: 'door',
    ...point(600, 200),
    widthCm: 95,
    rotation: glazing.rotation,
  };
  return {
    walls,
    openings: [glazing, outside, entry],
    rooms: traceRooms(walls).rooms,
    scale: { cmPerPixel: 1, confidence: 'calibrated' },
    issues: [],
    bounds: { minX: 0, minY: 0, maxX: transpose ? 400 : 600, maxY: transpose ? 600 : 400 },
  };
}
test('preserve the window until confirmed, allow only the chosen side and retain both spans after calibration', () => {
  for (const transpose of [true, false])
    for (const side of ['start', 'end']) {
      const layout = home(transpose);
      const reviews = accessReviews(layout);
      assert.equal(reviews.length, 1);
      assert.equal(reviews[0].balcony, true);
      assert.equal(applyAccess(layout, {}), layout);
      const widths = (l) => planRoutes(l, [], 260).routes.map((r) => r.width);
      assert.ok(widths(layout).includes(0));
      const next = applyAccess(layout, { g: side });
      assert.equal(layout.openings[0].type, 'window');
      assert.equal(next.openings.length, 4);
      const [door, fixed] = next.openings;
      assert.equal(door.openingStyle, 'sliding');
      assert.equal(fixed.sillHeightCm, 0);
      assert.equal(door.widthCm + fixed.widthCm, 187);
      assert.equal(clearDoorWidth(next, door), door.widthCm - 3);
      assert.deepEqual(accessReviews(next), []);
      assert.ok(widths(next).every((n) => n > 0));
      const { pieces } = buildFloorPlanModel(next, 260);
      assert.ok(pieces.every(p => p.length > 0));
      assert.equal(pieces.find((p) => p.opening === fixed).head, 210);
      const updated = next.openings.map((o) => (o === door ? { ...door, heightCm: 224 } : o));
      assert.equal(
        buildFloorPlanModel({ ...next, openings: updated }, 260).pieces.find((p) => p.opening === fixed).head,
        224,
      );
      const space = createWalkSpace(next.bounds, pieces, [], traceRooms(next.walls).outline);
      assert.equal(space.clear(door.x, door.y), true);
      assert.equal(space.clear(fixed.x, fixed.y), false);
      assert.deepEqual(space.unreachableRooms(next.rooms), []);
      assert.equal((transpose ? door.x : door.y) < 200, side === 'start');
      const scaled = rescaleEmptySpaceLayout(next, 0.873);
      assert.deepEqual(buildFloorPlanModel(scaled, 260).warnings, []);
      assert.ok(Math.abs(scaled.openings[0].widthCm + scaled.openings[1].widthCm - 187 * 0.873) < 1e-6);
    }
});
test('protect reviewed openings, locked plans and exterior glazing', () => {
  const layout = home();
  for (const changes of [
    { reviewStatus: 'confirmed' },
    { panelSplit: undefined },
    { sillHeightCm: 92 },
    { heightCm: 150 },
    { widthCm: 100 },
  ]) {
    const plan = {
      ...layout,
      openings: layout.openings.map((o) => (o.id === 'g' ? { ...o, ...changes } : o)),
    };
    assert.deepEqual(accessReviews(plan), []);
    assert.equal(applyAccess(plan, { g: 'start' }), plan);
  }
  assert.deepEqual(accessReviews({ ...layout, locked: true }), []);
  assert.equal(applyAccess(layout, { outside: 'end' }), layout);
  assert.deepEqual(accessReviews({ ...layout, openings: layout.openings.slice(0, 2) }), []);
});
function kitchen(vertical, burners, wall = true) {
  const width = 300,
    mask = new Uint8Array(width * width);
  const dot = (u, v) => {
    mask[vertical ? u * width + v : v * width + u] = 1;
  };
  for (let i = 60; i <= 140; i++) {
    dot(i, 80);
    dot(i, 120);
  }
  for (let i = 80; i <= 120; i++) {
    dot(60, i);
    dot(140, i);
  }
  for (let i = 20; i <= 205; i++) dot(i, 70);
  for (const center of [80, 120].slice(0, burners))
    for (let i = 0; i < 360; i++) {
      const t = (i * Math.PI) / 180;
      dot(Math.round(center + 10 * Math.cos(t)), Math.round(100 + 10 * Math.sin(t)));
    }
  const pixel = vertical ? { x1: 140, x2: 140, y1: 0, y2: 250 } : { y1: 140, y2: 140, x1: 0, x2: 250 };
  const layout = {
    sourceImage: {
      widthPx: width,
      heightPx: width,
      drawingBoundsPx: { minX: 0, minY: 0, maxX: 300, maxY: 300 },
    },
    walls: wall ? [{ pixel: { ...pixel, thicknessPx: 20 } }] : [],
    rooms: [
      {
        id: 'r',
        polygon: [
          { x: -150, y: -150 },
          { x: 150, y: -150 },
          { x: 150, y: 150 },
          { x: -150, y: 150 },
        ],
      },
    ],
    scale: { cmPerPixel: 1, confidence: 'calibrated' },
  };
  return reviewMatches(layout, hobCandidates(layout, mask, collectRuns(mask, width, width, 18)));
}
test('identify a kitchen by both burners and the counter between the front edge and wall', () => {
  for (const vertical of [true, false]) {
    const [group] = kitchen(vertical, 2);
    assert.equal(group.use, 'kitchen');
    assert.deepEqual(group.items[0].footprint, { width: 80, depth: 60 });
    assert.equal(group.items[0].rotation, vertical ? 270 : 180);
    assert.deepEqual(kitchen(vertical, 1), []);
    assert.deepEqual(kitchen(vertical, 2, false), []);
  }
});

test('an open plan keeps both wall ends without inventing a door or closing the room', () => {
  const line = (vertical, at, start, end, thickness = 2) => ({ vertical, at, start, end, thickness });
  function plan(gap) {
    const runs = [
      line(true, 30, 30, 770, 24),
      line(true, 970, 30, 770, 24),
      line(false, 30, 30, 970, 24),
      line(false, 770, 30, 310, 24),
      line(false, 770, 400, 970, 24),
      ...[18, 30, 42].flatMap((at) => [line(true, at, 120, 320), line(true, at + 940, 120, 320)]),
      ...[763, 777].flatMap((at) => [line(false, at, 30, 310), line(false, at, 400, 970)]),
      ...[767, 773].map((at) => line(false, at, 230, 325)),
      ...[393, 407].flatMap((at) => [line(false, at, 30, 440), line(false, at, 530, 970)]),
      ...(gap ? [] : [397, 403].map((at) => line(false, at, 350, 450))),
    ];
    return readFramedPlan(
      runs,
      new Uint8Array(1000 * 800),
      1000,
      { minX: 0, minY: 0, maxX: 1000, maxY: 800 },
      1,
    );
  }

  const open = plan(true),
    closed = plan(false);
  const partitions = open.walls.filter((w) => w.pixel.y1 === 400 && w.pixel.y2 === 400);
  assert.deepEqual(
    partitions.map((w) => [w.pixel.x1, w.pixel.x2]),
    [
      [30, 440],
      [530, 970],
    ],
  );
  assert.equal(traceRooms(open.walls).rooms.length, 1);
  assert.equal(traceRooms(closed.walls).rooms.length, 2);
  assert.equal(open.openings.filter((o) => o.openingStyle === 'sliding').length, 1);
  assert.equal(closed.openings.filter((o) => o.openingStyle === 'sliding').length, 2);
});
