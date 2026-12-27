/**
 * Pure-TypeScript Locally-Trained Opening Classifier (Phase 3 Part 2).
 *
 * Trained on 100% CC0 synthetic floor-plan gaps across 5 drawing styles
 * (cad_clean, cad_double_line, agency_color, pastel_promo, scanned_noisy)
 * via `scripts/learning/synthetic/train_opening_model.py`.
 * Zero external runtime dependencies, <4 KB footprint, runs in <0.1 ms per gap.
 */

export type OpeningGapClass = 'open_passage' | 'door' | 'window';

export interface OpeningGapClassification {
  label: OpeningGapClass;
  confidence: number;
  probabilities: Record<OpeningGapClass, number>;
  features: number[];
}

export const OPENING_MODEL_METADATA = {
  version: '1.0.0',
  license: 'CC0-1.0 (trained exclusively on self-generated synthetic plans)',
  featureNames: ["glazingCoverage", "glazingCenterRun", "blueTintRatio", "outsideClearRatio", "bandInkDiff", "bestArcBinRatio", "bestArcDensity", "bestLeafRatio", "isExterior", "gapWidthNorm"],
  metrics: {
  "train": {
    "samples": 1589,
    "accuracy": 0.9648,
    "perClass": {
      "open_passage": {
        "support": 749,
        "precision": 1.0,
        "recall": 0.9252,
        "f1": 0.9612
      },
      "door": {
        "support": 504,
        "precision": 0.9421,
        "recall": 1.0,
        "f1": 0.9702
      },
      "window": {
        "support": 336,
        "precision": 0.9307,
        "recall": 1.0,
        "f1": 0.9641
      }
    },
    "confusionMatrix": [
      [
        693,
        31,
        25
      ],
      [
        0,
        504,
        0
      ],
      [
        0,
        0,
        336
      ]
    ]
  },
  "val": {
    "samples": 174,
    "accuracy": 1.0,
    "perClass": {
      "open_passage": {
        "support": 84,
        "precision": 1.0,
        "recall": 1.0,
        "f1": 1.0
      },
      "door": {
        "support": 54,
        "precision": 1.0,
        "recall": 1.0,
        "f1": 1.0
      },
      "window": {
        "support": 36,
        "precision": 1.0,
        "recall": 1.0,
        "f1": 1.0
      }
    },
    "confusionMatrix": [
      [
        84,
        0,
        0
      ],
      [
        0,
        54,
        0
      ],
      [
        0,
        0,
        36
      ]
    ]
  },
  "test": {
    "samples": 172,
    "accuracy": 0.9709,
    "perClass": {
      "open_passage": {
        "support": 82,
        "precision": 1.0,
        "recall": 0.939,
        "f1": 0.9686
      },
      "door": {
        "support": 54,
        "precision": 0.9818,
        "recall": 1.0,
        "f1": 0.9908
      },
      "window": {
        "support": 36,
        "precision": 0.9,
        "recall": 1.0,
        "f1": 0.9474
      }
    },
    "confusionMatrix": [
      [
        77,
        1,
        4
      ],
      [
        0,
        54,
        0
      ],
      [
        0,
        0,
        36
      ]
    ]
  }
},
} as const;

const FEATURE_MEANS = [0.3458, 0.3172, 0.1298, 0.9961, 0.1308, 0.8473, 1.4455, 0.5025, 0.4034, 0.6772];
const FEATURE_STDS = [0.4280, 0.4307, 0.3344, 0.1000, 0.1737, 0.2576, 0.2662, 0.4436, 0.4906, 0.1996];
const CLASS_LABELS: readonly OpeningGapClass[] = ['open_passage', 'door', 'window'];
const WEIGHTS: readonly (readonly number[])[] = [
    [0.3047, -0.0460, -0.2706, -0.3784, -0.5399, -0.2792, 0.0316, -0.9399, -0.6178, 0.3257],
    [-0.7755, -0.4814, -0.0224, 0.1960, -0.6992, 0.7314, -0.0005, 1.3676, -0.2099, -0.9950],
    [0.4708, 0.5274, 0.2930, 0.1823, 1.2392, -0.4521, -0.0311, -0.4277, 0.8277, 0.6693]
];
const BIASES: readonly number[] = [1.8893, -0.7141, -1.1752];

