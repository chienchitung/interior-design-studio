import type { EmptySpaceWall, Point2D } from '../types';

export interface FootprintRect {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

export interface ClearanceSegment {
  direction: 'left' | 'right' | 'top' | 'bottom';
  from: Point2D;
  to: Point2D;
  distanceCm: number;
  status: 'snapped' | 'tight' | 'comfortable';
}

export interface SnapAndClearanceResult {
  xCm: number;
  zCm: number;
  snappedX: boolean;
  snappedZ: boolean;
  clearances: ClearanceSegment[];
}

const AIR_GAP_CM = 2;

/**
 * Snaps a dragged furniture box cleanly against nearby axis-aligned structural walls
 * and measures live nearest clearances in all 4 directions (walls + other furniture)
 * so homeowners can check ergonomic walkway widths (≥ 60 cm) while dragging in top view.
 */
export function computeWallSnapAndClearances(
  centerCm: { x: number; z: number },
  halfSizeCm: { halfX: number; halfZ: number },
  walls: EmptySpaceWall[],
  otherBoxes: FootprintRect[] = [],
  options: { snapEnabled?: boolean; snapThresholdCm?: number; gridStepCm?: number } = {},
): SnapAndClearanceResult {
  const snapEnabled = options.snapEnabled ?? true;
  const snapThreshold = options.snapThresholdCm ?? 18;
  const gridStep = options.gridStepCm ?? 5;

  let x = centerCm.x;
  let z = centerCm.z;
  let snappedX = false;
  let snappedZ = false;

  // Extract straight orthogonal wall segments with face bounds
  const verticalWalls: Array<{ x: number; halfT: number; minZ: number; maxZ: number }> = [];
  const horizontalWalls: Array<{ z: number; halfT: number; minX: number; maxX: number }> = [];

  for (const w of walls) {
    if (w.controlPoints?.length) continue;
    const dx = Math.abs(w.x2 - w.x1);
    const dy = Math.abs(w.y2 - w.y1);
    const halfT = (w.thicknessCm || 14) / 2;
    if (dx <= 2 && dy > 10) {
      verticalWalls.push({
        x: (w.x1 + w.x2) / 2,
        halfT,
        minZ: Math.min(w.y1, w.y2) - halfT,
        maxZ: Math.max(w.y1, w.y2) + halfT,
      });
    } else if (dy <= 2 && dx > 10) {
      horizontalWalls.push({
        z: (w.y1 + w.y2) / 2,
        halfT,
        minX: Math.min(w.x1, w.x2) - halfT,
        maxX: Math.max(w.x1, w.x2) + halfT,
      });
    }
  }

  // 1. Magnetic wall snap on X axis (left/right faces against vertical walls)
  if (snapEnabled) {
    let bestDx = Infinity;
    let bestX = x;
    for (const vw of verticalWalls) {
      if (z + halfSizeCm.halfZ < vw.minZ || z - halfSizeCm.halfZ > vw.maxZ) continue;
      // Furniture left edge -> wall right face
      const targetRightSide = vw.x + vw.halfT + AIR_GAP_CM + halfSizeCm.halfX;
      const distRight = Math.abs(x - targetRightSide);
      if (distRight <= snapThreshold && distRight < bestDx) {
        bestDx = distRight;
        bestX = targetRightSide;
      }
      // Furniture right edge -> wall left face
      const targetLeftSide = vw.x - vw.halfT - AIR_GAP_CM - halfSizeCm.halfX;
      const distLeft = Math.abs(x - targetLeftSide);
      if (distLeft <= snapThreshold && distLeft < bestDx) {
        bestDx = distLeft;
        bestX = targetLeftSide;
      }
    }
    if (bestDx <= snapThreshold) {
      x = Math.round(bestX);
      snappedX = true;
    } else if (gridStep > 0) {
      x = Math.round(x / gridStep) * gridStep;
    }

    // 2. Magnetic wall snap on Z axis (top/bottom faces against horizontal walls)
    let bestDz = Infinity;
    let bestZ = z;
    for (const hw of horizontalWalls) {
      if (x + halfSizeCm.halfX < hw.minX || x - halfSizeCm.halfX > hw.maxX) continue;
      // Furniture top edge (-Z) -> wall bottom face (+Z)
      const targetBelow = hw.z + hw.halfT + AIR_GAP_CM + halfSizeCm.halfZ;
      const distBelow = Math.abs(z - targetBelow);
      if (distBelow <= snapThreshold && distBelow < bestDz) {
        bestDz = distBelow;
        bestZ = targetBelow;
      }
      // Furniture bottom edge (+Z) -> wall top face (-Z)
      const targetAbove = hw.z - hw.halfT - AIR_GAP_CM - halfSizeCm.halfZ;
      const distAbove = Math.abs(z - targetAbove);
      if (distAbove <= snapThreshold && distAbove < bestDz) {
        bestDz = distAbove;
        bestZ = targetAbove;
      }
    }
    if (bestDz <= snapThreshold) {
      z = Math.round(bestZ);
      snappedZ = true;
    } else if (gridStep > 0) {
      z = Math.round(z / gridStep) * gridStep;
    }
  } else if (gridStep > 0) {
    x = Math.round(x / gridStep) * gridStep;
    z = Math.round(z / gridStep) * gridStep;
  }

  // 3. Measure live clearances in all 4 directions from the snapped box
  const leftEdge = x - halfSizeCm.halfX;
  const rightEdge = x + halfSizeCm.halfX;
  const topEdge = z - halfSizeCm.halfZ;
  const bottomEdge = z + halfSizeCm.halfZ;

  let nearestLeft = Infinity;
  let nearestRight = Infinity;
  let nearestTop = Infinity;
  let nearestBottom = Infinity;

  for (const vw of verticalWalls) {
    if (bottomEdge <= vw.minZ || topEdge >= vw.maxZ) continue;
    const faceRight = vw.x + vw.halfT;
    const faceLeft = vw.x - vw.halfT;
    if (faceRight <= leftEdge + 4) {
      nearestLeft = Math.min(nearestLeft, Math.max(0, leftEdge - faceRight));
    }
    if (faceLeft >= rightEdge - 4) {
      nearestRight = Math.min(nearestRight, Math.max(0, faceLeft - rightEdge));
    }
  }

  for (const hw of horizontalWalls) {
    if (rightEdge <= hw.minX || leftEdge >= hw.maxX) continue;
    const faceBottom = hw.z + hw.halfT;
    const faceTop = hw.z - hw.halfT;
    if (faceBottom <= topEdge + 4) {
      nearestTop = Math.min(nearestTop, Math.max(0, topEdge - faceBottom));
    }
    if (faceTop >= bottomEdge - 4) {
      nearestBottom = Math.min(nearestBottom, Math.max(0, faceTop - bottomEdge));
    }
  }

  for (const box of otherBoxes) {
    // Horizontal overlap check for top/bottom clearances
    if (rightEdge > box.minX + 2 && leftEdge < box.maxX - 2) {
      if (box.maxY <= topEdge + 4) {
        nearestTop = Math.min(nearestTop, Math.max(0, topEdge - box.maxY));
      }
      if (box.minY >= bottomEdge - 4) {
        nearestBottom = Math.min(nearestBottom, Math.max(0, box.minY - bottomEdge));
      }
    }
    // Vertical overlap check for left/right clearances
    if (bottomEdge > box.minY + 2 && topEdge < box.maxY - 2) {
      if (box.maxX <= leftEdge + 4) {
        nearestLeft = Math.min(nearestLeft, Math.max(0, leftEdge - box.maxX));
      }
      if (box.minX >= rightEdge - 4) {
        nearestRight = Math.min(nearestRight, Math.max(0, box.minX - rightEdge));
      }
    }
  }

  const classify = (dist: number): ClearanceSegment['status'] =>
    dist <= AIR_GAP_CM + 2 ? 'snapped' : dist < 60 ? 'tight' : 'comfortable';

  const clearances: ClearanceSegment[] = [];
  const MAX_DISPLAY_CM = 320;

  if (nearestLeft < MAX_DISPLAY_CM) {
    clearances.push({
      direction: 'left',
      from: { x: leftEdge, y: z },
      to: { x: leftEdge - nearestLeft, y: z },
      distanceCm: Math.round(nearestLeft),
      status: classify(nearestLeft),
    });
  }
  if (nearestRight < MAX_DISPLAY_CM) {
    clearances.push({
      direction: 'right',
      from: { x: rightEdge, y: z },
      to: { x: rightEdge + nearestRight, y: z },
      distanceCm: Math.round(nearestRight),
      status: classify(nearestRight),
    });
  }
  if (nearestTop < MAX_DISPLAY_CM) {
    clearances.push({
      direction: 'top',
      from: { x, y: topEdge },
      to: { x, y: topEdge - nearestTop },
      distanceCm: Math.round(nearestTop),
      status: classify(nearestTop),
    });
  }
  if (nearestBottom < MAX_DISPLAY_CM) {
    clearances.push({
      direction: 'bottom',
      from: { x, y: bottomEdge },
      to: { x, y: bottomEdge + nearestBottom },
      distanceCm: Math.round(nearestBottom),
      status: classify(nearestBottom),
    });
  }

  return { xCm: x, zCm: z, snappedX, snappedZ, clearances };
}
