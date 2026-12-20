import type { EmptySpaceLayout, Point2D } from '../types';
import type { buildFloorPlanModel } from './floorPlanModel.ts';
import type { collectRuns } from './planLinework.ts';
import type { Suggestion, SymbolMatch } from './planRecognition.ts';
import { insidePolygon } from './planRooms.ts';

type Cell = { x0: number; x1: number; y0: number; y1: number; fill: number };
type Piece = ReturnType<typeof buildFloorPlanModel>['pieces'][number];
type Run = ReturnType<typeof collectRuns>[number];

// Flood the paper, not the ink. Even a symbol touching a heavy wall can have
// an independent closed interior. Limit memory to one label and one queue per pixel.
function enclosedCells(mask: Uint8Array, w: number, h: number, cpp: number) {
  const seen = mask.slice(),
    queue = new Uint32Array(mask.length);
  const cells: Cell[] = [];
  let end = 0;
  function visit(i: number) {
    if (seen[i]) return;
    seen[i] = 1;
    queue[end++] = i;
  }
  for (let start = 0; start < mask.length; start++) {
    if (seen[start]) continue;
    let x0 = w,
      y0 = h,
      x1 = 0,
      y1 = 0;
    end = 0;
    visit(start);
    for (let j = 0; j < end; j++) {
      const i = queue[j],
        x = i % w,
        y = Math.floor(i / w);
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
      if (x) visit(i - 1);
      if (x + 1 < w) visit(i + 1);
      if (y) visit(i - w);
      if (y + 1 < h) visit(i + w);
    }
    if (!x0 || !y0 || x1 === w - 1 || y1 === h - 1) continue;
    const a = x1 - x0 + 1,
      b = y1 - y0 + 1;
    if (Math.min(a, b) * cpp < 23 || Math.max(a, b) * cpp > 205) continue;
    cells.push({ x0, x1, y0, y1, fill: end / (a * b) });
    if (cells.length > 500) return [];
  }
  return cells;
}

// A small isolated ink component can be a hollow ring or a solid drain.
// Ignore strokes connected to the bowl, including taps and curved corners.
function hasDrain(cell: Cell, mask: Uint8Array, w: number, cpp: number) {
  const seen = new Set<number>();
  let drains = 0;
  for (let y = cell.y0; y <= cell.y1; y++)
    for (let x = cell.x0; x <= cell.x1; x++) {
      const index = y * w + x;
      if (!mask[index] || seen.has(index)) continue;
      const stack = [index];
      seen.add(index);
      let left = x,
        right = x,
        top = y,
        bottom = y;
      for (let i = 0; i < stack.length; i++) {
        const k = stack[i],
          u = k % w,
          v = Math.floor(k / w);
        left = Math.min(left, u);
        right = Math.max(right, u);
        top = Math.min(top, v);
        bottom = Math.max(bottom, v);
        for (let j = Math.max(cell.y0, v - 1); j <= Math.min(cell.y1, v + 1); j++)
          for (let l = Math.max(cell.x0, u - 1); l <= Math.min(cell.x1, u + 1); l++) {
            const next = j * w + l;
            if (mask[next] && !seen.has(next)) {
              stack.push(next);
              seen.add(next);
            }
          }
      }
      if (Math.min(left - cell.x0, cell.x1 - right, top - cell.y0, cell.y1 - bottom) < 2) continue;
      const a = right - left + 1,
        b = bottom - top + 1;
      if (
        Math.min(a, b) * cpp >= 2 &&
        Math.max(a, b) * cpp <= 9 &&
        Math.min(a, b) / Math.max(a, b) >= 0.7 &&
        stack.length >= Math.min(a, b) * 2
      )
        drains++;
    }
  return drains === 1;
}

const mid = (r: Run) => (r.start + r.end) / 2;
const tenth = (cm: number) => Math.round(cm * 10) / 10;

