import { fixtureCandidates } from './fixtureSymbols.ts';
import { mediaConsoleInFront } from './mediaSymbols.ts';
import { coffeeTableInFront, measureDiningSet } from './tableSymbols.ts';
import { hobCandidates } from './hobSymbols.ts';
import { accessReviews } from './planAccess.ts';
import { buildFloorPlanModel, fitInitialPosition } from './floorPlanModel.ts';
import { wardrobeCandidates } from './wardrobeSymbols.ts';
import {toiletCandidates} from './sanitarySymbols.ts';
import { kindOf } from './furnitureSize.ts';
import { modules } from './kitchen.ts';
import type {
  EmptyRoomFurnishingKey,
  EmptySpaceLayout,
  EmptySpaceRoom,
  Point2D,
  RoomFurniture,
  PlanFurnitureProfile,
} from '../types';
import { insidePolygon } from './planRooms.ts';
import { collectRuns } from './planLinework.ts';

export const uses = {
  bedroom: ['臥室', 'Bedroom'],
  living: ['客廳', 'Living Room'],
  dining: ['餐廳', 'Dining Room'],
  combined: ['客餐廳', 'Living Room'],
  bath: ['衛浴', 'Bathroom'],
  kitchen: ['廚房', 'Kitchen'],
  office: ['書房', 'Home Office'],
  balcony: ['陽台', 'unknown'],
  laundry: ['洗衣區', 'laundry'],
  hall: ['走道', 'corridor'],
  storage: ['儲物間', 'storage'],
} as const;
export type Use = keyof typeof uses;

// Short label, typical symbol width and depth in cm, at zero rotation.
// The table symbol excludes chairs. The 3D model includes them.
export const symbols = {
  bedroom_bed: ['床', 162, 210],
  living_sofa: ['沙發', 234, 85],
  dining_set: ['餐桌椅', 125, 82],
  living_coffee_table: ['茶几', 84, 84],
  living_tv_console: ['電視櫃', 170, 32],
  office_desk: ['書桌椅', 115, 118],
  wardrobe: ['衣櫃', 128, 44],
  bookcase: ['書櫃', 145, 30],
  kitchen_sink: ['水槽櫃', modules.kitchen_sink.base.width, modules.kitchen_sink.base.depth],
  kitchen_hob: ['爐櫃', modules.kitchen_hob.base.width, modules.kitchen_hob.base.depth],
  kitchen_fridge: ['冰箱', modules.kitchen_fridge.base.width, modules.kitchen_fridge.base.depth],
  kitchen_base: ['下櫃', modules.kitchen_base.base.width, modules.kitchen_base.base.depth],
  bath_vanity: ['洗手台浴櫃', 92, 50],
  bath_toilet: ['馬桶', 42, 66],
  bath_tub: ['浴缸', 152, 76],
} as const satisfies Partial<Record<EmptyRoomFurnishingKey, readonly [string, number, number]>>;
export type SymbolKey = keyof typeof symbols;
export interface SymbolMatch {
  key: SymbolKey;
  center: Point2D;
  rotation: number;
  scale: number;
  profile?: PlanFurnitureProfile;
  // Image evidence for review only. Never persist this as a physical size.
  outlinePx?: { width: number; depth: number };
  footprint?: { width: number; depth: number };
}
export function symbolOutline(layout: EmptySpaceLayout, item: SymbolMatch) {
  if (item.outlinePx) return item.outlinePx;
  const k = item.scale / layout.scale.cmPerPixel;
  return {
    width: (item.footprint?.width ?? symbols[item.key][1]) * k,
    depth: (item.footprint?.depth ?? symbols[item.key][2]) * k,
  };
}

export function areaNumber(room: EmptySpaceRoom, index: number) {
  return room.name.match(/^區域\s*(\d+)$/)?.[1] ?? index + 1;
}

