// Both thumbnails use the same long side. Distances in the public transform
// are fractions of that side, relative to the centre of the original photo.
export interface GrayImage {
  width: number;
  height: number;
  pixels: Uint8Array;
}

export interface PhotoTransform {
  x: number;
  y: number;
  scale: number;
  angle: number; // radians, clockwise in image coordinates
}

export interface AlignmentCrop {
  left: number;
  top: number;
  width: number;
  height: number;
}

export type AlignmentResult =
  { status: 'aligned'; transform: PhotoTransform } | { status: 'unchanged' | 'uncertain' };

interface Edge {
  x: number;
  y: number;
  axis: number;
  strength: number;
}

interface Frame {
  width: number;
  height: number;
  edges: Edge[];
  dense: Edge[];
}

// Ignore contrast polarity: a dark window frame may become light in a redesign.
// Reward edges that continue along a straight line, and cap the number from
// each tile so one textured sofa or a set of blinds cannot dominate the fit.
function structuralEdges({ width: w, height: h, pixels: p }: GrayImage): Frame {
  const magnitude = new Float32Array(w * h);
  const direction = new Uint8Array(w * h);
  const along = [w, w - 1, 1, w + 1],
    across = [1, w + 1, w, w - 1];
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const a = p[i + w + 1] - p[i - w - 1],
        b = p[i - w + 1] - p[i + w - 1];
      const gx = a + b + 2 * (p[i + 1] - p[i - 1]),
        gy = a - b + 2 * (p[i + w] - p[i - w]);
      const m = Math.sqrt(gx * gx + gy * gy);
      if (m < 62) continue;
      magnitude[i] = m;
      direction[i] =
        Math.abs(gy) < Math.abs(gx) * 0.42 ? 0 : Math.abs(gx) < Math.abs(gy) * 0.42 ? 2 : gx * gy > 0 ? 1 : 3;
    }
  const edges: Edge[] = [],
    dense: Edge[] = [];
  const tile = 24;
  for (let top = 4; top < h - 4; top += tile)
    for (let left = 4; left < w - 4; left += tile) {
      const candidates: Edge[] = [];
      for (let y = top; y < Math.min(h - 4, top + tile); y++)
        for (let x = left; x < Math.min(w - 4, left + tile); x++) {
          const i = y * w + x,
            m = magnitude[i],
            axis = direction[i],
            step = across[axis];
          if (!m || m <= magnitude[i - step] || m < magnitude[i + step]) continue;
          let support = 0;
          for (const offset of [-12, -8, -4, 4, 8, 12]) {
            const j = i + along[axis] * offset;
            if (j < w || j >= w * (h - 1) || Math.abs((j % w) - x) > 13) continue;
            for (let k = -1; k <= 1; k++) {
              const n = j + step * k;
              if (direction[n] === axis && magnitude[n] >= 54) {
                support++;
                break;
              }
            }
          }
          if (support >= 3)
            candidates.push({
              x: x + 0.5 - w / 2,
              y: y + 0.5 - h / 2,
              axis,
              strength: support + Math.min(m / 300, 1),
            });
        }
      // Fine scoring must allow matches anywhere along a continuous edge.
      dense.push(...candidates);
      const picked: Edge[] = [];
      for (const e of candidates.sort((a, b) => b.strength - a.strength)) {
        if (picked.some((q) => q.axis === e.axis && (q.x - e.x) ** 2 + (q.y - e.y) ** 2 < 36)) continue;
        picked.push(e);
        if (picked.length === 6) break;
      }
      edges.push(...picked);
    }
  return { width: w, height: h, edges, dense };
}

// A nearby parallel edge earns partial credit. The wide pass captures the
// basin of a match, then the narrow pass distinguishes neighbouring jambs.
function field(frame: Frame, sigma: number, points: Edge[]) {
  const { width: w, height: h } = frame;
  const map = new Uint8Array(4 * w * h);
  const radius = Math.ceil(sigma * 2.5);
  const kernel = Array.from({ length: radius * radius + 1 }, (_, d) =>
    Math.round(255 * Math.exp(-d / (2 * sigma * sigma))),
  );
  for (const e of points) {
    const cx = e.x + w / 2 - 0.5,
      cy = e.y + h / 2 - 0.5;
    for (let y = Math.max(0, cy - radius); y <= Math.min(h - 1, cy + radius); y++) {
      for (let x = Math.max(0, cx - radius); x <= Math.min(w - 1, cx + radius); x++) {
        const d = (x - cx) ** 2 + (y - cy) ** 2;
        if (d > radius * radius) continue;
        const i = (e.axis * h + y) * w + x;
        if (kernel[d] > map[i]) map[i] = kernel[d];
      }
    }
  }
  return { ...frame, map };
}

type Target = ReturnType<typeof field>;
type Candidate = PhotoTransform & { score: number };
function score(points: Edge[], target: Target, t: PhotoTransform, inverse = false) {
  const { width: w, height: h, map } = target;
  const s = inverse ? 1 / t.scale : t.scale;
  const a = Math.cos(t.angle) * s,
    b = Math.sin(t.angle) * s * (inverse ? -1 : 1);
  const dx = w / 2 + (inverse ? -a * t.x + b * t.y : t.x),
    dy = h / 2 + (inverse ? -b * t.x - a * t.y : t.y);
  let sum = 0;
  for (let i = 0; i < points.length; i++) {
    const e = points[i];
    const x = Math.floor(e.x * a - e.y * b + dx),
      y = Math.floor(e.x * b + e.y * a + dy);
    if (x >= 0 && y >= 0 && x < w && y < h) sum += map[(e.axis * h + y) * w + x];
  }
  return sum / (255 * points.length);
}

