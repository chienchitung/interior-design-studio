import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeDragRotationDeg,
  computeRotatedHalfExtents,
  normalizeAngleDeg,
} from '../services/rotationGizmo.ts';

test('normalizeAngleDeg wraps negative and overflow angles into [0, 360)', () => {
  assert.equal(normalizeAngleDeg(0), 0);
  assert.equal(normalizeAngleDeg(360), 0);
  assert.equal(normalizeAngleDeg(-45), 315);
  assert.equal(normalizeAngleDeg(405), 45);
  assert.equal(normalizeAngleDeg(-0.2), 0);
});

test('computeDragRotationDeg computes smooth 360-degree rotation with optional 45-degree snapping', () => {
  // Dragging from +Z (0, 1) to +X (1, 0) rotates +90° around +Y
  const rot90 = computeDragRotationDeg({
    centerX: 0,
    centerZ: 0,
    startPointerX: 0,
    startPointerZ: 1,
    currentPointerX: 1,
    currentPointerZ: 0,
    startRotationDeg: 0,
    snapEnabled: true,
  });
  assert.equal(rot90.rotationDeg, 90);
  assert.equal(rot90.snapped, true);

  // Near 45° (43°) snaps cleanly to 45° when snapEnabled is true
  const rad43 = (43 * Math.PI) / 180;
  const snapped45 = computeDragRotationDeg({
    centerX: 2,
    centerZ: 3,
    startPointerX: 2,
    startPointerZ: 4,
    currentPointerX: 2 + Math.sin(rad43),
    currentPointerZ: 3 + Math.cos(rad43),
    startRotationDeg: 0,
    snapEnabled: true,
  });
  assert.equal(snapped45.rotationDeg, 45);
  assert.equal(snapped45.snapped, true);

  // Disabling snap (holding Shift) preserves exact 43°
  const free43 = computeDragRotationDeg({
    centerX: 2,
    centerZ: 3,
    startPointerX: 2,
    startPointerZ: 4,
    currentPointerX: 2 + Math.sin(rad43),
    currentPointerZ: 3 + Math.cos(rad43),
    startRotationDeg: 0,
    snapEnabled: false,
  });
  assert.equal(free43.rotationDeg, 43);
  assert.equal(free43.snapped, false);

  // Mid-range arbitrary angle (e.g. 122°) rotates freely without snapping
  const rad122 = (122 * Math.PI) / 180;
  const free122 = computeDragRotationDeg({
    centerX: 0,
    centerZ: 0,
    startPointerX: 0,
    startPointerZ: 1,
    currentPointerX: Math.sin(rad122),
    currentPointerZ: Math.cos(rad122),
    startRotationDeg: 0,
    snapEnabled: true,
  });
  assert.equal(free122.rotationDeg, 122);
  assert.equal(free122.snapped, false);
});

test('computeRotatedHalfExtents accurately projects arbitrary angles onto X/Z axes', () => {
  const zero = computeRotatedHalfExtents(200, 100, 0);
  assert.ok(Math.abs(zero.halfX - 100) < 1e-6);
  assert.ok(Math.abs(zero.halfZ - 50) < 1e-6);

  const ninety = computeRotatedHalfExtents(200, 100, 90);
  assert.ok(Math.abs(ninety.halfX - 50) < 1e-6);
  assert.ok(Math.abs(ninety.halfZ - 100) < 1e-6);

  const fortyFive = computeRotatedHalfExtents(200, 100, 45);
  const expected = ((200 + 100) * Math.SQRT1_2) / 2;
  assert.ok(Math.abs(fortyFive.halfX - expected) < 1e-6);
  assert.ok(Math.abs(fortyFive.halfZ - expected) < 1e-6);
});
