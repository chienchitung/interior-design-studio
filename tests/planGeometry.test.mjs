import test from 'node:test';
import assert from 'node:assert/strict';
import { jambWidths, scaleFromJambs, scaleFromGaps } from '../services/doorScale.ts';
import { roomFeatures, predictRoom, roomProbabilities } from '../services/planLearning.ts';
import { roomRole } from '../services/autoLayout.ts';
import { recoverRoomCandidates, traceRooms } from '../services/planRooms.ts';
import { createSampleApartmentData } from '../services/sampleFloorPlan.ts';

function scan(widths, { vertical = false, factor = 1, depth = 8, edge = false } = {}) {
  const width = 800 * factor,
    height = 600 * factor;
  const mask = new Uint8Array(width * height);
  for (const [i, gap] of widths.entries()) {
    const row = edge ? 0 : 100 + i * 150;
    for (let y = row * factor; y < (row + depth) * factor; y++) {
      // A short jamb next to a much longer section disappears from a wall-only mask.
      for (let x = 90 * factor; x < (250 + gap + 8) * factor; x++) {
        if (x >= 250 * factor && x < (250 + gap) * factor) continue;
        mask[vertical ? x * width + y : y * width + x] = 1;
      }
    }
  }
  const bounds = { minX: 0, minY: 0, maxX: width - 1, maxY: height - 1 };
  return [mask, width, height, bounds];
}

test('measure repeated short-jamb gaps before horizontal or vertical wall filtering', () => {
  for (const vertical of [false, true])
    for (const factor of [1, 2]) {
      const input = scan([50, 54, 52], { vertical, factor });
      const spans = [50, 54, 52].map((w) => w * factor);
      assert.deepEqual(jambWidths(...input), spans);
      const evidence = spans.map((spanPx) => ({ type: 'door', pixel: { spanPx } }));
      assert.equal(scaleFromJambs(...input), scaleFromGaps(input[3], evidence));
      assert.ok(scaleFromJambs(...input) > 1 / factor);
    }
});

test('ignore isolated or inconsistent gaps, thin lines, border gaps and parallel channels', () => {
  for (const input of [
    scan([50]),
    scan([50, 100]),
    scan([50, 50], { depth: 1 }),
    scan([50, 50], { edge: true }),
    scan([50, 50], { depth: 80 }),
  ]) {
    assert.equal(scaleFromJambs(...input), undefined);
  }
});

test('room feature order and units match training including an L-shaped polygon', () => {
  const layout = { bounds: { minX: 0, maxX: 1000, minY: 0, maxY: 800 }, walls: [] };
  const polygon = [
    [100, 200],
    [500, 200],
    [500, 300],
    [300, 300],
    [300, 400],
    [100, 400],
  ].map(([x, y]) => ({ x, y }));
  assert.deepEqual(roomFeatures(layout, { polygon }), [6, 0.5, 0.06, 0.75, 0.1, 0.4, 0.8]);
  assert.equal(predictRoom(layout, { polygon: [] }), undefined);
  assert.equal(roomProbabilities([1, 2, 3, 4, 5, 6, NaN]), undefined);
});

test('trace wall faces without modifying geometry or overriding explicit room roles', () => {
  const { layout } = createSampleApartmentData();
  const original = structuredClone(layout);
  const [living, bedroom, bath] = layout.rooms;
  assert.equal(roomFeatures(layout, living)[4], 9 / 840);
  assert.deepEqual(
    [living, bedroom, bath].map((r) => predictRoom(layout, r)),
    ['living', 'bedroom', 'bathroom'],
  );
  assert.equal(roomRole(layout, { ...bedroom, type: 'Home Office' }), 'office');
  assert.equal(roomRole(layout, { ...bedroom, type: 'unknown', name: '陽台' }), 'skip');
  assert.deepEqual(layout, original);
});

test('projection counts clear space up to the wall face and never fills a physical gap', () => {
  const walls = [
    [0, 0, 400, 0],
    [0, 0, 0, 300],
    [400, 0, 400, 300],
    [0, 300, 272, 300],
  ].map(([x1, y1, x2, y2], i) => ({ id: String(i), x1, y1, x2, y2, thicknessCm: 16 }));
  assert.equal(recoverRoomCandidates(walls).length, 1);
  assert.equal(traceRooms(walls).rooms.length, 0);
  walls[3].x2--;
  assert.equal(recoverRoomCandidates(walls).length, 0);
});
