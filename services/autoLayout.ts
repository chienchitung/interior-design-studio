import { hasOperatingArea, planRoutes } from './circulation.ts';
import type { EmptySpaceLayout, EmptySpaceRoom, FurnitureKind, RoomFurniture } from '../types';
import { buildFloorPlanModel, crosses, placementGeometry } from './floorPlanModel.ts';
import { applySuggestions, readLocalSymbols, type Use } from './planRecognition.ts';
import { predictRoom } from './planLearning.ts';
import { traceRooms } from './planRooms.ts';
import { createWalkSpace } from './walkSpace.ts';

export const roles = {
  living: '客餐廳',
  bedroom: '臥室',
  office: '書房',
  dining: '餐廳',
  kitchen: '廚房',
  bathroom: '衛浴',
  storage: '收納間',
  skip: '保留空間',
};
export type Role = keyof typeof roles;
const roleTypes: Partial<Record<NonNullable<EmptySpaceRoom['type']>, Role>> = {
  Bedroom: 'bedroom',
  'Living Room': 'living',
  'Studio Apartment': 'living',
  'Dining Room': 'dining',
  'Home Office': 'office',
  Kitchen: 'kitchen',
  Bathroom: 'bathroom',
  storage: 'storage',
  corridor: 'skip',
  laundry: 'skip',
};
export function roomRole(layout: EmptySpaceLayout, room: EmptySpaceRoom): Role {
  const known = room.type && roleTypes[room.type];
  if (known) return known;
  if (/走道|陽台|玄關|露台/.test(room.name)) return 'skip';
  const prediction = predictRoom(layout, room);
  return prediction && Object.hasOwn(roles, prediction) ? (prediction as Role) : 'skip';
}

// Local line evidence outranks a statistical guess. Only read the upload in
// memory, scaled to the exact same raster used for plan recognition.
export async function symbolRoles(layout: EmptySpaceLayout, file: File) {
  const image = await createImageBitmap(file);
  try {
    const canvas = document.createElement('canvas');
    canvas.width = layout.sourceImage.widthPx;
    canvas.height = layout.sourceImage.heightPx;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    const evidence: Record<string, Role> = {};
    for (const group of readLocalSymbols(layout, canvas)) {
      const room = layout.rooms.find((r) => r.id === group.id);
      if (!room || (room.type && room.type !== 'unknown')) continue;
      if (group.use === 'balcony') evidence[group.id] = 'skip';
      if (group.use === 'kitchen') evidence[group.id] = 'kitchen';
      if (group.use === 'office') evidence[group.id] = 'office';
      if (group.use === 'bath') evidence[group.id] = 'bathroom';
      if (group.use === 'combined' || group.use === 'living') evidence[group.id] = 'living';
      if (group.use === 'bedroom' || group.use === 'dining') evidence[group.id] = group.use;
    }
    return evidence;
  } finally {
    image.close();
  }
}

// Name only previously unassigned areas with furniture actually placed.
// Label changes and furniture share one undo step.
export function labelDesignedRooms(layout: EmptySpaceLayout, options: Options, placed: Placement[]) {
  const groups = layout.rooms
    .filter((r) => placed.some((p) => p.room === r.id))
    .map((r) => {
      const role = options.uses[r.id];
      const use: Use | undefined =
        role === 'bathroom' ? 'bath' : role === 'living' ? 'combined' : role === 'skip' ? undefined : role;
      return { id: r.id, use, items: [] };
    });
  return applySuggestions(layout, {}, groups).layout;
}

