import test from 'node:test';
import assert from 'node:assert/strict';
import { planRoutes, operationChecks, suggestMove } from '../services/circulation.ts';
import { traceRooms } from '../services/planRooms.ts';
import { createSampleApartmentData } from '../services/sampleFloorPlan.ts';
import { designOptions, roomRole } from '../services/autoLayout.ts';

function home(w = 300, h = 400) {
  const walls = [
    [0, 0, w + 300, 0],
    [w + 300, 0, w + 300, h],
    [w + 300, h, 0, h],
    [0, 0, 0, h],
    [w, 0, w, h],
  ].map(([x1, y1, x2, y2], i) => ({ x1, y1, x2, y2, id: 'w' + i, thicknessCm: 12 }));
  const openings = [
    {
      id: 'entry',
      hostWallId: 'w2',
      type: 'door',
      x: 122,
      y: h,
      rotation: 0,
      widthCm: 100,
      openingStyle: 'swing',
      swingDirection: 'left',
      swingSide: -1,
    },
    {
      id: 'interior',
      hostWallId: 'w4',
      type: 'door',
      x: w,
      y: 202,
      rotation: Math.PI / 2,
      widthCm: 90,
      openingStyle: 'sliding',
    },
  ];
  return {
    bounds: { minX: 0, minY: 0, maxX: w + 300, maxY: h },
    walls,
    openings,
    rooms: traceRooms(walls).rooms,
  };
}
const chair = {
  x: 100,
  y: 350,
  width: 24,
  depth: 24,
  top: 90,
  bottom: 0,
  angle: 0,
  label: '椅子',
  roomId: null,
  key: 'office_desk',
};

test('routes use both jambs, an exterior entry, and destinations beyond the doorway', () => {
  const layout = home();
  const { entries, routes } = planRoutes(layout, [], 260);
  assert.equal(entries.length, 1);
  assert.deepEqual(routes.map((r) => r.width).sort(), [87, 97]);
  for (const p of routes) {
    assert.ok(p.path.length > 1 && p.pinch);
    assert.ok(p.path[0].y >= 396);
    assert.ok(p.path.at(-1).y < 360);
  }
  const full = { ...chair, x: 328, y: 202, depth: 190, width: 36 };
  const blocked = planRoutes(layout, [full], 260);
  assert.deepEqual(blocked.routes.map((r) => r.width).sort(), [0, 97]);
  assert.equal(blocked.routes.find((r) => !r.width).path.length, 0);
  assert.ok(planRoutes(layout, [{ ...full, bottom: 210, top: 250 }], 260).routes.every((r) => r.width > 0));
  assert.ok(
    planRoutes(layout, [{ ...full, x: 122, y: 370, angle: Math.PI / 2 }], 260).routes.every((r) => !r.width),
  );
});
test('clear door widths are independent of the grid origin and door position', () => {
  const layout = home();
  layout.openings[0].x = 120.7;
  layout.openings[1].y = 200.23;
  layout.openings[1].widthCm = 78;
  assert.deepEqual(
    planRoutes(layout, [], 260)
      .routes.map((r) => r.width)
      .sort(),
    [75, 97],
  );
});

test('switching entrance allows reaching the other side of a fully blocked partition', () => {
  const layout = home();
  layout.openings[1] = { ...layout.openings[1], type: 'window' };
  layout.openings.push({ ...layout.openings[0], id: 'other', x: 470 });
  const start = planRoutes(layout, [], 260, 'entry');
  const other = planRoutes(layout, [], 260, 'other');
  assert.equal(other.entries.length, 2);
  assert.equal(other.entry.id, 'other');
  assert.notEqual(start.routes.find((r) => r.width).id, other.routes.find((r) => r.width).id);
  assert.equal(planRoutes({ ...layout, openings: [] }, [], 260).routes.length, 0);
  assert.match(planRoutes({ ...layout, walls: layout.walls.slice(1) }, [], 260).error, /外牆|入口/);
});
test('same plan can be rechecked with an obstruction removed without mutating it', () => {
  const layout = home();
  const before = structuredClone(layout);
  const blocker = { ...chair, x: 340, y: 165, angle: Math.PI / 4, width: 65 };
  const route = planRoutes(layout, [blocker], 260).routes.find((r) => r.width < 87);
  assert.ok(route.width >= 30);
  assert.equal(route.near, blocker);
  assert.ok(planRoutes(layout, [], 260).routes.every((r) => r.width >= 87));
  assert.deepEqual(layout, before);
});
test('swing sector distinguishes hinge, side, overhead items and sliding openings', () => {
  const layout = home();
  const check = (item = chair) => operationChecks(layout, [item], 260, 60).checks;
  assert.equal(check()[0].blocker, chair);
  assert.equal(check()[0].uncertain, false);
  assert.equal(check({ ...chair, bottom: 220, top: 260 }).length, 0);
  const corner = { ...chair, x: 92, y: 324, width: 10, depth: 10 };
  assert.equal(check(corner).length, 1);
  layout.openings[0].swingDirection = 'right';
  assert.equal(check(corner).length, 0);
  layout.openings[0].swingSide = 1;
  assert.equal(check().length, 0);
  delete layout.openings[0].swingSide;
  assert.equal(check()[0].uncertain, true);
  for (const style of ['sliding', 'open']) {
    layout.openings[0].openingStyle = style;
    assert.equal(check().length, 0);
  }
});
test('rotated cabinet uses the face normal, physical height, and nearest obstruction', () => {
  const cabinet = {
    ...chair,
    key: 'wardrobe#2',
    label: '衣櫃',
    x: 425,
    y: 210,
    width: 110,
    depth: 50,
    angle: -Math.PI / 2,
    top: 210,
  };
  const obstacle = { ...chair, x: 500, y: 210, width: 20 };
  const check = (cm, other) => operationChecks(home(), [cabinet, ...other], 260, cm).checks;
  assert.equal(check(60, [obstacle])[0].item, cabinet);
  assert.match(check(60, [obstacle])[0].title, /衣櫃門片 2 · 前方約 40 cm/);
  assert.equal(check(40, [obstacle]).length, 0);
  assert.equal(check(60, [{ ...obstacle, bottom: 215, top: 235 }]).length, 0);
  assert.equal(check(60, [{ ...obstacle, x: 370 }]).length, 0);
  assert.match(check(60, [obstacle, { ...obstacle, x: 475 }])[0].title, /15 cm/);
});
test('sample proposals keep 60 cm depth for the front of cabinets', () => {
  const { layout, heightCm } = createSampleApartmentData();
  const uses = Object.fromEntries(layout.rooms.map((r) => [r.id, roomRole(layout, r)]));
  const plans = designOptions(
    layout,
    {},
    { uses, people: 2, budget: 200000, height: heightCm, replace: true },
  );
  for (const plan of plans) {
    const furniture = plan.placed.map((p) => ({
      ...p,
      angle: (-p.deg * Math.PI) / 180,
      bottom: 0,
      top: p.height,
      roomId: p.room,
    }));
    assert.deepEqual(
      operationChecks(layout, furniture, heightCm, 60).checks.filter((c) => c.item),
      [],
    );
  }
});

