import type { EmptySpaceLayout, Point2D } from '../types';

export type SyntheticDrawingStyle =
  | 'cad_clean'
  | 'cad_double_line'
  | 'agency_color'
  | 'pastel_promo'
  | 'scanned_noisy';

export type SyntheticTopology =
  | 'studio_1r'
  | 'apt_1br'
  | 'apt_2br'
  | 'apt_2br_l'
  | 'apt_3br_2bath';

export interface SyntheticWallGt {
  id: string;
  x1Px: number;
  y1Px: number;
  x2Px: number;
  y2Px: number;
  thicknessPx: number;
  isExterior?: boolean;
}

export interface SyntheticOpeningGt {
  id: string;
  type: 'door' | 'window';
  centerXPx: number;
  centerYPx: number;
  spanPx: number;
  orientation: 'h' | 'v';
}

export interface SyntheticRoomGt {
  id: string;
  name: string;
  type: string;
  polygonPx: Point2D[];
  areaSqM: number;
}

export interface SyntheticFurnitureGt {
  kind: string;
  roomId: string;
  bboxPx: [number, number, number, number]; // [x1, y1, x2, y2]
}

export interface SyntheticPlanAnnotation {
  id: string;
  split: 'train' | 'val' | 'test';
  style: SyntheticDrawingStyle;
  topology: SyntheticTopology;
  widthPx: number;
  heightPx: number;
  cmPerPixel: number;
  longSideCm: number;
  hasDimensionChain: boolean;
  rotationDeg: number;
  walls: SyntheticWallGt[];
  openings: SyntheticOpeningGt[];
  rooms: SyntheticRoomGt[];
  furniture: SyntheticFurnitureGt[];
}

export interface MaskMetrics {
  precision: number;
  recall: number;
  f1: number;
  iou: number;
}

export interface RoomMatchMetrics {
  gtCount: number;
  predCount: number;
  matched: number;
  exactCountMatch: boolean;
  precision: number;
  recall: number;
  f1: number;
  meanMatchedIoU: number;
}

export interface OpeningMatchMetrics {
  gtCount: number;
  predCount: number;
  matched: number;
  precision: number;
  recall: number;
  f1: number;
}

export interface PlanEvalRecord {
  id: string;
  style: SyntheticDrawingStyle;
  topology: SyntheticTopology;
  hasDimensionChain: boolean;
  error?: string;
  runtimeMs: number;
  gtLongSideCm: number;
  predLongSideCm: number;
  scaleErrorPct: number;
  within10Pct: boolean;
  within20Pct: boolean;
  usedDimensionHint: boolean;
  usedDoorScale: boolean;
  wall: MaskMetrics;
  room: RoomMatchMetrics;
  door: OpeningMatchMetrics;
  window: OpeningMatchMetrics;
}

export interface BenchmarkGroupSummary {
  key: string;
  count: number;
  failed: number;
  medianScaleErrPct: number;
  within10PctRate: number;
  within20PctRate: number;
  meanWallF1: number;
  meanWallIoU: number;
  meanRoomF1: number;
  meanRoomIoU: number;
  exactRoomCountRate: number;
  meanDoorF1: number;
  meanWindowF1: number;
  meanRuntimeMs: number;
}

export interface BenchmarkReportSummary {
  overall: BenchmarkGroupSummary;
  byStyle: BenchmarkGroupSummary[];
  byTopology: BenchmarkGroupSummary[];
}

function safeDiv(num: number, den: number): number {
  return den > 0 ? num / den : 0;
}

function f1Score(precision: number, recall: number): number {
  return precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;
}

