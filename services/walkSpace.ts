import { insidePolygon } from './planRooms.ts';
import type { EmptySpaceLayout, Point2D } from '../types';
import type { buildFloorPlanModel } from './floorPlanModel';

type Bounds = EmptySpaceLayout['bounds'];
type Piece = ReturnType<typeof buildFloorPlanModel>['pieces'][number];
export type Pose = { x: number; z: number; yaw: number; pitch: number };

// Work in centimetres. Use an upright cylinder for the observer, not a camera ray.
export function createWalkSpace(bounds: Bounds, pieces: Piece[], furniture: Bounds[], outline:Point2D[]=[]) {
  const radius = 19;
  const walls = pieces.filter(p => p.opening?.type !== 'door' || p.head < 180).map(p => ({
    ...p, cos: Math.cos(p.angle), sin: Math.sin(p.angle),
  }));
  function clear(x: number, z: number, ignoreFurniture = false) {
    if (x < bounds.minX + radius || z < bounds.minY + radius ||
        x > bounds.maxX - radius || z > bounds.maxY - radius) return false;
    if(outline.length && !insidePolygon(outline,x,z)) return false;
    for (const wall of walls) {
      const dx = x - wall.x, dz = z - wall.z;
      const u = Math.max(0, Math.abs(dx*wall.cos - dz*wall.sin) - wall.length/2);
      const v = Math.max(0, Math.abs(dx*wall.sin + dz*wall.cos) - wall.thickness/2);
      if (u*u + v*v < radius*radius) return false;
    }
    if (!ignoreFurniture) for (const b of furniture) {
      const dx = Math.max(0, b.minX-x, x-b.maxX);
      if (dx >= radius) continue;
      const dz = Math.max(0, b.minY-z, z-b.maxY);
      if (dx*dx + dz*dz < radius*radius) return false;
    }
    return true;
  }
  function inwardNormal(p: Piece) {
    if (p.opening?.type !== 'door' || p.head < 180) return null;
    const nx = Math.sin(p.angle), nz = Math.cos(p.angle);
    const positive = insidePolygon(outline, p.x + nx, p.z + nz);
    if (positive === insidePolygon(outline, p.x - nx, p.z - nz)) return null;
    return { dx: positive ? nx : -nx, dz: positive ? nz : -nz };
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
      const normal = inwardNormal(p);
      if (!normal) continue;
      hasEntry = true;
      const { dx: nx, dz: nz } = normal;
      const offset = radius + step / 2;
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
    const steps = Math.ceil(Math.hypot(dx,dz)/8);
    for (let i = 0; i < steps; i++) {
      if (clear(pose.x + dx/steps, pose.z)) pose.x += dx/steps;
      if (clear(pose.x, pose.z + dz/steps)) pose.z += dz/steps;
    }
  }
  function spawn(): Pose | null {
    const width = bounds.maxX - bounds.minX, depth = bounds.maxY - bounds.minY;
    let best: Pose | null = null;
    let score = -Infinity;
    // Empty scans have no furniture to frame. Start just inside an exterior door
    // looking into the room, in the same direction as the original walk.
    if (!furniture.length && outline.length >= 3) {
      for (const p of pieces) {
        const normal = inwardNormal(p);
        if (!normal || p.length < 2*radius) continue;
        const { dx, dz } = normal;
        const distance = radius + p.thickness/2 + 5;
        const x = p.x+dx*distance, z = p.z+dz*distance;
        if (clear(x,z) && clear(x+dx*35,z+dz*35)) {
          return {x,z,yaw:Math.atan2(-dx,-dz),pitch:-0.15};
        }
      }
    }
    // Start facing the largest furnishing visible from an open area.
    const targets = [...furniture].sort((a,b) =>
      (b.maxX-b.minX)*(b.maxY-b.minY) - (a.maxX-a.minX)*(a.maxY-a.minY)).slice(0,4);
    for (const target of targets) {
      const cx = (target.minX+target.maxX)/2, cz = (target.minY+target.maxY)/2;
      for (const distance of [285,235,175]) for (let k=0;k<16;k++) {
        const yaw = (k+1)*Math.PI/8;
        const x = cx + Math.sin(yaw)*distance, z = cz + Math.cos(yaw)*distance;
        if (!clear(x,z) || !clear(x+25,z) || !clear(x-25,z) || !clear(x,z+25) || !clear(x,z-25)) continue;
        let visible = true;
        for (let t=0;t<distance;t+=15) {
          if (!clear(x-Math.sin(yaw)*t,z-Math.cos(yaw)*t,true)) { visible=false; break; }
        }
        if (visible) return {x,z,yaw,pitch:-Math.atan2(88,distance)};
      }
    }
    // Prefer a long sightline and a position away from the perimeter.
    for (let i=1; i<10; i++) for (let j=1; j<10; j++) {
      const x = bounds.minX + width*i/10, z = bounds.minY + depth*j/10;
      if (!clear(x,z)) continue;
      for (let k=0; k<8; k++) {
        const yaw = k*Math.PI/4;
        let reach = 0;
        while (reach < 450 && clear(x - Math.sin(yaw)*reach, z - Math.cos(yaw)*reach)) reach += 24;
        const value = reach - Math.hypot(i-5,j-5)*8;
        if (value > score) { best = { x,z,yaw,pitch:-0.18 }; score = value; }
      }
    }
    return best;
  }
  return { clear, move, spawn, unreachableRooms };
}
