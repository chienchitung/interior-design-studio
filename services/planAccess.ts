import type { EmptySpaceLayout, EmptySpaceOpening, EmptySpaceRoom } from '../types';
import { buildFloorPlanModel } from './floorPlanModel.ts';
import { insidePolygon, isolatedRooms } from './planRooms.ts';

export type PanelSide = 'start' | 'end';
export interface AccessReview {
  opening: EmptySpaceOpening;
  room: EmptySpaceRoom;
  neighbor: EmptySpaceRoom;
  vertical: boolean;
  balcony: boolean;
  passage: number;
}

function sides(layout: EmptySpaceLayout, o: EmptySpaceOpening, offset = 0) {
  const c = Math.cos(o.rotation),
    s = Math.sin(o.rotation);
  return [-1, 1].map((d) =>
    layout.rooms.find((r) => insidePolygon(r.polygon, o.x + offset * c - d * s, o.y + offset * s + d * c)),
  );
}

// Only suggest a change where both panels separate the same two rooms.
// Sliding tracks alone can't tell a window from a full-height patio door.
export function accessReviews(layout: EmptySpaceLayout): AccessReview[] {
  if (layout.locked || !layout.openings.some((o) => o.panelSplit)) return [];
  const { pieces, warnings } = buildFloorPlanModel(layout, 260);
  const isolated = new Set(isolatedRooms(layout.rooms, pieces));
  const reviews: AccessReview[] = [];
  for (const o of layout.openings) {
    const split = o.panelSplit;
    if (
      !split ||
      o.type !== 'window' ||
      o.reviewStatus !== 'pending' ||
      o.sillHeightCm !== undefined ||
      o.heightCm !== undefined ||
      warnings.includes(o.id) ||
      !o.pixel ||
      !o.hostWallId ||
      ![0, Math.PI / 2].includes(o.rotation)
    )
      continue;
    const host = layout.walls.find((w) => w.id === o.hostWallId);
    if (!host || host.controlPoints?.length || (host.x1 !== host.x2 && host.y1 !== host.y2)) continue;
    const passage = Math.min(split, 1 - split) * o.widthCm;
    if (passage < 58 || passage > 160) continue;
    const pair = sides(layout, o);
    const room = pair.find((r) => r && isolated.has(r));
    const neighbor = pair.find((r) => r && r.id.startsWith('auto-') && !isolated.has(r));
    if (
      !room ||
      !neighbor ||
      [-0.42, 0.42].some((t) => sides(layout, o, t * o.widthCm).some((r, i) => r !== pair[i]))
    )
      continue;
    if (layout.openings.some((door) => door.type === 'door' && sides(layout, door).includes(room))) continue;
    const vertical = o.rotation === Math.PI / 2;
    const across = room.polygon.map((p) => (vertical ? p.x : p.y));
    const along = room.polygon.map((p) => (vertical ? p.y : p.x));
    const depth = Math.max(...across) - Math.min(...across);
    const length = Math.max(...along) - Math.min(...along);
    const balcony =
      depth >= 70 &&
      depth <= 220 &&
      length > 1.6 * depth &&
      layout.openings.some((w) => {
        if (
          w.type !== 'window' ||
          w.rotation !== o.rotation ||
          w.widthCm < length * 0.45 ||
          Math.abs(Math.abs(vertical ? w.x - o.x : w.y - o.y) - depth) > 3
        )
          return false;
        const adjacent = sides(layout, w);
        return adjacent.includes(room) && adjacent.includes(undefined);
      });
    reviews.push({ opening: o, room, neighbor, vertical, balcony, passage });
  }
  return reviews;
}

// Preserve the original overall span, including in image space after calibration.
// The moving panel can only stack over the shorter of the two glazed panels.
export function applyAccess(layout: EmptySpaceLayout, choices: Record<string, PanelSide>): EmptySpaceLayout {
  if (!Object.keys(choices).length) return layout;
  const used = new Set<string>();
  let openings = layout.openings;
  for (const { opening: o, room, passage, vertical } of accessReviews(layout)) {
    const side = choices[o.id];
    if ((side !== 'start' && side !== 'end') || used.has(room.id)) continue;
    const fixedId = o.id + '-fixed';
    if (openings.some((p) => p.id === fixedId)) continue;
    const segment = (door: boolean): EmptySpaceOpening => {
      const widthCm = door ? passage : o.widthCm - passage;
      const delta = ((o.widthCm - widthCm) / 2) * ((side === 'start') === door ? -1 : 1);
      const dx = vertical ? 0 : delta,
        dy = vertical ? delta : 0;
      const cpp = layout.scale.cmPerPixel;
      return {
        ...o,
        id: door ? o.id : fixedId,
        type: door ? 'door' : 'window',
        openingStyle: door ? 'sliding' : undefined,
        x: o.x + dx,
        y: o.y + dy,
        widthCm,
        sillHeightCm: door ? undefined : 0,
        panelSplit: undefined,
        fixedPanelFor: door ? undefined : o.id,
        reviewStatus: 'confirmed',
        pixel: {
          centerX: o.pixel!.centerX + dx / cpp,
          centerY: o.pixel!.centerY + dy / cpp,
          spanPx: widthCm / cpp,
        },
      };
    };
    const next = openings.flatMap((p) => (p === o ? [segment(true), segment(false)] : [p]));
    const { warnings } = buildFloorPlanModel({ walls: layout.walls, openings: next }, 260);
    if (warnings.includes(o.id) || warnings.includes(fixedId)) continue;
    openings = next;
    used.add(room.id);
  }
  if (openings === layout.openings) return layout;
  return {
    ...layout,
    openings,
    issues: layout.issues.map((i) =>
      i.id === 'openings-detected'
        ? {
            ...i,
            title: `目前有 ${openings.length} 個開口`,
            detail: '推拉門已保留另一扇玻璃，請核對實際開口與高度。',
          }
        : i,
    ),
  };
}
