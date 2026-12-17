import type { EmptySpaceLayout, EmptySpaceWall, EmptySpaceOpening, Point2D } from '../types';
import { uses, type Use } from './planRecognition.ts';
import { traceRooms, insidePolygon } from './planRooms.ts';

export const sides = { top: '上方', right: '右側', bottom: '下方', left: '左側' };
export type Side = keyof typeof sides;
export type VideoRoom = {
  use: Use | 'unknown';
  width: number;
  depth: number;
  // The first door is an outside entrance. Subsequent doors link to a previous room.
  parent: number;
  side: Side;
  offset: number;
  doorWidth: number;
  doorAt: number;
  windows: { side: Side; at: number; width: number }[];
  frame?: number;
};
export const roomLimit = 10;
export const blankRoom = (index: number): VideoRoom => ({
  use: 'unknown',
  width: 360,
  depth: 320,
  parent: Math.max(0, index - 1),
  side: index ? 'right' : 'bottom',
  offset: 0,
  doorWidth: 90,
  doorAt: 50,
  windows: [],
});
const validSide = (s: unknown): s is Side => typeof s === 'string' && Object.hasOwn(sides, s);
const inRange = (n: unknown, lo: number, hi: number): n is number =>
  typeof n === 'number' && Number.isFinite(n) && n >= lo && n <= hi;

// Validate before using any model data. Do not silently invent a default floor plan.
export function parseVideoRooms(raw: unknown, frames: number): VideoRoom[] {
  if (!Array.isArray(raw) || !raw.length || raw.length > roomLimit)
    throw Error('未取得可用格局，請改選能看清牆角、門口與房間連接的畫面。');
  return raw.map((r, i) => {
    if (
      !r ||
      !inRange(r.width, 100, 1600) ||
      !inRange(r.depth, 100, 1600) ||
      !validSide(r.side) ||
      (i && (!Number.isInteger(r.parent) || r.parent < 1 || r.parent > i)) ||
      !inRange(r.offset ?? 0, -1600, 1600) ||
      !inRange(r.doorAt, 0, 100) ||
      !(inRange(r.doorWidth, 55, 240) || (!i && r.doorWidth === 0)) ||
      !Number.isInteger(r.frame) ||
      r.frame < 1 ||
      r.frame > frames ||
      !Array.isArray(r.windows) ||
      r.windows.length > 6
    )
      throw Error('第 ' + (i + 1) + ' 個房間資料不完整，請重新挑選畫面或手動標記。');
    return {
      use: typeof r.use === 'string' && Object.hasOwn(uses, r.use) ? r.use : 'unknown',
      width: Math.round(r.width),
      depth: Math.round(r.depth),
      side: r.side,
      parent: i ? r.parent - 1 : 0,
      offset: i ? Math.round(r.offset ?? 0) : 0,
      doorAt: Math.round(r.doorAt),
      doorWidth: Math.round(r.doorWidth),
      frame: r.frame,
      windows: r.windows.map((w: { side: Side; at: number; width: number }) => {
        if (!w || !validSide(w.side) || !inRange(w.at, 0, 100) || !inRange(w.width, 35, 480))
          throw Error('窗戶位置無法判讀，請重新選取畫面。');
        return { side: w.side, at: Math.round(w.at), width: Math.round(w.width) };
      }),
    };
  });
}

