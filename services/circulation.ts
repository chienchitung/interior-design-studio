import type { EmptySpaceLayout, EmptyRoomFurnishingKey, Point2D as Point } from '../types';
import { buildFloorPlanModel, doorProfile } from './floorPlanModel.ts';
import { insidePolygon, traceRooms } from './planRooms.ts';

type Shape = Point & { width: number; depth: number; angle: number };
export type Furnishing = Shape & {
  label: string;
  roomId: string | null;
  key?: EmptyRoomFurnishingKey;
  custom?: string;
  bottom: number;
  top: number;
};
type Obstacle = Shape & { item?: Furnishing; wall?: string };
type Piece = ReturnType<typeof buildFloorPlanModel>['pieces'][number];
export type Passage = {
  id: string;
  name: string;
  path: Point[];
  width: number;
  pinch?: Point;
  near?: Furnishing;
};
export type Check = {
  title: string;
  detail: string;
  zone: Point[];
  item?: Furnishing;
  blocker?: Furnishing;
  uncertain?: boolean;
  door?: string;
};

function point(r: Shape, u: number, v: number) {
  const c = Math.cos(r.angle),
    s = Math.sin(r.angle);
  return { x: r.x + u * c - v * s, y: r.y + u * s + v * c };
}
export function corners(r: Shape) {
  return [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ].map(([u, v]) => point(r, (u * r.width) / 2, (v * r.depth) / 2));
}
function intersects(poly: Point[], other: Point[]) {
  // Separating axis test. The input rectangles and quarter disks are convex.
  for (const points of [poly, other]) {
    for (let i = 0; i < points.length; i++) {
      const a = points[i],
        b = points[(i + 1) % points.length];
      const dx = b.y - a.y,
        dy = a.x - b.x;
      const values = (p: Point) => p.x * dx + p.y * dy;
      const left = poly.map(values),
        right = other.map(values);
      if (Math.max(...left) <= Math.min(...right) + 1e-6 || Math.max(...right) <= Math.min(...left) + 1e-6)
        return false;
    }
  }
  return true;
}
function wallShapes(pieces: Piece[]): Obstacle[] {
  return pieces.flatMap((p) => {
    const base = { x: p.x, y: p.z, angle: -p.angle, width: p.length, depth: p.thickness, wall: p.id };
    const { sides, jamb, clearHeight } = doorProfile(p);
    if (p.opening?.type !== 'door' || clearHeight < 180) return [base];
    return sides.map((side) => ({
      ...base,
      ...point(base, (side * (p.length - jamb)) / 2, 0),
      width: jamb,
      depth: p.thickness + 0.8,
    }));
  });
}
const fronts: Record<string, string> = {
  bedroom_stands: '床頭櫃抽屜',
  kitchen_island: '中島工作區',
  wardrobe: '衣櫃門片',
  shoe_cabinet: '鞋櫃門片',
  sideboard: '餐邊櫃門片',
  vanity_desk: '梳妝台座椅',
  bookcase: '書櫃取物',
  kitchen_base: '下櫃抽屜',
  kitchen_sink: '水槽下櫃',
  kitchen_hob: '爐櫃抽屜',
  kitchen_fridge: '冰箱門片',
  kitchen_dishwasher: '洗碗機門片',
  kitchen_tall: '電器櫃',
  bath_vanity: '浴櫃抽屜',
  living_tv_console: '電視櫃抽屜',
};

export const hasOperatingArea = (key: string) => Object.hasOwn(fronts, key);

