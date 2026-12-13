import type { EmptyRoomFurnishingKey, EmptySpaceLayout, RoomFurniture } from '../types';
import { buildFloorPlanModel, placementGeometry } from './floorPlanModel.ts';

export const kitchenShapes = { straight: '一字型', corner: 'L 型', wrap: 'ㄇ字型' };
export type KitchenShape = keyof typeof kitchenShapes;

function moduleSpec(name: string, width: number, depth: number, height: number, lift = 0) {
  return { name, base: { width, depth, height }, lift };
}
export const modules = {
  kitchen_base: moduleSpec('備餐下櫃', 80, 60, 88),
  kitchen_sink: moduleSpec('水槽櫃含龍頭', 80, 60, 110),
  kitchen_hob: moduleSpec('雙口爐櫃', 75, 60, 88),
  kitchen_upper: moduleSpec('吊櫃', 80, 35, 68, 148),
  kitchen_hood: moduleSpec('抽油煙機', 75, 44, 42, 158),
  kitchen_tall: moduleSpec('電器高櫃', 60, 60, 216),
  kitchen_fridge: moduleSpec('雙門冰箱', 75, 68, 185),
  kitchen_dishwasher: moduleSpec('洗碗機含檯面', 60, 60, 88),
  kitchen_island: moduleSpec('中島工作檯', 150, 80, 88),
};
export type KitchenKind = keyof typeof modules;
export function isKitchen(key: string): key is KitchenKind {
  return Object.hasOwn(modules, key);
}
export type KitchenPlan = { furniture: RoomFurniture[string]; shape: KitchenShape | null; notes: string[] };
type Box = EmptySpaceLayout['bounds'];
const overlaps = (a: Box, b: Box, pad = 0) =>
  a.minX < b.maxX + pad && a.maxX > b.minX - pad && a.minY < b.maxY + pad && a.maxY > b.minY - pad;
const rect = (x: number, y: number, w: number, d: number): Box => ({
  minX: x - w / 2,
  maxX: x + w / 2,
  minY: y - d / 2,
  maxY: y + d / 2,
});
type Slot = { side: number; along: number; width: number; window: boolean; kind: KitchenKind };
const shapes = Object.keys(kitchenShapes) as KitchenShape[];

