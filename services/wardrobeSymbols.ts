import type { EmptySpaceLayout } from '../types';
import type { collectRuns } from './planLinework';
import { insidePolygon } from './planRooms.ts';

// A hanging rail runs along the centre of a closet. Look for both end panels,
// two long sides and repeated separated slanted strokes crossing the rail.
// All geometric tolerances below are centimetres or fractions of the cabinet.
export function wardrobeCandidates(
  layout: EmptySpaceLayout,
  mask: Uint8Array,
  runs: ReturnType<typeof collectRuns>,
) {
  const { widthPx: w, heightPx: h, drawingBoundsPx: b } = layout.sourceImage;
  const cpp = layout.scale.cmPerPixel;
  const output: { room: number; items: { key: 'wardrobe'; box: number[]; rotation: number }[] }[] = [];
  if (runs.length > 3500 || cpp < 0.25 || cpp > 1.6) return output;
  const panels = runs.filter(
    (r) => r.thickness * cpp <= 5 && (r.end - r.start) * cpp >= 43 && (r.end - r.start) * cpp <= 78,
  );
  if (panels.length > 400) return output;
  let tried = 0;
  for (const rail of runs) {
    const length = (rail.end - rail.start) * cpp;
    if (length < 54 || length > 252 || rail.thickness * cpp > 5) continue;
    const caps = panels.filter(
      (r) => r.vertical !== rail.vertical && Math.abs((r.start + r.end) / 2 - rail.at) * cpp < 5,
    );
    const ends = [rail.start, rail.end].map(
      (u) =>
        caps
          .filter((c) => Math.abs(c.at - u) * cpp < 7)
          .sort((a, b) => Math.abs(a.at - u) - Math.abs(b.at - u))[0],
    );
    const [a, z] = ends;
    if (!a || !z || Math.max(Math.abs(a.start - z.start), Math.abs(a.end - z.end)) * cpp > 6) continue;
    if (++tried > 160) break;
    const lo = (a.start + z.start) / 2,
      hi = (a.end + z.end) / 2;
    const depth = hi - lo;
    const xy = (u: number, v: number) => (rail.vertical ? [v, u] : [u, v]);
    const ink = (u: number, v: number) => {
      const [x, y] = xy(Math.round(u), Math.round(v));
      return x >= 0 && x < w && y >= 0 && y < h && mask[y * w + x] === 1;
    };
    const sides = [lo, hi].every((v) => {
      let hits = 0;
      for (let k = 1; k < 20; k++) {
        const u = a.at + ((z.at - a.at) * k) / 20;
        for (let j = -Math.ceil(3 / cpp); j <= Math.ceil(3 / cpp); j++)
          if (ink(u, v + j)) {
            hits++;
            break;
          }
      }
      return hits >= 16;
    });
    if (!sides) continue;
    let stripes = 0;
    for (let u = Math.ceil(a.at + depth * 0.12); u < z.at - depth * 0.12; u++) {
      // Ignore horizontal dividers and dense fills.
      const samples = [-0.41, -0.32, -0.23, -0.14, 0.14, 0.23, 0.32, 0.41];
      if (samples.filter((t) => ink(u, rail.at + t * depth)).length >= 5) continue;
      const hit = [-0.31, -0.24, -0.17, 0.17, 0.24, 0.31].some((slope) => {
        let score = 0;
        for (const t of samples) {
          const row = u + slope * depth * t,
            col = rail.at + t * depth;
          if (ink(row, col) || ink(row - 1, col) || ink(row + 1, col)) score++;
        }
        return score >= 7;
      });
      if (hit) {
        stripes++;
        u += Math.floor(8 / cpp);
      }
    }
    if (stripes < Math.max(3, Math.ceil(length / 38))) continue;
    const [x, y] = xy((a.at + z.at) / 2, (lo + hi) / 2);
    const px = (x - (b.minX + b.maxX) / 2) * cpp,
      py = (y - (b.minY + b.maxY) / 2) * cpp;
    const index = layout.rooms.findIndex((r) => insidePolygon(r.polygon, px, py));
    if (index < 0) continue;
    const room = layout.rooms[index];
    // Prefer the face opening into the room. The user can rotate it in 3D.
    const positive = rail.vertical
      ? insidePolygon(room.polygon, px + (depth * cpp) / 2 + 20, py)
      : insidePolygon(room.polygon, px, py + (depth * cpp) / 2 + 20);
    const [x1, y1] = xy(a.at, lo),
      [x2, y2] = xy(z.at, hi);
    output.push({
      room: index + 1,
      items: [
        {
          key: 'wardrobe',
          rotation: rail.vertical ? (positive ? 90 : 270) : positive ? 0 : 180,
          box: [(y1 * 1000) / h, (x1 * 1000) / w, (y2 * 1000) / h, (x2 * 1000) / w],
        },
      ],
    });
  }
  return output;
}
