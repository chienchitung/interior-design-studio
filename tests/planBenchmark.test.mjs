import test from 'node:test';
import assert from 'node:assert/strict';

import { analyzeFloorPlanImageData } from '../services/floorPlanLayoutService.ts';
import { scoreOpeningGapFeatures } from '../services/planOpeningModel.ts';
import {
  computePolygonIoU,
  computeWallMaskMetrics,
  evaluateSinglePlan,
  formatBenchmarkMarkdown,
  matchOpenings,
  matchRoomsByIoU,
  summarizeBenchmark,
} from '../services/planBenchmark.ts';

test('computeWallMaskMetrics rewards accurate aligned walls and penalizes missing or hallucinated walls', () => {
  const gtWalls = [
    { x1Px: 100, y1Px: 100, x2Px: 500, y2Px: 100, thicknessPx: 12 },
    { x1Px: 100, y1Px: 400, x2Px: 500, y2Px: 400, thicknessPx: 12 },
    { x1Px: 100, y1Px: 100, x2Px: 100, y2Px: 400, thicknessPx: 12 },
    { x1Px: 500, y1Px: 100, x2Px: 500, y2Px: 400, thicknessPx: 12 },
  ];
  // Slight 3px shift should still achieve high precision/recall within 8px tolerance
  const shiftedPred = gtWalls.map((w) => ({
    ...w,
    x1Px: w.x1Px + 3,
    x2Px: w.x2Px + 3,
  }));
  const good = computeWallMaskMetrics(gtWalls, shiftedPred, 600, 500, 8, 4);
  assert.ok(good.precision > 0.95, `Expected high precision, got ${good.precision}`);
  assert.ok(good.recall > 0.95, `Expected high recall, got ${good.recall}`);
  assert.ok(good.f1 > 0.95, `Expected high F1, got ${good.f1}`);

  // Missing half the walls + hallucinating an interior wall drops both recall & precision
  const partialPred = [
    gtWalls[0],
    gtWalls[1],
    { x1Px: 300, y1Px: 120, x2Px: 300, y2Px: 380, thicknessPx: 12 },
  ];
  const degraded = computeWallMaskMetrics(gtWalls, partialPred, 600, 500, 8, 4);
  assert.ok(degraded.recall < 0.72, `Expected degraded recall, got ${degraded.recall}`);
  assert.ok(degraded.precision < 0.85, `Expected degraded precision, got ${degraded.precision}`);
});

test('computePolygonIoU and matchRoomsByIoU accurately score convex and concave L-shaped rooms', () => {
  const lRoom = [
    { x: 100, y: 100 },
    { x: 300, y: 100 },
    { x: 300, y: 200 },
    { x: 200, y: 200 },
    { x: 200, y: 350 },
    { x: 100, y: 350 },
  ];
  const lRoomSlightlyShifted = lRoom.map((p) => ({ x: p.x + 8, y: p.y + 6 }));
  const iou = computePolygonIoU(lRoom, lRoomSlightlyShifted, 5);
  assert.ok(iou > 0.82 && iou <= 1.0, `Expected high concave L-room IoU, got ${iou}`);

  const bathRoom = [
    { x: 200, y: 200 },
    { x: 300, y: 200 },
    { x: 300, y: 350 },
    { x: 200, y: 350 },
  ];
  const match = matchRoomsByIoU([lRoom, bathRoom], [lRoomSlightlyShifted, bathRoom], 0.5);
  assert.equal(match.matched, 2);
  assert.equal(match.exactCountMatch, true);
  assert.equal(match.f1, 1);
  assert.ok(match.meanMatchedIoU > 0.9);
});

test('matchOpenings greedily pairs nearest openings once within pixel radius', () => {
  const gt = [
    { centerXPx: 200, centerYPx: 100, spanPx: 60 },
    { centerXPx: 420, centerYPx: 300, spanPx: 60 },
  ];
  const pred = [
    { centerXPx: 212, centerYPx: 104, spanPx: 58 },
    { centerXPx: 215, centerYPx: 106, spanPx: 55 }, // duplicate near first GT
    { centerXPx: 430, centerYPx: 295, spanPx: 62 },
  ];
  const res = matchOpenings(gt, pred, 36);
  assert.equal(res.matched, 2);
  assert.equal(res.recall, 1);
  assert.ok(Math.abs(res.precision - 2 / 3) < 1e-6);
});

