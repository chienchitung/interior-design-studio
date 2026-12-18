import type { EmptySpaceWall, EmptySpaceOpening } from '../types';

type Run = { vertical: boolean; at: number; start: number; end: number; thickness: number };
type Frame = Run &
  Pick<EmptySpaceOpening, 'swingDirection' | 'swingSide'> & { kind: 'window' | 'door'; sliding?: boolean };
type Box = { minX: number; minY: number; maxX: number; maxY: number };

// Group adjacent scan lines only when both endpoints agree. This prevents a thin
// dimension leader touching a heavy wall from extending the wall centreline.
export function collectRuns(mask: Uint8Array, width: number, height: number, minLength: number) {
  const runs: Run[] = [];
  for (const vertical of [false, true]) {
    let previous: Run[] = [];
    for (let row = 0; row < (vertical ? width : height); row++) {
      const current: Run[] = [];
      const size = vertical ? height : width;
      const ink = (p: number) => mask[vertical ? p * width + row : row * width + p];
      for (let i = 0; i < size;) {
        if (!ink(i)) {
          i++;
          continue;
        }
        const start = i;
        while (i < size && ink(i)) i++;
        if (i - start < minLength) continue;
        const end = i - 1;
        const match = previous.find((r) => Math.abs(r.start - start) <= 3 && Math.abs(r.end - end) <= 3);
        if (match) {
          match.at += 0.5;
          match.thickness++;
          current.push(match);
        } else {
          const run = { vertical, at: row, start, end, thickness: 1 };
          current.push(run);
          runs.push(run);
        }
      }
      previous = current;
    }
  }
  return runs;
}

const overlap = (a: Run, b: Run) => Math.min(a.end, b.end) - Math.max(a.start, b.start);
const span = (a: Run) => a.end - a.start;

// Find the thin doubled leaf and verify the quarter-circle on either side.
// Only the hinge point and the distance across the opening belong on the wall.
function swingFrames(lines: Run[], mask: Uint8Array, width: number, unit: number) {
  const frames: Frame[] = [];
  for (const a of lines)
    for (const b of lines) {
      const gap = b.at - a.at;
      const radius = overlap(a, b);
      if (
        a.vertical !== b.vertical ||
        gap < 3 * unit ||
        gap > 7 * unit ||
        radius < 57 * unit ||
        radius > 135 * unit
      )
        continue;
      for (const sign of [-1, 1]) {
        const hinge = sign > 0 ? Math.max(a.start, b.start) : Math.min(a.end, b.end);
        const tip = hinge + sign * radius;
        if (
          Math.min(Math.abs(tip - a.start), Math.abs(tip - a.end)) > 5 * unit ||
          Math.min(Math.abs(tip - b.start), Math.abs(tip - b.end)) > 5 * unit
        )
          continue;
        for (const side of [-1, 1]) {
          const axis = side > 0 ? b.at : a.at;
          let best = 0,
            length = radius;
          for (let r = radius - 8 * unit; r <= radius + 6 * unit; r += unit) {
            let hits = 0;
            for (let j = 1; j < 30; j++) {
              const angle = (j * Math.PI) / 60;
              const onArc = (d: number) => {
                const u = Math.round(hinge + sign * d * Math.cos(angle)),
                  v = Math.round(axis + side * d * Math.sin(angle));
                const index = a.vertical ? u * width + v : v * width + u;
                return (
                  mask[index] ||
                  mask[index - 1] ||
                  mask[index + 1] ||
                  mask[index - width] ||
                  mask[index + width]
                );
              };
              if (onArc(r) && !onArc(r - 6 * unit) && !onArc(r + 6 * unit)) hits++;
            }
            if (hits > best) {
              best = hits;
              length = r;
            }
          }
          if (best < 10) continue;
          const mid = (a.at + b.at) / 2;
          frames.push({
            vertical: !a.vertical,
            at: hinge - sign * unit * 7,
            start: Math.min(mid, mid + side * length),
            end: Math.max(mid, mid + side * length),
            thickness: 14 * unit,
            kind: 'door',
            swingDirection: side > 0 ? 'left' : 'right',
            swingSide: (a.vertical ? sign : -sign) > 0 ? 1 : -1,
          });
        }
      }
    }
  return frames;
}