type Box = { left: number; top: number; right: number; bottom: number };
function roomBoxes(rooms: VideoRoom[]) {
  const boxes: Box[] = [];
  rooms.forEach(({ width, depth, parent, side, offset }, i) => {
    if (!inRange(width, 100, 1600) || !inRange(depth, 100, 1600) || !inRange(offset, -1600, 1600))
      throw Error('房間寬、深須介於 100 至 1600 公分。');
    const p = boxes[parent];
    if (i && !p) throw Error('請選擇已建立的相鄰房間。');
    const left = i ? (side === 'left' ? p.left - width : side === 'right' ? p.right : p.left + offset) : 0;
    const top = i ? (side === 'top' ? p.top - depth : side === 'bottom' ? p.bottom : p.top + offset) : 0;
    const box = { left, top, right: left + width, bottom: top + depth };
    const other = boxes.findIndex(
      (b) => b.left < box.right && b.right > left && b.top < box.bottom && b.bottom > top,
    );
    if (other >= 0)
      throw Error('房間 ' + (i + 1) + ' 與房間 ' + (other + 1) + ' 重疊，請調整相鄰方向或偏移。');
    boxes.push(box);
  });
  return boxes;
}

const horizontal = (side: Side) => side === 'top' || side === 'bottom';
type Run = { h: boolean; line: number; start: number; end: number };
function edge(b: Box, side: Side): Run {
  const h = horizontal(side);
  return { h, line: b[side], start: h ? b.left : b.top, end: h ? b.right : b.bottom };
}

// Merge touching collinear segments so each shared wall is built exactly once.
function wallRuns(boxes: Box[]) {
  const runs = boxes.flatMap((b) => (Object.keys(sides) as Side[]).map((s) => edge(b, s)));
  runs.sort((a, b) => Number(a.h) - Number(b.h) || a.line - b.line || a.start - b.start);
  const merged: Run[] = [];
  for (const run of runs) {
    const last = merged.at(-1);
    if (last && last.h === run.h && last.line === run.line && last.end >= run.start)
      last.end = Math.max(last.end, run.end);
    else merged.push(run);
  }
  return merged;
}

