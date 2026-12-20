import type { EmptySpaceLayout, Point2D } from '../types';
import type { collectRuns } from './planLinework.ts';
import type { SymbolMatch } from './planRecognition.ts';

type Runs = ReturnType<typeof collectRuns>;
const tenth = (n: number) => Math.round(n * 10) / 10;

// Recover a tabletop and two pairs of opposed chair backs. A plain AI
// tabletop box contains no evidence about how far the chairs protrude.
export function measureDiningSet(item: SymbolMatch, runs: Runs, cpp: number): SymbolMatch {
  const vertical = item.rotation % 180 !== 0;
  const u = vertical ? item.center.y : item.center.x;
  const v = vertical ? item.center.x : item.center.y;
  const strokes = runs.filter((l) => l.vertical === vertical && l.thickness * cpp <= 4);
  const rails = strokes.filter((l) => {
    const span = (l.end - l.start) * cpp;
    const offset = Math.abs(l.at - v) * cpp;
    return (
      span >= 110 &&
      span <= 205 &&
      Math.abs((l.start + l.end) / 2 - u) * cpp <= 6 &&
      offset >= 28 &&
      offset <= 53
    );
  });
  if (!rails.length) return item;
  const first = rails.reduce((a, b) => (a.at < b.at ? a : b));
  const last = rails.reduce((a, b) => (a.at > b.at ? a : b));
  const depth = (last.at - first.at) * cpp;
  const width = (first.end - first.start) * cpp;
  if (
    depth < 60 ||
    depth > 103 ||
    Math.abs((last.at + first.at) / 2 - v) * cpp > 4 ||
    Math.max(Math.abs(first.start - last.start), Math.abs(first.end - last.end)) * cpp > 6
  )
    return item;
  const backs: number[] = [];
  for (const sign of [-1, 1]) {
    const edge = sign < 0 ? first.at : last.at;
    for (const f of [-0.25, 0.25]) {
      let outer = 0;
      for (const l of strokes) {
        const distance = (l.at - edge) * cpp * sign;
        const span = (l.end - l.start) * cpp;
        if (
          distance >= 17 &&
          distance <= 47 &&
          span >= 27 &&
          span <= 58 &&
          Math.abs(((l.start + l.end) / 2 - u) * cpp - f * width) < 11
        )
          outer = Math.max(outer, distance);
      }
      if (!outer) return item;
      backs.push(outer);
    }
  }
  if (Math.max(...backs) - Math.min(...backs) > 7) return item;
  const fullDepth = tenth(depth + backs.reduce((a, b) => a + b, 0) / 2);
  const mid = (first.at + last.at) / 2;
  return {
    ...item,
    center: vertical ? { x: mid, y: u } : { x: u, y: mid },
    footprint: { width: tenth(width), depth: fullDepth },
    profile: { kind: 'dining', topDepthRatio: tenth(depth) / fullDepth },
  };
}

// Trace compact, isolated outlines. The queue is bounded so a wall connected
// to a leader or floor hatch cannot flood the entire plan.
function outline(mask: Uint8Array, w: number, h: number, start: number, seen: Set<number>) {
  const pixels = [start];
  seen.add(start);
  let x0 = w,
    y0 = h,
    x1 = 0,
    y1 = 0;
  for (let i = 0; i < pixels.length; i++) {
    const index = pixels[i],
      x = index % w,
      y = Math.floor(index / w);
    if (!x || !y || x === w - 1 || y === h - 1 || pixels.length > 8000) return;
    x0 = Math.min(x0, x);
    x1 = Math.max(x1, x);
    y0 = Math.min(y0, y);
    y1 = Math.max(y1, y);
    for (const neighbor of [
      index - w - 1,
      index - w,
      index - w + 1,
      index - 1,
      index + 1,
      index + w - 1,
      index + w,
      index + w + 1,
    ]) {
      if (mask[neighbor] && !seen.has(neighbor)) {
        seen.add(neighbor);
        pixels.push(neighbor);
      }
    }
  }
  return { x0, x1, y0, y1, pixels };
}

