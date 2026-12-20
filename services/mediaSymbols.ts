import type { Point2D } from '../types';
import type { collectRuns } from './planLinework.ts';
import type { buildFloorPlanModel } from './floorPlanModel.ts';
import type { SymbolMatch } from './planRecognition.ts';

// A TV console needs a shallow U against a continuous solid wall, plus a
// narrower double line for the display at the rear, facing a detected sofa.
export function mediaConsoleInFront(
  sofa: SymbolMatch,
  runs: ReturnType<typeof collectRuns>,
  pieces: ReturnType<typeof buildFloorPlanModel>['pieces'],
  cpp: number,
  toImage: (point: Point2D) => Point2D,
  inRoom: (point: Point2D) => boolean,
): SymbolMatch | undefined {
  if (sofa.key !== 'living_sofa' || !sofa.footprint || runs.length > 3500 || pieces.length > 500) return;
  const vertical = sofa.rotation % 180 !== 0;
  const sign = sofa.rotation >= 180 ? 1 : -1;
  const project = (p: Point2D) => (vertical ? [p.y, p.x] : [p.x, p.y]);
  const point = (u: number, v: number) => (vertical ? { x: v, y: u } : { x: u, y: v });
  const [u, v] = project(sofa.center);
  const along = runs.filter(
    (l) => l.vertical === vertical && l.thickness * cpp <= 4 && (l.end - l.start) * cpp >= 65,
  );
  const sides = runs.filter((l) => l.vertical !== vertical && l.thickness * cpp <= 4);
  const matches: SymbolMatch[] = [];
  for (const face of along) {
    const width = (face.end - face.start) * cpp;
    const gap = (face.at - v) * sign * cpp - sofa.footprint.depth / 2;
    const mid = (face.start + face.end) / 2;
    if (
      width < 115 ||
      width > 300 ||
      gap < 115 ||
      gap > 480 ||
      Math.abs(mid - u) * cpp > 0.35 * sofa.footprint.width
    )
      continue;
    for (const wall of pieces) {
      if (wall.opening || Math.abs(vertical ? Math.cos(wall.angle) : Math.sin(wall.angle)) > 0.01) continue;
      const [wu, wv] = project(toImage({ x: wall.x, y: wall.z }));
      if (Math.abs(wu - mid) * cpp + width / 2 > wall.length / 2 + 1) continue;
      const rear = wv - (sign * wall.thickness) / (2 * cpp);
      const depth = (rear - face.at) * sign * cpp;
      if (depth < 26 || depth > 57) continue;
      const center = point(mid, (face.at + rear) / 2);
      if (
        !inRoom(center) ||
        ![face.start, face.end].every(
          (edge) =>
            inRoom(point(edge, face.at)) &&
            sides.some(
              (l) =>
                Math.abs(l.at - edge) * cpp < 3 &&
                Math.abs((sign > 0 ? l.start : l.end) - face.at) * cpp < 4 &&
                ((sign > 0 ? l.end : l.start) - rear) * sign * cpp >= -3,
            ),
        )
      )
        continue;
      const panels = along.filter((l) => {
        const fromWall = (rear - l.at) * sign * cpp;
        const ratio = ((l.end - l.start) * cpp) / width;
        return (
          fromWall >= 1 &&
          fromWall <= depth * 0.52 &&
          ratio >= 0.43 &&
          ratio <= 0.9 &&
          Math.abs((l.start + l.end) / 2 - mid) * cpp < 6
        );
      });
      const screen = panels.find((a) =>
        panels.some((b) => {
          const spacing = (b.at - a.at) * cpp;
          return (
            spacing >= 2.5 &&
            spacing <= 11 &&
            Math.max(Math.abs(a.start - b.start), Math.abs(a.end - b.end)) * cpp < 4
          );
        }),
      );
      if (!screen) continue;
      const ratio = ((screen.end - screen.start) * cpp) / width;
      matches.push({
        key: 'living_tv_console',
        center,
        rotation: sofa.rotation,
        scale: 1,
        footprint: { width: Math.round(width * 10) / 10, depth: Math.round(depth * 10) / 10 },
        profile: {
          kind: 'media',
          screenWidthRatio: ratio,
          screenWidthCm: Math.round(width * ratio * 10) / 10,
        },
      });
      break;
    }
  }
  return matches.length === 1 ? matches[0] : undefined;
}