export function buildVideoPlan(
  rooms: VideoRoom[],
  reference?: { room: number; axis: 'width' | 'depth'; cm: number },
): EmptySpaceLayout {
  if (!rooms.length || rooms.length > roomLimit) throw Error('請建立 1 至 10 個房間。');
  const boxes = roomBoxes(rooms);
  const factor = reference ? reference.cm / rooms[reference.room]?.[reference.axis] : 1;
  if (!inRange(factor, 0.25, 4) || rooms.some((r) => Math.min(r.width, r.depth) * factor < 80))
    throw Error('實測長度與估算相差太大，請先調整各房間尺寸。');
  const runs = wallRuns(boxes);
  const left = Math.min(...boxes.map((b) => b.left)),
    right = Math.max(...boxes.map((b) => b.right));
  const top = Math.min(...boxes.map((b) => b.top)),
    bottom = Math.max(...boxes.map((b) => b.bottom));
  const width = (right - left) * factor,
    depth = (bottom - top) * factor;
  if (Math.max(width, depth) > 4000) throw Error('格局過大，請分區建立。');
  const cpp = Math.max(1, Math.max(width, depth) / 1800);
  const widthPx = Math.ceil(width / cpp) + 160,
    heightPx = Math.ceil(depth / cpp) + 160;
  const x = (v: number) => (v - (left + right) / 2) * factor,
    y = (v: number) => (v - (top + bottom) / 2) * factor;
  const px = (v: number) => widthPx / 2 + v / cpp,
    py = (v: number) => heightPx / 2 + v / cpp;
  const walls: EmptySpaceWall[] = runs.map(({ h, line, start, end }, i) => {
    const x1 = x(h ? start : line),
      x2 = x(h ? end : line),
      y1 = y(h ? line : start),
      y2 = y(h ? line : end);
    return {
      id: 'video-wall-' + i,
      x1,
      x2,
      y1,
      y2,
      thicknessCm: 12,
      reviewStatus: 'pending',
      pixel: { x1: px(x1), x2: px(x2), y1: py(y1), y2: py(y2), thicknessPx: 12 / cpp },
    };
  });
  const traced = traceRooms(walls);
  if (!traced.outline.length || traced.rooms.length !== rooms.length)
    throw Error('房間無法閉合，請核對相鄰方向與偏移。');
  const openings: EmptySpaceOpening[] = [];
  const centerAt = ({ start, end }: Run, percent: number, size: number) => {
    const pad = size / 2 + 10 / factor;
    return Math.max(start + pad, Math.min(end - pad, start + ((end - start) * percent) / 100));
  };
  const issues: EmptySpaceLayout['issues'] = [];
  const warn = (detail: string) =>
    issues.push({
      id: 'video-' + issues.length,
      severity: 'warning',
      targetType: 'opening',
      title: '請核對影片開口',
      detail,
    });
  function add(run: Run, at: number, size: number, type: 'door' | 'window', i: number) {
    if (!inRange(at, 0, 100) || !inRange(size, type === 'door' ? 55 : 35, type === 'door' ? 240 : 480))
      throw Error('請核對房間 ' + (i + 1) + ' 的開口寬度與位置。');
    const { h, line, start, end } = run;
    const index = runs.findIndex((r) => r.h === h && r.line === line && r.start <= start && r.end >= end);
    const pad = size / 2 + 10 / factor;
    const center = centerAt(run, at, size);
    const cx = x(h ? center : line),
      cy = y(h ? line : center);
    const intersects = runs.some(
      (r) => r.h !== h && r.start <= line && r.end >= line && Math.abs(r.line - center) < pad - 0.001,
    );
    const conflict = openings.some(
      (o) =>
        o.hostWallId === walls[index]?.id &&
        Math.hypot(cx - o.x, cy - o.y) < (o.widthCm + size * factor) / 2 + 6,
    );
    if (index < 0 || end - start < pad * 2 || intersects || conflict) {
      if (type === 'window') {
        warn('房間 ' + (i + 1) + ' 的窗戶與牆角或其他開口重疊，已略過。');
        return;
      }
      throw Error('房間 ' + (i + 1) + ' 的門口空間不足，請調整方向、偏移或門寬。');
    }
    openings.push({
      id: 'video-opening-' + openings.length,
      type,
      hostWallId: walls[index].id,
      x: cx,
      y: cy,
      widthCm: size * factor,
      rotation: h ? 0 : Math.PI / 2,
      reviewStatus: 'pending',
      pixel: { centerX: px(cx), centerY: py(cy), spanPx: (size * factor) / cpp },
    });
  }
  const internal = (run: Run, at: number, size: number, current: number) =>
    boxes.some((b) => {
      const { h, line } = run;
      const center = centerAt(run, at, size);
      const along = h ? [b.left, b.right] : [b.top, b.bottom];
      return (
        (h ? b.bottom === line || b.top === line : b.left === line || b.right === line) &&
        along[0] < center + size / 2 &&
        along[1] > center - size / 2 &&
        b !== boxes[current]
      );
    });
  rooms.forEach((r, i) => {
    if (!i) {
      const run = edge(boxes[0], r.side);
      if (r.doorWidth === 0) warn('影片沒有確認入口，請在「調整格局與尺寸」補上大門。');
      else if (internal(run, r.doorAt, r.doorWidth, i))
        throw Error('入口朝向其他房間，請調整第一間的入口方向或位置。');
      else add(run, r.doorAt, r.doorWidth, 'door', i);
      return;
    }
    const run = edge(boxes[r.parent], r.side),
      b = boxes[i];
    run.start = Math.max(run.start, run.h ? b.left : b.top);
    run.end = Math.min(run.end, run.h ? b.right : b.bottom);
    add(run, r.doorAt, r.doorWidth, 'door', i);
  });
  rooms.forEach((r, i) => {
    for (const w of r.windows) {
      const run = edge(boxes[i], w.side);
      if (internal(run, w.at, w.width, i)) warn('房間 ' + (i + 1) + ' 的窗戶位於共用牆，已略過。');
      else add(run, w.at, w.width, 'window', i);
    }
  });
  const labels = new Map<string, number>();
  const named = boxes.map((b, i) => {
    const r = rooms[i],
      found = traced.rooms.find((t) =>
        insidePolygon(t.polygon, x((b.left + b.right) / 2), y((b.top + b.bottom) / 2)),
      );
    if (!found) throw Error('房間範圍未封閉，請核對邊界。');
    const [name, type] = r.use === 'unknown' ? (['區域', 'unknown'] as const) : uses[r.use];
    const n = (labels.get(name) ?? 0) + 1;
    labels.set(name, n);
    return {
      ...found,
      name: name + (n > 1 || r.use === 'unknown' ? ' ' + n : ''),
      type: type as typeof found.type,
    };
  });
  if (!reference)
    issues.push({
      id: 'video-scale',
      severity: 'warning',
      targetType: 'scale',
      title: '影片比例待校正',
      detail: '請選擇一段牆並輸入實測長度。',
    });
  return {
    source: 'floor_plan',
    imageName: '影片格局草稿.png',
    generatedAt: Date.now(),
    scale: { cmPerPixel: cpp, confidence: reference ? 'calibrated' : 'estimated' },
    sourceImage: {
      widthPx,
      heightPx,
      drawingBoundsPx: {
        minX: px(-width / 2),
        maxX: px(width / 2),
        minY: py(-depth / 2),
        maxY: py(depth / 2),
      },
    },
    bounds: { minX: -width / 2, maxX: width / 2, minY: -depth / 2, maxY: depth / 2 },
    walls,
    openings,
    rooms: named,
    issues,
    diagnostics: {
      imageWidth: widthPx,
      imageHeight: heightPx,
      darkPixelRatio: 0,
      detectedHorizontalBands: runs.filter((r) => r.h).length,
      detectedVerticalBands: runs.filter((r) => !r.h).length,
      averageWallConfidence: 0,
    },
  };
}

