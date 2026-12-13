import test from 'node:test';
import assert from 'node:assert/strict';
import { createSingleRoomLayout } from '../services/singleRoomLayout.ts';
import { kitchenShapes, planKitchen, modules } from '../services/kitchen.ts';
import { buildFloorPlanModel, checkPlacements } from '../services/floorPlanModel.ts';
import { createWalkSpace } from '../services/walkSpace.ts';
import { kindOf, furnitureSize } from '../services/furnitureSize.ts';

function setup(widthCm, lengthCm, kitchenShape = 'corner', island = false, heightCm = 280) {
  return createSingleRoomLayout({ roomType: 'Kitchen', widthCm, lengthCm, heightCm, kitchenShape, island });
}

function boxes(furniture) {
  return furniture.items.map((label) => {
    const t = furniture.transforms[label];
    const { base, lift } = modules[kindOf(label)];
    const dim = furnitureSize(base, t);
    const { x, y } = t.originCm;
    const w = (t.rotationDeg % 180 ? dim.depth : dim.width) / 2;
    const d = (t.rotationDeg % 180 ? dim.width : dim.depth) / 2;
    return {
      label,
      minH: lift,
      maxH: lift + dim.height,
      fitted: true,
      parts: [{ minX: x - w, maxX: x + w, minY: y - d, maxY: y + d }],
    };
  });
}
test('kitchen runs fit the available floor, height and openings across sizes', () => {
  for (const shape of Object.keys(kitchenShapes)) {
    for (const [w, d, h] of [
      [200, 200, 200],
      [250, 340, 210],
      [320, 230, 250],
      [420, 380, 280],
      [500, 450, 300],
      [540, 640, 260],
      [750, 300, 260],
      [1200, 1200, 450],
    ]) {
      const { layout, kitchenPlan: plan } = setup(w, d, shape, true, h);
      const placements = boxes(plan.furniture);
      const name = [shape, w, d, h].join('/');
      assert.ok(plan.furniture.items.includes('kitchen_sink'), name);
      assert.ok(
        placements.every((p) => p.maxH <= h),
        name,
      );
      assert.deepEqual(checkPlacements(layout, layout.rooms[0].id, placements), [], name);
      const walls = buildFloorPlanModel(layout, h).pieces;
      const obstacles = placements.filter((p) => p.minH < 180).flatMap((p) => p.parts);
      const walk = createWalkSpace(layout.bounds, walls, obstacles, layout.rooms[0].polygon);
      assert.deepEqual(walk.unreachableRooms(layout.rooms), [], name);
      const door = layout.openings.find((o) => o.type === 'door');
      assert.ok(walk.clear(door.x, door.y - 30), name);
      assert.ok(walk.spawn(), name);
    }
  }
});
test('requested shapes use the matching number of walls and keep a generous aisle around the island', () => {
  for (const [i, shape] of Object.keys(kitchenShapes).entries()) {
    const { kitchenPlan: plan } = setup(500, 450, shape, true);
    assert.equal(plan.shape, shape);
    const { items, transforms } = plan.furniture;
    assert.equal(
      new Set(items.filter((k) => k !== 'kitchen_island').map((k) => transforms[k].rotationDeg)).size,
      i + 1,
    );
    const fixtures = boxes(plan.furniture);
    const island = fixtures.find((p) => p.label === 'kitchen_island').parts[0];
    for (const f of fixtures.filter((p) => p.label !== 'kitchen_island')) {
      const b = f.parts[0];
      assert.ok(
        Math.max(island.minX - b.maxX, b.minX - island.maxX, island.minY - b.maxY, b.minY - island.maxY) >=
          90,
      );
    }
  }
});
test('small kitchens downgrade rather than obstructing the doorway', () => {
  const { kitchenPlan: plan } = setup(200, 200, 'wrap', true);
  assert.notEqual(plan.shape, 'wrap');
  assert.ok(!plan.furniture.items.includes('kitchen_island'));
  assert.ok(plan.notes.some((n) => n.includes('中島')));
});
test('unverified, diagonal or missing boundaries require manual placement', () => {
  const { layout } = setup(430, 360);
  const id = layout.rooms[0].id;
  assert.equal(planKitchen({ ...layout, scale: { confidence: 'estimated' } }, id, 260).shape, null);
  assert.equal(planKitchen({ ...layout, walls: layout.walls.slice(1) }, id, 260).shape, null);
  layout.rooms[0].polygon.push({ x: 1, y: 2 });
  assert.equal(planKitchen(layout, id, 260).shape, null);
});

test('cabinet elevation survives report, Markdown and CSV export', async () => {
  const { buildSpaceSummaryReport, formatSpaceSummaryCsv, formatSpaceSummaryMarkdown } =
    await import('../services/spaceSummary.ts');
  const { layout, roomFurniture, heightCm } = setup(500, 450, 'wrap', true);
  const { transforms } = roomFurniture[layout.rooms[0].id];
  transforms.kitchen_upper.elevationCm = 153;
  const report = buildSpaceSummaryReport(layout, heightCm, roomFurniture);
  assert.equal(report.furnitureRows.find((r) => r.key === 'kitchen_upper').elevationCm, 153);
  assert.equal(report.furnitureRows.find((r) => r.key === 'kitchen_hood').elevationCm, 158);
  assert.match(formatSpaceSummaryCsv(report), /吊櫃.*"153"/);
  assert.match(formatSpaceSummaryMarkdown(report, '廚房'), /吊櫃.*\| 153 \|/);
});

test('orthogonal kitchens keep cabinets out of the recess and leave the entry accessible', () => {
  const polygon = [
    [0, 0],
    [350, 0],
    [350, 235],
    [160, 235],
    [160, 110],
    [0, 110],
  ].map(([x, y]) => ({ x, y }));
  const walls = polygon.map((p, i) => {
    const q = polygon[(i + 1) % polygon.length];
    return { id: 'w' + i, x1: p.x, y1: p.y, x2: q.x, y2: q.y, thicknessCm: 18 };
  });
  // Thicker wall joining the kitchen from outside at a T junction.
  walls.push({ id: 'junction', x1: 350, x2: 440, y1: 112, y2: 112, thicknessCm: 26 });
  const layout = {
    bounds: { minX: 0, minY: 0, maxX: 350, maxY: 235 },
    scale: { confidence: 'calibrated', cmPerPixel: 1 },
    walls,
    rooms: [{ id: 'k', polygon }],
    openings: [{ id: 'entry', hostWallId: 'w0', type: 'door', x: 120, y: 0, widthCm: 80, rotation: 0 }],
  };
  const plan = planKitchen(layout, 'k', 280, 'corner', true);
  const placements = boxes(plan.furniture);
  assert.ok(plan.furniture.items.includes('kitchen_sink'));
  assert.ok(plan.furniture.items.includes('kitchen_hob'));
  assert.ok(!plan.furniture.items.includes('kitchen_island'));
  assert.deepEqual(checkPlacements(layout, 'k', placements), []);
  const pieces = buildFloorPlanModel(layout, 280).pieces;
  const walk = createWalkSpace(
    layout.bounds,
    pieces,
    placements.flatMap((p) => p.parts),
    polygon,
  );
  assert.deepEqual(walk.unreachableRooms(layout.rooms), []);
});
