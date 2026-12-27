import type { EmptySpaceRoom } from '../types';
import { insidePolygon } from './planRooms.ts';

export interface RoomBoundsCm {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  centerX: number;
  centerY: number;
  widthCm: number;
  depthCm: number;
}

export interface WallPieceGeometry {
  x: number;
  z: number;
  length: number;
  angle: number;
  thickness: number;
}

export function getRoomBoundsCm(room: Pick<EmptySpaceRoom, 'polygon'>): RoomBoundsCm | null {
  if (!room.polygon || room.polygon.length < 3) return null;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const pt of room.polygon) {
    if (pt.x < minX) minX = pt.x;
    if (pt.x > maxX) maxX = pt.x;
    if (pt.y < minY) minY = pt.y;
    if (pt.y > maxY) maxY = pt.y;
  }
  if (!Number.isFinite(minX) || maxX <= minX || maxY <= minY) return null;
  return {
    minX,
    maxX,
    minY,
    maxY,
    centerX: (minX + maxX) / 2,
    centerY: (minY + maxY) / 2,
    widthCm: maxX - minX,
    depthCm: maxY - minY,
  };
}

function pointToSegmentDist(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function pointToPolygonEdgeDist(px: number, py: number, polygon: Array<{ x: number; y: number }>): number {
  let best = Infinity;
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i];
    const b = polygon[(i + 1) % polygon.length];
    const d = pointToSegmentDist(px, py, a.x, a.y, b.x, b.y);
    if (d < best) best = d;
  }
  return best;
}

/**
 * Returns true when a wall/opening piece touches or borders the focused room polygon.
 * Samples multiple points along the wall piece so long shared perimeter walls spanning
 * two adjacent rooms are still kept (and then cleanly trimmed by clipping planes).
 */
export function wallPieceBordersRoom(
  piece: WallPieceGeometry,
  room: Pick<EmptySpaceRoom, 'polygon'>,
  toleranceCm?: number,
): boolean {
  if (!room.polygon || room.polygon.length < 3) return true;
  const tol = toleranceCm ?? Math.max(22, piece.thickness * 1.35);
  const half = piece.length / 2;
  // Matches Three.js section.rotation.y = piece.angle (local +X maps to (cos a, -sin a) in XZ)
  const ux = Math.cos(piece.angle);
  const uz = -Math.sin(piece.angle);
  const steps = Math.max(3, Math.min(17, Math.ceil(piece.length / 40) + 1));

  for (let i = 0; i < steps; i++) {
    const frac = steps === 1 ? 0 : (i / (steps - 1)) * 2 - 1;
    const sx = piece.x + ux * half * frac;
    const sz = piece.z + uz * half * frac;
    if (pointToPolygonEdgeDist(sx, sz, room.polygon) <= tol || insidePolygon(room.polygon, sx, sz)) {
      return true;
    }
  }
  return false;
}

/**
 * Checks whether a world XZ point (cm) belongs to the focused room (inside polygon or within margin of its walls).
 */
export function isPointInFocusedRoom(
  xCm: number,
  zCm: number,
  room: Pick<EmptySpaceRoom, 'polygon'>,
  marginCm = 14,
): boolean {
  if (!room.polygon || room.polygon.length < 3) return true;
  return insidePolygon(room.polygon, xCm, zCm) || pointToPolygonEdgeDist(xCm, zCm, room.polygon) <= marginCm;
}