// Four visible corners of a rectangular floor, in perimeter order. Solve the
// unit-square homography then use the orthogonal axes to infer a focal length.
// Reject degenerate views instead of guessing a camera field of view.
export function floorDepthRatio(corners: Point2D[], imageWidth: number, imageHeight: number) {
  if (corners.length !== 4 || imageWidth <= 0 || imageHeight <= 0) return null;
  const size = Math.max(imageWidth, imageHeight);
  const points = corners.map((p) => ({
    x: (p.x - imageWidth / 2) / size,
    y: (p.y - imageHeight / 2) / size,
  }));
  const [a, b, c, d] = points;
  const sub = (p: Point2D, q: Point2D) => ({ x: p.x - q.x, y: p.y - q.y });
  const cross = (p: Point2D, q: Point2D) => p.x * q.y - p.y * q.x;
  const edges = points.map((pt, i) => sub(points[(i + 1) % 4], pt));
  const turns = edges.map((e, i) => cross(e, edges[(i + 1) % 4]));
  if (!turns.every((t) => t > 0.004) && !turns.every((t) => t < -0.004)) return null;
  const u = sub(b, c),
    v = sub(d, c),
    delta = sub(sub(a, b), sub(d, c));
  const g = cross(delta, v) / cross(u, v),
    h = cross(u, delta) / cross(u, v);
  if (Math.min(1 + g, 1 + h, 1 + g + h) < 0.1 || Math.abs(g * h) < 0.002) return null;
  const ab = { x: b.x * (1 + g) - a.x, y: b.y * (1 + g) - a.y };
  const ad = { x: d.x * (1 + h) - a.x, y: d.y * (1 + h) - a.y };
  const focalSq = -(ab.x * ad.x + ab.y * ad.y) / (g * h);
  if (!inRange(focalSq, 0.06, 6.25)) return null;
  const length = (p: Point2D, z: number) => Math.sqrt(p.x * p.x + p.y * p.y + focalSq * z * z);
  const ratio = length(ad, h) / length(ab, g);
  return inRange(ratio, 0.12, 8) ? ratio : null;
}