test('a proposal relocates the sofa and reports the actual gain in the connecting room', () => {
  const layout = home(420, 360);
  layout.openings[0].x = 200;
  layout.openings[1].y = 100;
  const uses = Object.fromEntries(
    layout.rooms.map((r) => [r.id, r.polygon.some((p) => p.x === 0) ? 'living' : 'skip']),
  );
  const options = { uses, people: 2, budget: 200000, height: 260, replace: false };
  const plan = designOptions(layout, {}, options).find((p) => p.improved);
  assert.ok(plan);
  assert.equal(plan.improved.item, '沙發');
  assert.ok(plan.improved.after > plan.improved.before);
  const furniture = plan.placed.map((p) => ({
    ...p,
    angle: (-p.deg * Math.PI) / 180,
    bottom: 0,
    top: p.height,
    roomId: p.room,
  }));
  const actual = planRoutes(layout, furniture, 260).routes.find((r) => r.name === plan.improved.room);
  assert.equal(actual.width, plan.improved.after);
  assert.equal(actual.width, 87);
});

test('an unsupported slanted outline or an excessive plan does not return misleading routes', () => {
  const layout = home();
  assert.match(
    planRoutes({ ...layout, bounds: { ...layout.bounds, maxX: 25000000 } }, [], 260).error,
    /過大/,
  );
  layout.walls[0].y1 += 30;
  assert.equal(planRoutes(layout, [], 260).routes.length, 0);
});

test('a low lintel blocks entry consistently with the walkthrough height check', () => {
  const layout = home();
  layout.openings[0].heightCm = 181;
  assert.equal(planRoutes(layout, [], 260).entries.length, 0);
  layout.openings[0].heightCm = 181.5;
  assert.equal(planRoutes(layout, [], 260).entries.length, 1);
});
test('suggestions preserve the original furniture and only move a blocker when all routes remain usable', () => {
  const layout = home();
  const cabinet = { ...chair, key: 'wardrobe#2', x: 435, y: 90, width: 110, depth: 50, top: 210 };
  const bed = { ...chair, key: 'bedroom_bed', x: 444, y: 215, width: 110, depth: 90 };
  const items = [cabinet, bed];
  const original = structuredClone(items);
  const [problem] = operationChecks(layout, items, 260, 80).checks;
  assert.equal(problem.blocker, bed);
  const move = suggestMove(layout, items, 260, bed, { problem }, 80);
  assert.ok(move);
  assert.deepEqual(items, original);
  assert.equal(move.dx, 0);
  assert.equal(move.dy, 25);
  assert.equal(operationChecks(layout, [cabinet, move.to], 260, 80).checks.length, 0);
  const fixed = { ...bed, key: 'bath_vanity' };
  assert.equal(suggestMove(layout, [cabinet, fixed], 260, fixed, { problem }, 80), undefined);
  assert.equal(
    suggestMove(layout, items, 260, bed, { problem: { ...problem, uncertain: true } }, 80),
    undefined,
  );
});
test('route suggestions cannot make another room narrower', () => {
  const layout = home();
  const blocker = { ...chair, x: 340, y: 165, angle: Math.PI / 4, width: 65 };
  const before = planRoutes(layout, [blocker], 260).routes;
  const narrow = before.find((r) => r.width < 87);
  const move = suggestMove(layout, [blocker], 260, blocker, { roomId: narrow.id, target: 75 }, 60);
  assert.ok(move);
  const after = planRoutes(layout, [move.to], 260).routes;
  assert.ok(after.every((r, i) => r.width >= before[i].width));
  assert.ok(after.find((r) => r.id === narrow.id).width > narrow.width);
});