// Run along the four inner faces in north, east, south, west order. The local
// cabinet front faces +Z. Keep corners, entrance landings and openings clear.
export function planKitchen(
  layout: EmptySpaceLayout,
  roomId: string,
  height: number,
  requested: KitchenShape = 'corner',
  island = false,
): KitchenPlan {
  const fail = (text: string): KitchenPlan => ({
    furniture: { items: [], transforms: {} },
    shape: null,
    notes: [text],
  });
  const room = layout.rooms.find((r) => r.id === roomId);
  if (
    !room ||
    room.polygon.length < 4 ||
    room.polygon.some((p, i) => {
      const q = room.polygon[(i + 1) % room.polygon.length];
      return p.x !== q.x && p.y !== q.y;
    })
  )
    return fail('自動配置適用於水平和垂直直牆圍成的房間。此區請逐件加入廚具。');
  if (layout.scale.confidence !== 'calibrated') return fail('請先校正平面圖比例。');
  const xs = room.polygon.map((p) => p.x),
    ys = room.polygon.map((p) => p.y);
  const x0 = Math.min(...xs),
    x1 = Math.max(...xs),
    y0 = Math.min(...ys),
    y1 = Math.max(...ys);
  if (height < 115 || Math.min(x1 - x0, y1 - y0) < 150) return fail('空間太小，請手動配置。');
  const { pieces, warnings } = buildFloorPlanModel(layout, height);
  if (warnings.length) return fail('請先核對未能建模的門窗。');
  const { outside } = placementGeometry(layout, roomId);
  // Check every segment of the room, including recessed corners. Only runs
  // along the outermost faces are candidates. Recesses stay open for access.
  const segments = room.polygon.map((a, i) => {
    const b = room.polygon[(i + 1) % room.polygon.length];
    const horizontal = a.y === b.y;
    const at = horizontal ? a.y : a.x;
    const start = Math.min(horizontal ? a.x : a.y, horizontal ? b.x : b.y);
    const end = Math.max(horizontal ? a.x : a.y, horizontal ? b.x : b.y);
    const run = pieces.filter((p) => {
      const along = horizontal ? p.x : p.z;
      return (
        Math.abs((horizontal ? p.z : p.x) - at) < 1 &&
        Math.abs(horizontal ? Math.sin(p.angle) : Math.cos(p.angle)) < 0.001 &&
        along + p.length / 2 > start &&
        along - p.length / 2 < end
      );
    });
    let cursor = start;
    const intervals = run
      .map((p) => [(horizontal ? p.x : p.z) - p.length / 2, (horizontal ? p.x : p.z) + p.length / 2])
      .sort((a, b) => a[0] - b[0]);
    for (const [lo, hi] of intervals) if (lo <= cursor + 2) cursor = Math.max(cursor, hi);
    return { horizontal, at, start, end, run, closed: cursor >= end - 2 };
  });
  if (segments.some((s) => !s.closed)) return fail('房間未沿牆閉合，請手動配置。');
  const sides = [y0, x1, y1, x0];
  const faces = sides.map((at, i) => segments.filter((s) => s.at === at && s.horizontal === (i % 2 === 0)));
  const walls = faces.map((face) => face.flatMap((s) => s.run));
  if (walls.some((run) => !run.length)) return fail('牆面不足，請手動配置。');
  // A thicker partition on the far side of a shared wall can protrude at a T joint.
  const edge = sides.map((at, i) => {
    const horizontal = i % 2 === 0;
    let thickness = Math.max(...walls[i].map((p) => p.thickness));
    for (const wall of layout.walls) {
      for (const [x, y] of [
        [wall.x1, wall.y1],
        [wall.x2, wall.y2],
      ]) {
        const along = horizontal ? x : y;
        if (Math.abs((horizontal ? y : x) - at) < 1 && faces[i].some((s) => along > s.start && along < s.end))
          thickness = Math.max(thickness, wall.thicknessCm);
      }
    }
    return at + [1, -1, -1, 1][i] * (thickness / 2 + 1);
  });
  const [north, east, south, west] = edge;
  const span = [east - west, south - north];
  if (Math.min(...span) < 140) return fail('櫃前通道不足，請手動配置。');
  const barriers = pieces.map((p) => {
    const c = Math.abs(Math.cos(p.angle)),
      s = Math.abs(Math.sin(p.angle));
    const reach = p.opening?.type === 'door' ? Math.max(90, p.length) : 0;
    const length = p.length + p.thickness + (reach ? 70 : 0),
      depth = p.thickness + 2 * reach;
    return {
      isDoor: reach > 0,
      box: rect(p.x, p.z, c * length + s * depth, s * length + c * depth),
      sill: p.sill,
    };
  });
  const boxAt = (side: number, along: number, width: number, depth: number) => {
    const cross = edge[side] + ([1, -1, -1, 1][side] * depth) / 2;
    return side % 2 ? rect(cross, along, depth, width) : rect(along, cross, width, depth);
  };
  const allowed = (box: Box, h: number) =>
    box.minX >= west - 0.01 &&
    box.maxX <= east + 0.01 &&
    box.minY >= north - 0.01 &&
    box.maxY <= south + 0.01 &&
    !outside(box) &&
    !barriers.some((b) => overlaps(box, b.box, 0.1) && b.sill < h + 1);
  // Windows are on the other side of the 1 cm wall clearance.
  const sill = (side: number, along: number, width: number) =>
    Math.min(
      Infinity,
      ...walls[side]
        .filter(
          (p) =>
            p.opening?.type === 'window' &&
            Math.abs((side % 2 ? p.z : p.x) - along) < (p.length + width) / 2 + p.thickness / 2 + 3.1,
        )
        .map((p) => p.sill),
    );
  for (let shapeIndex = shapes.indexOf(requested); shapeIndex >= 0; shapeIndex--) {
    const shape = shapes[shapeIndex];
    let best: Slot[] = [];
    let bestScore = -Infinity;
    for (let lead = 0; lead < 4; lead++) {
      if (shape === 'wrap' && span[lead % 2] < 218) continue;
      const sidesUsed = [
        lead,
        ...(shapeIndex > 0 ? [(lead + 1) % 4] : []),
        ...(shapeIndex > 1 ? [(lead + 3) % 4] : []),
      ];
      const slots: Slot[] = [];
      for (const side of sidesUsed) {
        const start = side % 2 ? north : west;
        const trim = side === lead ? 0 : 62;
        const lo = start + (side !== lead && [0, 3].includes(lead) ? trim : 0);
        const length = span[side % 2] - trim;
        if (length < 55) continue;
        const count = Math.max(1, Math.floor(length / 60.5)),
          step = length / count;
        const width = Math.floor((Math.min(step, 100) - 0.4) * 10) / 10;
        for (let i = 0; i < count; i++) {
          const along = lo + (i + 0.5) * step,
            box = boxAt(side, along, width, 60);
          if (!faces[side].some((s) => along - width / 2 >= s.start && along + width / 2 <= s.end)) continue;
          if (outside(boxAt(side, along, width, 120))) continue;
          const wh = sill(side, along, width);
          if (wh < 89 || !allowed(box, 88)) continue;
          slots.push({ side, along, width, window: wh !== Infinity, kind: 'kitchen_base' });
        }
      }
      if (!sidesUsed.every((i) => slots.some((s) => s.side === i))) continue;
      // The blind end of a corner cannot accommodate an appliance or open door.
      const usable = slots.filter((s) => {
        if (s.side !== lead) return true;
        const start = lead % 2 ? north : west;
        const end = start + span[lead % 2];
        return !sidesUsed
          .slice(1)
          .some((i) => ([0, 3].includes(i) ? s.along - start < 62 : end - s.along < 62));
      });
      const solid = usable.filter((s) => !s.window);
      const shortReturn = solid.find(
        (s) => s.side !== lead && slots.filter((t) => t.side === s.side).length === 1,
      );
      const sink =
        usable.find((s) => s.window && sill(s.side, s.along, s.width) >= 111) ?? shortReturn ?? solid[0];
      if (!sink) continue;
      sink.kind = 'kitchen_sink';
      const free = () => solid.filter((s) => s.kind === 'kitchen_base');
      const separated = free().filter((s) => s.side !== sink.side || Math.abs(s.along - sink.along) > 110);
      // Prefer a prep surface on both sides of the cooktop.
      const hob =
        separated.find((s) =>
          [-1, 1].every((sign) =>
            slots.some(
              (t) => t.side === s.side && (t.along - s.along) * sign > 0 && Math.abs(t.along - s.along) < 105,
            ),
          ),
        ) ??
        separated[0] ??
        free()[0];
      if (hob) hob.kind = 'kitchen_hob';
      // Keep a work surface between tall appliances and the hob.
      const tallSlots = () =>
        free().filter(
          (s) =>
            !hob || s.side !== hob.side || Math.abs(s.along - hob.along) - (s.width + hob.width) / 2 >= 30,
        );
      const fridge = tallSlots()
        .reverse()
        .find(
          (s) =>
            height >= 186 &&
            allowed(boxAt(s.side, s.along, s.width, 68), 185) &&
            !slots.some(
              (t) =>
                s.side !== t.side &&
                overlaps(boxAt(s.side, s.along, s.width, 68), boxAt(t.side, t.along, t.width, 60)),
            ),
        );
      if (fridge) fridge.kind = 'kitchen_fridge';
      if (slots.filter((s) => s.kind === 'kitchen_base').length >= 2) {
        const dish = usable.find(
          (s) => s.kind === 'kitchen_base' && s.side === sink.side && Math.abs(s.along - sink.along) < 105,
        );
        if (dish) dish.kind = 'kitchen_dishwasher';
      }
      const tall = tallSlots().at(-1);
      if (height >= 218 && slots.filter((s) => s.kind === 'kitchen_base').length >= 2 && tall)
        tall.kind = 'kitchen_tall';
      const score = slots.length + (hob ? 100 : 0) + (fridge ? 50 : 0) + (sink.window ? 10 : 0);
      if (score > bestScore) {
        bestScore = score;
        best = slots;
      }
    }
    if (!best.length || (shapeIndex > 0 && !best.some((s) => s.kind === 'kitchen_hob'))) continue;
    const furniture: RoomFurniture[string] = { items: [], transforms: {} };
    const occupied: Box[] = [];
    const add = (kind: KitchenKind, side: number, box: Box, width: number) => {
      let id: EmptyRoomFurnishingKey = kind;
      for (let n = 2; furniture.items.includes(id); n++) id = `${kind}#${n}`;
      furniture.items.push(id);
      furniture.transforms[id] = {
        originCm: { x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 },
        rotationDeg: [0, 270, 180, 90][side],
        scale: 1,
        offsetXcm: 0,
        offsetZcm: 0,
        dimensions: { width },
      };
    };
    for (const { kind, side, along, width, window } of best) {
      const box = boxAt(side, along, width, modules[kind].base.depth);
      add(kind, side, box, width);
      occupied.push(box);
      const upper = kind === 'kitchen_hob' ? 'kitchen_hood' : 'kitchen_upper';
      const m = modules[upper];
      if (
        !window &&
        kind !== 'kitchen_fridge' &&
        kind !== 'kitchen_tall' &&
        height >= m.lift + m.base.height + 1
      )
        add(upper, side, boxAt(side, along, width, m.base.depth), width);
    }
    const notes: string[] = [];
    if (room.reviewStatus === 'pending') notes.push('房間邊界待確認，請對照原圖核對牆線和門窗。');
    if (shape !== requested) notes.push('可用牆面不足，改用' + kitchenShapes[shape] + '。');
    if (island) {
      const w = modules.kitchen_island.base.width,
        d = modules.kitchen_island.base.depth;
      search: for (const rotated of [false, true]) {
        // Offset the island into free floor space when one side has cabinets.
        for (const offset of [0, 32, -32, 50, -50])
          for (const shift of [0, 32, -32, 50, -50]) {
            const box = rect(
              (east + west) / 2 + offset,
              (north + south) / 2 + shift,
              rotated ? d : w,
              rotated ? w : d,
            );
            if (
              box.minX - west < 90 ||
              east - box.maxX < 90 ||
              box.minY - north < 90 ||
              south - box.maxY < 90 ||
              outside({
                minX: box.minX - 90,
                maxX: box.maxX + 90,
                minY: box.minY - 90,
                maxY: box.maxY + 90,
              }) ||
              barriers.some((b) => overlaps(box, b.box, 90) && !b.isDoor) ||
              !allowed(box, 88) ||
              occupied.some((b) => overlaps(box, b, 90))
            )
              continue;
            add('kitchen_island', rotated ? 3 : 0, box, w);
            break search;
          }
      }
      if (!furniture.items.includes('kitchen_island'))
        notes.push('中島周圍無法預留 90 公分或會影響入口，已略過。');
    }
    const missing = (
      ['kitchen_hob', 'kitchen_hood', 'kitchen_fridge', 'kitchen_dishwasher', 'kitchen_tall'] as const
    )
      .filter((k) => !furniture.items.includes(k))
      .map((k) => modules[k].name);
    if (missing.length) notes.push('本次略過' + missing.join('、') + '。');
    return { furniture, shape, notes };
  }
  return fail('找不到可用的連續牆面，請手動配置。');
}
