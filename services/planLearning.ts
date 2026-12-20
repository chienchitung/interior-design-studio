import type { EmptySpaceLayout, EmptySpaceRoom } from '../types';
import { roomBias, roomLabels, roomTrees } from './roomWeights.ts';
export { inferPlanScale, scaleFromGaps } from './doorScale.ts';
import { polygonAreaSqM } from './spaceSummary.ts';

// Traced polygons follow wall centre lines. On supported edges the inner
// wall face is half a wall thickness farther from the drawing boundary.
function faceInset(layout: EmptySpaceLayout, horizontal: boolean, axis: number, start: number, end: number) {
  let overlap = 0,
    inset = 0;
  for (const wall of layout.walls) {
    const [a, b, c, d] = horizontal
      ? [wall.x1, wall.x2, wall.y1, wall.y2]
      : [wall.y1, wall.y2, wall.x1, wall.x2];
    if (wall.controlPoints?.length || c !== axis || d !== axis) continue;
    const shared = Math.min(end, Math.max(a, b)) - Math.max(start, Math.min(a, b));
    if (shared > overlap) {
      overlap = shared;
      inset = wall.thicknessCm / 2;
    }
  }
  return inset;
}

// Match scripts/learning/train.py. Use the full drawing bounds, even when
// only a few of the rooms could be closed. Polygon coordinates are in cm.
export function roomFeatures(layout: EmptySpaceLayout, room: EmptySpaceRoom) {
  const { minX, minY, maxX, maxY } = layout.bounds;
  const width = maxX - minX,
    height = maxY - minY;
  const long = Math.max(width, height);
  const xs = room.polygon.map((p) => p.x),
    ys = room.polygon.map((p) => p.y);
  const left = Math.min(...xs),
    right = Math.max(...xs),
    top = Math.min(...ys),
    bottom = Math.max(...ys);
  const w = right - left,
    h = bottom - top;
  const area = polygonAreaSqM(room.polygon);
  if (!(width > 0 && height > 0 && w > 0 && h > 0 && area >= 1.2 && area <= 120)) return;
  const inset = Math.min(
    left - minX + faceInset(layout, false, left, top, bottom),
    top - minY + faceInset(layout, true, top, left, right),
    maxX - right + faceInset(layout, false, right, top, bottom),
    maxY - bottom + faceInset(layout, true, bottom, left, right),
  );
  const offset = Math.max(
    Math.abs((left + right - minX - maxX) / width),
    Math.abs((top + bottom - minY - maxY) / height),
  );
  return [
    area,
    Math.min(w, h) / Math.max(w, h),
    (area * 10000) / long ** 2,
    (area * 10000) / (w * h),
    inset / long,
    offset,
    Math.min(width, height) / long,
  ];
}

export function roomProbabilities(features: number[]) {
  if (features.length !== 7 || !features.every(Number.isFinite)) return;
  const scores = roomBias.slice();
  // One pre-order tree per class per boosting round. Splits contain the
  // feature, threshold and right offset. Leaves contain the logit increment.
  for (let i = 0; i < roomTrees.length; i++) {
    const tree = roomTrees[i];
    let j = 0;
    while (tree[j] !== -1) j += features[tree[j]] <= tree[j + 1] ? 3 : tree[j + 2];
    scores[i % scores.length] += tree[j + 1];
  }
  const peak = Math.max(...scores);
  const weights = scores.map((s) => Math.exp(s - peak));
  const total = weights.reduce((sum, w) => sum + w, 0);
  return weights.map((w) => w / total);
}

export function predictRoom(layout: EmptySpaceLayout, room: EmptySpaceRoom) {
  const features = roomFeatures(layout, room);
  const scores = features && roomProbabilities(features);
  if (!scores) return;
  const best = Math.max(...scores);
  return best >= 0.6 ? roomLabels[scores.indexOf(best)] : undefined;
}