// A swing arc measures the moving leaf. A doubled line across the wall at BOTH
// ends identifies the actual jambs. Never expand an opening from the arc alone.
export function jambSpan(mask: Uint8Array, width: number, track: Run, frame: Run, unit: number) {
  const half = Math.max(2, Math.round(track.thickness * 0.32));
  const across = (at: number) => {
    let ink = 0;
    for (let d = -half; d <= half; d++) {
      const cross = Math.round(track.at) + d;
      const x = track.vertical ? cross : at,
        y = track.vertical ? at : cross;
      if (x >= 0 && x < width && mask[y * width + x]) ink++;
    }
    return ink >= (2 * half + 1) * 0.72;
  };
  const edge = (from: number, dir: number) => {
    let seen = false,
      gap = 0;
    for (let n = -Math.ceil(7 * unit); n <= Math.ceil(13 * unit); n++) {
      const at = Math.round(from) + dir * n;
      if (!across(at)) {
        if (seen) gap++;
      } else {
        if (gap >= Math.max(1, Math.round(1.5 * unit)) && gap <= 7 * unit && n > 0) return at;
        seen = true;
        gap = 0;
      }
    }
  };
  const start = edge(frame.start, -1),
    end = edge(frame.end, 1);
  if (start === undefined || end === undefined || end - start > span(frame) * 1.24) return frame;
  return { start, end };
}

// On a two-track glazed unit the inner rails stop at the meeting stile and
// alternate sides. A plain centre mullion or a solid hatch is insufficient.
export function panelSplit(mask: Uint8Array, width: number, frame: Run) {
  const { vertical, at, start, thickness } = frame;
  const length = span(frame);
  if (thickness < 12 || length < 3.4 * thickness) return;
  const ink = (along: number, across: number) => {
    const x = Math.round(vertical ? across : along);
    const y = Math.round(vertical ? along : across);
    return x >= 0 && x < width && y >= 0 && !!mask[y * width + x];
  };
  const hits = (offset: number, half: number) => {
    let count = 0;
    for (let i = 0; i < 16; i++) {
      if (ink(start + length * (half + 0.1 + i * 0.019), at + offset)) count++;
    }
    return count;
  };
  const staggered = (side: number) => {
    for (let d = Math.ceil(thickness * 0.13); d <= thickness * 0.33; d++) {
      const first = hits(d * side, 0);
      const last = hits(d * side, 0.5);
      if (first >= 13 && last <= 3) return 1;
      if (last >= 13 && first <= 3) return -1;
    }
    return 0;
  };
  if (staggered(-1) * staggered(1) !== -1) return;
  let best = 0,
    split = 0;
  for (let i = Math.ceil(length * 0.42); i <= length * 0.58; i++) {
    let count = 0;
    for (let j = -6; j <= 6; j++) if (ink(start + i, at + (j * thickness) / 16)) count++;
    if (count > best || (count === best && Math.abs(i / length - 0.5) < Math.abs(split - 0.5))) {
      best = count;
      split = i / length;
    }
  }
  return best >= 10 ? split : undefined;
}

// Two edges of a retracted leaf run inside the wall tracks and reach the
// jamb. A break between wall ends alone may simply be an open-plan space.
export function hasSlidingLeaf(left: Run, right: Run, lines: Run[]) {
  const gap = right.start - left.end;
  return [left, right].some((track) => {
    const edge = track === left ? track.end : track.start;
    const rails = lines.filter(
      (l) =>
        l.vertical === track.vertical &&
        Math.abs(l.at - track.at) <= track.thickness * 0.35 &&
        l.thickness <= track.thickness * 0.26 &&
        span(l) >= gap * 0.65 &&
        span(l) <= gap * 1.45 &&
        overlap(l, track) >= gap * 0.55 &&
        Math.abs((track === left ? l.end : l.start) - edge) <= gap * 0.32,
    );
    return rails.some((a) =>
      rails.some((b) => b.at - a.at >= track.thickness * 0.16 && overlap(a, b) >= gap * 0.6),
    );
  });
}

