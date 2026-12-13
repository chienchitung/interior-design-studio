import test from 'node:test';
import assert from 'node:assert/strict';
import { computeWallSnapAndClearances } from '../services/snapGuides.ts';

const roomWalls = [
  { id: 'w-left', x1: 0, y1: 0, x2: 0, y2: 400, thicknessCm: 16 },
  { id: 'w-right', x1: 500, y1: 0, x2: 500, y2: 400, thicknessCm: 16 },
  { id: 'w-top', x1: 0, y1: 0, x2: 500, y2: 0, thicknessCm: 16 },
  { id: 'w-bottom', x1: 0, y1: 400, x2: 500, y2: 400, thicknessCm: 16 },
];

test('magnetically snaps furniture flush to nearby wall faces with 2cm air gap', () => {
  // Wall left inner face is at x = +8cm. Furniture halfX = 60cm -> ideal snapped center is 8 + 2 + 60 = 70cm.
  // Dragging to x = 82cm (12cm from snapped center, within 18cm threshold) should snap cleanly to 70cm.
  const res = computeWallSnapAndClearances(
    { x: 82, z: 200 },
    { halfX: 60, halfZ: 30 },
    roomWalls,
    [],
    { snapEnabled: true, snapThresholdCm: 18 },
  );
  assert.equal(res.snappedX, true);
  assert.equal(res.xCm, 70);
  assert.equal(res.snappedZ, false);
  const left = res.clearances.find((c) => c.direction === 'left');
  assert.equal(left?.status, 'snapped');
  assert.equal(left?.distanceCm, 2);
});

test('computes ergonomic tight (<60cm) vs comfortable (>=60cm) clearances to walls and other furniture', () => {
  // Furniture centered at (200, 200), halfX=50 (edges 150..250), halfZ=40 (edges 160..240)
  // Another furniture item to the right spanning x: 295..360 (gap = 45cm -> tight)
  const res = computeWallSnapAndClearances(
    { x: 200, z: 200 },
    { halfX: 50, halfZ: 40 },
    roomWalls,
    [{ minX: 295, maxX: 360, minY: 150, maxY: 250 }],
    { snapEnabled: false },
  );
  const left = res.clearances.find((c) => c.direction === 'left');
  const right = res.clearances.find((c) => c.direction === 'right');
  const top = res.clearances.find((c) => c.direction === 'top');

  // Left wall inner face at x=8 -> 150 - 8 = 142 cm (comfortable)
  assert.equal(left?.distanceCm, 142);
  assert.equal(left?.status, 'comfortable');
  // Right obstacle at x=295 -> 295 - 250 = 45 cm (tight)
  assert.equal(right?.distanceCm, 45);
  assert.equal(right?.status, 'tight');
  // Top wall inner face at y=8 -> 160 - 8 = 152 cm (comfortable)
  assert.equal(top?.distanceCm, 152);
  assert.equal(top?.status, 'comfortable');
});

test('disabling snap falls back to 5cm grid without pulling toward walls', () => {
  const res = computeWallSnapAndClearances(
    { x: 82, z: 203 },
    { halfX: 60, halfZ: 30 },
    roomWalls,
    [],
    { snapEnabled: false, gridStepCm: 5 },
  );
  assert.equal(res.snappedX, false);
  assert.equal(res.xCm, 80);
  assert.equal(res.zCm, 205);
});