export const strategies = {
  economy: ['經濟實用', '精簡基本家具，留出預算'],
  storage: ['收納優先', '優先安排衣櫃、書櫃和備餐櫃'],
  comfort: ['舒適質感', '加大主要家具，保留活動空間'],
} as const;
export type Strategy = keyof typeof strategies;
export const modes = Object.keys(strategies) as Strategy[];
// Width, depth, height (cm), planning allowance in TWD, display label.
// Estimates are intentionally fixed and reproducible; no vendor quotes.
export const catalog = {
  bedroom_bed: [150, 205, 102, 12000, '床'],
  wardrobe: [120, 56, 205, 9500, '衣櫃'],
  living_sofa: [190, 86, 87, 13500, '沙發'],
  living_coffee_table: [65, 65, 38, 2200, '茶几'],
  dining_set: [160, 145, 86, 8500, '餐桌椅'],
  office_desk: [115, 112, 120, 6500, '書桌椅'],
  bookcase: [88, 32, 185, 4200, '書櫃'],
  bath_toilet: [42, 66, 78, 6000, '馬桶'],
  bath_vanity: [72, 50, 182, 6800, '浴櫃'],
  kitchen_sink: [80, 60, 110, 9000, '水槽櫃'],
  kitchen_base: [80, 60, 88, 5500, '備餐櫃'],
  kitchen_fridge: [70, 68, 185, 13000, '冰箱'],
  plant: [40, 40, 84, 1000, '盆栽'],
} as const satisfies Partial<Record<FurnitureKind, readonly [number, number, number, number, string]>>;
type Item = keyof typeof catalog;
type Box = EmptySpaceLayout['bounds'];
export type Placement = {
  room: string;
  key: Item;
  x: number;
  y: number;
  deg: number;
  width: number;
  depth: number;
  height: number;
  box: Box;
  front: Box;
  cost: number;
};
export type Options = {
  people: number;
  budget: number;
  height: number;
  uses: Record<string, Role>;
  replace: boolean;
};
export type Advice = { mode: Strategy; room: number; first: Item; side: number };
export function parseAdvice(raw: unknown, roomCount: number): Advice[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .slice(0, roomCount * 3)
    .filter(
      (r) =>
        modes.includes(r?.mode) &&
        Number.isInteger(r.room) &&
        r.room > 0 &&
        r.room <= roomCount &&
        typeof r.first === 'string' &&
        Object.hasOwn(catalog, r.first) &&
        [0, 1, 2, 3].includes(r.side),
    );
}
function wishlist(role: Role, mode: Strategy, people: number): Item[] {
  const store = mode === 'storage',
    comfort = mode === 'comfort';
  switch (role) {
    case 'living':
      return [
        'living_sofa',
        ...(store ? ['bookcase' as const] : []),
        ...(people > 1 || comfort ? ['dining_set' as const] : []),
        ...(comfort ? ['living_coffee_table' as const, 'plant' as const] : []),
      ];
    case 'bedroom':
      return [
        'bedroom_bed',
        'wardrobe',
        ...(store ? ['bookcase' as const] : comfort ? ['office_desk' as const] : []),
      ];
    case 'office':
      return ['office_desk', ...(store ? ['bookcase' as const] : comfort ? ['plant' as const] : [])];
    case 'storage':
      return store ? ['wardrobe', 'bookcase'] : ['bookcase'];
    case 'dining':
      return store ? ['dining_set', 'bookcase'] : ['dining_set'];
    case 'kitchen':
      return store ? ['kitchen_sink', 'kitchen_base', 'kitchen_fridge'] : ['kitchen_sink', 'kitchen_fridge'];
    case 'bathroom':
      return ['bath_toilet', 'bath_vanity'];
    default:
      return [];
  }
}

