import type { EmptySpaceLayout, EmptySpaceRoom, Point2D } from '../types';
import {
  imagePoint,
  measureSymbolBox,
  modelPoint,
  symbols,
  validSymbolBox,
  type SymbolBox as Box,
  type SymbolKey,
} from './planRecognition.ts';
import { insidePolygon } from './planRooms.ts';
import { polygonAreaSqM } from './spaceSummary.ts';

type Candidate = { key: SymbolKey; box: Box; rotation: number };
type Pixels = Pick<ImageData, 'data' | 'width' | 'height'>;
const coordinate = (v: unknown) => typeof v === 'number' && v >= 0 && v <= 1000;
const rectangular = new Set([
  'bedroom_bed',
  'living_sofa',
  'wardrobe',
  'dining_set',
  'kitchen_fridge',
  'kitchen_hob',
  'kitchen_base',
  'bath_vanity',
]);

// Look for a thin outline or a colour transition along each side. Interior details
// and a single adjacent wall should never be enough to move a box.
export function fitSymbolBox(box: Box, pixels: Pixels): Box {
  const { width, height, data } = pixels;
  const units = [height, width, height, width].map((v) => v / 1000);
  const edges = box.map((v, i) => v * units[i]);
  const fitted = [...edges];
  let supported = 0;
  for (let i = 0; i < 4; i++) {
    const vertical = i % 2 === 1;
    const span = Math.abs(edges[i] - edges[(i + 2) % 4]);
    const start = edges[vertical ? 0 : 1],
      end = edges[vertical ? 2 : 3];
    const radius = Math.min(9, Math.floor(span * 0.09));
    if (radius < 2 || end - start < 12) continue;
    const stride = vertical ? 4 : width * 4;
    let best = 0.52;
    for (let pos = Math.ceil(edges[i] - radius); pos <= edges[i] + radius; pos++) {
      if (pos < 1 || pos >= (vertical ? width : height) - 1) continue;
      let strength = 0;
      for (let k = 0; k < 40; k++) {
        const at = Math.floor(start + (end - start) * (0.1 + (0.8 * (k + 0.5)) / 40));
        const p = 4 * (vertical ? at * width + pos : pos * width + at);
        let contrast = 0;
        for (let c = p; c < p + 3; c++)
          contrast += Math.abs(data[c] - data[c - stride]) + Math.abs(data[c] - data[c + stride]);
        strength += Math.min(1, contrast / 240);
      }
      const score = strength / 40 - (0.22 * Math.abs(pos + 0.5 - edges[i])) / radius;
      if (score > best) {
        best = score;
        fitted[i] = pos + 0.5;
      }
    }
    if (best > 0.52) supported++;
  }
  if (supported < 3) return box;
  return fitted.map((v, i) => (Math.abs(v - edges[i]) < 1 ? box[i] : v / units[i])) as Box;
}