test('analyzeFloorPlanImageData parses headless RGBA synthetic floor plan and summarizes benchmark report', () => {
  const w = 640;
  const h = 480;
  const data = new Uint8ClampedArray(w * h * 4);
  data.fill(255); // white paper background

  const fillRect = (x1, y1, x2, y2, r, g, b) => {
    for (let y = Math.max(0, y1); y < Math.min(h, y2); y++) {
      for (let x = Math.max(0, x1); x < Math.min(w, x2); x++) {
        const i = (y * w + x) * 4;
        data[i] = r;
        data[i + 1] = g;
        data[i + 2] = b;
        data[i + 3] = 255;
      }
    }
  };

  // Draw crisp 2-room rectangle (outer x=80..560, y=80..400, wall thickness 14px, interior vertical divider x=320 with door gap y=200..265)
  fillRect(73, 73, 567, 87, 16, 16, 18); // top wall
  fillRect(73, 393, 567, 407, 16, 16, 18); // bottom wall
  fillRect(73, 73, 87, 407, 16, 16, 18); // left wall
  fillRect(553, 73, 567, 407, 16, 16, 18); // right wall
  fillRect(313, 80, 327, 200, 16, 16, 18); // interior divider top
  fillRect(313, 265, 327, 400, 16, 16, 18); // interior divider bottom

  const layout = analyzeFloorPlanImageData(data, w, h, 'synthetic_2room.png');
  assert.ok(layout.walls.length >= 4, `Expected >=4 detected walls, got ${layout.walls.length}`);

  const gt = {
    id: 'unit_0001',
    split: 'test',
    style: 'cad_clean',
    topology: 'apt_1br',
    widthPx: w,
    heightPx: h,
    cmPerPixel: 1.4,
    longSideCm: 480 * 1.4,
    hasDimensionChain: false,
    rotationDeg: 0,
    walls: [
      { id: 'w1', x1Px: 80, y1Px: 80, x2Px: 560, y2Px: 80, thicknessPx: 14 },
      { id: 'w2', x1Px: 80, y1Px: 400, x2Px: 560, y2Px: 400, thicknessPx: 14 },
      { id: 'w3', x1Px: 80, y1Px: 80, x2Px: 80, y2Px: 400, thicknessPx: 14 },
      { id: 'w4', x1Px: 560, y1Px: 80, x2Px: 560, y2Px: 400, thicknessPx: 14 },
      { id: 'w5', x1Px: 320, y1Px: 80, x2Px: 320, y2Px: 400, thicknessPx: 14 },
    ],
    openings: [{ id: 'd1', type: 'door', centerXPx: 320, centerYPx: 232, spanPx: 65, orientation: 'v' }],
    rooms: [
      {
        id: 'r1',
        name: '客廳',
        type: 'living',
        polygonPx: [{ x: 80, y: 80 }, { x: 320, y: 80 }, { x: 320, y: 400 }, { x: 80, y: 400 }],
        areaSqM: 15,
      },
      {
        id: 'r2',
        name: '臥室',
        type: 'bedroom',
        polygonPx: [{ x: 320, y: 80 }, { x: 560, y: 80 }, { x: 560, y: 400 }, { x: 320, y: 400 }],
        areaSqM: 15,
      },
    ],
    furniture: [],
  };

  const rec = evaluateSinglePlan(gt, layout, 12);
  assert.ok(rec.wall.f1 > 0.85, `Expected high wall F1 on crisp synthetic plan, got ${rec.wall.f1}`);
  const summary = summarizeBenchmark([rec]);
  assert.equal(summary.overall.count, 1);
  assert.equal(summary.overall.failed, 0);
  const md = formatBenchmarkMarkdown(summary, { seed: 2026, generatedAt: '2026-12-26', split: 'test' });
  assert.ok(md.includes('cad_clean'));
  assert.ok(md.includes('apt_1br'));
});