export function fixtureCandidates(
  layout: EmptySpaceLayout,
  mask: Uint8Array,
  runs: Run[],
  pieces: Piece[],
  groups: Suggestion[],
  toImage: (p: Point2D) => Point2D,
) {
  const { widthPx: w, heightPx: h } = layout.sourceImage,
    cpp = layout.scale.cmPerPixel;
  const result: Suggestion[] = [];
  if (
    layout.scale.confidence !== 'calibrated' ||
    !(cpp >= 0.25 && cpp <= 1.6) ||
    mask.length !== w * h ||
    !pieces.length ||
    pieces.length > 500 ||
    runs.length > 3500
  )
    return result;
  const cells = enclosedCells(mask, w, h, cpp);
  const origin = toImage({ x: 0, y: 0 });
  const solid = pieces.filter((p) => !p.opening).map((p) => ({ ...p, at: toImage({ x: p.x, y: p.z }) }));
  const px = (cm: number) => cm / cpp;
  let checks = 0;
  const lines = [false, true].map((vertical) =>
    runs.filter((r) => r.vertical === vertical && r.thickness * cpp <= 4),
  );
  for (const cell of cells) {
    if (cell.fill < 0.48) continue;
    const centerX = (cell.x0 + cell.x1) / 2,
      centerY = (cell.y0 + cell.y1) / 2;
    const contains = (polygon: Point2D[], x: number, y: number) =>
      insidePolygon(polygon, (x - origin.x) * cpp, (y - origin.y) * cpp);
    const room = layout.rooms.find((r) => contains(r.polygon, centerX, centerY));
    if (!room) continue;
    const context = groups.find((g) => g.id === room.id);
    const unassigned = !room.type || room.type === 'unknown';
    const kitchen =
      room.type === 'Kitchen' || (unassigned && context?.items.some((i) => i.key === 'kitchen_hob'));
    const bath =
      room.type === 'Bathroom' || (unassigned && context?.items.some((i) => i.key === 'bath_toilet'));
    const matches: SymbolMatch[] = [];
    for (const wall of solid) {
      const vertical = Math.abs(Math.cos(wall.angle)) < 0.001;
      if (!vertical && Math.abs(Math.sin(wall.angle)) > 0.001) continue;
      const u = vertical ? centerY : centerX;
      const v = vertical ? centerX : centerY;
      const axis = vertical ? wall.at.x : wall.at.y;
      const sign = Math.sign(v - axis);
      const rear = axis + sign * px(wall.thickness / 2);
      const across = vertical ? wall.at.y : wall.at.x;
      const span = (vertical ? cell.y1 - cell.y0 : cell.x1 - cell.x0) + 1;
      const depth = (vertical ? cell.x1 - cell.x0 : cell.y1 - cell.y0) + 1;
      const gap = ((v - rear) * sign - depth / 2) * cpp;
      if (gap < -3 || gap > 22 || (Math.abs(across - u) + span / 2) * cpp > wall.length / 2 + 1) continue;
      if (++checks > 1200) return result;
      const point = (a: number, b: number) => (vertical ? { x: b, y: a } : { x: a, y: b });
      const ink = (a: number, b: number) => {
        const x = Math.round(vertical ? b : a),
          y = Math.round(vertical ? a : b);
        return x >= 0 && x < w && y >= 0 && y < h && !!mask[y * w + x];
      };
      const front = v + sign * (depth / 2 + 0.5);
      const parallel = lines[Number(vertical)];
      const add = (
        key: SymbolMatch['key'],
        width: number,
        outer: number,
        profile?: SymbolMatch['profile'],
      ) => {
        if ((Math.abs(u - across) + width / 2) * cpp > wall.length / 2 + 2) return;
        for (const side of [-1, 1])
          for (const at of [rear + sign, outer - sign]) {
            const p = point(u + side * (width / 2 - 1), at);
            if (!contains(room.polygon, p.x, p.y)) return;
          }
        const footprint = { width: tenth(width * cpp), depth: tenth(Math.abs(outer - rear) * cpp) };
        matches.push({
          key,
          rotation: vertical ? (sign > 0 ? 90 : 270) : sign > 0 ? 0 : 180,
          center: point(u, (rear + outer) / 2),
          footprint,
          scale: 1,
          ...(profile ? { profile } : {}),
        });
      };
      const view = { u, sign, vertical, span, depth, gap, rear, front, ink, cell, cpp, parallel, add };
      if (!bath && !kitchen) detectDesk(view, cells);
      if (kitchen && !bath) detectFridge(view, runs);
      if (kitchen || bath) detectBasin(view, cells, mask, w, !!bath);
    }
    if (matches.length !== 1) continue;
    const item = matches[0];
    const group = result.find((g) => g.id === room.id);
    if (group) group.items.push(item);
    else
      result.push({
        id: room.id,
        items: [item],
        use: item.key === 'office_desk' ? 'office' : item.key === 'bath_vanity' ? 'bath' : 'kitchen',
      });
  }
  return result;
}

