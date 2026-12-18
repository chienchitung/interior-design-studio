import { traceRooms } from './planRooms.ts';
import type { EmptySpaceLayout, EmptySpaceOpening, EmptySpaceWall } from '../types';

// All path distances are in cm. Cut along the wall path, including across bends.
function wallPath(wall: EmptySpaceWall) {
  const a = { x: wall.x1, y: wall.y1 };
  const b = { x: wall.x2, y: wall.y2 };
  const controls = wall.controlPoints ?? [];
  const points = controls.length !== 1 ? [a, ...controls, b] : Array.from({length: 25}, (_, i) => {
    const t = i / 24, s = 1 - t;
    return {
      x: s*s*a.x + 2*s*t*controls[0].x + t*t*b.x,
      y: s*s*a.y + 2*s*t*controls[0].y + t*t*b.y,
    };
  });
  let length = 0;
  const segments = points.slice(1).flatMap((p, i) => {
    const { x, y } = points[i];
    const dx = p.x - x, dy = p.y - y;
    const size = Math.hypot(dx, dy);
    if (size < 0.01) return [];
    const start = length;
    length += size;
    return [{ x, y, ux: dx / size, uy: dy / size, start, end: length }];
  });
  const cuts: { start: number; end: number; opening: EmptySpaceOpening }[] = [];
  return { wall, segments, length, cuts };
}

export function openingElevation(opening: EmptySpaceOpening, wallHeight = Infinity, openings: EmptySpaceOpening[] = []) {
  const isWindow = opening.type === 'window';
  const sill = isWindow ? Math.max(0, opening.sillHeightCm ?? 90) : 0;
  const measured = Number.isFinite(opening.heightCm) && opening.heightCm > 0;
  const paired = isWindow && opening.fixedPanelFor
    ? openings.find(o => o.id === opening.fixedPanelFor && o.type === 'door' && o.openingStyle === 'sliding')
    : undefined;
  const height = measured ? opening.heightCm : paired ? openingElevation(paired).height : isWindow ? 120 : 210;
  const head = Math.min(wallHeight, sill + height);
  return { sill, height, head, measured, clipped: head < sill + height };
}

export function buildFloorPlanModel(layout: Pick<EmptySpaceLayout, 'walls' | 'openings'>, height: number) {
  const paths = layout.walls.map(wallPath);
  const warnings = new Set<string>();
  // Prefer reviewed openings when two candidates overlap.
  const rank = (o: EmptySpaceOpening) => (o.reviewStatus === 'confirmed' ? 2 : 0) + (o.confidence ?? 0);
  for (const opening of [...layout.openings].sort((a,b) => rank(b) - rank(a))) {
    let best: { path: ReturnType<typeof wallPath>; at: number; score: number } | undefined;
    for (const path of paths) {
      if (opening.hostWallId && path.wall.id !== opening.hostWallId) continue;
      for (const seg of path.segments) {
        const dx = opening.x - seg.x, dy = opening.y - seg.y;
        const t = Math.min(seg.end - seg.start, Math.max(0, dx*seg.ux + dy*seg.uy));
        const distance = Math.hypot(dx - t*seg.ux, dy - t*seg.uy);
        if (distance > path.wall.thicknessCm / 2 + 25) continue;
        const score = distance + 40 * Math.abs(Math.sin(opening.rotation - Math.atan2(seg.uy, seg.ux)));
        if (!best || score < best.score) best = { path, at: seg.start + t, score };
      }
    }
    if (!best) { warnings.add(opening.id); continue; }
    const { path, at } = best;
    // Adjacent panels can differ by a rounding error after a scale change.
    const lo = Math.max(0, at - opening.widthCm / 2);
    const hi = Math.min(path.length, at + opening.widthCm / 2);
    const start = path.cuts.find(c => Math.abs(c.end - lo) < 1e-6)?.end ?? lo;
    const end = path.cuts.find(c => Math.abs(c.start - hi) < 1e-6)?.start ?? hi;
    if (end - start < 5 || path.cuts.some(c => start < c.end && end > c.start)) {
      warnings.add(opening.id);
      continue;
    }
    if (end - start < opening.widthCm - 0.1) warnings.add(opening.id);
    path.cuts.push({start, end, opening});
  }

  const pieces = paths.flatMap(({wall, segments, cuts}) => segments.flatMap(seg => {
    // A shared jamb is one edge. Duplicate edges create zero-length wall meshes.
    const inside = cuts.flatMap(c => [c.start, c.end]).filter(t => t > seg.start && t < seg.end);
    const edges = [seg.start, ...new Set(inside.sort((a,b) => a-b)), seg.end];
    return edges.slice(1).map((end, i) => {
      const start = edges[i], mid = (start + end) / 2;
      const cut = cuts.find(c => c.start <= mid && mid < c.end);
      const op = cut?.opening;
      const { sill, head } = op ? openingElevation(op, height, layout.openings) : { sill: 0, head: height };
      if (op && head - sill < 10) warnings.add(op.id);
      return {
        id: wall.id, thickness: wall.thicknessCm, length: end - start,
        x: seg.x + (mid - seg.start)*seg.ux, z: seg.y + (mid - seg.start)*seg.uy,
        angle: -Math.atan2(seg.uy, seg.ux), sill, head,
        opening: head - sill >= 10 ? op : undefined,
        left: start === cut?.start, right: end === cut?.end,
      };
    });
  }));
  return { pieces, warnings: [...warnings] };
}