// A pale bowl on a coloured floor often has a much looser AI box than
// rectangular furniture. Only trim when three margins show a clear background.
function fitBowl(box: Box, { width, height, data }: Pixels): Box {
  const [top, left, bottom, right] = box.map((v, i) => Math.round((v * (i % 2 ? width : height)) / 1000));
  const w = right - left,
    h = bottom - top;
  if (Math.min(w, h) < 16 || Math.max(w, h) > 180) return box;
  const light = (x: number, y: number) => {
    const i = ((y + top) * width + left + x) * 4;
    return Math.min(data[i], data[i + 1], data[i + 2]) > 230;
  };
  const cols = new Uint16Array(w),
    rows = new Uint16Array(h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if (light(x, y)) {
        cols[x]++;
        rows[y]++;
      }
  // Exclude continuous white bands (wall returns, risers and paper)
  // spanning the entire crop before measuring the isolated fixture.
  const bandsX = cols.map((v) => Number(v > h * 0.95)),
    bandsY = rows.map((v) => Number(v > w * 0.95));
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if ((bandsX[x] || bandsY[y]) && light(x, y)) {
        cols[x]--;
        rows[y]--;
      }
  const run = (a: Uint16Array, span: number) => {
    let i = 0,
      j = a.length - 1;
    while (i <= j && a[i] < span * 0.25) i++;
    while (j >= i && a[j] < span * 0.25) j--;
    return [i, a.length - 1 - j];
  };
  const [l, r] = run(cols, h),
    [t, b] = run(rows, w);
  if ([l, r, t, b].filter((n) => n >= 3).length < 3 || w - l - r < w * 0.5 || h - t - b < h * 0.5) return box;
  return [
    top + Math.max(0, t - 2),
    left + Math.max(0, l - 2),
    bottom - Math.max(0, b - 2),
    right - Math.max(0, r - 2),
  ].map((v, i) => (1000 * v) / (i % 2 ? width : height)) as Box;
}

function contains(room: EmptySpaceRoom, p: Point2D) {
  return insidePolygon(room.polygon, p.x, p.y);
}

// Orthogonal perimeter, no self-intersections or shared interiors. Snapping
// sub-pixel rounding differences permits adjacent rooms to share a boundary.
function readArea(layout: EmptySpaceLayout, raw: unknown, existing: EmptySpaceRoom[]) {
  if (layout.locked || !Array.isArray(raw) || raw.length < 4 || raw.length > 16) return;
  const { widthPx, heightPx, drawingBoundsPx: b } = layout.sourceImage;
  const polygon: Point2D[] = [];
  const snap = (axis: 'x' | 'y', v: number) => {
    for (const room of existing)
      for (const p of room.polygon) if (Math.abs(p[axis] - v) <= layout.scale.cmPerPixel) return p[axis];
    return v;
  };
  for (const pair of raw) {
    if (!Array.isArray(pair) || pair.length !== 2 || !pair.every(coordinate)) return;
    const x = (pair[1] * widthPx) / 1000,
      y = (pair[0] * heightPx) / 1000;
    if (x < b.minX - 2 || x > b.maxX + 2 || y < b.minY - 2 || y > b.maxY + 2) return;
    const p = modelPoint(layout, { x, y });
    polygon.push({ x: snap('x', p.x), y: snap('y', p.y) });
  }
  const n = polygon.length;
  for (let i = 0; i < n; i++) {
    const a = polygon[i],
      b = polygon[(i + 1) % n],
      c = polygon[(i + 2) % n];
    if ((a.x === b.x) === (a.y === b.y) || (a.x === b.x) === (b.x === c.x)) return;
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      const p = polygon[j],
        q = polygon[(j + 1) % n];
      if (
        (['x', 'y'] as const).every(
          (k) =>
            Math.max(Math.min(a[k], b[k]), Math.min(p[k], q[k])) <=
            Math.min(Math.max(a[k], b[k]), Math.max(p[k], q[k])),
        )
      )
        return;
    }
  }
  const areaSqM = polygonAreaSqM(polygon);
  if (areaSqM < 1 || !Number.isFinite(areaSqM)) return;
  // Partition the proposed polygon into rectangles. Check containment in
  // either direction and segments crossing their open interiors.
  const xs = [...new Set(polygon.map((p) => p.x))].sort((a, b) => a - b);
  const ys = [...new Set(polygon.map((p) => p.y))].sort((a, b) => a - b);
  for (let i = 1; i < xs.length; i++)
    for (let j = 1; j < ys.length; j++) {
      const x = (xs[i - 1] + xs[i]) / 2,
        y = (ys[j - 1] + ys[j]) / 2;
      if (!insidePolygon(polygon, x, y)) continue;
      for (const room of existing) {
        if (insidePolygon(room.polygon, x, y)) return;
        for (const [k, p] of room.polygon.entries()) {
          const q = room.polygon[(k + 1) % room.polygon.length];
          if (
            Math.max(p.x, q.x) > xs[i - 1] &&
            Math.min(p.x, q.x) < xs[i] &&
            Math.max(p.y, q.y) > ys[j - 1] &&
            Math.min(p.y, q.y) < ys[j]
          )
            return;
        }
      }
    }
  return { polygon, areaSqM };
}

function pointToSegmentDist(p: Point2D, a: Point2D, b: Point2D) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 <= 1e-9) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

function pointToPolygonDist(p: Point2D, polygon: Point2D[]) {
  if (!polygon.length) return Infinity;
  if (insidePolygon(polygon, p.x, p.y)) return 0;
  let best = Infinity;
  for (let i = 0; i < polygon.length; i++) {
    const d = pointToSegmentDist(p, polygon[i], polygon[(i + 1) % polygon.length]);
    if (d < best) best = d;
  }
  return best;
}

export interface NearestRoomSuggestion {
  roomId: string;
  roomName: string;
  distanceCm: number;
}

export function suggestNearestRoom(
  layout: EmptySpaceLayout,
  box: Box,
  rooms: EmptySpaceRoom[],
): NearestRoomSuggestion | null {
  if (!rooms.length) return null;
  const { widthPx, heightPx } = layout.sourceImage;
  const p = modelPoint(layout, {
    x: ((box[1] + box[3]) * widthPx) / 2000,
    y: ((box[0] + box[2]) * heightPx) / 2000,
  });
  let best: NearestRoomSuggestion | null = null;
  for (const room of rooms) {
    const dist = pointToPolygonDist(p, room.polygon);
    if (!best || dist < best.distanceCm) {
      best = { roomId: room.id, roomName: room.name, distanceCm: Math.round(dist) };
    }
  }
  return best;
}

