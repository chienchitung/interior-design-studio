export interface DragRotationInput {
  centerX: number;
  centerZ: number;
  startPointerX: number;
  startPointerZ: number;
  currentPointerX: number;
  currentPointerZ: number;
  startRotationDeg: number;
  snapEnabled?: boolean;
  snapStepDeg?: number;
  snapThresholdDeg?: number;
}

export interface DragRotationResult {
  rotationDeg: number;
  snapped: boolean;
}

/**
 * Normalizes any angle in degrees into an integer in [0, 360).
 */
export function normalizeAngleDeg(deg: number): number {
  if (!Number.isFinite(deg)) return 0;
  const wrapped = ((Math.round(deg) % 360) + 360) % 360;
  return wrapped === 360 ? 0 : wrapped;
}

/**
 * Computes smooth 360° furniture Y-axis rotation from a horizontal floor-plane pointer drag
 * around the furniture's center. Gently magnet-snaps near clean architectural angles
 * (0°, 45°, 90°, ..., 315°) when snapEnabled is true, while allowing every degree 0..359.
 *
 * Note on Three.js Y-up coordinate system:
 * Rotating by +theta around +Y moves (0, 0, +1) -> (+sin(theta), 0, +cos(theta)),
 * so the azimuth angle of vector (dx, dz) around +Y is atan2(dx, dz).
 */
export function computeDragRotationDeg({
  centerX,
  centerZ,
  startPointerX,
  startPointerZ,
  currentPointerX,
  currentPointerZ,
  startRotationDeg,
  snapEnabled = true,
  snapStepDeg = 45,
  snapThresholdDeg = 3.5,
}: DragRotationInput): DragRotationResult {
  const startAngle = Math.atan2(startPointerX - centerX, startPointerZ - centerZ);
  const currentAngle = Math.atan2(currentPointerX - centerX, currentPointerZ - centerZ);
  const deltaDeg = ((currentAngle - startAngle) * 180) / Math.PI;
  const rawDeg = ((startRotationDeg + deltaDeg) % 360 + 360) % 360;

  if (snapEnabled && snapStepDeg > 0 && snapThresholdDeg > 0) {
    const nearest = Math.round(rawDeg / snapStepDeg) * snapStepDeg;
    if (Math.abs(rawDeg - nearest) <= snapThresholdDeg) {
      return {
        rotationDeg: normalizeAngleDeg(nearest),
        snapped: true,
      };
    }
  }

  return {
    rotationDeg: normalizeAngleDeg(rawDeg),
    snapped: false,
  };
}

/**
 * Computes axis-aligned bounding half-extents (in cm) of a width x depth footprint
 * rotated by any arbitrary 0..360 degree angle.
 */
export function computeRotatedHalfExtents(
  widthCm: number,
  depthCm: number,
  rotationDeg: number,
): { halfX: number; halfZ: number } {
  const rad = (rotationDeg * Math.PI) / 180;
  const c = Math.abs(Math.cos(rad));
  const s = Math.abs(Math.sin(rad));
  return {
    halfX: (widthCm * c + depthCm * s) / 2,
    halfZ: (widthCm * s + depthCm * c) / 2,
  };
}
