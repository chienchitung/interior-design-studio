import test from 'node:test';
import assert from 'node:assert/strict';
import { createSampleApartmentData } from '../services/sampleFloorPlan.ts';
import {
  designOptions,
  overlaps,
  roomRole,
  parseAdvice,
  labelDesignedRooms,
} from '../services/autoLayout.ts';
import { buildFloorPlanModel, placementGeometry, crosses } from '../services/floorPlanModel.ts';
import { recoverRoomCandidates, traceRooms } from '../services/planRooms.ts';
import { jambSpan } from '../services/planLinework.ts';
import { createWalkSpace } from '../services/walkSpace.ts';

const { layout, roomFurniture, heightCm } = createSampleApartmentData();
const uses = Object.fromEntries(layout.rooms.map((r) => [r.id, roomRole(layout, r)]));
const options = { uses, replace: false, budget: 100000, people: 2, height: heightCm };

test('three distinct budgeted proposals preserve circulation, access and exact editor dimensions', () => {
  const plans = designOptions(layout, {}, options);
  assert.equal(new Set(plans.map((p) => JSON.stringify(p.furniture))).size, 3);
  for (const plan of plans) {
    assert.ok(plan.spent > 0 && plan.spent <= options.budget);
    assert.equal(
      plan.spent,
      plan.placed.reduce((n, p) => n + p.cost, 0),
    );
    assert.deepEqual(plan.unreachable, []);
    for (const [i, p] of plan.placed.entries()) {
      const t = plan.furniture[p.room].transforms[p.key];
      assert.deepEqual(t.originCm, { x: p.x, y: p.y });
      assert.deepEqual(t.dimensions, { width: p.width, depth: p.depth, height: p.height });
      const geometry = placementGeometry(layout, p.room);
      assert.ok(!geometry.outside(p.box));
      assert.ok(!geometry.walls.some((w) => crosses(p.box, w.a, w.b, w.padding)));
      for (const q of plan.placed.slice(i + 1)) {
        assert.ok(!overlaps(p.front, q.box));
        assert.ok(!overlaps(p.box, q.front));
      }
    }
  }
  assert.ok(plans[1].placed.some((p) => p.key === 'wardrobe'));
  assert.ok(
    plans[1].placed.filter((p) => p.key === 'bookcase').length >
      plans[0].placed.filter((p) => p.key === 'bookcase').length,
  );
  assert.ok(
    plans[2].placed.find((p) => p.key === 'bedroom_bed').width >
      plans[0].placed.find((p) => p.key === 'bedroom_bed').width,
  );
});

test('preserve occupied and explicitly skipped rooms, even when regeneration is requested', () => {
  const original = structuredClone(roomFurniture);
  for (const plan of designOptions(layout, roomFurniture, options)) {
    assert.equal(plan.placed.length, 0);
    assert.deepEqual(plan.furniture, original);
  }
  const changed = designOptions(layout, roomFurniture, {
    ...options,
    replace: true,
    uses: { ...uses, 'sample-master': 'skip' },
  });
  for (const p of changed) {
    assert.deepEqual(p.furniture['sample-master'], original['sample-master']);
    assert.ok(p.placed.length > 0);
  }
  assert.deepEqual(original, roomFurniture);
});

test('no forced placements in low-budget or low-ceiling plans and invalid hints are ignored', () => {
  const good = { room: 1, first: 'living_sofa', mode: 'storage', side: 2 };
  const hints = parseAdvice(
    [
      null,
      good,
      { ...good, first: '__proto__' },
      { ...good, room: 8 },
      { ...good, side: 45 },
      { ...good, mode: 'other' },
    ],
    4,
  );
  assert.deepEqual(hints, [good]);
  for (const p of designOptions(layout, {}, { ...options, budget: 500 }, hints))
    assert.equal(p.placed.length, 0);
  for (const p of designOptions(layout, {}, { ...options, height: 150 }, hints))
    assert.ok(p.placed.every((i) => i.height <= 150));
});

