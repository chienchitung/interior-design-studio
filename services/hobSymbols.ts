import type { EmptySpaceLayout } from '../types';
import type { collectRuns } from './planLinework';
import { insidePolygon } from './planRooms.ts';

// A twin hob is a narrow rectangle with two burner rings. Require a longer
// counter edge and the opposite wall before inferring a base unit or its face.
export function hobCandidates(
  layout: EmptySpaceLayout,
  mask: Uint8Array,
  runs: ReturnType<typeof collectRuns>,
) {
  const { widthPx: w, heightPx: h, drawingBoundsPx: b } = layout.sourceImage;
  const cpp = layout.scale.cmPerPixel;
  const result: { room: number; items: { key: 'kitchen_hob'; box: number[]; rotation: number }[] }[] = [];
  if (runs.length > 3500 || cpp < 0.25 || cpp > 1.6) return result;
  const rails = runs.filter(
    (r) => r.thickness * cpp <= 4 && (r.end - r.start) * cpp >= 49 && (r.end - r.start) * cpp <= 103,
  );
  if (rails.length > 400) return result;
  let checked = 0;
  for (const a of rails)
    for (const z of rails) {
      const depth = z.at - a.at;
      const u0 = (a.start + z.start) / 2,
        u1 = (a.end + z.end) / 2;
      const length = u1 - u0;
      if (
        a.vertical !== z.vertical ||
        depth * cpp < 32 ||
        depth * cpp > 59 ||
        length / depth < 1.35 ||
        length / depth > 2.5 ||
        Math.max(Math.abs(a.start - z.start), Math.abs(a.end - z.end)) * cpp > 4
      )
        continue;
      if (++checked > 180) return result;
      const mid = (a.at + z.at) / 2;
      const xy = (u: number, v: number) => (a.vertical ? [v, u] : [u, v]);
      const ink = (u: number, v: number) => {
        const [x, y] = xy(Math.round(u), Math.round(v));
        return x >= 0 && x < w && y >= 0 && y < h && !!mask[y * w + x];
      };
      const ring = (center: number) => {
        for (let r = Math.round(depth * 0.19); r <= depth * 0.31; r++) {
          let count = 0,
            outer = 0;
          for (let i = 0; i < 32; i++) {
            const t = (i * Math.PI) / 16;
            const hit = (d: number) => ink(center + Math.cos(t) * d, mid + Math.sin(t) * d);
            if (hit(r) || hit(r - 1) || hit(r + 1)) count++;
            if (hit(r + depth * 0.09)) outer++;
          }
          if (count >= 25 && outer <= 15) return true;
        }
        return false;
      };
      if (!ring(u0 + length * 0.25) || !ring(u0 + length * 0.75)) continue;
      let back: number;
      const front = runs.find(
        (r) =>
          r.vertical === a.vertical &&
          r.thickness * cpp <= 4 &&
          r.start <= u0 + 3 / cpp &&
          r.end >= u1 - 3 / cpp &&
          r.end - r.start > length * 1.3 &&
          (Math.abs(mid - r.at) - depth / 2) * cpp >= 3 &&
          Math.abs(mid - r.at) * cpp <= 38 &&
          layout.walls.some((wall) => {
            const p = wall.pixel;
            if (!p || wall.controlPoints?.length || (a.vertical ? p.x1 !== p.x2 : p.y1 !== p.y2))
              return false;
            const [v, start, end] = a.vertical ? [p.x1, p.y1, p.y2] : [p.y1, p.x1, p.x2];
            back = v - (Math.sign(v - mid) * p.thicknessPx) / 2;
            return (
              (v - mid) * (r.at - mid) < 0 &&
              Math.min(start, end) <= u0 &&
              Math.max(start, end) >= u1 &&
              (Math.abs(back - mid) - depth / 2) * cpp >= -1 &&
              Math.abs(back - r.at) * cpp >= 48 &&
              Math.abs(back - r.at) * cpp <= 75
            );
          }),
      );
      if (!front) continue;
      const [x, y] = xy((u0 + u1) / 2, mid);
      const room = layout.rooms.findIndex((r) =>
        insidePolygon(r.polygon, (x - (b.minX + b.maxX) / 2) * cpp, (y - (b.minY + b.maxY) / 2) * cpp),
      );
      if (room < 0) continue;
      const positive = front.at > mid;
      const rotation = a.vertical ? (positive ? 90 : 270) : positive ? 0 : 180;
      const [x1, y1] = xy(u0, Math.min(back!, front.at)),
        [x2, y2] = xy(u1, Math.max(back!, front.at));
      result.push({
        room: room + 1,
        items: [
          {
            key: 'kitchen_hob',
            box: [(y1 * 1000) / h, (x1 * 1000) / w, (y2 * 1000) / h, (x2 * 1000) / w],
            rotation,
          },
        ],
      });
    }
  return result;
}