export function overlaps(a: Box, b: Box, gap = 0) {
  return a.minX < b.maxX + gap && a.maxX > b.minX - gap && a.minY < b.maxY + gap && a.maxY > b.minY - gap;
}
const rect = (x: number, y: number, w: number, d: number): Box => ({
  minX: x - w / 2,
  maxX: x + w / 2,
  minY: y - d / 2,
  maxY: y + d / 2,
});
function locate(
  layout: EmptySpaceLayout,
  room: EmptySpaceRoom,
  key: Item,
  mode: Strategy,
  options: Options,
  placed: Placement[],
  preferred?: number,
  edge = 0,
  keepClear?: Box,
) {
  const { outside, walls } = placementGeometry(layout, room.id);
  const xs = room.polygon.map((p) => p.x),
    ys = room.polygon.map((p) => p.y);
  const left = Math.min(...xs),
    right = Math.max(...xs),
    top = Math.min(...ys),
    bottom = Math.max(...ys);
  const [base, depth, height, price] = catalog[key];
  if (height > options.height || !xs.length) return;
  const large = mode === 'comfort';
  let width: number = base;
  if (key === 'bedroom_bed') width = options.people === 1 ? (large ? 150 : 105) : large ? 180 : 150;
  if (key === 'living_sofa') width = Math.min(245, (options.people <= 2 ? 168 : 202) + (large ? 32 : 0));
  if (key === 'wardrobe' && mode === 'storage') width = 160;
  if (key === 'dining_set' && options.people >= 4) width = 198;
  const cost = Math.round((price * width) / base / 100) * 100;
  const blocks = layout.openings.flatMap((o) => {
    const door = o.type === 'door';
    if (!door && height < (o.sillHeightCm ?? 90)) return [];
    const c = Math.abs(Math.cos(o.rotation)),
      s = Math.abs(Math.sin(o.rotation));
    const span = o.widthCm + (door ? 18 : 6),
      reach = door ? 2 * Math.min(115, Math.max(80, o.widthCm)) : 44;
    return [rect(o.x, o.y, c * span + s * reach, s * span + c * reach)];
  });
  const fits = (box: Box) => !outside(box) && !walls.some((w) => crosses(box, w.a, w.b, w.padding + 1));
  const sofa = placed.find((p) => p.room === room.id && p.key === 'living_sofa');
  let best: Placement | undefined,
    bestScore = Infinity;
  // Candidate backs run along north, east, south, west. Test both the actual
  // footprint and the floor space required in front of each item.
  const step = Math.max(10, Math.ceil(Math.max(right - left, bottom - top) / 48));
  for (let side = 0; side < 4; side++) {
    const dx = [0, -1, 0, 1][side],
      dy = [1, 0, -1, 0][side];
    const bw = side % 2 ? depth : width,
      bh = side % 2 ? width : depth;
    const free =
      key === 'plant' ? 0 : key === 'living_coffee_table' ? 10 : large || hasOperatingArea(key) ? 60 : 45;
    const deg = ((4 - side) * 90 + (key === 'living_sofa' ? 180 : 0)) % 360;
    for (let x = left + bw / 2 + 4; x <= right - bw / 2 - 3; x += step)
      for (let y = top + bh / 2 + 4; y <= bottom - bh / 2 - 3; y += step) {
        const back = [y - bh / 2 - top, right - x - bw / 2, bottom - y - bh / 2, x - bw / 2 - left][side];
        const center = Math.abs(x - (left + right) / 2) + Math.abs(y - (top + bottom) / 2);
        let score = back * 3 + center * 0.25;
        if (edge) score += edge * (side % 2 ? y - (top + bottom) / 2 : x - (left + right) / 2);
        if (key === 'dining_set') score = center * 0.8 + Math.abs(65 - back);
        if (key === 'plant') score = back - center * 0.3;
        if (key === 'living_coffee_table') {
          if (!sofa) return;
          const rad = (sofa.deg * Math.PI) / 180;
          score = Math.hypot(x - sofa.x + Math.sin(rad) * 140, y - sofa.y + Math.cos(rad) * 140);
          if (score > 55) continue;
        }
        if (preferred === side) score -= 75;
        if (score >= bestScore) continue;
        const box = rect(x, y, bw, bh);
        const front = rect(
          x + (dx * free) / 2,
          y + (dy * free) / 2,
          bw + Math.abs(dx) * free,
          bh + Math.abs(dy) * free,
        );
        if (
          (keepClear && overlaps(keepClear, box)) ||
          blocks.some((b) => overlaps(b, box)) ||
          placed.some((p) => overlaps(p.box, box, 5) || overlaps(p.front, box) || overlaps(p.box, front))
        )
          continue;
        if (!fits(front)) continue;
        best = { room: room.id, key, x, y, deg, width, depth, height, box, front, cost };
        bestScore = score;
      }
  }
  return best;
}

// Try one targeted relocation before dropping furniture. Never trade an
// existing room's route for a wider route elsewhere, or move user furniture.
function improvePassage(layout: EmptySpaceLayout, placed: Placement[], mode: Strategy, options: Options) {
  if (!placed.length) return;
  const measure = (list: Placement[]) =>
    planRoutes(
      layout,
      list.map((p) => ({
        x: p.x,
        y: p.y,
        width: p.width,
        depth: p.depth,
        angle: (-p.deg * Math.PI) / 180,
        label: catalog[p.key][4],
        key: p.key,
        roomId: p.room,
        bottom: 0,
        top: p.height,
      })),
      options.height,
    ).routes;
  const routes = measure(placed);
  const narrow = routes.filter((r) => r.near && r.pinch && r.width < 75).sort((a, b) => a.width - b.width)[0];
  if (!narrow) return;
  const index = placed.findIndex((p) => p.key === narrow.near.key && p.room === narrow.near.roomId);
  if (index < 0) return;
  const original = placed[index];
  if (
    original.key === 'living_sofa' &&
    placed.some((p) => p.room === original.room && p.key === 'living_coffee_table')
  )
    return;
  const room = layout.rooms.find((r) => r.id === original.room);
  const gap = 2 * (75 - narrow.width / 2 + 5);
  const alt = locate(
    layout,
    room,
    original.key,
    mode,
    options,
    placed.filter((p) => p !== original),
    undefined,
    0,
    rect(narrow.pinch.x, narrow.pinch.y, gap, gap),
  );
  if (!alt) return;
  const trial = measure(placed.map((p) => (p === original ? alt : p)));
  if (
    trial.length === routes.length &&
    trial.every((r, i) => r.width >= routes[i].width) &&
    trial.some((r, i) => r.id === narrow.id && r.width > routes[i].width)
  ) {
    placed[index] = alt;
    return {
      item: catalog[original.key][4],
      room: narrow.name,
      before: narrow.width,
      after: trial.find((r) => r.id === narrow.id).width,
    };
  }
}

