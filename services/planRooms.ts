import type { EmptySpaceWall, EmptySpaceRoom, Point2D } from '../types';

export function insidePolygon(points: Point2D[], x: number, y: number) {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[i],
      b = points[j];
    if (a.y > y !== b.y > y && x < a.x + ((b.x - a.x) * (y - a.y)) / (b.y - a.y)) inside = !inside;
  }
  return inside;
}

// Partition using only wall coordinates. Treat doors as closed for room tracing,
// but use the same wall's opening interval for traversability in 3D.
export function traceRooms(walls: EmptySpaceWall[]) {
  const rooms: EmptySpaceRoom[] = [];
  const empty = { rooms, outline: [] as Point2D[] };
  if (
    !walls.length ||
    walls.length > 150 ||
    walls.some((w) => w.controlPoints?.length || (w.x1 !== w.x2 && w.y1 !== w.y2))
  )
    return empty;
  const coords = (values: number[]) => {
    const a = [...new Set(values)].sort((x, y) => x - y);
    return [a[0] - 1, ...a, a[a.length - 1] + 1];
  };
  const xs = coords(walls.flatMap((w) => [w.x1, w.x2])),
    ys = coords(walls.flatMap((w) => [w.y1, w.y2]));
  const stride = xs.length,
    right = 1,
    down = stride;
  const blocked = new Set<string>();
  const edge = (a: number, b: number) => Math.min(a, b) + ':' + Math.max(a, b);
  for (const w of walls) {
    const a = ys.indexOf(w.y1) * stride + xs.indexOf(w.x1);
    const b = ys.indexOf(w.y2) * stride + xs.indexOf(w.x2);
    const step = w.x1 === w.x2 ? down : right;
    for (let p = Math.min(a, b); p < Math.max(a, b); p += step) blocked.add(edge(p, p + step));
  }
  const sides = (cell: number) => [
    [cell, cell + right, cell - down],
    [cell + right, cell + right + down, cell + right],
    [cell + right + down, cell + down, cell + down],
    [cell + down, cell, cell - right],
  ];
  const valid = (p: number) => p >= 0 && p % stride < stride - 1 && p < stride * (ys.length - 1);
  const polygon = (cells: Set<number>) => {
    const next = new Map<number, number>();
    for (const cell of cells)
      for (const [a, b, n] of sides(cell)) {
        if (!cells.has(n)) {
          if (next.has(a)) return [];
          next.set(a, b);
        }
      }
    const first = next.keys().next().value!;
    const points: Point2D[] = [];
    let p = first;
    do {
      points.push({ x: xs[p % stride], y: ys[Math.floor(p / stride)] });
      const q = next.get(p);
      if (q === undefined) return [];
      next.delete(p);
      p = q;
    } while (p !== first);
    if (next.size) return []; // islands and courtyards need manual tracing
    return points.filter((pt, i) => {
      const a = points[(i + points.length - 1) % points.length],
        b = points[(i + 1) % points.length];
      return !((a.x === pt.x && pt.x === b.x) || (a.y === pt.y && pt.y === b.y));
    });
  };
  const visited = new Set<number>(),
    interior = new Set<number>();
  for (let c = 0; c < ys.length * stride; c++) {
    if (!valid(c) || visited.has(c)) continue;
    const cells = new Set([c]);
    let area = 0;
    for (const p of cells) {
      visited.add(p);
      const x = p % stride,
        y = Math.floor(p / stride);
      area += (xs[x + 1] - xs[x]) * (ys[y + 1] - ys[y]);
      for (const [a, b, n] of sides(p)) if (valid(n) && !blocked.has(edge(a, b))) cells.add(n);
    }
    if (c === 0) continue;
    for (const p of cells) interior.add(p);
    const points = polygon(cells);
    if (points.length >= 3 && area >= 10000)
      rooms.push({
        id: 'auto-' + c,
        name: '區域 ' + (rooms.length + 1),
        type: 'unknown',
        areaSqM: area / 10000,
        polygon: points,
        reviewStatus: 'pending',
      });
  }
  // Never clip an incomplete plan to just the few rooms that were closed.
  const outline = interior.size ? polygon(interior) : [];
  const covers = walls.every((w) =>
    [
      [w.x1, w.y1],
      [w.x2, w.y2],
    ].every(([x, y]) => {
      const p = ys.indexOf(y) * stride + xs.indexOf(x);
      return [p, p - right, p - down, p - down - right].some((c) => interior.has(c));
    }),
  );
  return { rooms, outline: covers ? outline : [] };
}