test('auto layout names only newly populated unassigned rooms', () => {
  const unassigned = {
    ...layout,
    locked: false,
    rooms: layout.rooms.map((r, i) => ({ ...r, name: '區域 ' + (i + 1), type: 'unknown' })),
  };
  const labeled = labelDesignedRooms(unassigned, options, [{ room: 'sample-master' }]);
  assert.equal(labeled.rooms[1].name, '臥室');
  assert.equal(labeled.rooms[0].name, '區域 1');
  assert.equal(unassigned.rooms[1].name, '區域 2');
  assert.deepEqual(
    labelDesignedRooms({ ...unassigned, locked: true }, options, [{ room: 'sample-master' }]).rooms,
    unassigned.rooms,
  );
});

test('a drawn swing needs two jamb pairs, never widen a door on one line alone', () => {
  const mask = new Uint8Array(200 * 200);
  const frame = { start: 50, end: 130, vertical: false, at: 100, thickness: 16 };
  const line = (x) => {
    for (let i = 90; i <= 110; i++) mask[i * 200 + x] = 1;
  };
  [44, 49, 131].forEach(line);
  assert.equal(jambSpan(mask, 200, frame, frame, 1), frame);
  line(136);
  assert.deepEqual(jambSpan(mask, 200, frame, frame, 1), { start: 44, end: 136 });
});

test('projected room boundaries do not close physical wall gaps', () => {
  const walls = [
    [0, 0, 400, 0],
    [0, 0, 0, 300],
    [400, 0, 400, 300],
    [0, 300, 310, 300],
  ].map(([x1, y1, x2, y2], i) => ({ id: 'w' + i, x1, y1, x2, y2, thicknessCm: 14 }));
  assert.equal(traceRooms(walls).rooms.length, 0);
  assert.equal(recoverRoomCandidates(walls)[0].areaSqM, 12);
  assert.equal(walls[3].x2, 310);
  assert.equal(traceRooms(walls).rooms.length, 0);
  assert.equal(recoverRoomCandidates([...walls.slice(0, 3), { ...walls[3], x2: 215 }]).length, 0);
});

test('a furnished home can start inside its entry looking into clear space', () => {
  const { pieces } = buildFloorPlanModel(layout, heightCm);
  const { outline } = traceRooms(layout.walls);
  const space = createWalkSpace(
    layout.bounds,
    pieces,
    [{ minX: 120, maxX: 200, minY: 100, maxY: 180 }],
    outline,
  );
  const pose = space.spawn();
  assert.equal(pose.x, -270);
  assert.ok(pose.z < 350 && pose.z > 290);
  assert.ok(space.clear(pose.x, pose.z - 120));
});

test('local sanitary symbols require a bowl, cistern and wall in the same orientation', async () => {
  const { toiletCandidates } = await import('../services/sanitarySymbols.ts');
  const room = {
    polygon: [
      { x: -70, y: -70 },
      { x: 70, y: -70 },
      { x: 70, y: 70 },
      { x: -70, y: 70 },
    ],
  };
  const input = {
    sourceImage: { widthPx: 140, heightPx: 140, drawingBoundsPx: { minX: 0, maxX: 140, minY: 0, maxY: 140 } },
    scale: { cmPerPixel: 1 },
    rooms: [room],
  };
  const mask = new Uint8Array(140 * 140);
  const rails = [80, 96].map((at) => ({ vertical: false, at, start: 50, end: 90, thickness: 2 }));
  for (const r of rails) for (let x = 50; x <= 90; x++) mask[r.at * 140 + x] = 1;
  for (let x = 35; x < 100; x++) mask[102 * 140 + x] = 1;
  assert.equal(toiletCandidates(input, mask, rails).length, 0);
  for (let y = 40; y < 80; y++) {
    const a = Math.round(Math.min((y - 40) * 1.6 + 6, 17));
    mask[y * 140 + 70 - a] = mask[y * 140 + 70 + a] = 1;
  }
  for (let x = 64; x <= 76; x++) mask[40 * 140 + x] = 1;
  const proposals = toiletCandidates(input, mask, rails);
  assert.equal(proposals.length, 1);
  assert.equal(proposals[0].items[0].rotation, 180);
});