type Footprint = { minX: number; maxX: number; minY: number; maxY: number };
type Placement = { label: string; parts: Footprint[]; minH?:number; maxH?:number; fitted?:boolean };

// Intersect a segment with the interior of a furniture footprint, including concave room edges.
export function crosses(box: Footprint, a: {x:number; y:number}, b: {x:number; y:number}, padding = 0) {
  let start = 0, end = 1;
  for (const [origin, delta, min, max] of [
    [a.x, b.x-a.x, box.minX-padding, box.maxX+padding],
    [a.y, b.y-a.y, box.minY-padding, box.maxY+padding],
  ]) {
    if (Math.abs(delta) < 1e-8) {
      if (origin <= min || origin >= max) return false;
    } else {
      const lo = (min-origin)/delta, hi = (max-origin)/delta;
      start = Math.max(start, Math.min(lo,hi));
      end = Math.min(end, Math.max(lo,hi));
    }
  }
  return end > start;
}

export function placementGeometry(layout:EmptySpaceLayout,roomId:string|null) {
  const polygon = roomId ? layout.rooms.find(room => room.id === roomId)?.polygon : traceRooms(layout.walls).outline;
  const walls = layout.walls.flatMap(wall => wallPath(wall).segments.map(s => ({
    a: { x: s.x, y: s.y },
    b: { x: s.x + s.ux*(s.end-s.start), y: s.y + s.uy*(s.end-s.start) },
    padding: wall.thicknessCm / 2,
  })));
  function outside(box: Footprint) {
    if (!polygon?.length) {
      const b = layout.bounds;
      return box.minX < b.minX || box.maxX > b.maxX || box.minY < b.minY || box.maxY > b.maxY;
    }
    const x = (box.minX + box.maxX)/2, y = (box.minY + box.maxY)/2;
    let inside = false;
    for (let i = 0; i < polygon.length; i++) {
      const a = polygon[i], b = polygon[(i+1)%polygon.length];
      if (crosses(box, a, b)) return true;
      if ((a.y > y) !== (b.y > y) && x < a.x + (y-a.y)*(b.x-a.x)/(b.y-a.y)) inside = !inside;
    }
    return !inside;
  }
  return {outside,walls};
}

// Pick the nearest viable starting position once in room-local coordinates.
// The user’s explicit offsets are added afterwards and are never clamped.
export function fitInitialPosition(layout:EmptySpaceLayout,roomId:string|null,x:number,y:number,halfX:number,halfY:number,occupied:Footprint[]=[], fromPlan=false) {
  const {outside,walls}=placementGeometry(layout,roomId);
  // Closely fitted units in a traced run can share a side. Keep the larger
  // editing margin and coarse search for a manually inserted duplicate.
  const gap = fromPlan ? 0.1 : 3;
  const step = fromPlan ? 0.5 : 5;
  const fits=(cx:number,cy:number)=>{
    const box={minX:cx-halfX,maxX:cx+halfX,minY:cy-halfY,maxY:cy+halfY};
    return !outside(box) && !occupied.some(b=>box.maxX+gap>b.minX && box.minX-gap<b.maxX &&
      box.maxY+gap>b.minY && box.minY-gap<b.maxY) && !walls.some(w=>crosses(box,w.a,w.b,w.padding+(fromPlan ? 0.2 : 2)));
  };
  if (fits(x,y)) return {x,y};
  for(let ring=1;ring<=(fromPlan || roomId && !occupied.length ? 30 : 60);ring++){
    for(let i=0;i<=ring;i++) for(const sign of [-1,1]) for(const other of [-1,1]) {
      for(const [dx,dy] of [[i*sign,ring*other],[ring*other,i*sign]]) {
        const cx=x+dx*step,cy=y+dy*step;
        if (fits(cx,cy)) return {x:cx,y:cy};
      }
    }
  }
  return {x,y}; // the placement panel reports any remaining conflict
}