// Same symbol at nearby coordinates can come from several strokes or both
// recognition sources. Keep separate objects when their centres are distinct.
export function sameSymbol(
  layout: EmptySpaceLayout,
  item: SymbolMatch,
  other: Pick<SymbolMatch, 'key' | 'center'>,
) {
  if (item.key !== other.key) return false;
  const [, width, depth] = symbols[item.key];
  const distance =
    Math.hypot(item.center.x - other.center.x, item.center.y - other.center.y) * layout.scale.cmPerPixel;
  return distance < Math.min(width, depth) * item.scale * 0.45;
}

export function alreadyPlaced(
  layout: EmptySpaceLayout,
  room: RoomFurniture[string] | undefined,
  item: SymbolMatch,
) {
  return (
    room?.items.some((key) => {
      if (kindOf(key) !== item.key) return false;
      const center = room.transforms[key]?.planCenterPx;
      // Keep hand-placed items without an image anchor, just as before.
      return !center || sameSymbol(layout, item, { key: item.key, center });
    }) ?? false
  );
}

export function symbolId(item: SymbolMatch) {
  return [item.key, item.center.x, item.center.y].join('/');
}

export interface Suggestion {
  id: string;
  use?: Use;
  items: SymbolMatch[];
}

export function planOrigin(layout: EmptySpaceLayout) {
  const b = layout.sourceImage.drawingBoundsPx;
  return { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 };
}
export function imagePoint(layout: EmptySpaceLayout, p: Point2D) {
  const origin = planOrigin(layout);
  return { x: origin.x + p.x / layout.scale.cmPerPixel, y: origin.y + p.y / layout.scale.cmPerPixel };
}
export function modelPoint(layout: EmptySpaceLayout, p: Point2D) {
  const origin = planOrigin(layout);
  return { x: (p.x - origin.x) * layout.scale.cmPerPixel, y: (p.y - origin.y) * layout.scale.cmPerPixel };
}
export function canLabel(layout: EmptySpaceLayout, room: EmptySpaceRoom) {
  return !layout.locked && (!room.type || room.type === 'unknown') && /^區域\s*\d+$/.test(room.name);
}

function inferUse(items: SymbolMatch[]): Use | undefined {
  const has = (k: SymbolKey) => items.some((item) => item.key === k);
  if (has('bedroom_bed')) return 'bedroom';
  if (has('living_sofa')) return has('dining_set') ? 'combined' : 'living';
  if (has('bath_toilet') || has('bath_tub') || has('bath_vanity')) return 'bath';
  if (has('kitchen_hob')) return 'kitchen';
  if (has('dining_set')) return 'dining';
}

export type SymbolBox = [number, number, number, number];
export function validSymbolBox(box: unknown): box is SymbolBox {
  return (
    Array.isArray(box) && box.length === 4 &&
    box.every((v) => typeof v === 'number' && v >= 0 && v <= 1000) &&
    box[0] < box[2] && box[1] < box[3]
  );
}

export function measureSymbolBox(
  layout: EmptySpaceLayout, key: SymbolKey, [top, left, bottom, right]: SymbolBox, angle: number,
  aiReview: boolean,
) {
  const { widthPx, heightPx } = layout.sourceImage;
  const rotation = [0, 90, 180, 270].includes(angle) ? angle : 0;
  let w = ((right - left) * widthPx * layout.scale.cmPerPixel) / 1000;
  let h = ((bottom - top) * heightPx * layout.scale.cmPerPixel) / 1000;
  if (rotation % 180) [w, h] = [h, w];
  const [, sw, sh] = symbols[key];
  // Single beds and corner sofas vary well beyond the rectangular catalog
  // models. Allow more uncertainty only for an uncalibrated AI preview.
  const estimated = aiReview && layout.scale.confidence === 'estimated';
  const minWidth = estimated && key === 'bedroom_bed' ? 0.3 : 0.4;
  const maxDepth = estimated && key === 'living_sofa' ? 3 : 2;
  if (w / sw < minWidth || w / sw > 2 || h / sh < 0.4 || h / sh > maxDepth) return;
  return { w, h, rotation };
}