export function operationChecks(
  layout: EmptySpaceLayout,
  items: Furnishing[],
  height: number,
  frontCm: number,
) {
  const { pieces, warnings } = buildFloorPlanModel(layout, height);
  const walls = wallShapes(pieces);
  const obstacles: Obstacle[] = [...walls, ...items.map((item) => ({ ...item, item }))];
  const checks: Check[] = [];
  const swingZones: Point[][] = [];
  const doors = layout.openings.filter((o) => o.type === 'door');
  for (const [index, o] of doors.entries()) {
    if (o.openingStyle === 'sliding' || o.openingStyle === 'open') continue;
    const cuts = pieces.filter((p) => p.opening?.id === o.id);
    if (cuts.length !== 1 || warnings.includes(o.id)) continue;
    const p = cuts[0],
      { clearWidth, clearHeight } = doorProfile(p);
    const base = { x: p.x, y: p.z, angle: o.rotation, width: clearWidth, depth: p.thickness };
    const hinges = o.swingDirection === 'left' ? [-1] : o.swingDirection === 'right' ? [1] : [-1, 1];
    const sides = o.swingSide ? [o.swingSide] : [-1, 1];
    const uncertain = hinges.length > 1 || sides.length > 1;
    const seen = new Set<Obstacle>();
    for (const hinge of hinges)
      for (const side of sides) {
        const zone = [point(base, (hinge * clearWidth) / 2, 0)];
        for (let k = 0; k <= 24; k++) {
          const a = (k * Math.PI) / 48;
          zone.push(point(base, hinge * clearWidth * (0.5 - Math.cos(a)), side * clearWidth * Math.sin(a)));
        }
        if (!uncertain) swingZones.push(zone);
        for (const obj of obstacles) {
          if (obj.wall === p.id || seen.has(obj) || (obj.item && obj.item.bottom >= clearHeight)) continue;
          if (!intersects(zone, corners(obj))) continue;
          seen.add(obj);
          checks.push({
            door: o.id,
            zone,
            uncertain,
            blocker: obj.item,
            title: `門 ${index + 1} · ${uncertain ? '可能碰到' : '開啟會碰到'}${obj.item?.label ?? '牆面'}`,
            detail: uncertain
              ? '開向或鉸鏈未指定，請至「調整格局與尺寸」核對。'
              : '依 90° 開門範圍檢查，請移開障礙或核對開向。',
          });
        }
      }
  }
  const frontZones: Point[][] = [];
  for (const item of items) {
    const kind = item.key?.split('#')[0] ?? '';
    if (!hasOperatingArea(kind)) continue;
    const zoneFor = (distance: number) =>
      corners({ ...item, ...point(item, 0, (item.depth + distance) / 2), depth: distance });
    const zone = zoneFor(frontCm);
    frontZones.push(zone);
    let available = frontCm,
      hit: Obstacle | undefined;
    for (const obj of obstacles) {
      if (obj.item === item || (obj.item && (obj.item.bottom >= item.top || obj.item.top <= item.bottom)))
        continue;
      const shape = corners(obj);
      if (!intersects(zone, shape)) continue;
      let lo = 0,
        hi = frontCm;
      for (let i = 0; i < 10; i++) {
        const mid = (lo + hi) / 2;
        if (intersects(zoneFor(mid), shape)) hi = mid;
        else lo = mid;
      }
      if (lo < available) {
        available = lo;
        hit = obj;
      }
    }
    if (hit) {
      const room = layout.rooms.find(r => r.id === item.roomId)?.name;
      const copy = item.key?.split('#')[1];
      const name = copy ? `${fronts[kind]} ${copy}` : fronts[kind];
      checks.push({
        item,
        blocker: hit.item,
        zone,
        title: `${room ? room + ' · ' : ''}${name} · 前方約 ${Math.round(available)} cm`,
        detail: `${hit.item?.label ?? '牆面'}擋住操作區，還需預留約 ${Math.max(1, frontCm - Math.round(available))} cm。`,
      });
    }
  }
  return { checks, swingZones, frontZones, warnings };
}

