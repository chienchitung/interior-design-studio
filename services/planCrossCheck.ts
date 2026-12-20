import type { EmptySpaceLayout, EmptySpaceOpening, EmptySpaceIssue, Point2D, RoomFurniture } from '../types';
import { buildFloorPlanModel } from './floorPlanModel.ts';
import { imageCoordinate, reviewOpenings, withReviewedOpenings } from './planPrecision.ts';
import {
  alreadyPlaced,
  areaNumber,
  symbolOutline,
  canLabel,
  imagePoint,
  reviewMatches,
  sameSymbol,
  symbolId,
  symbols,
  uses,
  type Suggestion,
  type SymbolMatch,
  type Use,
} from './planRecognition.ts';

type Change =
  | { kind: 'wall'; issue: EmptySpaceIssue }
  | { kind: 'opening'; before?: EmptySpaceOpening; after: EmptySpaceOpening }
  | { kind: 'use'; room: string; use: Use }
  | { kind: 'item'; room: string; before?: SymbolMatch; after: SymbolMatch };

export type Difference = Change & {
  id: string;
  title: string;
  local: string;
  ai: string;
  original: Point2D[];
  proposed: Point2D[];
};
export type Decisions = Record<string, 'local' | 'ai'>;
const distance = (a: Point2D, b: Point2D) => Math.hypot(a.x - b.x, a.y - b.y);
const cm = (value: number) => Math.round(value) + ' cm';
const openingLabel = (o: EmptySpaceOpening) => (o.type === 'door' ? '門' : '窗') + ' · ' + cm(o.widthCm);

function openingLine(layout: EmptySpaceLayout, o: EmptySpaceOpening) {
  return [-1, 1].map((sign) =>
    imagePoint(layout, {
      x: o.x + (sign * Math.cos(o.rotation) * o.widthCm) / 2,
      y: o.y + (sign * Math.sin(o.rotation) * o.widthCm) / 2,
    }),
  );
}

function itemBox(layout: EmptySpaceLayout, item: SymbolMatch) {
  const { center, rotation } = item;
  const { width, depth } = symbolOutline(layout, item);
  const half = 0.5;
  return [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ].map(([i, j]) => ({
    x: center.x + i * half * (rotation % 180 ? depth : width),
    y: center.y + j * half * (rotation % 180 ? width : depth),
  }));
}
function itemLabel(item: SymbolMatch) {
  const dims = item.footprint;
  return (
    symbols[item.key][0] +
    (dims ? ' · ' + Math.round(dims.width) + ' × ' + cm(dims.depth) : '') +
    ' · ' +
    item.rotation +
    '°'
  );
}

// Match instances before comparing sizes. Nearby repeated cabinets must not
// consume each other's match just because the model lists them in reverse order.
function pairItems(layout: EmptySpaceLayout, local: SymbolMatch[], ai: SymbolMatch[]) {
  const pairs = ai
    .flatMap((after) =>
      local.flatMap((before) => {
        const offset = distance(before.center, after.center) * layout.scale.cmPerPixel;
        const same = before.key === after.key;
        const short = Math.min(
          ...[before, after].map((i) =>
            Math.min(i.footprint?.width ?? symbols[i.key][1], i.footprint?.depth ?? symbols[i.key][2]),
          ),
        );
        if (!sameSymbol(layout, after, before) && offset > short * (same ? 0.55 : 0.26)) return [];
        return [{ after, before, offset, same }];
      }),
    )
    .sort((a, b) => Number(b.same) - Number(a.same) || a.offset - b.offset);
  const used = new Set<SymbolMatch>(),
    result = new Map<SymbolMatch, SymbolMatch>();
  for (const { before, after } of pairs)
    if (!used.has(before) && !result.has(after)) {
      used.add(before);
      result.set(after, before);
    }
  return result;
}

