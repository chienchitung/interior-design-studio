import type { EmptySpaceLayout, EmptySpaceOpening, Point2D } from '../types';
import { buildFloorPlanModel } from './floorPlanModel.ts';
import { rescaleEmptySpaceLayout } from './floorPlanLayoutService.ts';
import { imagePoint, modelPoint, reviewMatches, sameSymbol, type Suggestion } from './planRecognition.ts';

export interface Reference {
  from: Point2D;
  to: Point2D;
  cm: number;
  source: '本機' | 'AI';
  label: string;
}

export function imageCoordinate(layout: EmptySpaceLayout, raw: unknown): Point2D | undefined {
  if (
    !Array.isArray(raw) ||
    raw.length !== 2 ||
    !raw.every((n) => typeof n === 'number' && n >= 0 && n <= 1000)
  )
    return;
  return {
    x: (raw[1] * layout.sourceImage.widthPx) / 1000,
    y: (raw[0] * layout.sourceImage.heightPx) / 1000,
  };
}

function span(ref: Reference) {
  return Math.hypot(ref.from.x - ref.to.x, ref.from.y - ref.to.y);
}

export interface ScaleAnalysis {
  recommendedIndex: number;
  consensusCmPerPixel: number;
  maxDiscrepancyPct: number;
  conflicting: boolean;
  inlierCount: number;
}

export function scaleReferences(layout: EmptySpaceLayout, rows: unknown[]): Reference[] {
  if (layout.locked || layout.scale.confidence === 'calibrated') return [];
  const refs: Reference[] = [];
  const hint = layout.dimensionHint;
  if (hint && hint.ticks.length > 1) {
    const vertical = hint.axis === 'vertical' && hint.x !== undefined;
    const unitNote = hint.unit === 'mm' ? ' (mm→cm)' : '';
    refs.push({
      from: vertical ? { x: hint.x!, y: hint.ticks[0] } : { x: hint.ticks[0], y: hint.y },
      to: vertical ? { x: hint.x!, y: hint.ticks.at(-1)! } : { x: hint.ticks.at(-1)!, y: hint.y },
      cm: Math.round(hint.lengths.reduce((a, b) => a + b, 0) * 10) / 10,
      source: '本機',
      label: hint.lengths.join(' + ') + unitNote,
    });
  }
  for (const row of rows.slice(0, 150)) {
    if (!row || typeof row !== 'object' || !('dimensions' in row) || !Array.isArray(row.dimensions)) continue;
    for (const d of row.dimensions.slice(0, 12)) {
      const from = imageCoordinate(layout, d?.from),
        to = imageCoordinate(layout, d?.to);
      if (!from || !to || typeof d?.cm !== 'number' || !Number.isFinite(d.cm)) continue;
      let cmVal = d.cm;
      let unitTag = '';
      if (d?.unit === 'mm' && Number.isFinite(cmVal) && cmVal >= 300 && cmVal <= 50000) {
        cmVal = Math.round((cmVal / 10) * 10) / 10;
        unitTag = ' (mm→cm)';
      } else if (d?.unit === 'm' && Number.isFinite(cmVal) && cmVal >= 0.3 && cmVal <= 50) {
        cmVal = Math.round(cmVal * 100 * 10) / 10;
        unitTag = ' (m→cm)';
      }
      if (!Number.isFinite(cmVal) || cmVal < 30 || cmVal > 5000) continue;
      const ref: Reference = { from, to, cm: cmVal, source: 'AI', label: String(cmVal) + unitTag };
      const length = span(ref);
      if (
        length < Math.max(layout.sourceImage.widthPx, layout.sourceImage.heightPx) * 0.05 ||
        Math.min(Math.abs(from.x - to.x), Math.abs(from.y - to.y)) > length * 0.06
      )
        continue;
      if (refs.some((r) => Math.abs(span(r) - length) < 3 && Math.abs(r.cm - ref.cm) < 1)) continue;
      refs.push(ref);
      if (refs.length === 5) return refs;
    }
  }
  return refs;
}

// Only an explicit user confirmation applies this preview to the project.
export function calibrateReference(layout: EmptySpaceLayout, ref: Reference, cm: number) {
  if (
    layout.locked ||
    layout.scale.confidence === 'calibrated' ||
    !Number.isFinite(cm) ||
    cm < 10 ||
    cm > 5000
  )
    return;
  const factor = cm / span(ref) / layout.scale.cmPerPixel;
  if (!Number.isFinite(factor) || factor < 0.25 || factor > 4) return;
  return rescaleEmptySpaceLayout(layout, factor);
}