// Wall-local coordinates in pixels. u runs along the wall, while sign points
// from its inner face (rear) towards the centre of the room.
type View = {
  u: number;
  sign: number;
  vertical: boolean;
  span: number;
  depth: number;
  gap: number;
  rear: number;
  front: number;
  cell: Cell;
  cpp: number;
  parallel: Run[];
  ink: (along: number, cross: number) => boolean;
  add: (key: SymbolMatch['key'], width: number, outer: number, profile?: SymbolMatch['profile']) => void;
};

function detectDesk(view: View, cells: Cell[]) {
  const { u, sign, vertical, span, depth, gap, rear, front, ink, cell, cpp, parallel, add } = view;
  const px = (cm: number) => cm / cpp;
  if (
    gap <= 4 &&
    span * cpp >= 75 &&
    span * cpp <= 200 &&
    depth * cpp >= 38 &&
    depth * cpp <= 85 &&
    cell.fill <= 0.95
  ) {
    // A display stroke at the rear and a populated keyboard area at the front.
    const screen = parallel.some((r) => {
      const d = (r.at - rear) * sign * cpp;
      return (
        d >= 4 &&
        d <= depth * cpp * 0.47 &&
        Math.abs(mid(r) - u) * cpp <= 15 &&
        (r.end - r.start) * cpp >= 26 &&
        (r.end - r.start) * cpp <= 65
      );
    });
    if (!screen) return;
    let hits = 0,
      total = 0;
    for (let a = -px(20); a <= px(20); a++)
      for (let b = px(4); b < depth * 0.44; b++) {
        hits += Number(ink(u + a, front - sign * b));
        total++;
      }
    if (hits < 0.1 * total) return;
    const chair = cells.filter((c) => {
      const width = (vertical ? c.y1 - c.y0 : c.x1 - c.x0) + 1;
      const length = (vertical ? c.x1 - c.x0 : c.y1 - c.y0) + 1;
      const center = vertical ? (c.y1 + c.y0) / 2 : (c.x1 + c.x0) / 2;
      const near = vertical ? (sign > 0 ? c.x0 : c.x1) : sign > 0 ? c.y0 : c.y1;
      const distance = (near - front) * sign * cpp;
      return (
        c.fill > 0.78 &&
        width * cpp >= 30 &&
        width * cpp <= 58 &&
        length * cpp >= 30 &&
        length * cpp <= 57 &&
        Math.abs(center - u) * cpp <= 17 &&
        distance >= 1 &&
        distance <= 18
      );
    });
    if (chair.length !== 1) return;
    const seat = chair[0];
    const back = vertical ? (sign > 0 ? seat.x1 : seat.x0) : sign > 0 ? seat.y1 : seat.y0;
    const rails = parallel.filter(
      (r) =>
        Math.abs(mid(r) - u) * cpp < 17 &&
        (r.end - r.start) * cpp >= 26 &&
        (r.end - r.start) * cpp <= 60 &&
        (r.at - back) * sign * cpp >= 3 &&
        (r.at - back) * sign * cpp <= 12,
    );
    if (!rails.length) return;
    const full = Math.max(...rails.map((r) => (r.at - rear) * sign));
    const seatWidth = (vertical ? seat.y1 - seat.y0 : seat.x1 - seat.x0) + 3;
    const seatCenter = vertical ? (seat.y1 + seat.y0) / 2 : (seat.x1 + seat.x0) / 2;
    const near = vertical ? (sign > 0 ? seat.x0 : seat.x1) : sign > 0 ? seat.y0 : seat.y1;
    if (Math.abs(seatCenter - u) + seatWidth / 2 > span / 2) return;
    add('office_desk', span + 2, rear + sign * full, {
      kind: 'desk',
      topDepthRatio: ((front - rear) * sign) / full,
      seatWidthRatio: seatWidth / (span + 2),
      seatDepthRatio: 1 - ((near - rear) * sign) / full,
      seatOffset: ((seatCenter - u) * sign * (vertical ? -1 : 1)) / (span + 2),
    });
  }
}