// Compute clearance in cm against rotated footprints. A bucket queue finds the
// widest path to all rooms in one pass, independently of the visual camera rig.
function gridAxis(min: number, max: number, step: number, centers: number[]) {
  // Include the centre line of every cut. Otherwise a door can lose up to
  // one full grid step of width just because the plan origin changed.
  const values = Array.from({ length: Math.ceil((max - min) / step) }, (_, i) => min + (i + 0.5) * step);
  for (const v of centers) if (v > min && v < max) values.push(v);
  return [...new Set(values)].sort((a, b) => a - b);
}
function lowerBound(axis: number[], v: number) {
  let a = 0,
    b = axis.length;
  while (a < b) {
    const mid = (a + b) >>> 1;
    if (axis[mid] < v) a = mid + 1;
    else b = mid;
  }
  return a;
}
export function planRoutes(layout: EmptySpaceLayout, items: Furnishing[], height: number, entryId?: string) {
  const { pieces, warnings } = buildFloorPlanModel(layout, height);
  const { outline } = traceRooms(layout.walls);
  const entries = pieces.flatMap((p) => {
    if (p.opening?.type !== 'door' || warnings.includes(p.opening.id) || doorProfile(p).clearHeight < 180)
      return [];
    const nx = Math.sin(p.angle),
      ny = Math.cos(p.angle);
    const inside = (d: number) => insidePolygon(outline, p.x + d * nx, p.z + d * ny);
    if (inside(1) === inside(-1)) return [];
    const sign = inside(1) ? 1 : -1;
    return [
      {
        id: p.opening.id,
        x: p.x,
        y: p.z,
        nx: nx * sign,
        ny: ny * sign,
        width: doorProfile(p).clearWidth,
        thickness: p.thickness,
      },
    ];
  });
  const entry = entries.find((e) => e.id === entryId) ?? entries[0];
  const routes: Passage[] = [];
  const base = { routes, entries, entry };
  if (!layout.rooms.some((r) => r.polygon.length >= 3))
    return { ...base, error: '沒有可分析的房間，請先核對內牆與房間範圍。' };
  if (!outline.length) return { ...base, error: '外牆未封閉或含斜牆，請先核對外框。' };
  if (!entry) return { ...base, error: '找不到可用的對外入口，請在「調整格局與尺寸」標記大門。' };
  const { minX, minY, maxX, maxY } = layout.bounds;
  const step = Math.max(4, Math.ceil(Math.sqrt(((maxX - minX) * (maxY - minY)) / 55000)));
  const tooLarge = { ...base, error: '格局過大或物件過多，無法可靠計算全屋路線。' };
  if (
    !Number.isFinite(step) ||
    step > 10 ||
    maxX <= minX ||
    maxY <= minY ||
    Math.max(maxX - minX, maxY - minY) > 65000 * step
  )
    return tooLarge;
  const doors = pieces.filter((p) => p.opening?.type === 'door');
  const xs = gridAxis(
    minX,
    maxX,
    step,
    doors.filter((p) => Math.abs(Math.cos(p.angle)) > 0.5).map((p) => p.x),
  );
  const ys = gridAxis(
    minY,
    maxY,
    step,
    doors.filter((p) => Math.abs(Math.sin(p.angle)) > 0.5).map((p) => p.z),
  );
  const cols = xs.length,
    rows = ys.length,
    n = cols * rows;
  const solids: Obstacle[] = [
    ...wallShapes(pieces),
    ...items.filter((f) => f.bottom < 180).map((item) => ({ ...item, item })),
  ];
  if (
    !Number.isFinite(n) ||
    n <= 0 ||
    n > 65000 ||
    step > 10 ||
    n * (solids.length + layout.rooms.length + outline.length) > 18000000
  )
    return tooLarge;
  const location = (i: number) => ({ x: xs[i % cols], y: ys[Math.floor(i / cols)] });
  const limits = new Uint16Array(n),
    nearest = new Int32Array(n).fill(-1);
  // Rasterize just the vicinity of each obstacle; cap clearances at 160 cm.
  limits.fill(160);
  for (const [k, r] of solids.entries()) {
    const c = Math.cos(r.angle),
      s = Math.sin(r.angle);
    const rx = (Math.abs(c) * r.width) / 2 + (Math.abs(s) * r.depth) / 2 + 80;
    const ry = (Math.abs(s) * r.width) / 2 + (Math.abs(c) * r.depth) / 2 + 80;
    const left = lowerBound(xs, r.x - rx);
    for (let row = lowerBound(ys, r.y - ry); row < rows && ys[row] <= r.y + ry; row++) {
      for (let col = left; col < cols && xs[col] <= r.x + rx; col++) {
        const i = row * cols + col;
        const dx = xs[col] - r.x,
          dy = ys[row] - r.y;
        const u = Math.max(0, Math.abs(c * dx + s * dy) - r.width / 2),
          v = Math.max(0, Math.abs(c * dy - s * dx) - r.depth / 2);
        const diameter = Math.floor(2 * Math.sqrt(u * u + v * v) + 1e-6);
        if (diameter < limits[i]) {
          limits[i] = diameter;
          nearest[i] = k;
        }
      }
    }
  }
  for (let i = 0; i < n; i++) {
    const { x, y } = location(i);
    if (limits[i] < 30 || !insidePolygon(outline, x, y)) limits[i] = 0;
  }
  const best = new Uint16Array(n),
    parent = new Int32Array(n).fill(-1);
  const queue = Array.from({ length: 161 }, () => [] as number[]);
  // Seed on the inside face, not a point beyond furniture blocking the door.
  for (let i = 0; i < n; i++) {
    if (!limits[i]) continue;
    const pos = location(i),
      x = pos.x - entry.x,
      y = pos.y - entry.y;
    const along = Math.abs(x * entry.ny - y * entry.nx),
      across = x * entry.nx + y * entry.ny;
    if (across < 0 || across > step || along > entry.width / 2) continue;
    const width = Math.min(limits[i], Math.floor(entry.width - 2 * along + 1e-6));
    if (width >= 30) {
      best[i] = width;
      queue[width].push(i);
    }
  }
  for (let d = 160; d >= 30; d--) {
    for (const i of queue[d]) {
      if (best[i] !== d) continue;
      for (const j of [i - cols, i + cols, i - 1, i + 1]) {
        if (
          j < 0 ||
          j >= n ||
          (Math.abs(j - i) === 1 && Math.floor(j / cols) !== Math.floor(i / cols) && cols > 1)
        )
          continue;
        const value = Math.min(d, limits[j]);
        if (value > best[j]) {
          best[j] = value;
          parent[j] = i;
          queue[value].push(j);
        }
      }
    }
  }
  // Require a destination beyond the door reveal, even if the entire room is blocked.
  const thresholds = doors.map((p) => ({
    ...p,
    c: Math.cos(p.angle),
    s: Math.sin(p.angle),
  }));
  for (const room of layout.rooms) {
    if (room.polygon.length < 3) continue;
    const cx = room.polygon.reduce((a, p) => a + p.x, 0) / room.polygon.length;
    const cy = room.polygon.reduce((a, p) => a + p.y, 0) / room.polygon.length;
    let goal = -1,
      score = -Infinity;
    for (let i = 0; i < n; i++) {
      if (!best[i]) continue;
      const pos = location(i);
      if (!insidePolygon(room.polygon, pos.x, pos.y)) continue;
      if (
        thresholds.some((t) => {
          const dx = pos.x - t.x,
            dy = pos.y - t.z;
          return (
            Math.abs(dx * t.s + dy * t.c) < t.thickness / 2 + 30 &&
            Math.abs(dx * t.c - dy * t.s) < t.length / 2 + 5
          );
        })
      )
        continue;
      const dist = Math.hypot(pos.x - cx, pos.y - cy);
      const value = best[i] * 10000 + Math.min(120, limits[i]) - dist * 0.22;
      if (value > score) {
        score = value;
        goal = i;
      }
    }
    let pinch: Point | undefined, near: Furnishing | undefined;
    const path: Point[] = [];
    for (let i = goal; i >= 0; i = parent[i]) {
      const p = location(i);
      if (limits[i] === best[goal]) {
        pinch = p;
        near = solids[nearest[i]]?.item;
      }
      const a = path.at(-2),
        b = path.at(-1);
      if (a && b && ((p.x === b.x && p.x === a.x) || (p.y === b.y && p.y === a.y))) path.pop();
      path.push(p);
    }
    if (path.length && !pinch) pinch = path.at(-1);
    // The nearest edge at the narrowest grid point may be a wall. Also
    // consider the opposing side within one grid step for a movable blocker.
    if (pinch && !near) {
      near = items.find((r) => {
        if (r.bottom >= 180) return false;
        const c = Math.cos(r.angle),
          s = Math.sin(r.angle);
        const x = pinch.x - r.x,
          y = pinch.y - r.y;
        return (
          Math.hypot(
            Math.max(0, Math.abs(x * c + y * s) - r.width / 2),
            Math.max(0, Math.abs(y * c - x * s) - r.depth / 2),
          ) <=
          best[goal] / 2 + step
        );
      });
    }
    routes.push({ id: room.id, name: room.name, path: path.reverse(), width: best[goal] || 0, pinch, near });
  }
  return { ...base, step, error: undefined };
}