export function designOptions(
  layout: EmptySpaceLayout,
  existing: RoomFurniture,
  options: Options,
  advice: Advice[] = [],
) {
  const { outline } = traceRooms(layout.walls);
  const { pieces } = buildFloorPlanModel(layout, options.height);
  const routes = (items: Placement[]) =>
    createWalkSpace(
      layout.bounds,
      pieces,
      items.map((p) => p.box),
      outline,
    ).unreachableRooms(layout.rooms);
  const before = routes([]);
  const tasks = layout.rooms
    .map((room, i) => ({ room, role: options.uses[room.id], index: i + 1 }))
    .filter(
      ({ room, role }) => role && role !== 'skip' && (options.replace || !existing[room.id]?.items.length),
    );
  return modes.map((mode) => {
    const placed: Placement[] = [];
    const skipped: string[] = [];
    let spent = 0;
    const jobs = tasks
      .flatMap(({ room, role, index }) => {
        const keys = wishlist(role, mode, options.people);
        const hint = advice.find((a) => a.mode === mode && a.room === index && keys.includes(a.first));
        if (hint) keys.unshift(...keys.splice(keys.indexOf(hint.first), 1));
        return keys.map((key, rank) => ({
          key,
          room,
          rank,
          side: key === hint?.first ? hint.side : undefined,
        }));
      })
      .sort((a, b) => a.rank - b.rank);
    for (const { key, room, side } of jobs) {
      let item = locate(layout, room, key, mode, options, placed, side);
      // Look ahead before fixing a bed. A centred bed can eliminate the only
      // usable length of wall for a wardrobe in a small bedroom.
      if (item && key === 'bedroom_bed' && !placed.some((p) => p.room === room.id && p.key === 'wardrobe')) {
        const wardrobeFits = (bed: Placement) => {
          const cabinet = locate(layout, room, 'wardrobe', mode, options, [...placed, bed]);
          return cabinet && spent + cabinet.cost + bed.cost <= options.budget;
        };
        if (!wardrobeFits(item)) {
          search: for (const edge of [-1, 1])
            for (let s = 0; s < 4; s++) {
              const alt = locate(layout, room, key, mode, options, placed, s, edge);
              if (alt && wardrobeFits(alt)) {
                item = alt;
                break search;
              }
            }
        }
      }
      if (!item || spent + item.cost > options.budget) {
        skipped.push(room.name + '・' + catalog[key][4] + (item ? '（預算）' : '（空間）'));
        continue;
      }
      placed.push(item);
      spent += item.cost;
    }
    let improved = improvePassage(layout, placed, mode, options);
    let after = routes(placed);
    while (placed.length && before && after && after.some((r) => !before.includes(r))) {
      improved = undefined;
      const removed = placed.pop()!;
      spent -= removed.cost;
      skipped.push(catalog[removed.key][4] + '（保留動線）');
      after = routes(placed);
    }
    const furniture = { ...existing };
    for (const room of layout.rooms) {
      const items = placed.filter((p) => p.room === room.id);
      if (!items.length) continue;
      furniture[room.id] = {
        items: items.map((p) => p.key),
        transforms: Object.fromEntries(
          items.map((p) => [
            p.key,
            {
              originCm: { x: p.x, y: p.y },
              dimensions: { width: p.width, depth: p.depth, height: p.height },
              offsetXcm: 0,
              offsetZcm: 0,
              scale: 1,
              rotationDeg: p.deg,
            },
          ]),
        ),
      };
    }
    const kept = Object.keys(existing).some(
      (id) => existing[id]?.items.length && furniture[id] === existing[id],
    );
    return {
      mode,
      placed,
      skipped,
      spent,
      furniture,
      kept,
      improved,
      unreachable: after?.map((r) => r.name),
    };
  });
}
