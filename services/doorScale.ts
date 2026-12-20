import type { EmptySpaceLayout } from '../types';
import { scaleWeights } from './planWeights.ts';

// Run only at initial import. Do not confuse an inferred ratio with calibration.
export function inferPlanScale(layout: EmptySpaceLayout) {
  if (layout.locked || layout.dimensionHint || layout.scale.confidence !== 'estimated') return;
  return scaleFromGaps(layout.sourceImage.drawingBoundsPx, layout.openings);
}

export function scaleFromGaps(b: EmptySpaceLayout['bounds'], openings: EmptySpaceLayout['openings']) {
  const widths = openings
    .filter((o) => o.type === 'door' && o.openingStyle !== 'open' && o.openingStyle !== 'sliding')
    .map((o) => o.pixel?.spanPx ?? 0);
  return scaleFromWidths(b, widths);
}

export function scaleFromWidths(b: EmptySpaceLayout['bounds'], spans: number[]) {
  const w = b.maxX - b.minX,
    h = b.maxY - b.minY,
    long = Math.max(w, h);
  const aspect = Math.min(w, h) / long;
  if (!(aspect > 0)) return;
  const widths = spans
    .map((span) => span / long)
    .filter((s) => s >= 0.035 && s <= 0.16)
    .sort((a, b) => a - b);
  const n = widths.length;
  if (n < 2) return;
  const m = (widths[Math.floor((n - 1) / 2)] + widths[Math.floor(n / 2)]) / 2;
  if (widths.filter((w) => w >= 0.78 * m && w <= 1.22 * m).length < Math.max(2, n * 0.6)) return;
  const [a, b1, c, d] = scaleWeights;
  const cm = Math.exp(a + b1 * Math.log(m) + c * Math.log(Math.min(n, 12)) + d * Math.log(aspect));
  return Math.max(450, Math.min(2400, cm)) / long;
}

type Bounds = EmptySpaceLayout['bounds'];

// Find repeated clear spans before directional filtering removes short jambs.
// Use this evidence for scale only. A white gap is not proof of a physical door.
export function jambWidths(mask: Uint8Array, width: number, height: number, bounds: Bounds) {
  const { minX, minY, maxX, maxY } = bounds;
  const long = Math.max(maxX - minX, maxY - minY);
  const stroke = Math.max(4, Math.round(long * 0.005));
  const spans: number[] = [];
  for (const horizontal of [true, false]) {
    const stride = horizontal ? 1 : width;
    const rows = horizontal ? height : width;
    const cols = horizontal ? width : height;
    const from = Math.max(0, Math.ceil((horizontal ? minY : minX) + long * 0.03));
    const to = Math.min(rows - 1, Math.floor((horizontal ? maxY : maxX) - long * 0.03));
    const low = horizontal ? minX : minY;
    const high = horizontal ? maxX : maxY;
    // A persistent pair of endpoints must agree on several successive scan lines.
    let previous = new Map<number, number>();
    const finish = (key: number, depth: number) => {
      const gap = (key % cols) - Math.floor(key / cols);
      // Long uninterrupted channels are more likely corridors or parallel walls.
      if (depth >= Math.max(stroke, gap * 0.08) && depth <= gap * 0.5) spans.push(gap);
    };
    for (let row = from; row <= to; row++) {
      const base = horizontal ? row * width : row;
      const current = new Map<number, number>();
      let end = 0,
        support = 0;
      for (let i = 0; i < cols;) {
        while (i < cols && !mask[base + i * stride]) i++;
        const start = i;
        while (i < cols && mask[base + i * stride]) i++;
        const run = i - start;
        const gap = start - end;
        if (
          end >= low &&
          start <= high &&
          gap >= 0.035 * long &&
          gap <= 0.16 * long &&
          Math.min(run, support) >= stroke &&
          Math.max(run, support) >= 0.55 * gap
        ) {
          const key = end * cols + start;
          const depth = (previous.get(key) ?? 0) + 1;
          current.set(key, depth);
        }
        end = i;
        support = run;
      }
      for (const [key, depth] of previous) if (!current.has(key)) finish(key, depth);
      previous = current;
    }
    for (const [key, depth] of previous) finish(key, depth);
  }
  return spans;
}

export function scaleFromJambs(mask: Uint8Array, width: number, height: number, bounds: Bounds) {
  const spans = jambWidths(mask, width, height, bounds);
  return scaleFromWidths(bounds, spans);
}