export function checkPlacements(layout: EmptySpaceLayout, roomId: string | null, items: Placement[]) {
  const {outside,walls}=placementGeometry(layout,roomId);
  const alerts: string[] = [];
  const clearance: string[] = [];
  items.forEach(({ label, parts, minH=0, maxH=Infinity, fitted }, index) => {
    if (parts.some(outside)) alerts.push(label + '超出配置範圍');
    if (parts.some(box => walls.some(w => crosses(box, w.a, w.b, w.padding)))) {
      alerts.push(label + '可能碰牆或擋住開口');
    } else if (!fitted && parts.some(box => walls.some(w => crosses(box, w.a, w.b, w.padding + 60)))) {
      clearance.push(label + '距牆可能不足 60 cm，請確認走道位置');
    }
    if (layout.openings.some(o => {
      const { sill, head } = openingElevation(o, Infinity, layout.openings);
      if (maxH <= sill || minH >= head) return false;
      if (fitted) {
        const x=Math.cos(o.rotation)*o.widthCm/2, y=Math.sin(o.rotation)*o.widthCm/2;
        const wall=layout.walls.find(w=>w.id===o.hostWallId);
        return parts.some(box=>crosses(box,{x:o.x-x,y:o.y-y},{x:o.x+x,y:o.y+y},
          (wall?.thicknessCm??16)/2+(o.type==='door'?35:3)));
      }
      return parts.some(box =>
      Math.hypot(Math.max(0, box.minX-o.x, o.x-box.maxX), Math.max(0, box.minY-o.y, o.y-box.maxY))
      < (o.type === 'door' ? o.widthCm : o.widthCm/2 + 30));})) alerts.push(label + '靠近門窗，請確認通行空間');
    for (const other of items.slice(index+1)) {
      if (maxH <= (other.minH??0) || minH >= (other.maxH??Infinity)) continue;
      if (parts.some(a => other.parts.some(b => a.minX < b.maxX && a.maxX > b.minX &&
        a.minY < b.maxY && a.maxY > b.minY))) alerts.push(`${/\d$/.test(label) ? `${label} ` : label}與${other.label}平面範圍重疊`);
    }
  });
  return [...alerts, ...clearance].slice(0, 6);
}

// widthCm is the wall cut, not the clear passage. Share the same thin lining
// between the drawing, render, GLB and walkthrough (including multi-piece cuts).
export function doorProfile(piece: ReturnType<typeof buildFloorPlanModel>['pieces'][number]) {
  const jamb =
    piece.opening?.type !== 'door' || piece.opening.openingStyle === 'open'
      ? 0
      : Math.min(1.5, piece.length / 2);
  const sides = jamb ? [piece.left ? -1 : 0, piece.right ? 1 : 0].filter(Boolean) : [];
  return { jamb, sides, clearWidth: piece.length - jamb * sides.length, clearHeight: piece.head - jamb };
}

export function doorClearance(layout: EmptySpaceLayout, opening: EmptySpaceOpening, wallHeight = 260) {
  const { pieces, warnings } = buildFloorPlanModel(layout, wallHeight);
  if (warnings.includes(opening.id)) return null;
  const profiles = pieces.filter(p => p.opening?.id === opening.id).map(doorProfile);
  if (!profiles.length) return null;
  return {
    width: profiles.reduce((width, p) => width + p.clearWidth, 0),
    height: Math.min(...profiles.map(p => p.clearHeight)),
  };
}

export function clearDoorWidth(layout: EmptySpaceLayout, opening: EmptySpaceOpening) {
  return doorClearance(layout, opening)?.width ?? null;
}