export function crossCheckPlan(
  layout: EmptySpaceLayout,
  local: Suggestion[],
  rows: unknown[],
  furniture: RoomFurniture = {},
) {
  const differences: Difference[] = [];
  let agreed = 0;
  const cpp = layout.scale.cmPerPixel;
  const ai = reviewMatches(layout, rows, true);
  for (const group of ai) {
    const index = layout.rooms.findIndex((r) => r.id === group.id);
    const room = layout.rooms[index];
    if (!room) continue;
    const base = local.find((g) => g.id === room.id);
    // A use inferred from AI's own furniture list isn't independent evidence.
    const explicitUse = rows
      .slice(0, 150)
      .some(
        (r) =>
          r &&
          typeof r === 'object' &&
          'room' in r &&
          r.room === index + 1 &&
          'use' in r &&
          r.use === group.use,
      );
    if (explicitUse && group.use && canLabel(layout, room)) {
      if (group.use === base?.use) agreed++;
      else
        differences.push({
          id: 'use/' + room.id + '/' + group.use,
          kind: 'use',
          room: room.id,
          use: group.use,
          title: '第 ' + areaNumber(room, index) + ' 區 · 房間用途',
          local: base?.use ? uses[base.use][0] : '未指定',
          ai: uses[group.use][0],
          original: [],
          proposed: room.polygon.map((p) => imagePoint(layout, p)),
        });
    }
    const pairs = pairItems(layout, base?.items ?? [], group.items);
    for (const candidate of group.items) {
      const before = pairs.get(candidate);
      // A single AI rectangle cannot describe e.g. a measured tabletop and
      // chairs. Accept its pose without throwing away the local geometry.
      const after = before?.key === candidate.key && before.profile && before.footprint
        ? { ...before, center: candidate.center, rotation: candidate.rotation }
        : candidate;
      if (
        alreadyPlaced(layout, furniture[room.id], after) ||
        (before && alreadyPlaced(layout, furniture[room.id], before))
      )
        continue;
      const offset = before ? distance(before.center, after.center) * cpp : 0;
      const resized =
        before?.footprint &&
        after.footprint &&
        (['width', 'depth'] as const).some(
          (k) =>
            Math.abs(before.footprint![k] - after.footprint![k]) > Math.max(6, before.footprint![k] * 0.12),
        );
      if (
        before &&
        before.key === after.key &&
        before.rotation === after.rotation &&
        !resized &&
        offset <= 8
      ) {
        agreed++;
        continue;
      }
      differences.push({
        id: 'item/' + room.id + '/' + symbolId(after),
        kind: 'item',
        room: room.id,
        before,
        after,
        title:
          '第 ' +
          areaNumber(room, index) +
          ' 區 · ' +
          (!before
            ? 'AI 補充家具'
            : before.key !== after.key
              ? '家具類型不同'
              : offset > 8
                ? '位置差約 ' + cm(offset)
                : resized
                  ? '家具尺寸不同'
                  : '家具方向不同'),
        local: before ? itemLabel(before) : '未辨識',
        ai: itemLabel(after),
        original: before ? itemBox(layout, before) : [],
        proposed: itemBox(layout, after),
      });
    }
  }
  if (layout.locked) return { agreed, differences };
  // Validate projections among AI observations first. Testing against the
  // existing cuts too early would silently discard every disagreement.
  const claimed = new Set<string>();
  for (const candidate of reviewOpenings({ ...layout, openings: [] }, rows)) {
    const near = layout.openings.filter(
      (o) =>
        o.hostWallId === candidate.hostWallId && distance(o, candidate) < (o.widthCm + candidate.widthCm) / 2,
    );
    if (near.length > 1) continue;
    const before = near[0];
    const offset = before ? distance(before, candidate) : 0;
    if (before) {
      if (claimed.has(before.id) || offset > Math.min(before.widthCm, candidate.widthCm) * 0.48) continue;
      claimed.add(before.id);
      if (
        before.type === candidate.type &&
        offset <= 6 &&
        Math.abs(before.widthCm - candidate.widthCm) <= Math.max(5, before.widthCm * 0.08)
      ) {
        agreed++;
        continue;
      }
      if (
        before.reviewStatus !== 'pending' ||
        before.heightCm !== undefined ||
        before.sillHeightCm !== undefined ||
        before.panelSplit ||
        before.fixedPanelFor
      )
        continue;
    }
    const after = before
      ? { ...(before.type === candidate.type ? before : {}), ...candidate, id: before.id }
      : candidate;
    const others = layout.openings.filter((o) => o !== before);
    if (
      others.some((o) => o.id === after.id) ||
      buildFloorPlanModel({ walls: layout.walls, openings: [...others, after] }, 260).warnings.includes(
        after.id,
      )
    )
      continue;
    differences.push({
      id: 'gap/' + candidate.id,
      kind: 'opening',
      before,
      after,
      title: !before
        ? 'AI 補充門窗'
        : before.type !== after.type
          ? '門窗類型不同'
          : offset > 6
            ? '開口位置差約 ' + cm(offset)
            : '開口寬度不同',
      local: before ? openingLabel(before) : '未辨識',
      ai: openingLabel(after),
      original: before ? openingLine(layout, before) : [],
      proposed: openingLine(layout, after),
    });
  }
  const seen = new Set<string>();
  const first = rows[0];
  const lines =
    first && typeof first === 'object' && 'wallLines' in first && Array.isArray(first.wallLines)
      ? first.wallLines.slice(0, 150)
      : [];
  for (const line of lines) {
    if (!Number.isInteger(line?.wall) || line.wall < 0 || line.wall > layout.walls.length) continue;
    const wall = layout.walls[line.wall - 1];
    if (wall?.controlPoints?.length || wall?.reviewStatus === 'confirmed') continue;
    const original = wall
      ? [imagePoint(layout, { x: wall.x1, y: wall.y1 }), imagePoint(layout, { x: wall.x2, y: wall.y2 })]
      : [];
    const absent = line.absent === true;
    const proposed: Point2D[] = [];
    let note = '疑似非牆線';
    if (!absent) {
      const a = imageCoordinate(layout, line.from),
        b = imageCoordinate(layout, line.to);
      if (!a || !b || distance(a, b) * cpp < 40) continue;
      proposed.push(a, b);
      note = '可能漏掉隔間';
      if (!wall) {
        const b = layout.sourceImage.drawingBoundsPx;
        if (proposed.some((p) => p.x < b.minX || p.y < b.minY || p.x > b.maxX || p.y > b.maxY)) continue;
        // A missing ID doesn't make an already traced wall a new partition.
        if (
          layout.walls.some((w) => {
            const start = imagePoint(layout, { x: w.x1, y: w.y1 }),
              end = imagePoint(layout, { x: w.x2, y: w.y2 });
            return proposed.every(
              (p) =>
                (distance(p, start) + distance(p, end) - distance(start, end)) * cpp < 1 &&
                Math.abs((p.x - start.x) * (end.y - start.y) - (p.y - start.y) * (end.x - start.x)) * cpp <=
                  Math.max(5, w.thicknessCm / 2) * distance(start, end),
            );
          })
        )
          continue;
      }
      if (wall) {
        const [start, end] = original;
        if (distance(start, b) < distance(start, a)) proposed.reverse();
        const delta = Math.max(distance(start, proposed[0]), distance(end, proposed[1])) * cpp;
        if (delta > Math.min(120, distance(start, end) * cpp * 0.5)) continue;
        if (delta <= Math.max(8, wall.thicknessCm * 0.5)) {
          if (!seen.has(wall.id)) agreed++;
          seen.add(wall.id);
          continue;
        }
        note = '端點最多差約 ' + cm(delta);
      }
    } else if (!wall) continue;
    const key =
      wall?.id ??
      proposed
        .map((p) => Math.round(p.x) + '-' + Math.round(p.y))
        .sort()
        .join('/');
    if (seen.has(key)) continue;
    seen.add(key);
    const id = 'cross-wall/' + key;
    const title = wall ? '牆線 ' + line.wall + ' · ' + note : note;
    differences.push({
      id,
      kind: 'wall',
      original,
      proposed,
      title,
      local: wall ? '牆長約 ' + cm(distance(original[0], original[1]) * cpp) : '未辨識',
      ai: absent ? '疑似非牆線' : '牆長約 ' + cm(distance(proposed[0], proposed[1]) * cpp),
      issue: {
        id,
        targetType: 'wall',
        targetId: wall?.id,
        severity: 'warning',
        title,
        detail: absent ? '請核對原圖上的牆線。' : '紫色虛線為 AI 判讀，請核對後手動調整。',
        referencePx: proposed,
      },
    });
  }
  return { agreed, differences };
}

export function resolveChecks(
  layout: EmptySpaceLayout,
  local: Suggestion[],
  differences: Difference[],
  decisions: Decisions,
) {
  const groups = layout.rooms.map(({ id }) => {
    const base = local.find((g) => g.id === id);
    return { id, use: base?.use, items: [...(base?.items ?? [])] };
  });
  const additions: EmptySpaceOpening[] = [];
  let next = layout;
  let applied = 0;
  for (const d of differences) {
    if (decisions[d.id] !== 'ai') continue;
    if (d.kind === 'wall') {
      if (layout.locked) continue;
      next = { ...next, issues: [d.issue, ...next.issues.filter((i) => i.id !== d.id)] };
    } else if (d.kind === 'opening') {
      if (layout.locked) continue;
      if (d.before) next = { ...next, openings: next.openings.map((o) => (o === d.before ? d.after : o)) };
      else additions.push(d.after);
    } else {
      const group = groups.find((g) => g.id === d.room);
      if (!group) continue;
      if (d.kind === 'use') group.use = d.use;
      else if (d.before) group.items = group.items.map((i) => (i === d.before ? d.after : i));
      else group.items.push(d.after);
    }
    applied++;
  }
  return { layout: withReviewedOpenings(next, additions), groups, applied };
}