function drawThickSegment(
  mask: Uint8Array,
  gridW: number,
  gridH: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  halfWidth: number,
): void {
  const minX = Math.max(0, Math.floor(Math.min(x1, x2) - halfWidth));
  const maxX = Math.min(gridW - 1, Math.ceil(Math.max(x1, x2) + halfWidth));
  const minY = Math.max(0, Math.floor(Math.min(y1, y2) - halfWidth));
  const maxY = Math.min(gridH - 1, Math.ceil(Math.max(y1, y2) + halfWidth));
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  const rSq = halfWidth * halfWidth;

  for (let y = minY; y <= maxY; y++) {
    const row = y * gridW;
    for (let x = minX; x <= maxX; x++) {
      let distSq: number;
      if (lenSq < 1e-6) {
        distSq = (x - x1) * (x - x1) + (y - y1) * (y - y1);
      } else {
        const t = Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / lenSq));
        const px = x1 + t * dx;
        const py = y1 + t * dy;
        distSq = (x - px) * (x - px) + (y - py) * (y - py);
      }
      if (distSq <= rSq) {
        mask[row + x] = 1;
      }
    }
  }
}

/**
 * Evaluates wall geometry accuracy by rasterizing GT and predicted walls onto a compact grid
 * (downsampled by `stride` px) with a symmetric architectural tolerance buffer (`tolerancePx`).
 * Precision checks what fraction of predicted wall pixels fall within tolerance of a GT wall;
 * Recall checks what fraction of GT wall pixels fall within tolerance of a predicted wall.
 */
export function computeWallMaskMetrics(
  gtWalls: Array<{ x1Px: number; y1Px: number; x2Px: number; y2Px: number; thicknessPx: number }>,
  predWalls: Array<{ x1Px: number; y1Px: number; x2Px: number; y2Px: number; thicknessPx: number }>,
  widthPx: number,
  heightPx: number,
  tolerancePx = 8,
  stride = 4,
): MaskMetrics {
  const gridW = Math.max(1, Math.ceil(widthPx / stride));
  const gridH = Math.max(1, Math.ceil(heightPx / stride));
  const gtStrict = new Uint8Array(gridW * gridH);
  const gtTol = new Uint8Array(gridW * gridH);
  const predStrict = new Uint8Array(gridW * gridH);
  const predTol = new Uint8Array(gridW * gridH);

  const tolG = tolerancePx / stride;
  for (const w of gtWalls) {
    const half = Math.max(0.75, w.thicknessPx / (2 * stride));
    drawThickSegment(gtStrict, gridW, gridH, w.x1Px / stride, w.y1Px / stride, w.x2Px / stride, w.y2Px / stride, half);
    drawThickSegment(gtTol, gridW, gridH, w.x1Px / stride, w.y1Px / stride, w.x2Px / stride, w.y2Px / stride, half + tolG);
  }
  for (const w of predWalls) {
    const half = Math.max(0.75, w.thicknessPx / (2 * stride));
    drawThickSegment(predStrict, gridW, gridH, w.x1Px / stride, w.y1Px / stride, w.x2Px / stride, w.y2Px / stride, half);
    drawThickSegment(predTol, gridW, gridH, w.x1Px / stride, w.y1Px / stride, w.x2Px / stride, w.y2Px / stride, half + tolG);
  }

  let gtPixels = 0;
  let predPixels = 0;
  let tpRecall = 0;
  let tpPrecision = 0;
  let strictInter = 0;
  let strictUnion = 0;

  for (let i = 0; i < gtStrict.length; i++) {
    const g = gtStrict[i];
    const p = predStrict[i];
    if (g) {
      gtPixels++;
      if (predTol[i]) tpRecall++;
    }
    if (p) {
      predPixels++;
      if (gtTol[i]) tpPrecision++;
    }
    if (g && p) strictInter++;
    if (g || p) strictUnion++;
  }

  const precision = safeDiv(tpPrecision, predPixels);
  const recall = safeDiv(tpRecall, gtPixels);
  const f1 = f1Score(precision, recall);
  // Tolerance-aware IoU: combine strict intersection with tolerance recall/precision for stable comparison
  const iou = strictUnion > 0 ? Math.max(strictInter / strictUnion, (precision * recall) / Math.max(1e-9, precision + recall - precision * recall)) : 0;
  return { precision, recall, f1, iou };
}