function distributed(frame: Frame, edges: Edge[]) {
  const cells = new Set<number>();
  let vertical = 0,
    horizontal = 0;
  for (const e of edges) {
    cells.add(Math.floor((e.y / frame.height + 0.5) * 4) * 4 + Math.floor((e.x / frame.width + 0.5) * 4));
    if (e.axis === 0) vertical++;
    if (e.axis === 2) horizontal++;
  }
  return cells.size >= 6 && Math.min(vertical, horizontal) >= Math.max(9, edges.length * 0.06);
}

const deg = Math.PI / 180;
const identity = { x: 0, y: 0, scale: 1, angle: 0 };

// Find the common, fully covered rectangle, masking any exposed corners.
// A narrow overlap is a different viewpoint, not a useful before/after.
export function alignmentCrop(
  photoRatio: number,
  proposalRatio: number,
  t: PhotoTransform,
): AlignmentCrop | null {
  const w = Math.min(1, photoRatio),
    h = Math.min(1, 1 / photoRatio);
  const u = Math.min(1, proposalRatio) * t.scale,
    v = Math.min(1, 1 / proposalRatio) * t.scale;
  const sin = Math.abs(Math.sin(t.angle));
  const halfX = (u - sin * v) / 2,
    halfY = (v - sin * u) / 2;
  const left = Math.max(-w / 2, t.x - halfX),
    top = Math.max(-h / 2, t.y - halfY);
  const width = Math.min(w / 2, t.x + halfX) - left,
    height = Math.min(h / 2, t.y + halfY) - top;
  if (width <= 0 || height <= 0 || width * height < 0.58 * Math.max(w * h, u * v)) return null;
  return { left, top, width, height };
}

export function estimateAlignment(original: GrayImage, design: GrayImage): AlignmentResult {
  const reject = { status: 'uncertain' } as const;
  const side = Math.max(original.width, original.height);
  if (
    side !== Math.max(design.width, design.height) ||
    side < 160 ||
    side > 512 ||
    [original, design].some((f) => Math.min(f.width, f.height) < 80 || f.width * f.height !== f.pixels.length)
  )
    return reject;
  const photo = structuralEdges(original),
    render = structuralEdges(design);
  if ([photo, render].some((f) => f.edges.length < 60 || !distributed(f, f.edges))) return reject;

  const coarse = field(photo, 3.5, photo.edges);
  const sample = render.edges.filter((_, i) => i % 3 === 0);
  const options: Candidate[] = [];
  const step = Math.round(side / 64);
  for (let angle = -4; angle <= 4; angle += 2)
    for (let z = -5; z <= 6; z++) {
      for (let y = -8; y <= 8; y++)
        for (let x = -8; x <= 8; x++) {
          const t = { x: x * step, y: y * step, scale: 1 + z * 0.04, angle: angle * deg };
          options.push({ ...t, score: score(sample, coarse, t) });
        }
    }
  // Refine independent peaks; a second equally plausible position often
  // indicates repeated patterns or too little shared structure.
  const distinct = (a: PhotoTransform, b: PhotoTransform) =>
    Math.hypot(a.x - b.x, a.y - b.y, side * 0.35 * (a.scale - b.scale), side * 0.35 * (a.angle - b.angle)) >
    side * 0.036;
  const peaks: Candidate[] = [];
  for (const c of options.sort((a, b) => b.score - a.score)) {
    if (peaks.every((other) => distinct(c, other))) peaks.push(c);
    if (peaks.length === 6) break;
  }
  const toPhoto = field(photo, 1.75, photo.dense),
    toDesign = field(render, 1.75, render.dense);
  function evaluate(t: PhotoTransform) {
    const a = score(render.edges, toPhoto, t),
      b = score(photo.edges, toDesign, t, true);
    return { ...t, score: Math.sqrt(a * b) };
  }
  const base = evaluate(identity);
  const fits = peaks
    .map((seed) => {
      let best = evaluate(seed);
      for (const factor of [1, 0.5, 0.25, 0.125]) {
        const start = best;
        for (const dx of [-1, 0, 1])
          for (const dy of [-1, 0, 1])
            for (const ds of [-1, 0, 1])
              for (const da of [-1, 0, 1]) {
                const t = {
                  x: start.x + (dx * factor * step) / 2,
                  y: start.y + (dy * factor * step) / 2,
                  scale: start.scale + ds * factor * 0.02,
                  angle: start.angle + da * factor * deg,
                };
                if (t.scale < 0.78 || t.scale > 1.26 || Math.abs(t.angle) > 5 * deg) continue;
                const candidate = evaluate(t);
                if (candidate.score > best.score) best = candidate;
              }
      }
      return best;
    })
    .sort((a, b) => b.score - a.score);
  const best = fits[0];
  if (base.score > 0.52 && best.score - base.score < 0.035) {
    const aspect = photo.width / photo.height,
      other = render.width / render.height;
    if (Math.abs(aspect / other - 1) < 0.005) return { status: 'unchanged' };
    if (alignmentCrop(aspect, other, identity)) return { status: 'aligned', transform: identity };
    return reject;
  }
  if (
    best.score < 0.44 ||
    best.score - base.score < 0.065 ||
    fits.some((other) => distinct(other, best) && other.score > best.score * 0.9)
  )
    return reject;

  const matches = render.edges.filter((e) => score([e], toPhoto, best) > 0.42);
  if (matches.length < 45 || !distributed(render, matches)) return reject;
  const transform = { x: best.x / side, y: best.y / side, scale: best.scale, angle: best.angle };
  if (!alignmentCrop(photo.width / photo.height, render.width / render.height, transform)) return reject;
  return { status: 'aligned', transform };
}