function detectFridge(view: View, runs: Run[]) {
  const { u, sign, vertical, span, depth, gap, front, ink, cell, cpp, parallel, add } = view;
  if (
    cell.fill > 0.84 &&
    gap <= 12 &&
    span * cpp >= 50 &&
    span * cpp <= 95 &&
    depth * cpp >= 40 &&
    depth * cpp <= 80
  ) {
    // Recessed label near the back and a separate full-width door lip.
    const lip = parallel.find(
      (r) =>
        (r.at - front) * sign * cpp >= 5 &&
        (r.at - front) * sign * cpp <= 13 &&
        Math.abs(mid(r) - u) * cpp <= 3 &&
        Math.abs(r.end - r.start - span) * cpp <= 10,
    );
    if (lip) {
      let label = 0,
        other = 0;
      for (let i = -span * 0.39; i <= span * 0.39; i++)
        for (let j = depth * 0.08; j <= depth * 0.92; j++) {
          if (!ink(u + i, front - sign * j)) continue;
          if (j > depth * 0.53 && Math.abs(i) * cpp < 16) label++;
          else other++;
        }
      const strip = runs.some(
        (r) =>
          r.vertical === vertical &&
          r.thickness * cpp >= 3 &&
          r.thickness * cpp <= 10 &&
          (lip.at - r.at) * sign * cpp >= 3 &&
          (lip.at - r.at) * sign * cpp <= 10 &&
          Math.abs(mid(r) - u) * cpp <= 3 &&
          Math.abs(r.end - r.start - span) * cpp <= 10,
      );
      if (strip && label * cpp * cpp >= 38 && other < label * 0.2)
        add('kitchen_fridge', lip.end - lip.start, lip.at);
    }
  }
}

function detectBasin(view: View, cells: Cell[], mask: Uint8Array, w: number, bath: boolean) {
  const { u, sign, vertical, span, depth, gap, rear, cell, cpp, parallel, add } = view;
  const px = (cm: number) => cm / cpp;
  if (
    cell.fill < 0.82 ||
    span * cpp < 32 ||
    span * cpp > 85 ||
    depth * cpp < 23 ||
    depth * cpp > 52 ||
    span < depth
  )
    return;
  // Look for the second rim around the bowl, plus an isolated drain in the
  // cavity. A double rectangle alone also describes a cupboard or appliance.
  const rim = cells.filter(
    (c) =>
      c.fill < 0.65 &&
      c.x0 < cell.x0 &&
      c.x1 > cell.x1 &&
      c.y0 < cell.y0 &&
      c.y1 > cell.y1 &&
      Math.max(cell.x0 - c.x0, c.x1 - cell.x1, cell.y0 - c.y0, c.y1 - cell.y1) * cpp <= 12,
  );
  if (rim.length !== 1) return;
  const box = rim[0];
  const width = (vertical ? box.y1 - box.y0 : box.x1 - box.x0) + 3;
  const far = vertical ? (sign > 0 ? box.x1 : box.x0) : sign > 0 ? box.y1 : box.y0;
  if (!hasDrain(cell, mask, w, cpp)) return;
  if (bath && gap <= 14 && Math.abs(far - rear) * cpp <= 65) add('bath_vanity', width, far + sign);
  else if (!bath) {
    const counter = parallel.find(
      (r) =>
        r.start <= u - width / 2 + px(3) &&
        r.end >= u + width / 2 - px(3) &&
        r.end - r.start > width * 1.35 &&
        (r.at - far) * sign * cpp >= 2 &&
        (r.at - far) * sign * cpp <= 20 &&
        (r.at - rear) * sign * cpp >= 46 &&
        (r.at - rear) * sign * cpp <= 80,
    );
    if (counter) add('kitchen_sink', width, counter.at);
  }
}