function nearestPointOnSegment(p: Point2D, a: Point2D, b: Point2D): Point2D {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 <= 1e-9) return { x: a.x, y: a.y };
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return { x: a.x + t * dx, y: a.y + t * dy };
}

function snapBoxIntoRoom(layout: EmptySpaceLayout, item: Candidate, room: EmptySpaceRoom): Candidate {
  const { widthPx, heightPx } = layout.sourceImage;
  const [t, l, b, r] = item.box;
  const p = modelPoint(layout, {
    x: ((l + r) * widthPx) / 2000,
    y: ((t + b) * heightPx) / 2000,
  });
  let target: Point2D = p;
  if (!insidePolygon(room.polygon, p.x, p.y) && room.polygon.length >= 3) {
    const centroid = {
      x: room.polygon.reduce((s, pt) => s + pt.x, 0) / room.polygon.length,
      y: room.polygon.reduce((s, pt) => s + pt.y, 0) / room.polygon.length,
    };
    let bestPt = centroid;
    let bestDist = Infinity;
    for (let i = 0; i < room.polygon.length; i++) {
      const q = nearestPointOnSegment(p, room.polygon[i], room.polygon[(i + 1) % room.polygon.length]);
      const d = Math.hypot(p.x - q.x, p.y - q.y);
      if (d < bestDist) {
        bestDist = d;
        bestPt = q;
      }
    }
    const vx = centroid.x - bestPt.x;
    const vy = centroid.y - bestPt.y;
    const vLen = Math.hypot(vx, vy) || 1;
    const step = Math.min(25, vLen * 0.45);
    const nudged = { x: bestPt.x + (vx / vLen) * step, y: bestPt.y + (vy / vLen) * step };
    target = insidePolygon(room.polygon, nudged.x, nudged.y)
      ? nudged
      : insidePolygon(room.polygon, centroid.x, centroid.y)
        ? centroid
        : bestPt;
  }
  const imgPt = imagePoint(layout, target);
  const cyNorm = Math.max(5, Math.min(995, (imgPt.y * 1000) / heightPx));
  const cxNorm = Math.max(5, Math.min(995, (imgPt.x * 1000) / widthPx));
  let halfH = (b - t) / 2;
  let halfW = (r - l) / 2;
  const candidateBox: Box = [
    Math.max(0, Math.min(1000, cyNorm - halfH)),
    Math.max(0, Math.min(1000, cxNorm - halfW)),
    Math.max(0, Math.min(1000, cyNorm + halfH)),
    Math.max(0, Math.min(1000, cxNorm + halfW)),
  ];
  if (validSymbolBox(candidateBox) && measureSymbolBox(layout, item.key, candidateBox, item.rotation, true)) {
    return { ...item, box: candidateBox };
  }
  // Fallback to catalog nominal dimensions centered inside the target room
  const [, sw, sh] = symbols[item.key];
  const rot = [0, 90, 180, 270].includes(item.rotation) ? item.rotation : 0;
  const wCm = rot % 180 ? sh : sw;
  const hCm = rot % 180 ? sw : sh;
  halfW = Math.max(6, Math.min(480, ((wCm / layout.scale.cmPerPixel) * 500) / widthPx));
  halfH = Math.max(6, Math.min(480, ((hCm / layout.scale.cmPerPixel) * 500) / heightPx));
  const fallbackBox: Box = [
    Math.max(0, cyNorm - halfH),
    Math.max(0, cxNorm - halfW),
    Math.min(1000, cyNorm + halfH),
    Math.min(1000, cxNorm + halfW),
  ];
  return { ...item, box: fallbackBox };
}