// Both sources use normalized image coordinates. Room numbers are one-based,
// never model-generated storage keys. Do not trust furniture outside its room.
export function reviewMatches(layout: EmptySpaceLayout, raw: unknown, aiReview = false): Suggestion[] {
  const result = layout.rooms.map((r): Suggestion => ({ id: r.id, items: [] }));
  if (!Array.isArray(raw)) return [];
  const { widthPx, heightPx } = layout.sourceImage;
  for (const row of raw.slice(0, 150)) {
    if (!Number.isInteger(row?.room) || row.room < 1 || row.room > result.length) continue;
    const group = result[row.room - 1],
      room = layout.rooms[row.room - 1];
    if (typeof row.use === 'string' && Object.hasOwn(uses, row.use)) group.use = row.use as Use;
    if (!Array.isArray(row.items)) continue;
    for (const item of row.items.slice(0, 24)) {
      if (typeof item?.key !== 'string' || !Object.hasOwn(symbols, item.key)) continue;
      const key = item.key as SymbolKey;

      if (!validSymbolBox(item.box)) continue;
      const [top, left, bottom, right] = item.box;
      const center = { x: ((left + right) * widthPx) / 2000, y: ((top + bottom) * heightPx) / 2000 };
      const pt = modelPoint(layout, center);
      if (!insidePolygon(room.polygon, pt.x, pt.y)) continue;
      const size = measureSymbolBox(layout, key, item.box, item.rotation, aiReview);
      if (!size) continue;
      const { w, h, rotation } = size;
      // A top view cannot determine height. A dining symbol only describes the
      // tabletop, so keep the catalog dimensions of the entire set with chairs.
      const match: SymbolMatch = { key, center, rotation, scale: 1 };
      if (aiReview && (layout.scale.confidence !== 'calibrated' || key === 'dining_set')) {
        match.outlinePx = { width: w / layout.scale.cmPerPixel, depth: h / layout.scale.cmPerPixel };
      }
      if (layout.scale.confidence === 'calibrated' && key !== 'dining_set') {
        match.footprint = { width: Math.round(w * 10) / 10, depth: Math.round(h * 10) / 10 };
      }
      if (!group.items.some((other) => sameSymbol(layout, match, other))) group.items.push(match);
    }
  }
  for (const group of result) group.use ??= inferUse(group.items);
  return result.filter((g) => g.use || g.items.length);
}