export function extractOpeningGapFeatures(
  data: Uint8ClampedArray | Uint8Array,
  arcMask: Uint8Array,
  width: number,
  height: number,
  axis: 'horizontal' | 'vertical',
  gapStartPx: number,
  gapEndPx: number,
  bandCenterPx: number,
  wallHalfPx: number,
  bgLum: number,
  isExterior: boolean,
  gapCm: number,
): number[] {
  const maxAlong = axis === 'horizontal' ? width - 1 : height - 1;
  const maxCross = axis === 'horizontal' ? height - 1 : width - 1;

  const start = Math.max(0, Math.round(gapStartPx) + 4);
  const end = Math.min(maxAlong, Math.round(gapEndPx) - 4);
  const span = Math.max(1, end - start + 1);

  const half = Math.max(4, Math.min(18, Math.round(wallHalfPx) + 3));
  const centerHalf = Math.max(2, Math.min(4, Math.floor(half / 2)));
  const lumCutoff = Math.min(bgLum - 16, 232);
  const outsideOff = half + 6;

  let glazingCols = 0;
  let centerCols = 0;
  let blueCols = 0;
  let clearOutsideCols = 0;
  let centerLumSum = 0;
  let centerLumCnt = 0;

  const bc = Math.round(bandCenterPx);
  for (let along = start; along <= end; along++) {
    let hasGlazing = false;
    let hasCenter = false;
    let hasBlue = false;
    for (let off = -half; off <= half; off++) {
      const c = bc + off;
      if (c < 0 || c > maxCross) continue;
      const x = axis === 'horizontal' ? along : c;
      const y = axis === 'horizontal' ? c : along;
      const i = (y * width + x) * 4;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const blueTint = b - r >= 10 && lum < 238;
      if (Math.abs(off) <= centerHalf) {
        centerLumSum += lum;
        centerLumCnt++;
        if (lum < lumCutoff || blueTint) hasCenter = true;
      }
      if (lum < lumCutoff || blueTint) hasGlazing = true;
      if (blueTint) hasBlue = true;
    }
    if (hasGlazing) glazingCols++;
    if (hasCenter) centerCols++;
    if (hasBlue) blueCols++;

    let sideClear = false;
    for (const dir of [-1, 1]) {
      const c = bc + dir * outsideOff;
      if (c < 0 || c > maxCross) {
        sideClear = true;
        break;
      }
      const x = axis === 'horizontal' ? along : c;
      const y = axis === 'horizontal' ? c : along;
      const i = (y * width + x) * 4;
      const lum = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
      if (lum >= bgLum - 28) {
        sideClear = true;
        break;
      }
    }
    if (sideClear) clearOutsideCols++;
  }

  const avgCenterLum = centerLumCnt > 0 ? centerLumSum / centerLumCnt : bgLum;
  const bandInkDiff = Math.max(0, Math.min(1, (bgLum - avgCenterLum) / 110));

  const gapPx = Math.max(10, gapEndPx - gapStartPx);
  const radius = Math.max(14, Math.min(180, gapPx));
  const radiusMin = radius * 0.58;
  const radiusMax = radius * 1.15;
  const binCount = 7;

  let bestScore = -1;
  let bestBinRatio = 0;
  let bestArcDensity = 0;
  let bestLeafRatio = 0;

  for (const hingeAtStart of [true, false]) {
    const hingeAlong = hingeAtStart ? gapStartPx : gapEndPx;
    const alongDir = hingeAtStart ? 1 : -1;
    const minA = Math.max(0, Math.floor(hingeAlong - radius - 10));
    const maxA = Math.min(maxAlong, Math.ceil(hingeAlong + radius + 10));
    for (const side of [-1, 1]) {
      const bins = new Uint8Array(binCount);
      let arcCount = 0;
      const minC = Math.max(0, Math.floor(bandCenterPx - radius - 10));
      const maxC = Math.min(maxCross, Math.ceil(bandCenterPx + radius + 10));
      for (let alongPx = minA; alongPx <= maxA; alongPx++) {
        const along = alongDir * (alongPx - hingeAlong);
        if (along < -3 || along > radius + 10) continue;
        for (let crossPx = minC; crossPx <= maxC; crossPx++) {
          const cross = side * (crossPx - bandCenterPx);
          if (cross < -3 || cross > radius + 10) continue;
          const x = axis === 'horizontal' ? alongPx : crossPx;
          const y = axis === 'horizontal' ? crossPx : alongPx;
          if (!arcMask[y * width + x]) continue;
          const dist = Math.hypot(along, cross);
          if (dist < radiusMin || dist > radiusMax) continue;
          const angle = Math.atan2(Math.max(0, cross), Math.max(0, along));
          if (angle < 0.08 || angle > Math.PI / 2 - 0.08) continue;
          const bIdx = Math.max(0, Math.min(binCount - 1, Math.floor((angle / (Math.PI / 2)) * binCount)));
          bins[bIdx] = 1;
          arcCount++;
        }
      }

      let coveredBins = 0;
      for (let i = 0; i < binCount; i++) coveredBins += bins[i];
      const binRatio = coveredBins / binCount;
      const arcDensity = Math.min(1.5, arcCount / Math.max(14, radius * 0.55));

      let leafHits = 0;
      const leafSamples = 14;
      for (let k = 2; k < leafSamples; k++) {
        const d = (k / leafSamples) * radius * 0.9;
        let hit = false;
        for (let jitter = -2; jitter <= 2 && !hit; jitter++) {
          const aPx = Math.round(hingeAlong + jitter);
          const cPx = Math.round(bandCenterPx + side * d);
          const x = axis === 'horizontal' ? aPx : cPx;
          const y = axis === 'horizontal' ? cPx : aPx;
          if (x >= 0 && x < width && y >= 0 && y < height && arcMask[y * width + x]) hit = true;
        }
        if (hit) leafHits++;
      }
      const leafRatio = leafHits / (leafSamples - 2);

      const combo = binRatio * 2.2 + leafRatio * 1.8 + Math.min(1, arcDensity);
      if (combo > bestScore) {
        bestScore = combo;
        bestBinRatio = binRatio;
        bestArcDensity = arcDensity;
        bestLeafRatio = leafRatio;
      }
    }
  }

  return [
    glazingCols / span,
    centerCols / span,
    blueCols / span,
    clearOutsideCols / span,
    bandInkDiff,
    bestBinRatio,
    bestArcDensity,
    bestLeafRatio,
    isExterior ? 1 : 0,
    Math.min(1.5, gapCm / 180),
  ];
}