export function analyzeScaleReferences(refs: Reference[]): ScaleAnalysis | null {
  if (!refs.length) return null;
  const scales = refs.map((r) => r.cm / Math.max(1, span(r)));
  const sorted = [...scales].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const consensusCmPerPixel =
    sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  const minS = sorted[0];
  const maxS = sorted[sorted.length - 1];
  const maxDiscrepancyPct = minS > 0 ? Math.round(((maxS - minS) / minS) * 1000) / 10 : 0;
  const inliers = refs
    .map((r, idx) => ({ idx, spanPx: span(r), diff: Math.abs(scales[idx] - consensusCmPerPixel) / consensusCmPerPixel }))
    .filter((entry) => entry.diff <= 0.05);
  const pool = inliers.length ? inliers : refs.map((r, idx) => ({ idx, spanPx: span(r), diff: Math.abs(scales[idx] - consensusCmPerPixel) / consensusCmPerPixel }));
  // Pick longest-span reference among inliers (breaks close ties by accuracy to median)
  pool.sort((a, b) => (Math.abs(b.spanPx - a.spanPx) > 12 ? b.spanPx - a.spanPx : a.diff - b.diff));
  return {
    recommendedIndex: pool[0].idx,
    consensusCmPerPixel,
    maxDiscrepancyPct,
    conflicting: scales.length > 1 && maxS > minS * 1.05,
    inlierCount: inliers.length,
  };
}

export function conflictingReferences(refs: Reference[]) {
  const scales = refs.map((r) => r.cm / span(r));
  return scales.length > 1 && Math.max(...scales) > Math.min(...scales) * 1.05;
}

// The model points at an existing wall. Project both jambs onto that wall,
// reject implausible widths and check against the same cuts used by the 3D viewer.
export function reviewOpenings(layout: EmptySpaceLayout, rows: unknown[]): EmptySpaceOpening[] {
  if (layout.locked) return [];
  const result: EmptySpaceOpening[] = [];
  const existing = new Set(layout.openings.map((o) => o.id));
  let budget = 60;
  for (const row of rows.slice(0, 150)) {
    if (!row || typeof row !== 'object' || !('openings' in row) || !Array.isArray(row.openings)) continue;
    for (const o of row.openings) {
      if (--budget < 0 || result.length >= 24) return result;
      if (!Number.isInteger(o?.wall) || !['door', 'window'].includes(o.type)) continue;
      const wall = layout.walls[o.wall - 1];
      if (!wall || wall.controlPoints?.length) continue;
      const dx = wall.x2 - wall.x1,
        dy = wall.y2 - wall.y1,
        length = Math.hypot(dx, dy);
      if (length < 35) continue;
      const project = (raw: unknown) => {
        const p = imageCoordinate(layout, raw);
        if (!p) return;
        const q = modelPoint(layout, p);
        const x = q.x - wall.x1,
          y = q.y - wall.y1;
        const t = (x * dx + y * dy) / length;
        if (t < -1 || t > length + 1 || Math.abs(x * dy - y * dx) / length > wall.thicknessCm / 2 + 5) return;
        return Math.max(0, Math.min(length, t));
      };
      const a = project(o.from),
        b = project(o.to);
      if (a === undefined || b === undefined) continue;
      const widthCm = Math.abs(b - a);
      if (o.type === 'door' ? widthCm < 55 || widthCm > 160 : widthCm < 35 || widthCm > 360) continue;
      const t = (a + b) / (2 * length);
      const x = wall.x1 + t * dx,
        y = wall.y1 + t * dy;
      const p = imagePoint(layout, { x, y });
      const id = 'ai-gap-' + [o.wall, Math.round(p.x), Math.round(p.y)].join('-');
      if (existing.has(id)) continue;
      const candidate: EmptySpaceOpening = {
        id,
        type: o.type,
        x,
        y,
        widthCm,
        hostWallId: wall.id,
        rotation: Math.atan2(dy, dx),
        reviewStatus: 'pending',
        pixel: { centerX: p.x, centerY: p.y, spanPx: widthCm / layout.scale.cmPerPixel },
      };
      const openings = [...layout.openings, ...result, candidate];
      if (buildFloorPlanModel({ walls: layout.walls, openings }, 260).warnings.includes(id)) continue;
      result.push(candidate);
      existing.add(id);
    }
  }
  return result;
}

export function withReviewedOpenings(
  layout: EmptySpaceLayout,
  additions: EmptySpaceOpening[],
): EmptySpaceLayout {
  if (layout.locked || !additions.length) return layout;
  const openings = [...layout.openings, ...additions];
  return {
    ...layout,
    openings,
    issues: layout.issues.map((issue) => {
      if (issue.id !== 'openings-none' && issue.id !== 'openings-detected') return issue;
      return {
        ...issue,
        id: 'openings-detected',
        severity: 'info',
        title: `目前有 ${openings.length} 個開口`,
        detail: '請對照原圖核對新增門窗的位置、類型與寬度。',
      };
    }),
  };
}

export function combineSuggestions(layout: EmptySpaceLayout, local: Suggestion[], rows: unknown[]) {
  const ai = reviewMatches(layout, rows);
  return layout.rooms.map(({ id }) => {
    const base = local.find((g) => g.id === id),
      extra = ai.find((g) => g.id === id);
    const items = base?.items ?? [];
    return {
      id,
      use: extra?.use ?? base?.use,
      items: [
        ...items,
        ...(extra?.items ?? []).filter((i) => !items.some((item) => sameSymbol(layout, i, item))),
      ],
    };
  });
}