// Look for parallel outlines with matching ends. Side rails plus an inset seam,
// a sofa cushion divider or chairs on opposite sides are required as evidence.
export function readFurnitureLines(layout: EmptySpaceLayout, runs: ReturnType<typeof collectRuns>) {
  const cpp = layout.scale.cmPerPixel;
  const { widthPx, heightPx } = layout.sourceImage;
  const lines = runs.filter((l) => l.thickness * cpp <= 4);
  if (lines.length > 3500) return [];
  const candidates = [];
  // Dense hatching can produce thousands of parallel strokes. Bound the
  // expensive rail/seam searches on the main thread.
  let checks = 0;
  for (const vertical of [false, true]) {
    const along = lines.filter((l) => l.vertical === vertical && (l.end - l.start) * cpp >= 65);
    const cross = lines.filter((l) => l.vertical !== vertical);
    for (const a of along) {
      const width = (a.end - a.start) * cpp;
      if (width > 320) continue;
      for (const b of along) {
        const depth = (b.at - a.at) * cpp;
        if (
          depth < 60 ||
          depth > 220 ||
          Math.max(Math.abs(a.start - b.start), Math.abs(a.end - b.end)) * cpp > 12
        )
          continue;
        if (++checks > 4000) return reviewMatches(layout, candidates);
        const side = (x: number) =>
          cross.some(
            (c) => Math.abs(c.at - x) * cpp < 10 && c.start <= a.at + 12 / cpp && c.end >= b.at - 12 / cpp,
          );
        if (!side(a.start) || !side(a.end)) continue;
        const seam = (at: number, lo: number, hi: number) =>
          along.some(
            (c) =>
              Math.abs(c.start - a.start) * cpp < 24 &&
              Math.abs(c.end - a.end) * cpp < 24 &&
              Math.abs(c.at - at) * cpp > lo &&
              Math.abs(c.at - at) * cpp < hi,
          );
        let key: SymbolKey,
          rotation = 0,
          head = a.at,
          foot = b.at;
        if (
          width >= 116 &&
          width <= 205 &&
          depth >= 136 &&
          depth <= 205 &&
          depth / width > 0.78 &&
          depth / width < 1.55
        ) {
          const bottom = seam(b.at, 1, 6),
            top = seam(a.at, 1, 6);
          if (bottom === top) continue;
          key = 'bedroom_bed';
          if (bottom) head -= 32 / cpp;
          else {
            foot += 32 / cpp;
            rotation = 180;
          }
        } else if (width >= 165 && depth <= 110 && width / depth > 1.9 && width / depth < 3.8) {
          if (
            !cross.some(
              (c) =>
                c.at > a.start + (a.end - a.start) * 0.24 &&
                c.at < a.end - (a.end - a.start) * 0.24 &&
                Math.abs(c.start - a.at) * cpp < 26 &&
                Math.abs(c.end - b.at) * cpp < 26,
            )
          )
            continue;
          key = 'living_sofa';
          rotation = seam(a.at, 8, 24) ? 180 : 0;
        } else if (width >= 110 && width < 205 && depth <= 103 && width / depth > 1.28) {
          const chairs = (at: number, sign: number) =>
            [0.25, 0.75].every((f) =>
              lines.some((c) => {
                if (c.vertical !== vertical) return false;
                const offset = (c.at - at) * sign * cpp;
                const length = (c.end - c.start) * cpp;
                return (
                  offset > 14 &&
                  offset < 50 &&
                  length > 24 &&
                  length < 65 &&
                  Math.abs((c.end + c.start) / 2 - (a.start + (a.end - a.start) * f)) * cpp < 13
                );
              }),
            );
          if (!chairs(a.at, -1) || !chairs(b.at, 1)) continue;
          key = 'dining_set';
        } else continue;
        const [x, y, x2, y2] = vertical ? [head, a.start, foot, a.end] : [a.start, head, a.end, foot];
        const point = modelPoint(layout, { x: (x + x2) / 2, y: (y + y2) / 2 });
        const room = layout.rooms.findIndex((r) => insidePolygon(r.polygon, point.x, point.y)) + 1;
        if (room)
          candidates.push({
            room,
            items: [
              {
                key,
                box: [
                  (y * 1000) / heightPx,
                  (x * 1000) / widthPx,
                  (y2 * 1000) / heightPx,
                  (x2 * 1000) / widthPx,
                ],
                rotation: vertical ? rotation + 90 : rotation,
              },
            ],
          });
      }
    }
  }
  return reviewMatches(layout, candidates);
}

