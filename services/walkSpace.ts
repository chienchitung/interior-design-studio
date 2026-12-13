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
    return ignoreFurniture || !furniture.some(b => Math.hypot(Math.max(0, b.minX-x, x-b.maxX),
      Math.max(0, b.minY-z, z-b.maxY)) < radius);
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
  return { clear, move, spawn };
}