test('analyzeFloorPlanImageData joins exterior window glazing gaps and closes rooms without inventing openings on blank gaps', () => {
  const w = 640;
  const h = 480;
  const makeCanvas = () => {
    const data = new Uint8ClampedArray(w * h * 4);
    data.fill(255);
    const fillRect = (x1, y1, x2, y2, r, g, b) => {
      for (let y = Math.max(0, y1); y < Math.min(h, y2); y++) {
        for (let x = Math.max(0, x1); x < Math.min(w, x2); x++) {
          const i = (y * w + x) * 4;
          data[i] = r;
          data[i + 1] = g;
          data[i + 2] = b;
          data[i + 3] = 255;
        }
      }
    };
    // Perimeter walls with a 120px gap along top wall (x = 260..380)
    fillRect(73, 73, 260, 87, 16, 16, 18);
    fillRect(380, 73, 567, 87, 16, 16, 18);
    fillRect(73, 393, 567, 407, 16, 16, 18);
    fillRect(73, 73, 87, 407, 16, 16, 18);
    fillRect(553, 73, 567, 407, 16, 16, 18);
    return { data, fillRect };
  };

  // Case 1: Real window glazing strip in top gap -> joined host wall + detected window + closed room
  const withWindow = makeCanvas();
  withWindow.fillRect(260, 74, 380, 86, 182, 208, 224); // light blue glass tint
  withWindow.fillRect(260, 79, 380, 81, 68, 86, 102); // glazing mullion line
  const winLayout = analyzeFloorPlanImageData(withWindow.data, w, h, 'window_case.png');
  assert.ok(winLayout.openings.some((o) => o.type === 'window'), 'Expected exterior window to be detected');
  assert.equal(winLayout.rooms.length, 1, 'Expected room to close across evidenced window wall');

  // Case 2: Completely blank gap with no glazing and no swing arc -> never hallucinate a window or door
  const blankGap = makeCanvas();
  const blankLayout = analyzeFloorPlanImageData(blankGap.data, w, h, 'blank_gap_case.png');
  assert.equal(
    blankLayout.openings.filter((o) => o.type === 'window').length,
    0,
    'Blank gap without glazing evidence must not hallucinate a window',
  );
});

test('analyzeFloorPlanImageData pairs hollow double-line CAD wall skins into closed structural rooms', () => {
  const w = 640;
  const h = 480;
  const data = new Uint8ClampedArray(w * h * 4);
  data.fill(255);
  const strokeRect = (x1, y1, x2, y2, thickness = 2) => {
    for (let t = 0; t < thickness; t++) {
      for (let x = x1; x <= x2; x++) {
        for (const y of [y1 + t, y2 - t]) {
          const i = (y * w + x) * 4;
          data[i] = 18; data[i + 1] = 18; data[i + 2] = 20; data[i + 3] = 255;
        }
      }
      for (let y = y1; y <= y2; y++) {
        for (const x of [x1 + t, x2 - t]) {
          const i = (y * w + x) * 4;
          data[i] = 18; data[i + 1] = 18; data[i + 2] = 20; data[i + 3] = 255;
        }
      }
    }
  };
  // Hollow double-line outer shell (16px thick) + interior vertical divider (12px thick)
  strokeRect(80, 80, 560, 400, 2);
  strokeRect(96, 96, 544, 384, 2);
  strokeRect(314, 96, 326, 384, 2);

  const layout = analyzeFloorPlanImageData(data, w, h, 'hollow_cad.png');
  assert.ok(layout.walls.length >= 5, `Expected >=5 paired double-line walls, got ${layout.walls.length}`);
  assert.equal(layout.rooms.length, 2, `Expected 2 closed rooms from hollow double-line CAD, got ${layout.rooms.length}`);
});

test('scoreOpeningGapFeatures distinguishes window glazing, door swing arcs, and enforces blank-gap safety gate', () => {
  // Feature order: [glazingCoverage, glazingCenterRun, blueTintRatio, outsideClearRatio, bandInkDiff, bestArcBinRatio, bestArcDensity, bestLeafRatio, isExterior, gapWidthNorm]
  const windowPred = scoreOpeningGapFeatures([0.96, 0.92, 0.85, 0.98, 0.42, 0.14, 0.1, 0.08, 1, 0.85]);
  assert.equal(windowPred.label, 'window');
  assert.ok(windowPred.confidence > 0.8);

  const doorPred = scoreOpeningGapFeatures([0.12, 0.05, 0.0, 0.95, 0.06, 0.86, 0.9, 0.92, 0, 0.52]);
  assert.equal(doorPred.label, 'door');
  assert.ok(doorPred.confidence > 0.8);

  // Completely blank gap on an exterior wall must never hallucinate a window or door
  const blankExteriorPred = scoreOpeningGapFeatures([0.02, 0.0, 0.0, 1.0, 0.01, 0.0, 0.0, 0.0, 1, 0.78]);
  assert.equal(blankExteriorPred.label, 'open_passage');
});