function pointInPolygon(x: number, y: number, poly: Point2D[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x;
    const yi = poly[i].y;
    const xj = poly[j].x;
    const yj = poly[j].y;
    const intersect = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function polygonBoundsPx(poly: Point2D[]): { minX: number; minY: number; maxX: number; maxY: number } {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of poly) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return { minX, minY, maxX, maxY };
}

/**
 * Computes polygon IoU on a downsampled grid so both convex and concave (L-shaped) rooms are measured cleanly.
 */
export function computePolygonIoU(polyA: Point2D[], polyB: Point2D[], stride = 6): number {
  if (polyA.length < 3 || polyB.length < 3) return 0;
  const bA = polygonBoundsPx(polyA);
  const bB = polygonBoundsPx(polyB);
  if (bA.maxX <= bB.minX || bB.maxX <= bA.minX || bA.maxY <= bB.minY || bB.maxY <= bA.minY) {
    return 0;
  }
  const minX = Math.floor(Math.min(bA.minX, bB.minX));
  const maxX = Math.ceil(Math.max(bA.maxX, bB.maxX));
  const minY = Math.floor(Math.min(bA.minY, bB.minY));
  const maxY = Math.ceil(Math.max(bA.maxY, bB.maxY));

  let inter = 0;
  let union = 0;
  for (let y = minY + stride * 0.5; y <= maxY; y += stride) {
    for (let x = minX + stride * 0.5; x <= maxX; x += stride) {
      const inA = pointInPolygon(x, y, polyA);
      const inB = pointInPolygon(x, y, polyB);
      if (inA && inB) inter++;
      if (inA || inB) union++;
    }
  }
  return safeDiv(inter, union);
}

/**
 * Greedy 1-to-1 room polygon matching by IoU >= iouThreshold.
 */
export function matchRoomsByIoU(
  gtPolygonsPx: Point2D[][],
  predPolygonsPx: Point2D[][],
  iouThreshold = 0.5,
): RoomMatchMetrics {
  const pairs: Array<{ gi: number; pi: number; iou: number }> = [];
  for (let gi = 0; gi < gtPolygonsPx.length; gi++) {
    for (let pi = 0; pi < predPolygonsPx.length; pi++) {
      const iou = computePolygonIoU(gtPolygonsPx[gi], predPolygonsPx[pi]);
      if (iou >= iouThreshold) {
        pairs.push({ gi, pi, iou });
      }
    }
  }
  pairs.sort((a, b) => b.iou - a.iou);

  const usedGt = new Set<number>();
  const usedPred = new Set<number>();
  let iouSum = 0;
  for (const pair of pairs) {
    if (usedGt.has(pair.gi) || usedPred.has(pair.pi)) continue;
    usedGt.add(pair.gi);
    usedPred.add(pair.pi);
    iouSum += pair.iou;
  }

  const matched = usedGt.size;
  const precision = safeDiv(matched, predPolygonsPx.length);
  const recall = safeDiv(matched, gtPolygonsPx.length);
  return {
    gtCount: gtPolygonsPx.length,
    predCount: predPolygonsPx.length,
    matched,
    exactCountMatch: gtPolygonsPx.length === predPolygonsPx.length,
    precision,
    recall,
    f1: f1Score(precision, recall),
    meanMatchedIoU: safeDiv(iouSum, matched),
  };
}

/**
 * Greedy 1-to-1 opening (door or window) matching by center distance in image pixels.
 */
export function matchOpenings(
  gtOpenings: Array<{ centerXPx: number; centerYPx: number; spanPx: number }>,
  predOpenings: Array<{ centerXPx: number; centerYPx: number; spanPx: number }>,
  maxDistPx = 36,
): OpeningMatchMetrics {
  const pairs: Array<{ gi: number; pi: number; dist: number }> = [];
  for (let gi = 0; gi < gtOpenings.length; gi++) {
    for (let pi = 0; pi < predOpenings.length; pi++) {
      const dist = Math.hypot(
        gtOpenings[gi].centerXPx - predOpenings[pi].centerXPx,
        gtOpenings[gi].centerYPx - predOpenings[pi].centerYPx,
      );
      if (dist <= maxDistPx) {
        pairs.push({ gi, pi, dist });
      }
    }
  }
  pairs.sort((a, b) => a.dist - b.dist);

  const usedGt = new Set<number>();
  const usedPred = new Set<number>();
  for (const pair of pairs) {
    if (usedGt.has(pair.gi) || usedPred.has(pair.pi)) continue;
    usedGt.add(pair.gi);
    usedPred.add(pair.pi);
  }

  const matched = usedGt.size;
  const precision = predOpenings.length === 0 && gtOpenings.length === 0 ? 1 : safeDiv(matched, predOpenings.length);
  const recall = gtOpenings.length === 0 && predOpenings.length === 0 ? 1 : safeDiv(matched, gtOpenings.length);
  return {
    gtCount: gtOpenings.length,
    predCount: predOpenings.length,
    matched,
    precision,
    recall,
    f1: f1Score(precision, recall),
  };
}

function layoutModelToImagePoint(layout: EmptySpaceLayout, p: Point2D): Point2D {
  const db = layout.sourceImage.drawingBoundsPx;
  const cx = (db.minX + db.maxX) / 2;
  const cy = (db.minY + db.maxY) / 2;
  const cpp = Math.max(1e-6, layout.scale.cmPerPixel);
  return {
    x: cx + p.x / cpp,
    y: cy + p.y / cpp,
  };
}

export function evaluateSinglePlan(
  gt: SyntheticPlanAnnotation,
  predLayout: EmptySpaceLayout,
  runtimeMs: number,
): PlanEvalRecord {
  const predLongSideCm = Math.max(
    predLayout.bounds.maxX - predLayout.bounds.minX,
    predLayout.bounds.maxY - predLayout.bounds.minY,
  );
  const scaleErrorPct = (Math.abs(predLongSideCm - gt.longSideCm) / Math.max(1, gt.longSideCm)) * 100;

  const predWallsPx = predLayout.walls.map((w) => {
    if (w.pixel) {
      return {
        x1Px: w.pixel.x1,
        y1Px: w.pixel.y1,
        x2Px: w.pixel.x2,
        y2Px: w.pixel.y2,
        thicknessPx: w.pixel.thicknessPx,
      };
    }
    const p1 = layoutModelToImagePoint(predLayout, { x: w.x1, y: w.y1 });
    const p2 = layoutModelToImagePoint(predLayout, { x: w.x2, y: w.y2 });
    return {
      x1Px: p1.x,
      y1Px: p1.y,
      x2Px: p2.x,
      y2Px: p2.y,
      thicknessPx: Math.max(2, w.thicknessCm / Math.max(1e-6, predLayout.scale.cmPerPixel)),
    };
  });

  const wall = computeWallMaskMetrics(gt.walls, predWallsPx, gt.widthPx, gt.heightPx);

  const predRoomPolys = predLayout.rooms.map((r) => r.polygon.map((pt) => layoutModelToImagePoint(predLayout, pt)));
  const room = matchRoomsByIoU(
    gt.rooms.map((r) => r.polygonPx),
    predRoomPolys,
    0.5,
  );

  const toPredOpening = (o: EmptySpaceLayout['openings'][number]) => {
    if (o.pixel) {
      return { centerXPx: o.pixel.centerX, centerYPx: o.pixel.centerY, spanPx: o.pixel.spanPx };
    }
    const pt = layoutModelToImagePoint(predLayout, { x: o.x, y: o.y });
    return { centerXPx: pt.x, centerYPx: pt.y, spanPx: o.widthCm / Math.max(1e-6, predLayout.scale.cmPerPixel) };
  };

  const door = matchOpenings(
    gt.openings.filter((o) => o.type === 'door'),
    predLayout.openings.filter((o) => o.type === 'door').map(toPredOpening),
  );
  const win = matchOpenings(
    gt.openings.filter((o) => o.type === 'window'),
    predLayout.openings.filter((o) => o.type === 'window').map(toPredOpening),
  );

  return {
    id: gt.id,
    style: gt.style,
    topology: gt.topology,
    hasDimensionChain: gt.hasDimensionChain,
    runtimeMs,
    gtLongSideCm: gt.longSideCm,
    predLongSideCm,
    scaleErrorPct,
    within10Pct: scaleErrorPct <= 10,
    within20Pct: scaleErrorPct <= 20,
    usedDimensionHint: Boolean(predLayout.dimensionHint),
    usedDoorScale: Boolean(predLayout.diagnostics.scaleFromDoors),
    wall,
    room,
    door,
    window: win,
  };
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function mean(values: number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((acc, v) => acc + v, 0) / values.length;
}

function summarizeGroup(key: string, rows: PlanEvalRecord[]): BenchmarkGroupSummary {
  const ok = rows.filter((r) => !r.error);
  const matchedRooms = ok.filter((r) => r.room.matched > 0);
  return {
    key,
    count: rows.length,
    failed: rows.length - ok.length,
    medianScaleErrPct: median(ok.map((r) => r.scaleErrorPct)),
    within10PctRate: safeDiv(ok.filter((r) => r.within10Pct).length, ok.length),
    within20PctRate: safeDiv(ok.filter((r) => r.within20Pct).length, ok.length),
    meanWallF1: mean(ok.map((r) => r.wall.f1)),
    meanWallIoU: mean(ok.map((r) => r.wall.iou)),
    meanRoomF1: mean(ok.map((r) => r.room.f1)),
    meanRoomIoU: mean(matchedRooms.map((r) => r.room.meanMatchedIoU)),
    exactRoomCountRate: safeDiv(ok.filter((r) => r.room.exactCountMatch).length, ok.length),
    meanDoorF1: mean(ok.map((r) => r.door.f1)),
    meanWindowF1: mean(ok.map((r) => r.window.f1)),
    meanRuntimeMs: mean(ok.map((r) => r.runtimeMs)),
  };
}

export function summarizeBenchmark(records: PlanEvalRecord[]): BenchmarkReportSummary {
  const styles = Array.from(new Set(records.map((r) => r.style)));
  const topologies = Array.from(new Set(records.map((r) => r.topology)));
  return {
    overall: summarizeGroup('overall', records),
    byStyle: styles.map((style) => summarizeGroup(style, records.filter((r) => r.style === style))),
    byTopology: topologies.map((topo) => summarizeGroup(topo, records.filter((r) => r.topology === topo))),
  };
}

const pct = (v: number) => `${(v * 100).toFixed(1)}%`;

export function formatBenchmarkMarkdown(summary: BenchmarkReportSummary, meta: { seed: number; generatedAt: string; split: string }): string {
  const renderTable = (rows: BenchmarkGroupSummary[], labelHeader: string) => [
    `| ${labelHeader} | 樣本數 | 失敗 | 比例中位誤差 | ≤10% 達標 | 牆體 F1 | 房間 F1 | 房間數完全一致 | 門洞 F1 | 窗戶 F1 | 平均耗時 |`,
    `| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |`,
    ...rows.map(
      (r) =>
        `| ${r.key} | ${r.count} | ${r.failed} | ${r.medianScaleErrPct.toFixed(1)}% | ${pct(r.within10PctRate)} | ${pct(r.meanWallF1)} | ${pct(r.meanRoomF1)} | ${pct(r.exactRoomCountRate)} | ${pct(r.meanDoorF1)} | ${pct(r.meanWindowF1)} | ${r.meanRuntimeMs.toFixed(0)} ms |`,
    ),
  ];

  return [
    `# 第三階段 Part 1｜合成平面圖資料集與本機解析器基準報告`,
    ``,
    `- 生成日期：${meta.generatedAt} ｜ 隨機種子：\`${meta.seed}\` ｜ 評測切分：\`${meta.split}\``,
    `- 授權屬性：**100% 自製合成資料（CC0，無外部非商業授權限制）**`,
    `- 評測引擎：正式上線的純本機解析核心 [\`analyzeFloorPlanImageData\`](../../../services/floorPlanLayoutService.ts)（不呼叫雲端 Gemini API，完全零 Token）`,
    ``,
    `## 總覽表現`,
    ...renderTable([summary.overall], '總計'),
    ``,
    `## 按繪圖風格分組（Domain Gap 診斷）`,
    ...renderTable(summary.byStyle, '繪圖風格'),
    ``,
    `## 按戶型拓撲分組`,
    ...renderTable(summary.byTopology, '戶型'),
    ``,
  ].join('\n');
}
