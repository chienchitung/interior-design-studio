import type { EmptySpaceLayout, EmptySpaceRoom } from '../types';
import { roomTree, scaleWeights } from './planWeights.ts';
import { polygonAreaSqM } from './spaceSummary.ts';

// Run only at initial import. Do not confuse an inferred ratio with calibration.
export function inferPlanScale(layout: EmptySpaceLayout) {
  if (layout.locked || layout.dimensionHint || layout.scale.confidence !== 'estimated') return;
  return scaleFromGaps(layout.sourceImage.drawingBoundsPx, layout.openings);
}

export function scaleFromGaps(b: EmptySpaceLayout['bounds'], openings: EmptySpaceLayout['openings']) {
  const w = b.maxX - b.minX,
    h = b.maxY - b.minY,
    long = Math.max(w, h);
  const aspect = Math.min(w, h) / long;
  if (!(aspect > 0)) return;
  const widths = openings
    .filter((o) => o.type === 'door' && o.openingStyle !== 'open' && o.openingStyle !== 'sliding')
    .map((o) => (o.pixel?.spanPx ?? 0) / long)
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

export function predictRoom(layout: EmptySpaceLayout, room: EmptySpaceRoom) {
  const { bounds } = layout;
  const long = Math.max(bounds.maxX - bounds.minX, bounds.maxY - bounds.minY);
  const x = room.polygon.map((p) => p.x),
    y = room.polygon.map((p) => p.y);
  const w = Math.max(...x) - Math.min(...x),
    h = Math.max(...y) - Math.min(...y);
  const area = polygonAreaSqM(room.polygon);
  if (!(area >= 1.2 && area <= 120 && w > 0 && h > 0 && long > 0)) return;
  const features = [area, Math.min(w, h) / Math.max(w, h), (area * 10000) / (long * long)];
  let node = roomTree[0];
  while (node.length === 4) node = roomTree[features[node[0]] <= node[1] ? node[2] : node[3]];
  return node[1] >= 0.6 ? node[0] : undefined;
}