export function readLocalSymbols(layout: EmptySpaceLayout, canvas: HTMLCanvasElement) {
  const { width, height } = canvas;
  const pixels = canvas.getContext('2d')!.getImageData(0, 0, width, height).data;
  const mask = new Uint8Array(width * height);
  for (let i = 0; i < mask.length; i++) mask[i] = Number(pixels[i * 4] < 190 && pixels[i * 4 + 3] > 90);
  const runs = collectRuns(mask, width, height, Math.max(12, Math.round(18 / layout.scale.cmPerPixel)));
  const local = readFurnitureLines(layout, runs);
  const pieces = layout.scale.confidence === 'calibrated' && layout.walls?.length
    ? buildFloorPlanModel(layout, 260).pieces : [];
  if (layout.scale.confidence === 'calibrated') {
    for (const group of local) {
      const room = layout.rooms.find(r => r.id === group.id)!;
      const contains = (point: Point2D) => {
        const p = modelPoint(layout, point);
        return insidePolygon(room.polygon, p.x, p.y);
      };
      group.items = group.items.map(item =>
        item.key === 'dining_set' ? measureDiningSet(item, runs, layout.scale.cmPerPixel) : item,
      );
      for (const sofa of group.items.filter(i => i.key === 'living_sofa').slice(0, 4)) {
        const table = coffeeTableInFront(sofa, mask, runs, layout, contains);
        const consoleUnit = mediaConsoleInFront(
          sofa, runs, pieces, layout.scale.cmPerPixel, p => imagePoint(layout, p), contains,
        );
        for (const match of [table, consoleUnit]) {
          if (match && !group.items.some(i => sameSymbol(layout, match, i))) group.items.push(match);
        }
      }
    }
  }
  const closets = reviewMatches(layout, wardrobeCandidates(layout, mask, runs));
  const kitchens = reviewMatches(layout, hobCandidates(layout, mask, runs));
  const sanitary = reviewMatches(layout, toiletCandidates(layout, mask, runs));
  // Do not mix sanitaryware into a room with clear living or sleeping symbols.
  const groups = [...local, ...sanitary.filter((g) => !local.some((r) => r.id === g.id))];
  for (const closet of closets) {
    const group = groups.find(g => g.id === closet.id);
    if (!group) groups.push(closet);
    else if (group.use !== 'bath') group.items.push(...closet.items);
  }
  for (const kitchen of kitchens) {
    const group = groups.find(g => g.id === kitchen.id);
    if (!group) groups.push(kitchen);
    // Keep an open-plan living/dining area intact even when a hob is present.
    else if (group.use !== 'bath' && group.use !== 'bedroom') {
      group.items.push(...kitchen.items);
      group.use ??= kitchen.use;
    }
  }
  for (const extra of fixtureCandidates(layout, mask, runs, pieces, groups, p => imagePoint(layout, p))) {
    const group = groups.find(g => g.id === extra.id);
    if (!group) groups.push(extra);
    else {
      group.use ??= extra.use;
      for (const item of extra.items) {
        if (!group.items.some(other => sameSymbol(layout, item, other))) group.items.push(item);
      }
    }
  }
  for (const { room, balcony } of accessReviews(layout)) {
    if (balcony && !groups.some(g => g.id === room.id)) groups.push({id:room.id,use:'balcony',items:[]});
  }
  return groups;
}

export function applySuggestions(layout: EmptySpaceLayout, furniture: RoomFurniture, groups: Suggestion[]) {
  const next = { ...furniture };
  const names = new Set(layout.rooms.map((room) => room.name));
  const rooms = layout.rooms.map((room) => {
    const group = groups.find((g) => g.id === room.id);
    if (!group) return room;
    const original = furniture[room.id] ?? { items: [], transforms: {} };
    const items = [...original.items],
      transforms = { ...original.transforms };
    const occupied: EmptySpaceLayout['bounds'][] = [];
    for (const item of group.items) {
      if (alreadyPlaced(layout, { items, transforms }, item)) continue;
      let key: EmptyRoomFurnishingKey = item.key;
      for (let i = 2; items.includes(key); i++) key = `${item.key}#${i}`;
      items.push(key);
      let originCm: Point2D | undefined;
      if (item.footprint && layout.walls?.length) {
        const center = modelPoint(layout, item.center);
        const { width, depth } = item.footprint;
        const halfX = (item.rotation % 180 ? depth : width) / 2;
        const halfY = (item.rotation % 180 ? width : depth) / 2;
        originCm = fitInitialPosition(layout, room.id, center.x, center.y, halfX, halfY, occupied, true);
        occupied.push({ minX: originCm.x - halfX, maxX: originCm.x + halfX,
          minY: originCm.y - halfY, maxY: originCm.y + halfY });
      }
      transforms[key] = {
        ...(originCm ? { planAnchorPx: imagePoint(layout, originCm) } : {}),
        planCenterPx: item.center,
        ...(item.profile ? { planProfile: item.profile } : {}),
        rotationDeg: item.rotation,
        scale: item.scale,
        ...(item.footprint ? { dimensions: { ...item.footprint } } : {}),
        offsetXcm: 0,
        offsetZcm: 0,
      };
    }
    if (items.length > original.items.length) next[room.id] = { items, transforms };
    if (!group.use || !canLabel(layout, room)) return room;
    const [label, type] = uses[group.use];
    let name: string = label;
    for (let i = 2; names.has(name); i++) name = label + ' ' + i;
    names.add(name);
    return { ...room, name, type: type as EmptySpaceRoom['type'] };
  });
  return { layout: { ...layout, rooms }, furniture: next };
}