export function preparePlanFusion(layout: EmptySpaceLayout, raw: unknown[], pixels?: Pixels) {
  const { widthPx, heightPx } = layout.sourceImage;
  const center = ([t, l, b, r]: Box) =>
    modelPoint(layout, { x: ((l + r) * widthPx) / 2000, y: ((t + b) * heightPx) / 2000 });
  const rooms = [...layout.rooms];
  let refined = 0;
  const unassigned: Candidate[] = [];
  const sizeWarnings: Candidate[] = [];
  const rows = raw.slice(0, 150).map((entry, index) => {
    const row = entry && typeof entry === 'object' ? (entry as Record<string, unknown>) : {};
    let room =
      Number.isInteger(row.room) && Number(row.room) >= 0 && Number(row.room) <= layout.rooms.length
        ? Number(row.room)
        : -1;
    const items: Candidate[] = [];
    if (room >= 0 && Array.isArray(row.items))
      for (const item of row.items.slice(0, 24)) {
        const box = item?.box;
        if (typeof item?.key !== 'string' || !Object.hasOwn(symbols, item.key) || !validSymbolBox(box))
          continue;
        items.push({ key: item.key, box, rotation: item.rotation });
      }
    if (room === 0 && items.length && rooms.length - layout.rooms.length < 20) {
      const area = readArea(layout, row.polygon, rooms);
      if (
        area &&
        items.some((item) => {
          const p = center(item.box);
          const [t, l, b, r] = item.box;
          const footprint = ((b - t) * (r - l) * widthPx * heightPx * layout.scale.cmPerPixel ** 2) / 1e10;
          return footprint < area.areaSqM * 0.85 && insidePolygon(area.polygon, p.x, p.y);
        })
      ) {
        let id = 'ai-area-' + index;
        while (rooms.some((r) => r.id === id)) id += '-';
        let number = rooms.length + 1;
        while (rooms.some((r) => r.name === '區域 ' + number)) number++;
        room = rooms.push({ ...area, id, name: '區域 ' + number, type: 'unknown', reviewStatus: 'pending' });
      }
    }
    return { ...row, room, items, use: row.use };
  });
  const assigned = rooms.map(() => [] as Candidate[]);
  for (const row of rows)
    for (const item of row.items) {
      const p = center(item.box);
      const index = rooms.findIndex((r) => contains(r, p));
      if (index < 0) {
        unassigned.push(item);
        continue;
      }
      if (pixels && (rectangular.has(item.key) || item.key === 'bath_toilet')) {
        const fit = item.key === 'bath_toilet' ? fitBowl(item.box, pixels) : fitSymbolBox(item.box, pixels);
        if (fit.some((v, i) => v !== item.box[i]) && contains(rooms[index], center(fit))) {
          item.box = fit;
          refined++;
        }
      }
      if (!measureSymbolBox(layout, item.key, item.box, item.rotation, true)) {
        sizeWarnings.push(item);
        continue;
      }
      assigned[index].push(item);
    }
  // Keep wall, opening and dimension evidence on its original row. Never use a
  // misplaced object's room label as a label for the room it was moved to.
  const proposals = rooms.slice(layout.rooms.length);
  function forRooms(active: EmptySpaceRoom[], manualAssignments?: Record<number, string>) {
    const numbers = rooms.map((r) => active.findIndex((a) => a.id === r.id) + 1);
    const manualByActiveIndex = new Map<number, Candidate[]>();
    if (manualAssignments) {
      for (const [rawIdx, roomId] of Object.entries(manualAssignments)) {
        const idx = Number(rawIdx);
        const item = unassigned[idx];
        if (!item || !roomId) continue;
        const activeIndex = active.findIndex((a) => a.id === roomId);
        if (activeIndex < 0) continue;
        const snapped = snapBoxIntoRoom(layout, item, active[activeIndex]);
        const list = manualByActiveIndex.get(activeIndex) ?? [];
        list.push(snapped);
        manualByActiveIndex.set(activeIndex, list);
      }
    }
    const filled = new Set<number>();
    const consumedManual = new Set<number>();
    const mapped = rows.map((row) => {
      const i = row.room - 1;
      const room = numbers[i] ?? 0;
      const baseItems = room && !filled.has(i) ? assigned[i] : [];
      const extraItems =
        room && !consumedManual.has(room - 1) ? (manualByActiveIndex.get(room - 1) ?? []) : [];
      filled.add(i);
      if (room) consumedManual.add(room - 1);
      return { ...row, room, items: [...baseItems, ...extraItems] };
    });
    assigned.forEach((items, i) => {
      const room = numbers[i];
      if (!room) return;
      const extraItems = !consumedManual.has(room - 1) ? (manualByActiveIndex.get(room - 1) ?? []) : [];
      if ((items.length && !filled.has(i)) || extraItems.length) {
        consumedManual.add(room - 1);
        mapped.push({
          room,
          items: [...(filled.has(i) ? [] : items), ...extraItems],
          use: undefined,
        });
      }
    });
    for (const [activeIndex, extraItems] of manualByActiveIndex.entries()) {
      if (!consumedManual.has(activeIndex) && extraItems.length) {
        mapped.push({ room: activeIndex + 1, items: extraItems, use: undefined });
      }
    }
    return mapped;
  }
  return { proposals, refined, unassigned, sizeWarnings, forRooms };
}