export function scoreOpeningGapFeatures(features: readonly number[]): OpeningGapClassification {
  const logits = BIASES.map((bias, c) => {
    let z = bias;
    const row = WEIGHTS[c];
    for (let j = 0; j < FEATURE_MEANS.length; j++) {
      z += row[j] * ((features[j] - FEATURE_MEANS[j]) / FEATURE_STDS[j]);
    }
    return z;
  });

  const maxLogit = Math.max(...logits);
  const exps = logits.map(v => Math.exp(v - maxLogit));
  const sumExp = exps.reduce((a, b) => a + b, 0);
  const probs = exps.map(v => v / sumExp);

  let bestIdx = 0;
  for (let i = 1; i < probs.length; i++) {
    if (probs[i] > probs[bestIdx]) bestIdx = i;
  }

  // Physical non-hallucination safety gate: a completely blank gap with neither glazing
  // nor door-swing evidence must remain an open passage regardless of exterior/width priors.
  const glazingCoverage = features[0] ?? 0;
  const outsideClearRatio = features[3] ?? 0;
  const bestArcBinRatio = features[5] ?? 0;
  const bestArcDensity = features[6] ?? 0;
  const bestLeafRatio = features[7] ?? 0;

  let label: OpeningGapClass = CLASS_LABELS[bestIdx];
  let confidence = probs[bestIdx];

  if (label === 'window' && (glazingCoverage < 0.45 || outsideClearRatio < 0.5)) {
    label = 'open_passage';
    confidence = Math.max(probs[0], 0.5);
  } else if (
    label === 'door' &&
    bestArcBinRatio < 0.35 &&
    !(bestLeafRatio >= 0.55 && bestArcDensity >= 0.25)
  ) {
    label = 'open_passage';
    confidence = Math.max(probs[0], 0.5);
  }

  return {
    label,
    confidence,
    probabilities: {
      open_passage: probs[0],
      door: probs[1],
      window: probs[2],
    },
    features: [...features],
  };
}

export function classifyOpeningGap(
  data: Uint8ClampedArray | Uint8Array,
  arcMask: Uint8Array,
  width: number,
  height: number,
  axis: 'horizontal' | 'vertical',
  gapStartPx: number,
  gapEndPx: number,
  bandCenterPx: number,
  wallHalfPx: number,
  bgLum: number,
  isExterior: boolean,
  gapCm: number,
): OpeningGapClassification {
  const features = extractOpeningGapFeatures(
    data,
    arcMask,
    width,
    height,
    axis,
    gapStartPx,
    gapEndPx,
    bandCenterPx,
    wallHalfPx,
    bgLum,
    isExterior,
    gapCm,
  );
  return scoreOpeningGapFeatures(features);
}
