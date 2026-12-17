import { insidePolygon } from './planRooms.ts';
import type { EmptySpaceLayout } from '../types';
import type { collectRuns } from './planLinework.ts';

// Verify a cistern and tapered bowl together. Two short parallel lines alone
// frequently describe chairs, so require a hollow, rounded front and a solid
// wall immediately behind the cistern. Work in both orientations.
export function toiletCandidates(
  layout: EmptySpaceLayout,
  mask: Uint8Array,
  runs: ReturnType<typeof collectRuns>,
) {
  const { widthPx: w, heightPx: h, drawingBoundsPx: b } = layout.sourceImage;
  const cpp = layout.scale.cmPerPixel;
  const px = (n: number) => Math.round(n / cpp);
  const candidates = [];
  if (runs.length > 3500 || cpp < 0.25 || cpp > 1.6) return candidates;
  const rails = runs.filter(
    (r) => (r.end - r.start) * cpp >= 30 && (r.end - r.start) * cpp <= 53 && r.thickness * cpp <= 5,
  );
  if (rails.length > 400) return candidates;
  for (const edge of rails)
    for (const rear of rails) {
      const tank = (rear.at - edge.at) * cpp;
      if (
        edge.vertical !== rear.vertical ||
        Math.abs(tank) < 11 ||
        Math.abs(tank) > 25 ||
        Math.max(Math.abs(rear.start - edge.start), Math.abs(rear.end - edge.end)) * cpp > 5
      )
        continue;
      const dir = Math.sign(tank),
        mid = Math.round((edge.start + edge.end + rear.start + rear.end) / 4);
      const half = (edge.end - edge.start) / 2;
      const ink = (u: number, v: number) => {
        const x = edge.vertical ? v : u,
          y = edge.vertical ? u : v;
        return x >= 0 && x < w && y >= 0 && y < h && !!mask[y * w + x];
      };
      const band = (v: number, f: number) => {
        let hits = 0,
          n = 0;
        for (let i = Math.ceil(-half * f); i <= half * f; i++) {
          hits += Number(ink(mid + i, v));
          n++;
        }
        return hits / Math.max(1, n);
      };
      if (
        band(Math.round(rear.at) + dir * px(6), 0.9) < 0.8 ||
        band(Math.round((edge.at + rear.at) / 2), 0.55) > 0.12
      )
        continue;
      const at = (distance: number) => Math.round(edge.at) - dir * distance;
      const side = (d: number, sign: number) => {
        for (let off = Math.round(half * 0.5); off <= half * 1.18; off++) {
          if (ink(mid + sign * off, at(d))) return off;
        }
        return 0;
      };
      const slices = [9, 17, 25, 31].map(px);
      if (!slices.every((d) => band(at(d), 0.45) < 0.1 && side(d, 1) && side(d, -1))) continue;
      let length = px(32);
      while (length < px(54) && band(at(length), 0.32) < 0.5) length++;
      if (length >= px(54) || band(at(length + px(9)), 0.8) > 0.12) continue;
      const shoulder = length - px(3);
      if (![1, -1].every((s) => side(shoulder, s) < side(px(17), s) - px(2))) continue;
      const a = at(length + px(3)),
        z = rear.at;
      const cx = edge.vertical ? (a + z) / 2 : mid,
        cy = edge.vertical ? mid : (a + z) / 2;
      const room =
        layout.rooms.findIndex((r) =>
          insidePolygon(r.polygon, (cx - (b.minX + b.maxX) / 2) * cpp, (cy - (b.minY + b.maxY) / 2) * cpp),
        ) + 1;
      if (!room) continue;
      const box = edge.vertical
        ? [mid - half, Math.min(a, z), mid + half, Math.max(a, z)]
        : [Math.min(a, z), mid - half, Math.max(a, z), mid + half];
      const rotation = edge.vertical ? (dir > 0 ? 270 : 90) : dir > 0 ? 180 : 0;
      candidates.push({
        room,
        items: [{ key: 'bath_toilet', rotation, box: box.map((v, i) => (v * 1000) / (i % 2 ? w : h)) }],
      });
    }
  return candidates;
}