// Determine which closed regions have a continuous chain of doors to the exterior.
// This checks topology only, not the space left by furnishings.
export function isolatedRooms(
  rooms: EmptySpaceRoom[],
  doors: { x: number; z: number; angle: number; opening?: { type: string } }[],
) {
  const automatic = rooms.filter((room) => room.id.startsWith('auto-'));
  const links = doors
    .filter((p) => p.opening?.type === 'door')
    .map((p) => {
      const side = (d: number) =>
        automatic.find((room) =>
          insidePolygon(room.polygon, p.x + Math.sin(p.angle) * d, p.z + Math.cos(p.angle) * d),
        )?.id;
      return [side(1), side(-1)];
    });
  const reachable = new Set<string | undefined>([undefined]);
  for (let i = 0; i < automatic.length; i++) {
    const before = reachable.size;
    for (const [a, b] of links) {
      if (reachable.has(a)) reachable.add(b);
      if (reachable.has(b)) reachable.add(a);
    }
    if (before === reachable.size) break;
  }
  return automatic.filter((room) => !reachable.has(room.id));
}

// A raster often ends a partition at the jamb rather than the perimeter wall.
// Close short breaks only on a copy used for room suggestions. Never extend the
// real wall mesh or add unobserved 3D doors. Require a supporting segment.
export function recoverRoomCandidates(walls: EmptySpaceWall[]) {
  if (
    walls.length < 4 ||
    walls.length > 90 ||
    walls.some((w) => w.controlPoints?.length || (w.x1 !== w.x2 && w.y1 !== w.y2))
  )
    return [];
  const projected = walls.map((w) => {
    const horizontal = w.y1 === w.y2;
    const axis = horizontal ? w.y1 : w.x1;
    const a = horizontal ? w.x1 : w.y1,
      b = horizontal ? w.x2 : w.y2;
    if (Math.abs(b - a) < 75) return w;
    function extend(start: number, direction: number) {
      let gap = Infinity, target = start, face = 0;
      for (const other of walls) {
        if (w === other) continue;
        const x1 = horizontal ? other.x1 : other.y1,
          x2 = horizontal ? other.x2 : other.y2;
        const y1 = horizontal ? other.y1 : other.x1,
          y2 = horizontal ? other.y2 : other.x2;
        if (axis < Math.min(y1, y2) || axis > Math.max(y1, y2)) continue;
        if (start >= Math.min(x1, x2) && start <= Math.max(x1, x2)) return start;
        const d = Math.min((x1 - start) * direction, (x2 - start) * direction);
        if (d > 0 && d < gap) {
          gap = d;
          // Match the exact coordinate used by traceRooms, not a rounded sum.
          target = direction > 0 ? Math.min(x1, x2) : Math.max(x1, x2);
          face = x1 === x2 ? Math.min(15, other.thicknessCm / 2) : 0;
        }
      }
      // Limit the clear gap to the near face of a perpendicular wall.
      return gap >= 40 && gap - face <= 120 ? target : start;
    }
    const lo = extend(Math.min(a, b), -1),
      hi = extend(Math.max(a, b), 1);
    return horizontal ? { ...w, x1: lo, x2: hi } : { ...w, y1: lo, y2: hi };
  });
  return traceRooms(projected)
    .rooms.filter((r) => (r.areaSqM ?? 0) >= 2)
    .map((r, i) => ({ ...r, id: 'candidate-' + i, name: '區域 ' + (i + 1) }));
}