// Only suggest translating a single freestanding unit. Moving a plumbed fixture,
// an imported asset, or a composite group requires an explicit manual edit.
export function canSuggestMove(item?: Furnishing) {
  return (
    !!item?.key &&
    [
      'bedroom_bed',
      'living_sofa',
      'living_coffee_table',
      'living_tv_console',
      'dining_set',
      'office_desk',
      'wardrobe',
      'bookcase',
      'plant',
      'floor_lamp',
    ].includes(item.key.split('#')[0])
  );
}
export type MoveSuggestion = {
  item: Furnishing;
  to: Furnishing;
  dx: number;
  dy: number;
  result: string;
};
type MoveGoal = { problem: Check } | { roomId: string; target: number };

// Evaluate short moves on request only. Reject any layout that introduces an
// operational conflict or narrows another route from the selected entrance.
export function suggestMove(
  layout: EmptySpaceLayout,
  items: Furnishing[],
  height: number,
  item: Furnishing,
  goal: MoveGoal,
  front: number,
  entryId?: string,
): MoveSuggestion | undefined {
  if (!canSuggestMove(item) || !items.includes(item) || items.length > 100) return;
  const original = planRoutes(layout, items, height, entryId);
  if (original.error) return;
  const route = 'roomId' in goal ? original.routes.find((r) => r.id === goal.roomId) : undefined;
  if ('roomId' in goal && (!route || route.width >= goal.target)) return;
  const scope = item.roomId
    ? layout.rooms.find((r) => r.id === item.roomId)?.polygon
    : traceRooms(layout.walls).outline;
  if (!scope?.length) return;
  const fullWalls = buildFloorPlanModel(layout, height).pieces.map((p) =>
    corners({ x: p.x, y: p.z, width: p.length, depth: p.thickness, angle: -p.angle }),
  );
  const others = items.filter((f) => f !== item && f.bottom < item.top && f.top > item.bottom).map(corners);
  const before = operationChecks(layout, items, height, front).checks;
  const sameCheck = (a: Check, b: Check) => a.door === b.door && a.item === b.item && a.blocker === b.blocker;
  const problem = 'problem' in goal ? goal.problem : undefined;
  if (
    problem &&
    (problem.uncertain ||
      (problem.item !== item && problem.blocker !== item) ||
      !before.some((c) => sameCheck(c, problem)))
  )
    return;
  const distance = 'target' in goal ? Math.max(5, Math.ceil((goal.target - route.width) / 5) * 5) : 5;
  const steps = Array.from({ length: 12 }, (_, i) => 5 * (i + 1));
  if (route) steps.sort((a, b) => Math.abs(a - distance) - Math.abs(b - distance));
  const axes = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ];
  if (route?.pinch) {
    const score = ([dx, dy]: number[]) => dx * (item.x - route.pinch.x) + dy * (item.y - route.pinch.y);
    axes.sort((a, b) => score(b) - score(a));
  }
  let best: MoveSuggestion | undefined,
    gain = 0,
    attempts = 0;
  for (const step of steps)
    for (const [sx, sy] of axes) {
      const dx = sx * step,
        dy = sy * step;
      const to = { ...item, x: item.x + dx, y: item.y + dy };
      const footprint = corners(to);
      if (
        !footprint.every((p) => insidePolygon(scope, p.x, p.y)) ||
        fullWalls.some((w) => intersects(footprint, w)) ||
        others.some((o) => intersects(footprint, o))
      )
        continue;
      if (problem?.blocker === item && intersects(footprint, problem.zone)) continue;
      const trial = items.map((i) => (i === item ? to : i));
      const after = operationChecks(layout, trial, height, front).checks;
      if (after.some((c) => c.item === to || c.blocker === to || !before.some((b) => sameCheck(c, b))))
        continue;
      if (problem?.item && after.some((c) => c.item === problem.item)) continue;
      if (++attempts > 8) return best;
      const updated = planRoutes(layout, trial, height, entryId);
      if (
        updated.error ||
        updated.routes.length !== original.routes.length ||
        updated.routes.some((r, i) => r.width < original.routes[i].width)
      )
        continue;
      if (problem) return { item, to, dx, dy, result: '可排除這處阻擋' };
      const next = updated.routes.find((r) => r.id === route.id);
      if (!next || next.width - route.width <= gain) continue;
      gain = next.width - route.width;
      best = { item, to, dx, dy, result: `${route.name} · ${route.width || '未連通'} → 約 ${next.width} cm` };
      if ('target' in goal && next.width >= goal.target) return best;
    }
  return best;
}

// Use the same defaults for automatic hints and for the detailed inspection.
export const initialClearance = { front: 60, passage: 75 };
export type CirculationHint = { title: string; item: Furnishing; issue?: number; room?: string };

export function circulationHint(
  checks: Check[],
  routes: Passage[],
  step: number,
  matches: (item: Furnishing) => boolean,
): CirculationHint | undefined {
  for (const [issue, problem] of checks.entries()) {
    if (problem.uncertain) continue;
    const item = [problem.blocker, problem.item].find(i => i && canSuggestMove(i) && matches(i));
    if (item) return { title: problem.title, issue, item };
  }
  // Leave marginal differences within one grid step to the detailed report.
  for (const route of routes) {
    const item = route.near;
    if (item && matches(item) && canSuggestMove(item) && route.width <= initialClearance.passage - step) {
      const detail = route.width ? '通道約 ' + route.width + ' cm' : '通道未連通';
      return { title: '往' + route.name + '的' + detail, room: route.id, item };
    }
  }
}
