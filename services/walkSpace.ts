import { insidePolygon } from './planRooms.ts';
import type { EmptySpaceLayout, Point2D } from '../types';
import { type buildFloorPlanModel, doorProfile } from './floorPlanModel.ts';

type Bounds = EmptySpaceLayout['bounds'];
type Piece = ReturnType<typeof buildFloorPlanModel>['pieces'][number];
export type Pose = { x: number; z: number; yaw: number; pitch: number };

// Work in centimetres. Use an upright cylinder for the observer, not a camera ray.
export function createWalkSpace(bounds: Bounds, pieces: Piece[], furniture: Bounds[], outline: Point2D[] = []) {
  // 15 cm body radius (30 cm shoulder envelope) prevents wall/camera clipping while letting
  // users pass smoothly through 75–90 cm interior doorways without snagging on jambs.
  const radius = 15;
  const walls = pieces.flatMap(p => {
    const cos = Math.cos(p.angle), sin = Math.sin(p.angle);
    const { jamb, sides, clearHeight } = doorProfile(p);
    if (p.opening?.type !== 'door' || clearHeight < 180) return [{ ...p, cos, sin }];
    return sides.map(side => {
      const along = side * (p.length - jamb) / 2;
      return { ...p, cos, sin, length: jamb, thickness: p.thickness + 0.8,
        x: p.x + cos * along, z: p.z - sin * along };
    });
  });

  function clear(x: number, z: number, ignoreFurniture = false) {
    if (x < bounds.minX + radius || z < bounds.minY + radius ||
        x > bounds.maxX - radius || z > bounds.maxY - radius) return false;
    if (outline.length && !insidePolygon(outline, x, z)) return false;
    for (const wall of walls) {
      const dx = x - wall.x, dz = z - wall.z;
      const u = Math.max(0, Math.abs(dx * wall.cos - dz * wall.sin) - wall.length / 2);
      const v = Math.max(0, Math.abs(dx * wall.sin + dz * wall.cos) - wall.thickness / 2);
      if (u * u + v * v < radius * radius) return false;
    }
    if (!ignoreFurniture) for (const b of furniture) {
      const dx = Math.max(0, b.minX - x, x - b.maxX);
      if (dx >= radius) continue;
      const dz = Math.max(0, b.minY - z, z - b.maxY);
      if (dx * dx + dz * dz < radius * radius) return false;
    }
    return true;
  }

  function segmentClear(ax: number, az: number, bx: number, bz: number) {
    const dist = Math.hypot(bx - ax, bz - az);
    const steps = Math.max(1, Math.ceil(dist / 8));
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      if (!clear(ax + (bx - ax) * t, az + (bz - az) * t)) return false;
    }
    return true;
  }

  // Finds the nearest walkable spot around (x, z), optionally constrained inside a room polygon.
  function nearestClear(x: number, z: number, maxRadiusCm = 140, roomPolygon?: Point2D[]): Point2D | null {
    const allowed = (px: number, pz: number) =>
      clear(px, pz) && (!roomPolygon?.length || insidePolygon(roomPolygon, px, pz));
    if (allowed(x, z)) return { x, y: z };
    for (let r = 8; r <= maxRadiusCm; r += 8) {
      const samples = Math.max(8, Math.round((2 * Math.PI * r) / 10));
      for (let i = 0; i < samples; i++) {
        const a = (i / samples) * Math.PI * 2;
        const px = x + Math.cos(a) * r;
        const pz = z + Math.sin(a) * r;
        if (allowed(px, pz)) return { x: px, y: pz };
      }
    }
    return null;
  }

  // Computes a doorway-aware walkable path using 8-connected grid BFS + line-of-sight smoothing.
  // Returns an array of waypoints ending at (toX, toZ), or null if no connected route exists.
  function findPath(fromX: number, fromZ: number, toX: number, toZ: number): Array<{ x: number; z: number }> | null {
    if (!clear(toX, toZ)) return null;
    if (segmentClear(fromX, fromZ, toX, toZ)) return [{ x: toX, z: toZ }];

    const step = 10;
    const cols = Math.max(1, Math.ceil((bounds.maxX - bounds.minX) / step) + 1);
    const rows = Math.max(1, Math.ceil((bounds.maxY - bounds.minY) / step) + 1);
    const count = cols * rows;
    if (count <= 0 || count > 25000) return null;

    const toCol = (x: number) => Math.max(0, Math.min(cols - 1, Math.round((x - bounds.minX) / step)));
    const toRow = (z: number) => Math.max(0, Math.min(rows - 1, Math.round((z - bounds.minY) / step)));
    const xAt = (col: number) => bounds.minX + col * step;
    const zAt = (row: number) => bounds.minY + row * step;

    const findSeedCell = (px: number, pz: number): number => {
      const c0 = toCol(px);
      const r0 = toRow(pz);
      if (clear(xAt(c0), zAt(r0))) return r0 * cols + c0;
      for (let rad = 1; rad <= 3; rad++) {
        for (let dr = -rad; dr <= rad; dr++) {
          for (let dc = -rad; dc <= rad; dc++) {
            const c = c0 + dc, r = r0 + dr;
            if (c < 0 || c >= cols || r < 0 || r >= rows) continue;
            if (clear(xAt(c), zAt(r))) return r * cols + c;
          }
        }
      }
      return -1;
    };

    const startIdx = findSeedCell(fromX, fromZ);
    const goalIdx = findSeedCell(toX, toZ);
    if (startIdx < 0 || goalIdx < 0) return null;

    const parent = new Int32Array(count).fill(-1);
    const visited = new Uint8Array(count);
    const queue = new Int32Array(count);
    let head = 0, tail = 0;
    visited[startIdx] = 1;
    queue[tail++] = startIdx;

    const dirs: Array<[number, number]> = [
      [1, 0], [-1, 0], [0, 1], [0, -1],
      [1, 1], [1, -1], [-1, 1], [-1, -1],
    ];

    let found = startIdx === goalIdx;
    while (head < tail && !found) {
      const cur = queue[head++];
      const cc = cur % cols;
      const cr = Math.floor(cur / cols);
      for (const [dc, dr] of dirs) {
        const nc = cc + dc, nr = cr + dr;
        if (nc < 0 || nc >= cols || nr < 0 || nr >= rows) continue;
        const ni = nr * cols + nc;
        if (visited[ni]) continue;
        // Prevent squeezing diagonally across solid corners
        if (dc !== 0 && dr !== 0) {
          if (!clear(xAt(cc + dc), zAt(cr)) || !clear(xAt(cc), zAt(cr + dr))) continue;
        }
        if (!clear(xAt(nc), zAt(nr))) {
          visited[ni] = 1;
          continue;
        }
        visited[ni] = 1;
        parent[ni] = cur;
        if (ni === goalIdx) {
          found = true;
          break;
        }
        queue[tail++] = ni;
      }
    }

    if (!found) return null;

    const raw: Array<{ x: number; z: number }> = [];
    for (let cur = goalIdx; cur !== -1 && cur !== startIdx; cur = parent[cur]) {
      raw.push({ x: xAt(cur % cols), z: zAt(Math.floor(cur / cols)) });
    }
    raw.reverse();
    raw.push({ x: toX, z: toZ });

    // String-pull / line-of-sight waypoint simplification so gliding feels fluid, not zig-zaggy
    const smoothed: Array<{ x: number; z: number }> = [];
    let anchor = { x: fromX, z: fromZ };
    let idx = 0;
    while (idx < raw.length) {
      let furthest = idx;
      for (let j = raw.length - 1; j > idx; j--) {
        if (segmentClear(anchor.x, anchor.z, raw[j].x, raw[j].z)) {
          furthest = j;
          break;
        }
      }
      smoothed.push(raw[furthest]);
      anchor = raw[furthest];
      idx = furthest + 1;
    }
    return smoothed;
  }

  // Approximate routes with the same clearance and maximum step used by move().
  // Skip ambiguous outlines and oversized grids instead of claiming a route.
  function unreachableRooms(rooms: EmptySpaceLayout['rooms']) {
    const step = 8;
    const cols = Math.ceil((bounds.maxX - bounds.minX) / step);
    const rows = Math.ceil((bounds.maxY - bounds.minY) / step);
    const count = cols * rows;
    if (outline.length < 3 || !rooms.length || !(count > 0 && count <= 30000) ||
        count * (walls.length + furniture.length + outline.length + rooms.length) > 12000000) return null;
    const seen = new Uint8Array(count);
    const queue: number[] = [];
    const xAt = (i: number) => bounds.minX + (i % cols) * step;
    const zAt = (i: number) => bounds.minY + Math.floor(i / cols) * step;
    function visit(col: number, row: number) {
      if (col < 0 || col >= cols || row < 0 || row >= rows) return;
      const i = row * cols + col;
      if (seen[i]) return;
      seen[i] = 1;
      if (clear(xAt(i), zAt(i))) queue.push(i);
    }
    let hasEntry = false;
    for (const p of pieces) {
      if (p.opening?.type !== 'door' || doorProfile(p).clearHeight < 180) continue;
      const nx = Math.sin(p.angle), nz = Math.cos(p.angle);
      const positive = insidePolygon(outline, p.x + nx, p.z + nz);
      if (positive === insidePolygon(outline, p.x - nx, p.z - nz)) continue;
      hasEntry = true;
      const offset = (positive ? 1 : -1) * (radius + step / 2);
      const half = p.length / 2 - radius;
      for (let along = -Math.floor(half / step) * step; along <= half; along += step) {
        const x = p.x + offset * nx + along * nz;
        const z = p.z + offset * nz - along * nx;
        visit(Math.round((x - bounds.minX) / step), Math.round((z - bounds.minY) / step));
      }
    }
    if (!hasEntry) return null;
    const remaining = new Set(rooms.filter(room => room.polygon.length >= 3));
    for (const i of queue) {
      for (const room of remaining) {
        if (insidePolygon(room.polygon, xAt(i), zAt(i))) remaining.delete(room);
      }
      if (!remaining.size) break;
      const col = i % cols, row = Math.floor(i / cols);
      visit(col - 1, row);
      visit(col + 1, row);
      visit(col, row - 1);
      visit(col, row + 1);
    }
    return [...remaining];
  }

  function move(pose: Pose, dx: number, dz: number) {
    const dist = Math.hypot(dx, dz);
    if (dist < 1e-6) return;
    const steps = Math.ceil(dist / 8);
    const sx = dx / steps;
    const sz = dz / steps;
    for (let i = 0; i < steps; i++) {
      let movedX = false;
      let movedZ = false;
      if (Math.abs(sx) > 1e-6) {
        if (clear(pose.x + sx, pose.z)) {
          pose.x += sx;
          movedX = true;
        }
      }
      if (Math.abs(sz) > 1e-6) {
        if (clear(pose.x, pose.z + sz)) {
          pose.z += sz;
          movedZ = true;
        }
      }
      // Doorway jamb corner-assist: if walking almost straight into a doorway edge, gently steer
      // sideways toward the open door slot instead of snagging on the jamb.
      if (!movedX && Math.abs(sx) > 0.5 && Math.abs(sx) >= Math.abs(sz) * 0.5) {
        const nudge = Math.min(Math.abs(sx), 3.5);
        for (const look of [12, 22]) {
          const canPlus = clear(pose.x + sx, pose.z + look) && clear(pose.x, pose.z + nudge);
          const canMinus = clear(pose.x + sx, pose.z - look) && clear(pose.x, pose.z - nudge);
          if (canPlus !== canMinus) {
            pose.z += canPlus ? nudge : -nudge;
            if (clear(pose.x + sx * 0.5, pose.z)) pose.x += sx * 0.5;
            break;
          }
        }
      } else if (!movedZ && Math.abs(sz) > 0.5 && Math.abs(sz) >= Math.abs(sx) * 0.5) {
        const nudge = Math.min(Math.abs(sz), 3.5);
        for (const look of [12, 22]) {
          const canPlus = clear(pose.x + look, pose.z + sz) && clear(pose.x + nudge, pose.z);
          const canMinus = clear(pose.x - look, pose.z + sz) && clear(pose.x - nudge, pose.z);
          if (canPlus !== canMinus) {
            pose.x += canPlus ? nudge : -nudge;
            if (clear(pose.x, pose.z + sz * 0.5)) pose.z += sz * 0.5;
            break;
          }
        }
      }
    }
  }

  function inwardNormal(p: Piece) {
    if (p.opening?.type !== 'door' || doorProfile(p).clearHeight < 180) return null;
    const nx = Math.sin(p.angle), nz = Math.cos(p.angle);
    const positive = insidePolygon(outline, p.x + nx, p.z + nz);
    if (positive === insidePolygon(outline, p.x - nx, p.z - nz)) return null;
    return { dx: positive ? nx : -nx, dz: positive ? nz : -nz };
  }
  function spawn(
    preferredPolygon?: Point2D[],
    subjects: Point2D[] = [],
    opts?: { preferRoomOverEntry?: boolean },
  ): Pose | null {
    const width = bounds.maxX - bounds.minX, depth = bounds.maxY - bounds.minY;
    const inPreferred = (x: number, z: number) =>
      !preferredPolygon?.length || insidePolygon(preferredPolygon, x, z);

    const search = (restrictToPreferred: boolean): Pose | null => {
      let best: Pose | null = null;
      let score = -Infinity;
      // Start facing the largest furnishing visible from an open area.
      const targets = [...furniture]
        .filter((f) => !restrictToPreferred || inPreferred((f.minX + f.maxX) / 2, (f.minY + f.maxY) / 2))
        .sort((a, b) => (b.maxX - b.minX) * (b.maxY - b.minY) - (a.maxX - a.minX) * (a.maxY - a.minY))
        .slice(0, 6);
      for (const target of targets) {
        const cx = (target.minX + target.maxX) / 2, cz = (target.minY + target.maxY) / 2;
        for (const distance of [260, 210, 165, 125]) for (let k = 0; k < 16; k++) {
          const yaw = (k + 1) * Math.PI / 8;
          const x = cx + Math.sin(yaw) * distance, z = cz + Math.cos(yaw) * distance;
          if (restrictToPreferred && !inPreferred(x, z)) continue;
          if (!clear(x, z) || !clear(x + 22, z) || !clear(x - 22, z) || !clear(x, z + 22) || !clear(x, z - 22)) continue;
          let visible = true;
          for (let t = 0; t < distance; t += 15) {
            if (!clear(x - Math.sin(yaw) * t, z - Math.cos(yaw) * t, true)) { visible = false; break; }
          }
          if (visible && segmentClear(x,z,x-Math.sin(yaw)*Math.min(85, distance * 0.7),z-Math.cos(yaw)*Math.min(85, distance * 0.7)))
            return { x, z, yaw, pitch: -Math.atan2(82, distance) };
        }
      }
      // For focused rooms, sample the room's own bounding box so compact rooms (e.g. bathroom/study) always find a clear standing spot.
      const sampleBounds = restrictToPreferred && preferredPolygon?.length
        ? preferredPolygon.reduce(
            (acc, p) => ({
              minX: Math.min(acc.minX, p.x),
              maxX: Math.max(acc.maxX, p.x),
              minY: Math.min(acc.minY, p.y),
              maxY: Math.max(acc.maxY, p.y),
            }),
            { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity },
          )
        : bounds;
      const sw = sampleBounds.maxX - sampleBounds.minX;
      const sd = sampleBounds.maxY - sampleBounds.minY;
      // Prefer a long sightline and a position away from the perimeter.
      for (let i = 1; i < 10; i++) for (let j = 1; j < 10; j++) {
        const x = sampleBounds.minX + sw * i / 10, z = sampleBounds.minY + sd * j / 10;
        if (restrictToPreferred && !inPreferred(x, z)) continue;
        if (!clear(x, z)) continue;
        for (let k = 0; k < 8; k++) {
          const yaw = k * Math.PI / 4;
          let reach = 0;
          while (reach < 450 && clear(x - Math.sin(yaw) * reach, z - Math.cos(yaw) * reach)) reach += 24;
          const value = reach - Math.hypot(i - 5, j - 5) * 8;
          if (value > score) { best = { x, z, yaw, pitch: -0.14 }; score = value; }
        }
      }
      return best;
    };

    if (opts?.preferRoomOverEntry && preferredPolygon?.length) {
      const preferred = search(true);
      if (preferred) return preferred;
    }

    // Start inside the entry, including furnished homes. Require enough free
    // space ahead so the first view cannot be a close-up of a cabinet.
    if (outline.length >= 3) {
      for (const p of pieces) {
        const normal = inwardNormal(p);
        if (!normal || p.length < 2*radius) continue;
        const { dx, dz } = normal;
        const distance = radius + p.thickness/2 + 5;
        const x = p.x+dx*distance, z = p.z+dz*distance;
        if (clear(x,z) && segmentClear(x,z,x+dx*35,z+dz*35) &&
            (!furniture.length || segmentClear(x,z,x+dx*120,z+dz*120))) {
          // Keep the entry position, but frame a visible piece of furniture
          // when the view straight ahead would cut off the seating area.
          for (const target of subjects) {
            if (preferredPolygon?.length && !insidePolygon(preferredPolygon, target.x, target.y)) continue;
            const tx = target.x - x, tz = target.y - z;
            const distance = Math.hypot(tx, tz);
            if (distance < 155 || distance > 560 || (dx * tx + dz * tz) / distance < 0.72) continue;
            const ux = tx / distance, uz = tz / distance;
            if (!segmentClear(x, z, x + ux * 85, z + uz * 85)) continue;
            let visible = true;
            for (let t = 0; t < distance; t += 10) {
              if (!clear(x + ux * t, z + uz * t, true)) { visible = false; break; }
            }
            if (visible) return { x, z, yaw: Math.atan2(-tx, -tz), pitch: -Math.atan2(90, distance) };
          }
          return {x,z,yaw:Math.atan2(-dx,-dz),pitch:-0.15};
        }
      }
    }

    if (preferredPolygon?.length) {
      const preferred = search(true);
      if (preferred) return preferred;
    }
    return search(false);
  }

  return { clear, move, spawn, unreachableRooms, findPath, nearestClear };
}