// Check all four edges and rounded corners, not just the bounding box.
// Reject open contours, text, hatched surfaces and symbols with dividers.
function cornerFraction(box: NonNullable<ReturnType<typeof outline>>, w: number) {
  const { x0, x1, y0, y1, pixels } = box;
  const a = (x1 - x0) / 2,
    b = (y1 - y0) / 2;
  const tol = Math.max(1.6, Math.min(a, b) * 0.085);
  let best = Infinity,
    ratio = 0;
  for (const fraction of [0.06, 0.16, 0.24, 0.32, 0.4, 0.48]) {
    const radius = Math.min(a, b) * 2 * fraction;
    let sum = 0,
      miss = 0;
    const sectors = new Set<number>();
    for (const p of pixels) {
      const x = (p % w) - x0 - a,
        y = Math.floor(p / w) - y0 - b;
      const u = Math.abs(x) - a + radius,
        v = Math.abs(y) - b + radius;
      const error = Math.abs(
        Math.hypot(Math.max(0, u), Math.max(0, v)) + Math.min(0, Math.max(u, v)) - radius,
      );
      if (error > tol) miss++;
      sum += error;
      sectors.add(Math.floor(((Math.atan2(y / b, x / a) + Math.PI) * 32) / Math.PI) % 64);
    }
    if (sectors.size >= 62 && miss <= pixels.length * 0.06 && sum < best) {
      best = sum;
      ratio = fraction;
    }
  }
  return ratio;
}

export function coffeeTableInFront(
  sofa: SymbolMatch,
  mask: Uint8Array,
  runs: Runs,
  layout: EmptySpaceLayout,
  inRoom: (point: Point2D) => boolean,
): SymbolMatch | undefined {
  if (!sofa.footprint || sofa.key !== 'living_sofa' || runs.length > 3500) return;
  const { widthPx: w, heightPx: h } = layout.sourceImage;
  const cpp = layout.scale.cmPerPixel;
  const vertical = sofa.rotation % 180 !== 0;
  const sign = sofa.rotation >= 180 ? 1 : -1;
  const axis = (x: number, y: number) => ({
    along: Math.abs(vertical ? y - sofa.center.y : x - sofa.center.x) * cpp,
    front: (vertical ? x - sofa.center.x : y - sofa.center.y) * cpp * sign - sofa.footprint!.depth / 2,
  });
  const seen = new Set<number>();
  const found: SymbolMatch[] = [];
  for (const line of runs) {
    if (seen.size > 50000) break;
    if (line.vertical !== vertical || line.thickness * cpp > 4) continue;
    const mid = Math.round((line.start + line.end) / 2),
      at = Math.floor(line.at);
    const x = vertical ? at : mid,
      y = vertical ? mid : at;
    const { along, front } = axis(x, y);
    if (along > 50 || front < 18 || front > 87 || seen.has(y * w + x) || !mask[y * w + x]) continue;
    const box = outline(mask, w, h, y * w + x, seen);
    if (!box) continue;
    const { x0, x1, y0, y1 } = box;
    const center = { x: (x0 + x1) / 2, y: (y0 + y1) / 2 };
    const width = (vertical ? y1 - y0 : x1 - x0) * cpp;
    const depth = (vertical ? x1 - x0 : y1 - y0) * cpp;
    const offset = axis(center.x, center.y);
    const gap = offset.front - depth / 2;
    if (
      width < 60 ||
      width > 165 ||
      depth < 34 ||
      depth > 90 ||
      width / depth < 1.15 ||
      width / depth > 3 ||
      width > sofa.footprint.width * 0.82 ||
      gap < 20 ||
      gap > 85 ||
      offset.along > sofa.footprint.width * 0.2
    )
      continue;
    if (![center, { x: x0, y: y0 }, { x: x1, y: y0 }, { x: x0, y: y1 }, { x: x1, y: y1 }].every(inRoom))
      continue;
    const radiusFraction = cornerFraction(box, w);
    if (!radiusFraction) continue;
    found.push({
      key: 'living_coffee_table',
      center,
      rotation: vertical ? 90 : 0,
      scale: 1,
      footprint: { width: tenth(width), depth: tenth(depth) },
      profile: { kind: 'coffee', radiusFraction },
    });
  }
  // Ambiguous pairs are left for manual placement.
  return found.length === 1 ? found[0] : undefined;
}