export function readFramedPlan(runs: Run[], mask: Uint8Array, width: number, box: Box, cpp: number) {
  const unit = Math.max(box.maxX - box.minX, box.maxY - box.minY) / 1100;
  const thin = runs.filter((l) => l.thickness <= 4 * unit);
  const solids = runs
    .filter((l) => l.thickness >= 9 * unit && span(l) > Math.max(3 * l.thickness, 61 * unit))
    .map((r) => ({ ...r }));
  if (thin.length > 1000 || solids.length < 5 || solids.length > 100) return;
  const frames: Frame[] = [];
  const pairs: Run[] = [];
  for (const a of thin)
    for (const b of thin) {
      const thickness = b.at - a.at;
      if (
        a.vertical !== b.vertical ||
        thickness < 10 * unit ||
        thickness > 38 * unit ||
        overlap(a, b) < 85 * unit
      )
        continue;
      const pair = {
        vertical: a.vertical,
        at: (a.at + b.at) / 2,
        start: Math.max(a.start, b.start),
        end: Math.min(a.end, b.end),
        thickness,
      };
      if (
        !solids.some(
          (s) =>
            s.vertical === a.vertical && Math.abs(s.at - pair.at) < unit * 6 && overlap(s, pair) > -unit * 12,
        ) &&
        (Math.abs(a.start - b.start) > unit * 5 || Math.abs(a.end - b.end) > unit * 5)
      )
        continue;
      if (pairs.length > 200) return;
      pairs.push(pair);
      if (thickness < 19 * unit) continue;
      // The glazing line runs midway between the two frame edges.
      const panes = thin.filter(
        (r) =>
          r.vertical === a.vertical && Math.abs(r.at - pair.at) < 2 * unit && overlap(r, pair) > 60 * unit,
      );
      if (!panes.length) continue;
      const start = Math.max(pair.start, Math.min(...panes.map((r) => r.start)));
      const end = Math.min(pair.end, Math.max(...panes.map((r) => r.end)));
      if (end - start < 100 * unit) continue;
      frames.push({ ...pair, start, end, kind: 'window' });
      solids.push(pair);
    }
  // This pass targets framed architectural drawings. Keep the existing scan
  // pipeline for sketches, photographs and drawings without parallel rails.
  if (frames.length < 2) return;
  const doors = swingFrames(thin, mask, width, unit);

  frames.push(...doors);
  for (const door of doors) {
    const rail = pairs
      .filter(
        (p) => p.vertical === door.vertical && Math.abs(p.at - door.at) < unit * 12 && overlap(p, door) > 0,
      )
      .sort((a, b) => overlap(b, door) - overlap(a, door))[0];
    solids.push(rail ?? { ...door });
  }
  // Join parallel double lines anchored between two perpendicular wall runs.
  const endsAtWall = (r: Run, p: number) =>
    solids.some(
      (w) =>
        w.vertical !== r.vertical &&
        Math.abs(w.at - p) <= w.thickness / 2 + 10 * unit &&
        r.at >= w.start - 22 * unit &&
        r.at <= w.end + 22 * unit,
    );
  for (const pair of pairs) {
    if (endsAtWall(pair, pair.start) && endsAtWall(pair, pair.end)) solids.push(pair);
  }
  // A narrow partition can be drawn as a single rail above a hinged door.
  for (const door of doors) {
    const rail = { ...door };
    const aligned = thin.filter((l) => l.vertical === door.vertical && Math.abs(l.at - door.at) < 9 * unit);
    for (let pass = 0; pass < 2; pass++)
      for (const l of aligned) {
        if (overlap(l, rail) < -16 * unit) continue;
        rail.start = Math.min(rail.start, l.start);
        rail.end = Math.max(rail.end, l.end);
      }
    if (endsAtWall(rail, rail.start) && endsAtWall(rail, rail.end)) solids.push(rail);
  }
  // Opposed double rails with a doorway-sized gap, anchored at both ends.
  for (const left of pairs)
    for (const right of pairs) {
      const gap = right.start - left.end;
      if (
        gap < 60 * unit ||
        gap > 120 * unit ||
        left.vertical !== right.vertical ||
        Math.abs(left.at - right.at) > 3 * unit ||
        Math.abs(left.thickness - right.thickness) > 3 * unit ||
        !endsAtWall(left, left.start) ||
        !endsAtWall(right, right.end)
      )
        continue;
      if (
        solids.some(
          (s) =>
            s.vertical === left.vertical &&
            Math.abs(s.at - left.at) < 8 * unit &&
            overlap(s, { ...left, start: left.end, end: right.start }) > gap * 0.5,
        )
      )
        continue;
      if (!hasSlidingLeaf(left, right, thin)) {
        // Keep the two supported wall stubs, but leave the intervening
        // passage open both for walking and for the room flood fill.
        solids.push(left, right);
        continue;
      }
      solids.push({ ...left, end: right.end });
      frames.push({ ...left, start: left.end, end: right.start, kind: 'door', sliding: true });
    }
  const tracks: Run[] = [];
  for (const r of solids.sort((a, b) => b.thickness - a.thickness)) {
    if (
      r.start < (r.vertical ? box.minY : box.minX) - unit * 10 ||
      r.end > (r.vertical ? box.maxY : box.maxX) + unit * 10
    )
      continue;
    const track = { ...r };
    for (let i = tracks.length - 1; i >= 0; i--) {
      const near = tracks[i];
      if (
        near.vertical !== r.vertical ||
        Math.abs(near.at - r.at) > unit * 9 ||
        overlap(near, track) < -unit * 27
      )
        continue;
      track.start = Math.min(track.start, near.start);
      track.end = Math.max(track.end, near.end);
      if (near.thickness >= track.thickness) {
        track.at = near.at;
        track.thickness = near.thickness;
      }
      tracks.splice(i, 1);
    }
    tracks.push(track);
  }
  const cx = (box.minX + box.maxX) / 2,
    cy = (box.minY + box.maxY) / 2;
  const walls: EmptySpaceWall[] = tracks.map((r, i) => {
    const snap = (edge: number) => {
      const cross = tracks
        .filter(
          (t) =>
            t.vertical !== r.vertical &&
            Math.abs(t.at - edge) <= unit * 36 &&
            t.start <= r.at + unit * 36 &&
            t.end >= r.at - unit * 36,
        )
        .sort((a, b) => Math.abs(a.at - edge) - Math.abs(b.at - edge))[0];
      return cross?.at ?? edge;
    };
    const start = snap(r.start),
      end = snap(r.end);
    const x1 = r.vertical ? r.at : start,
      x2 = r.vertical ? r.at : end,
      y1 = r.vertical ? start : r.at,
      y2 = r.vertical ? end : r.at;
    return {
      id: 'line-' + i,
      x1: (x1 - cx) * cpp,
      x2: (x2 - cx) * cpp,
      y1: (y1 - cy) * cpp,
      y2: (y2 - cy) * cpp,
      thicknessCm: r.thickness * cpp,
      pixel: { x1, y1, x2, y2, thicknessPx: r.thickness },
      reviewStatus: 'pending',
      confidence: 0.75,
    };
  });
  const openings: EmptySpaceOpening[] = [];
  for (const frame of frames) {
    const track = tracks
      .filter(
        (r) =>
          r.vertical === frame.vertical &&
          Math.abs(r.at - frame.at) < unit * 17 &&
          overlap(r, frame) > span(frame) * 0.7,
      )
      .sort((a, b) => Math.abs(a.at - frame.at) - Math.abs(b.at - frame.at))[0];
    if (!track) continue;
    const n = tracks.indexOf(track),
      wall = walls[n],
      p = wall.pixel!;
    const lo = track.vertical ? p.y1 : p.x1,
      hi = track.vertical ? p.y2 : p.x2;
    const edges = frame.kind === 'door' && !frame.sliding ? jambSpan(mask, width, track, frame, unit) : frame;
    const start = Math.max(lo, edges.start),
      end = Math.min(hi, edges.end),
      mid = (start + end) / 2;
    const centerX = track.vertical ? track.at : mid,
      centerY = track.vertical ? mid : track.at;
    if (
      openings.some(
        (o) =>
          o.hostWallId === wall.id &&
          Math.hypot(o.pixel!.centerX - centerX, o.pixel!.centerY - centerY) < 45 * unit,
      )
    )
      continue;
    const split = frame.kind === 'window' ? panelSplit(mask, width, { ...frame, start, end }) : undefined;
    openings.push({
      ...(split ? { panelSplit: split } : {}),
      id: 'frame-' + openings.length,
      type: frame.kind,
      hostWallId: wall.id,
      x: (centerX - cx) * cpp,
      y: (centerY - cy) * cpp,
      ...(frame.swingSide ? { swingSide: frame.swingSide, swingDirection: frame.swingDirection } : {}),
      openingStyle: frame.kind === 'door' ? (frame.sliding ? 'sliding' : 'swing') : undefined,
      rotation: track.vertical ? Math.PI / 2 : 0,
      widthCm: (end - start) * cpp,
      confidence: 0.7,
      reviewStatus: 'pending',
      pixel: { centerX, centerY, spanPx: end - start },
    });
  }
  if (
    walls.length > 100 ||
    !openings.some((o) => o.type === 'door') ||
    walls.some((w) => Math.hypot(w.x1 - w.x2, w.y1 - w.y2) < 1)
  )
    return;
  return { walls, openings };
}
