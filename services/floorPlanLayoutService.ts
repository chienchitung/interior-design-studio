import { inferPlanScale, scaleFromGaps, scaleFromJambs } from './doorScale.ts';
import { traceRooms, recoverRoomCandidates } from './planRooms.ts';
import { findDimensionHint } from './planDimensions.ts';
import { collectRuns, readFramedPlan } from './planLinework.ts';
import type { EmptySpaceIssue, EmptySpaceLayout, EmptySpaceOpening, EmptySpaceWall } from '../types';

type AxisBand = {
  start: number;
  end: number;
  from: number;
  to: number;
};

// Preserve short walls, jambs, and door gaps that disappear when architectural
// drawings are reduced too aggressively. 1600px remains small enough for the
// synchronous browser mask pass while providing ~3x the pixel area of 900px.
const MAX_ANALYSIS_SIZE = 1600;
const ASSUMED_LONG_SIDE_CM = 700;
const BAND_MERGE_TOLERANCE = 10;
const SPAN_OVERLAP_TOLERANCE = 22;
const STRUCTURAL_JUNCTION_TOLERANCE_CM = 34;
const STRUCTURAL_BOUNDARY_TOLERANCE_CM = 48;
const MIN_WALL_STROKE_PX = 4;
const MIN_WALL_CORE_RUN_PX = 18;
const WALL_DIRECTION_DOMINANCE = 2.2;

const loadImage = (file: File): Promise<HTMLImageElement> => new Promise((resolve, reject) => {
  const url = URL.createObjectURL(file);
  const image = new Image();
  image.onload = () => {
    URL.revokeObjectURL(url);
    resolve(image);
  };
  image.onerror = () => {
    URL.revokeObjectURL(url);
    reject(new Error('無法讀取平面圖圖片'));
  };
  image.src = url;
});

const isDarkPixel = (r: number, g: number, b: number, a: number, threshold = 95) => {
  if (a < 40) return false;
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return luminance < threshold;
};

const getAdaptiveDarkThreshold = (data: Uint8ClampedArray | Uint8Array) => {
  const histogram = new Uint32Array(256);
  let count = 0;
  let total = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 40) continue;
    const luminance = Math.max(0, Math.min(255, Math.round(
      0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2],
    )));
    histogram[luminance] += 1;
    total += luminance;
    count += 1;
  }
  if (count === 0) return 95;

  // Otsu separates the dark drawing ink from the paper background. Clamping
  // prevents tinted paper or shadows in photographed plans from swallowing the page.
  let backgroundWeight = 0;
  let backgroundSum = 0;
  let bestVariance = -1;
  let bestThreshold = 95;
  for (let threshold = 0; threshold < 255; threshold++) {
    backgroundWeight += histogram[threshold];
    if (backgroundWeight === 0) continue;
    const foregroundWeight = count - backgroundWeight;
    if (foregroundWeight === 0) break;
    backgroundSum += threshold * histogram[threshold];
    const backgroundMean = backgroundSum / backgroundWeight;
    const foregroundMean = (total - backgroundSum) / foregroundWeight;
    const betweenVariance = backgroundWeight * foregroundWeight * (backgroundMean - foregroundMean) ** 2;
    if (betweenVariance > bestVariance) {
      bestVariance = betweenVariance;
      bestThreshold = threshold;
    }
  }
  return Math.max(72, Math.min(178, bestThreshold + 10));
};

const rangesOverlap = (a: AxisBand, b: AxisBand, tolerance: number) => {
  return Math.max(a.from, b.from) <= Math.min(a.to, b.to) + tolerance;
};

const mergeBand = (band: AxisBand, candidate: AxisBand) => {
  band.start = Math.min(band.start, candidate.start);
  band.end = Math.max(band.end, candidate.end);
  band.from = Math.min(band.from, candidate.from);
  band.to = Math.max(band.to, candidate.to);
};

const mergeBands = (bands: AxisBand[]) => {
  const merged: AxisBand[] = [];
  const sorted = [...bands].sort((a, b) => a.start - b.start || a.from - b.from);

  for (const band of sorted) {
    const nearby = merged.find(existing =>
      Math.abs(existing.end - band.start) <= BAND_MERGE_TOLERANCE &&
      rangesOverlap(existing, band, SPAN_OVERLAP_TOLERANCE)
    );
    if (nearby) mergeBand(nearby, band);
    else merged.push({ ...band });
  }

  return merged;
};

const collectSpans = (lineMask: Uint8Array, minRun: number, bridgeGap: number) => {
  const spans: Array<{ from: number; to: number }> = [];
  let start = -1;
  let lastDark = -1;

  for (let i = 0; i < lineMask.length; i++) {
    if (lineMask[i]) {
      if (start < 0) start = i;
      lastDark = i;
      continue;
    }

    if (start >= 0 && i - lastDark > bridgeGap) {
      const end = lastDark;
      if (end - start + 1 >= minRun) spans.push({ from: start, to: end });
      start = -1;
      lastDark = -1;
    }
  }

  if (start >= 0 && lastDark - start + 1 >= minRun) {
    spans.push({ from: start, to: lastDark });
  }

  return spans;
};

const getDenseBounds = (mask: Uint8Array, width: number, height: number) => {
  const rowCounts = new Uint16Array(height);
  const colCounts = new Uint16Array(width);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!mask[y * width + x]) continue;
      rowCounts[y]++;
      colCounts[x]++;
    }
  }

  const rowThreshold = Math.max(8, Math.round(width * 0.012));
  const colThreshold = Math.max(8, Math.round(height * 0.012));
  let minY = 0;
  let maxY = height - 1;
  let minX = 0;
  let maxX = width - 1;

  while (minY < height - 1 && rowCounts[minY] < rowThreshold) minY++;
  while (maxY > 0 && rowCounts[maxY] < rowThreshold) maxY--;
  while (minX < width - 1 && colCounts[minX] < colThreshold) minX++;
  while (maxX > 0 && colCounts[maxX] < colThreshold) maxX--;

  return { minX, minY, maxX, maxY, rowCounts, colCounts };
};

const countMaskPixels = (mask: Uint8Array) => {
  let count = 0;
  for (let i = 0; i < mask.length; i++) {
    if (mask[i]) count++;
  }
  return count;
};

const buildDirectionalWallMasks = (mask: Uint8Array, width: number, height: number) => {
  const size = width * height;
  const horizontalRun = new Uint16Array(size);
  const verticalRun = new Uint16Array(size);
  const minStrokePx = Math.max(MIN_WALL_STROKE_PX, Math.round(Math.max(width, height) * 0.006));
  const minCoreRunPx = Math.max(MIN_WALL_CORE_RUN_PX, Math.round(Math.max(width, height) * 0.028));

  for (let y = 0; y < height; y++) {
    let x = 0;
    while (x < width) {
      while (x < width && !mask[y * width + x]) x++;
      const start = x;
      while (x < width && mask[y * width + x]) x++;
      const end = x - 1;
      const runLength = end - start + 1;
      if (runLength <= 0) continue;
      for (let xx = start; xx <= end; xx++) {
        horizontalRun[y * width + xx] = runLength;
      }
    }
  }

  for (let x = 0; x < width; x++) {
    let y = 0;
    while (y < height) {
      while (y < height && !mask[y * width + x]) y++;
      const start = y;
      while (y < height && mask[y * width + x]) y++;
      const end = y - 1;
      const runLength = end - start + 1;
      if (runLength <= 0) continue;
      for (let yy = start; yy <= end; yy++) {
        verticalRun[yy * width + x] = runLength;
      }
    }
  }

  const horizontalWallMask = new Uint8Array(size);
  const verticalWallMask = new Uint8Array(size);
  const structuralMask = new Uint8Array(size);

  for (let i = 0; i < size; i++) {
    if (!mask[i]) continue;

    const hRun = horizontalRun[i];
    const vRun = verticalRun[i];
    const isHorizontalWallCore = hRun >= minCoreRunPx &&
      vRun >= minStrokePx &&
      hRun >= Math.max(minCoreRunPx, vRun * WALL_DIRECTION_DOMINANCE);
    const isVerticalWallCore = vRun >= minCoreRunPx &&
      hRun >= minStrokePx &&
      vRun >= Math.max(minCoreRunPx, hRun * WALL_DIRECTION_DOMINANCE);

    if (isHorizontalWallCore) horizontalWallMask[i] = 1;
    if (isVerticalWallCore) verticalWallMask[i] = 1;
    if (isHorizontalWallCore || isVerticalWallCore) structuralMask[i] = 1;
  }

  return { horizontalWallMask, verticalWallMask, structuralMask };
};

const collectProjectedHorizontalBands = (
  mask: Uint8Array,
  width: number,
  height: number,
  rowCounts: Uint16Array,
) => {
  const minRun = Math.max(36, Math.round(width * 0.05));
  const bridgeGap = Math.max(36, Math.round(width * 0.085));
  const minCoverage = Math.max(22, Math.round(width * 0.08));
  const bands: AxisBand[] = [];

  let y = 0;
  while (y < height) {
    while (y < height && rowCounts[y] < minCoverage) y++;
    const startY = y;
    while (y < height && rowCounts[y] >= minCoverage) y++;
    const endY = y - 1;
    if (endY < startY) continue;

    const lineMask = new Uint8Array(width);
    for (let yy = startY; yy <= endY; yy++) {
      for (let x = 0; x < width; x++) {
        if (mask[yy * width + x]) lineMask[x] = 1;
      }
    }

    collectSpans(lineMask, minRun, bridgeGap).forEach(span => {
      bands.push({ start: startY, end: endY, from: span.from, to: span.to });
    });
  }

  return bands;
};

const collectProjectedVerticalBands = (
  mask: Uint8Array,
  width: number,
  height: number,
  colCounts: Uint16Array,
) => {
  const minRun = Math.max(36, Math.round(height * 0.05));
  const bridgeGap = Math.max(36, Math.round(height * 0.085));
  const minCoverage = Math.max(22, Math.round(height * 0.08));
  const bands: AxisBand[] = [];

  let x = 0;
  while (x < width) {
    while (x < width && colCounts[x] < minCoverage) x++;
    const startX = x;
    while (x < width && colCounts[x] >= minCoverage) x++;
    const endX = x - 1;
    if (endX < startX) continue;

    const lineMask = new Uint8Array(height);
    for (let xx = startX; xx <= endX; xx++) {
      for (let y = 0; y < height; y++) {
        if (mask[y * width + xx]) lineMask[y] = 1;
      }
    }

    collectSpans(lineMask, minRun, bridgeGap).forEach(span => {
      bands.push({ start: startX, end: endX, from: span.from, to: span.to });
    });
  }

  return bands;
};

const collectHorizontalBands = (mask: Uint8Array, width: number, height: number) => {
  const minRun = Math.max(32, Math.round(width * 0.055));
  const bands: AxisBand[] = [];

  for (let y = 0; y < height; y++) {
    let x = 0;
    while (x < width) {
      while (x < width && !mask[y * width + x]) x++;
      const start = x;
      while (x < width && mask[y * width + x]) x++;
      const end = x - 1;
      if (end - start + 1 >= minRun) {
        const candidate: AxisBand = { start: y, end: y, from: start, to: end };
        const nearby = bands.find(b => Math.abs(b.end - y) <= 8 && rangesOverlap(b, candidate, 18));
        if (nearby) mergeBand(nearby, candidate);
        else bands.push(candidate);
      }
    }
  }

  return mergeBands(bands.filter(b => (b.to - b.from) >= minRun));
};

const collectVerticalBands = (mask: Uint8Array, width: number, height: number) => {
  const minRun = Math.max(32, Math.round(height * 0.055));
  const bands: AxisBand[] = [];

  for (let x = 0; x < width; x++) {
    let y = 0;
    while (y < height) {
      while (y < height && !mask[y * width + x]) y++;
      const start = y;
      while (y < height && mask[y * width + x]) y++;
      const end = y - 1;
      if (end - start + 1 >= minRun) {
        const candidate: AxisBand = { start: x, end: x, from: start, to: end };
        const nearby = bands.find(b => Math.abs(b.end - x) <= 8 && rangesOverlap(b, candidate, 18));
        if (nearby) mergeBand(nearby, candidate);
        else bands.push(candidate);
      }
    }
  }

  return mergeBands(bands.filter(b => (b.to - b.from) >= minRun));
};

const toWallId = (prefix: string, index: number) => `${prefix}-${index + 1}`;

const bandToKey = (wall: EmptySpaceWall) => {
  const horizontal = Math.abs(wall.y2 - wall.y1) < Math.abs(wall.x2 - wall.x1);
  const fixed = horizontal ? wall.y1 : wall.x1;
  const from = horizontal ? Math.min(wall.x1, wall.x2) : Math.min(wall.y1, wall.y2);
  const to = horizontal ? Math.max(wall.x1, wall.x2) : Math.max(wall.y1, wall.y2);
  return {
    horizontal,
    fixed,
    from,
    to,
  };
};

const mergeWalls = (walls: EmptySpaceWall[]) => {
  const merged: EmptySpaceWall[] = [];

  for (const wall of walls) {
    const current = bandToKey(wall);
    const match = merged.find(existing => {
      const item = bandToKey(existing);
      return item.horizontal === current.horizontal &&
        Math.abs(item.fixed - current.fixed) <= 14 &&
        Math.max(item.from, current.from) <= Math.min(item.to, current.to) + 28;
    });

    if (!match) {
      merged.push({ ...wall });
      continue;
    }

    const item = bandToKey(match);
    const from = Math.min(item.from, current.from);
    const to = Math.max(item.to, current.to);
    const fixed = (item.fixed + current.fixed) / 2;
    if (current.horizontal) {
      match.x1 = from;
      match.x2 = to;
      match.y1 = fixed;
      match.y2 = fixed;
    } else {
      match.x1 = fixed;
      match.x2 = fixed;
      match.y1 = from;
      match.y2 = to;
    }
    match.thicknessCm = Math.max(match.thicknessCm, wall.thicknessCm);
  }

  return merged;
};

const snapWallEndpoints = (walls: EmptySpaceWall[]) => {
  const snapTolerance = 34;
  const isHorizontal = (wall: EmptySpaceWall) => Math.abs(wall.y2 - wall.y1) < Math.abs(wall.x2 - wall.x1);
  const horizontal = walls.filter(isHorizontal);
  const vertical = walls.filter(wall => !isHorizontal(wall));

  const snapped = walls.map(wall => ({ ...wall }));
  const snappedById = new Map(snapped.map(wall => [wall.id, wall]));

  for (const h of horizontal) {
    const hSnap = snappedById.get(h.id);
    if (!hSnap) continue;

    const hy = h.y1;
    let hMin = Math.min(h.x1, h.x2);
    let hMax = Math.max(h.x1, h.x2);

    for (const v of vertical) {
      const vMin = Math.min(v.y1, v.y2) - snapTolerance;
      const vMax = Math.max(v.y1, v.y2) + snapTolerance;
      if (hy < vMin || hy > vMax) continue;

      const vx = v.x1;
      if (Math.abs(vx - hMin) <= snapTolerance) hMin = vx;
      if (Math.abs(vx - hMax) <= snapTolerance) hMax = vx;
      if (vx < hMin && hMin - vx <= snapTolerance) hMin = vx;
      if (vx > hMax && vx - hMax <= snapTolerance) hMax = vx;
    }

    if (h.x1 <= h.x2) {
      hSnap.x1 = hMin;
      hSnap.x2 = hMax;
    } else {
      hSnap.x1 = hMax;
      hSnap.x2 = hMin;
    }
  }

  for (const v of vertical) {
    const vSnap = snappedById.get(v.id);
    if (!vSnap) continue;

    const vx = v.x1;
    let vMin = Math.min(v.y1, v.y2);
    let vMax = Math.max(v.y1, v.y2);

    for (const h of horizontal) {
      const hMin = Math.min(h.x1, h.x2) - snapTolerance;
      const hMax = Math.max(h.x1, h.x2) + snapTolerance;
      if (vx < hMin || vx > hMax) continue;

      const hy = h.y1;
      if (Math.abs(hy - vMin) <= snapTolerance) vMin = hy;
      if (Math.abs(hy - vMax) <= snapTolerance) vMax = hy;
      if (hy < vMin && vMin - hy <= snapTolerance) vMin = hy;
      if (hy > vMax && hy - vMax <= snapTolerance) vMax = hy;
    }

    if (v.y1 <= v.y2) {
      vSnap.y1 = vMin;
      vSnap.y2 = vMax;
    } else {
      vSnap.y1 = vMax;
      vSnap.y2 = vMin;
    }
  }

  return snapped;
};

const clamp01 = (value: number) => Math.max(0, Math.min(1, value));

const getWallLengthCm = (wall: EmptySpaceWall) => Math.hypot(wall.x2 - wall.x1, wall.y2 - wall.y1);

const isHorizontalWall = (wall: EmptySpaceWall) => Math.abs(wall.y2 - wall.y1) < Math.abs(wall.x2 - wall.x1);

const projectPointToWall = (x: number, y: number, wall: EmptySpaceWall) => {
  const dx = wall.x2 - wall.x1;
  const dy = wall.y2 - wall.y1;
  const len2 = dx * dx + dy * dy;
  if (len2 < 1) return null;
  const rawT = ((x - wall.x1) * dx + (y - wall.y1) * dy) / len2;
  const t = clamp01(rawT);
  const px = wall.x1 + t * dx;
  const py = wall.y1 + t * dy;
  return {
    t,
    rawT,
    x: px,
    y: py,
    distance: Math.hypot(x - px, y - py),
    wallLength: Math.sqrt(len2),
  };
};

const getBoundaryDistance = (wall: EmptySpaceWall, bounds: EmptySpaceLayout['bounds']) => {
  const horizontal = isHorizontalWall(wall);
  const fixed = horizontal ? wall.y1 : wall.x1;
  return horizontal
    ? Math.min(Math.abs(fixed - bounds.minY), Math.abs(fixed - bounds.maxY))
    : Math.min(Math.abs(fixed - bounds.minX), Math.abs(fixed - bounds.maxX));
};

const getWallJunctionCount = (wall: EmptySpaceWall, walls: EmptySpaceWall[]) => {
  const horizontal = isHorizontalWall(wall);
  const minA = horizontal ? Math.min(wall.x1, wall.x2) : Math.min(wall.y1, wall.y2);
  const maxA = horizontal ? Math.max(wall.x1, wall.x2) : Math.max(wall.y1, wall.y2);
  const fixed = horizontal ? wall.y1 : wall.x1;
  let count = 0;

  for (const other of walls) {
    if (other.id === wall.id || isHorizontalWall(other) === horizontal) continue;

    const otherMin = horizontal ? Math.min(other.y1, other.y2) : Math.min(other.x1, other.x2);
    const otherMax = horizontal ? Math.max(other.y1, other.y2) : Math.max(other.x1, other.x2);
    const otherFixed = horizontal ? other.x1 : other.y1;

    const crossesFixed = fixed >= otherMin - STRUCTURAL_JUNCTION_TOLERANCE_CM &&
      fixed <= otherMax + STRUCTURAL_JUNCTION_TOLERANCE_CM;
    const crossesSpan = otherFixed >= minA - STRUCTURAL_JUNCTION_TOLERANCE_CM &&
      otherFixed <= maxA + STRUCTURAL_JUNCTION_TOLERANCE_CM;

    if (crossesFixed && crossesSpan) count++;
  }

  return count;
};

const filterStructuralWalls = (
  walls: EmptySpaceWall[],
  bounds: EmptySpaceLayout['bounds'],
  cmPerPixel: number,
) => {
  const scored = walls.map(wall => {
    const length = getWallLengthCm(wall);
    const junctions = getWallJunctionCount(wall, walls);
    const boundaryDistance = getBoundaryDistance(wall, bounds);
    const thicknessPx = wall.thicknessCm / cmPerPixel;
    const thicknessScore = clamp01((thicknessPx - 2.5) / 6);
    const lengthScore = clamp01(length / 240);
    const junctionScore = clamp01(junctions / 2);
    const boundaryScore = boundaryDistance <= STRUCTURAL_BOUNDARY_TOLERANCE_CM ? 1 : 0;
    const score = thicknessScore * 0.34 + lengthScore * 0.28 + junctionScore * 0.26 + boundaryScore * 0.12;

    return { wall, length, junctions, boundaryDistance, thicknessPx, score };
  });

  const filtered = scored
    .filter(item => {
      const thickEnough = item.thicknessPx >= 4;
      const isBoundary = item.boundaryDistance <= STRUCTURAL_BOUNDARY_TOLERANCE_CM && thickEnough;
      const isLongPrimary = item.length >= 220 && thickEnough;
      const isConnectedPartition = item.length >= 70 && thickEnough && item.junctions >= 1;
      const isStrongInterior = item.length >= 110 && item.thicknessPx >= 5 && item.junctions >= 2;
      // Short stub walls (kitchen nooks, closet jogs, WC partitions) are real structure when
      // both ends land on another detected wall — junction connectivity is a stronger signal
      // than raw length, so don't require 70cm+ just because the stub itself is short.
      const isStructuralStub = item.length >= 26 && thickEnough && item.junctions >= 2;
      return isBoundary || isLongPrimary || isConnectedPartition || isStrongInterior || isStructuralStub || (thickEnough && item.score >= 0.58);
    })
    .sort((a, b) => b.score - a.score || b.length - a.length);

  const fallback = scored
    .sort((a, b) => b.score - a.score || b.length - a.length)
    .slice(0, Math.min(80, Math.max(10, Math.ceil(scored.length * 0.55))));

  return (filtered.length >= 6 ? filtered : fallback).map(item => item.wall);
};

const getWallConfidence = (wall: EmptySpaceWall, bounds: EmptySpaceLayout['bounds']) => {
  const length = getWallLengthCm(wall);
  const thicknessScore = clamp01((wall.thicknessCm - 5) / 18);
  const lengthScore = clamp01(length / 260);
  const boundaryDistance = getBoundaryDistance(wall, bounds);
  const boundaryScore = boundaryDistance < 35 ? 1 : 0;

  return clamp01(0.28 + lengthScore * 0.42 + thicknessScore * 0.18 + boundaryScore * 0.12);
};

export const refineEmptySpaceOpenings = (
  layout: Pick<EmptySpaceLayout, 'walls'>,
  openings: EmptySpaceOpening[],
  options: { allowUnmatched?: boolean; source?: 'ai' | 'scan' | 'manual' } = {},
): EmptySpaceOpening[] => {
  const { allowUnmatched = false, source = 'scan' } = options;
  const refined = openings.flatMap((opening): EmptySpaceOpening[] => {
    const preferredHorizontal = Math.abs(Math.sin(opening.rotation)) < 0.55;
    const candidates = layout.walls
      .map(wall => {
        const projection = projectPointToWall(opening.x, opening.y, wall);
        if (!projection) return null;
        const horizontal = isHorizontalWall(wall);
        const orientationPenalty = horizontal === preferredHorizontal ? 0 : 85;
        const hostWallPenalty = opening.hostWallId
          ? (opening.hostWallId === wall.id ? -48 : 48)
          : 0;
        const endpointPenalty = projection.rawT < 0.02 || projection.rawT > 0.98 ? 80 : 0;
        return { wall, projection, horizontal, score: projection.distance + orientationPenalty + endpointPenalty + hostWallPenalty };
      })
      .filter(Boolean)
      .sort((a, b) => a!.score - b!.score) as Array<{
        wall: EmptySpaceWall;
        projection: NonNullable<ReturnType<typeof projectPointToWall>>;
        horizontal: boolean;
        score: number;
      }>;

    const best = candidates[0];
    const tolerance = source === 'ai'
      ? Math.max(48, Math.min(82, opening.widthCm * 0.82))
      : Math.max(34, Math.min(58, opening.widthCm * 0.55));

    if (!best || best.projection.distance > tolerance || best.projection.rawT < -0.03 || best.projection.rawT > 1.03) {
      return allowUnmatched ? [opening] : [];
    }

    const confidenceDrop = clamp01(best.projection.distance / tolerance) * 0.22;
    return [{
      ...opening,
      x: best.projection.x,
      y: best.projection.y,
      widthCm: opening.type === 'window'
        ? Math.max(20, opening.widthCm || 120)
        : Math.max(64, Math.min(source === 'manual' ? 180 : 125, opening.widthCm || 86)),
      rotation: best.horizontal ? 0 : Math.PI / 2,
      hostWallId: best.wall.id,
      confidence: clamp01((opening.confidence ?? 0.72) - confidenceDrop),
    }];
  });

  const merged: EmptySpaceOpening[] = [];
  for (const opening of refined.sort((a, b) => (b.confidence ?? 0) - (a.confidence ?? 0))) {
    const same = merged.find(existing => {
      if (existing.hostWallId && opening.hostWallId && existing.hostWallId === opening.hostWallId) {
        return Math.hypot(existing.x - opening.x, existing.y - opening.y) <= Math.max(46, Math.min(existing.widthCm, opening.widthCm) * 0.72);
      }
      return Math.hypot(existing.x - opening.x, existing.y - opening.y) <= 44;
    });

    if (!same) {
      merged.push(opening);
      continue;
    }

    const keepExisting = (same.confidence ?? 0) >= (opening.confidence ?? 0);
    const winner = keepExisting ? same : opening;
    same.id = winner.id;
    same.x = winner.x;
    same.y = winner.y;
    same.rotation = winner.rotation;
    same.hostWallId = winner.hostWallId;
    same.widthCm = (same.widthCm + opening.widthCm) / 2;
    same.confidence = Math.max(same.confidence ?? 0, opening.confidence ?? 0);
  }

  return merged.sort((a, b) => a.id.localeCompare(b.id));
};

const buildLayoutIssues = (
  walls: EmptySpaceWall[],
  scaleConfidence: EmptySpaceLayout['scale']['confidence'],
  darkPixelRatio: number,
  openingCount: number,
): EmptySpaceIssue[] => {
  const issues: EmptySpaceIssue[] = [];

  if (scaleConfidence === 'estimated') {
    issues.push({
      id: 'scale-estimated',
      severity: 'warning',
      targetType: 'scale',
      title: '比例尚未校正',
      detail: `找不到可靠的比例，暫以長邊 ${ASSUMED_LONG_SIDE_CM / 100} 公尺建立草圖。請選一段牆線輸入實際長度，校正全屋尺寸。`,
    });
  }

  if (walls.length > 48 || darkPixelRatio > 0.18) {
    issues.push({
      id: 'many-dark-elements',
      severity: 'warning',
      targetType: 'model',
      title: '可能混入家具或標註線',
      detail: '圖面中的床、櫃體、窗框或尺寸標註可能被當成牆線。請在疊圖中刪除明顯不是牆的線段。',
    });
  }

  walls
    .filter(wall => (wall.confidence ?? 1) < 0.56)
    .sort((a, b) => (a.confidence ?? 0) - (b.confidence ?? 0))
    .slice(0, 6)
    .forEach((wall, index) => {
      issues.push({
        id: `low-confidence-wall-${index + 1}`,
        severity: 'info',
        targetType: 'wall',
        targetId: wall.id,
        title: '牆線信心偏低',
        detail: `${wall.id} 較短或較細，可能是家具、窗框或尺寸線。`,
      });
    });

  if (openingCount === 0) {
    issues.push({
      id: 'openings-none',
      severity: 'warning',
      targetType: 'opening',
      title: '未偵測到門口',
      detail: '未能從牆線間隙找到門口。若平面圖牆線非純黑白或門弧覆蓋了缺口，可能影響偵測。',
    });
  } else {
    issues.push({
      id: 'openings-detected',
      severity: 'info',
      targetType: 'opening',
      title: `偵測到 ${openingCount} 個開口`,
      detail: '已從牆線間隙自動標記候選開口。請逐一對照門弧，刪除家具或窗線造成的誤判。',
    });
  }

  if (openingCount >= 5 && openingCount / Math.max(1, walls.length) > 0.42) {
    issues.push({
      id: 'openings-many',
      severity: 'warning',
      targetType: 'opening',
      title: '候選開口數量偏多',
      detail: `目前 ${walls.length} 段牆出現 ${openingCount} 個候選開口，可能混入窗框、櫃體或家具間隙。`,
    });
  }

  return issues;
};

export const rescaleEmptySpaceLayout = (
  layout: EmptySpaceLayout,
  factor: number,
): EmptySpaceLayout => {
  if (!Number.isFinite(factor) || factor <= 0) return layout;

  const scalePoint = (value: number) => value * factor;
  const walls = layout.walls.map(wall => ({
    ...wall,
    x1: scalePoint(wall.x1),
    y1: scalePoint(wall.y1),
    x2: scalePoint(wall.x2),
    y2: scalePoint(wall.y2),
    thicknessCm: scalePoint(wall.thicknessCm),
    controlPoints: wall.controlPoints?.map(point => ({
      x: scalePoint(point.x),
      y: scalePoint(point.y),
    })),
  }));
  const nextCmPerPixel = layout.scale.cmPerPixel * factor;
  const openingScaleIssues: EmptySpaceIssue[] = [];
  const openings = layout.openings.map(opening => {
    const measuredWidth = opening.pixel?.spanPx
      ? opening.pixel.spanPx * nextCmPerPixel
      : scalePoint(opening.widthCm);
    const minWidth = opening.type === 'door' ? 55 : 35;
    const maxWidth = opening.type === 'door' ? 160 : 360;
    const plausible = measuredWidth >= minWidth && measuredWidth <= maxWidth;
    if (!plausible) {
      openingScaleIssues.push({
        id: `opening-scale-${opening.id}`,
        severity: 'warning',
        targetType: 'opening',
        targetId: opening.id,
        title: `${opening.type === 'door' ? '門口' : '窗戶'}寬度需要確認`,
        detail: `比例校正後約 ${Math.round(measuredWidth)} cm，超出常見範圍，請確認位置或重新標記。`,
      });
    }
    return {
      ...opening,
      x: scalePoint(opening.x),
      y: scalePoint(opening.y),
      widthCm: Math.max(20, measuredWidth),
      reviewStatus: plausible ? opening.reviewStatus : 'pending' as const,
      confidence: plausible ? opening.confidence : Math.min(opening.confidence ?? 0.7, 0.45),
    };
  });

  return {
    ...layout,
    generatedAt: Date.now(),
    scale: {
      cmPerPixel: nextCmPerPixel,
      confidence: 'calibrated',
    },
    bounds: {
      minX: scalePoint(layout.bounds.minX),
      minY: scalePoint(layout.bounds.minY),
      maxX: scalePoint(layout.bounds.maxX),
      maxY: scalePoint(layout.bounds.maxY),
    },
    walls,
    openings,
    rooms: layout.rooms.map(room => ({
      ...room,
      polygon: room.polygon.map(point => ({ x: scalePoint(point.x), y: scalePoint(point.y) })),
      areaSqM: room.areaSqM ? room.areaSqM * factor * factor : room.areaSqM,
    })),
    issues: [
      ...layout.issues.filter(issue => issue.targetType !== 'scale' && !issue.id.startsWith('opening-scale-')),
      ...openingScaleIssues,
    ],
    diagnostics: {
      ...layout.diagnostics,
      assumedLongSideCm: undefined,
      averageWallConfidence: walls.reduce((sum, wall) => sum + (wall.confidence ?? 0), 0) / Math.max(1, walls.length),
    },
  };
};

const detectOpeningsInBands = (
  darkMask: Uint8Array,
  horizontalMask: Uint8Array,
  verticalMask: Uint8Array,
  width: number,
  height: number,
  horizontalBands: AxisBand[],
  verticalBands: AxisBand[],
  cmPerPixel: number,
  centerX: number,
  centerY: number,
  drawingBounds: { minX: number; minY: number; maxX: number; maxY: number },
): EmptySpaceOpening[] => {
  const minGapPx = Math.max(4, Math.round(52 / cmPerPixel));
  const maxGapPx = Math.min(Math.round(160 / cmPerPixel), Math.round(Math.max(width, height) * 0.22));
  // Don't count gaps within this many px of a band's end (those are wall terminations, not doors)
  const edgeBuf = Math.max(8, Math.round(28 / cmPerPixel));
  const results: EmptySpaceOpening[] = [];

  const hasDoorSwingArc = (
    axis: 'horizontal' | 'vertical',
    gapStartPx: number,
    gapEndPx: number,
    bandCenterPx: number,
  ) => {
    const gapPx = Math.max(8, gapEndPx - gapStartPx);
    const radius = Math.max(12, Math.min(120, gapPx));
    const radiusMin = radius * 0.54;
    const radiusMax = radius * 1.18;
    const binCount = 7;

    const scoreHinge = (hingeAtStart: boolean, side: -1 | 1) => {
      const bins = new Uint8Array(binCount);
      let count = 0;
      const hingeAlong = hingeAtStart ? gapStartPx : gapEndPx;
      const alongDir = hingeAtStart ? 1 : -1;
      const minAlongPx = Math.max(0, Math.floor(hingeAlong - radius - 10));
      const maxAlongPx = Math.min(axis === 'horizontal' ? width - 1 : height - 1, Math.ceil(hingeAlong + radius + 10));
      const minCrossPx = Math.max(0, Math.floor(bandCenterPx - radius - 10));
      const maxCrossPx = Math.min(axis === 'horizontal' ? height - 1 : width - 1, Math.ceil(bandCenterPx + radius + 10));

      for (let alongPx = minAlongPx; alongPx <= maxAlongPx; alongPx++) {
        for (let crossPx = minCrossPx; crossPx <= maxCrossPx; crossPx++) {
          const x = axis === 'horizontal' ? alongPx : crossPx;
          const y = axis === 'horizontal' ? crossPx : alongPx;
          if (!darkMask[y * width + x]) continue;

          const along = alongDir * (alongPx - hingeAlong);
          const cross = side * (crossPx - bandCenterPx);
          if (along < -3 || cross < -3 || along > radius + 10 || cross > radius + 10) continue;
          const dist = Math.hypot(along, cross);
          if (dist < radiusMin || dist > radiusMax) continue;

          const angle = Math.atan2(Math.max(0, cross), Math.max(0, along));
          if (angle < 0.08 || angle > Math.PI / 2 - 0.08) continue;
          const bin = Math.max(0, Math.min(binCount - 1, Math.floor((angle / (Math.PI / 2)) * binCount)));
          bins[bin] = 1;
          count++;
        }
      }

      let coveredBins = 0;
      for (let i = 0; i < bins.length; i++) coveredBins += bins[i];
      return count >= Math.max(18, radius * 0.38) && coveredBins >= 4;
    };

    return scoreHinge(true, 1) ||
      scoreHinge(true, -1) ||
      scoreHinge(false, 1) ||
      scoreHinge(false, -1);
  };

  const isBoundaryBand = (band: AxisBand, axis: 'horizontal' | 'vertical') => {
    const bandCenter = (band.start + band.end) / 2;
    const tolerancePx = Math.max(16, Math.round(42 / cmPerPixel));
    return axis === 'horizontal'
      ? Math.min(Math.abs(bandCenter - drawingBounds.minY), Math.abs(bandCenter - drawingBounds.maxY)) <= tolerancePx
      : Math.min(Math.abs(bandCenter - drawingBounds.minX), Math.abs(bandCenter - drawingBounds.maxX)) <= tolerancePx;
  };

  const scanBand = (band: AxisBand, axis: 'horizontal' | 'vertical') => {
    const mask = axis === 'horizontal' ? horizontalMask : verticalMask;
    const bandCenter = (band.start + band.end) / 2;
    const sampleHalf = Math.max(1, Math.floor((band.end - band.start + 1) * 0.45));
    let gapStart = -1;

    for (let pos = band.from; pos <= band.to; pos++) {
      let hasDark = false;
      for (let off = -sampleHalf; off <= sampleHalf && !hasDark; off++) {
        const cross = Math.round(bandCenter) + off;
        if (cross < 0) continue;
        const idx = axis === 'horizontal'
          ? (cross < height ? cross * width + pos : -1)
          : (cross < width ? pos * width + cross : -1);
        if (idx >= 0 && idx < mask.length && mask[idx]) hasDark = true;
      }

      if (!hasDark) {
        if (gapStart < 0) gapStart = pos;
      } else if (gapStart >= 0) {
        const gapPx = pos - gapStart;
        const fromEdge = Math.min(gapStart - band.from, band.to - pos);
        if (gapPx >= minGapPx && gapPx <= maxGapPx && fromEdge >= edgeBuf) {
          const gapCenter = (gapStart + pos) / 2;
          const hasDoorArc = hasDoorSwingArc(axis, gapStart, pos, bandCenter);
          results.push({
            id: `op-${results.length + 1}`,
            type: hasDoorArc || !isBoundaryBand(band, axis) ? 'door' : 'window',
            x: axis === 'horizontal'
              ? (gapCenter - centerX) * cmPerPixel
              : (bandCenter - centerX) * cmPerPixel,
            y: axis === 'horizontal'
              ? (bandCenter - centerY) * cmPerPixel
              : (gapCenter - centerY) * cmPerPixel,
            widthCm: Math.max(52, gapPx * cmPerPixel),
            rotation: axis === 'horizontal' ? 0 : Math.PI / 2,
            confidence: 0.7,
            reviewStatus: 'pending',
            pixel: {
              centerX: axis === 'horizontal' ? gapCenter : bandCenter,
              centerY: axis === 'horizontal' ? bandCenter : gapCenter,
              spanPx: gapPx,
            },
          });
        }
        gapStart = -1;
      }
    }
  };

  for (const band of horizontalBands) scanBand(band, 'horizontal');
  for (const band of verticalBands) scanBand(band, 'vertical');

  // Deduplicate: remove openings within 42cm of an earlier one
  return results.filter((op, i) =>
    !results.slice(0, i).some(other => Math.hypot(op.x - other.x, op.y - other.y) < 42)
  );
};

// A white doorway can split a scan into separate bands. Only join aligned interior
// runs with similar thickness and no intersecting wall in the gap.
export function joinInteriorDoorGaps(input: EmptySpaceWall[], bounds: EmptySpaceLayout['bounds']) {
  const walls = input.map(w => ({ ...w })).sort((a,b) => bandToKey(a).from - bandToKey(b).from);
  const doors: EmptySpaceOpening[] = [];
  for (const wall of walls) {
    if (wall.controlPoints?.length || getBoundaryDistance(wall, bounds) < 40) continue;
    const a = bandToKey(wall);
    if (a.to - a.from < 75) continue;
    for (const next of walls.slice(walls.indexOf(wall)+1)) {
      const b = bandToKey(next);
      if (b.from - a.to > 110) break;
      if (a.horizontal !== b.horizontal || Math.abs(a.fixed - b.fixed) > 3) continue;
      const width = b.from - a.to;
      if (width < 65 || b.to - b.from < 75 || next.controlPoints?.length ||
          Math.abs(wall.thicknessCm - next.thicknessCm) > 4) break;
      if (walls.some(other => {
        const c = bandToKey(other);
        return c.horizontal !== a.horizontal && c.fixed > a.to + 5 && c.fixed < b.from - 5 &&
          a.fixed >= c.from - 10 && a.fixed <= c.to + 10;
      })) break;
      const center = (a.to + b.from) / 2;
      doors.push({
        id: 'gap-' + wall.id + '-' + next.id, type: 'door', widthCm: width,
        x: a.horizontal ? center : a.fixed, y: a.horizontal ? a.fixed : center,
        rotation: a.horizontal ? 0 : Math.PI/2, confidence: 0.55, reviewStatus: 'pending',
      });
      if (a.horizontal) { wall.x1 = a.from; wall.x2 = b.to; }
      else { wall.y1 = a.from; wall.y2 = b.to; }
      a.to = b.to;
      walls.splice(walls.indexOf(next),1);
    }
  }
  return { walls, doors };
}

/**
 * Detects hollow double-line CAD walls (pairs of parallel thin dark lines separated by a light
 * wall cavity) when solid thick wall cores are absent. Enforces strict 1-to-1 closest-partner
 * pairing so an inner wall skin never double-pairs with nearby furniture edges or dimension lines.
 */
const buildDoubleLineWallMasks = (wallInkMask: Uint8Array, width: number, height: number) => {
  const minRunPx = Math.max(24, Math.round(Math.max(width, height) * 0.032));
  const thinRuns = collectRuns(wallInkMask, width, height, minRunPx).filter(r => r.thickness <= 5);
  const hMask = new Uint8Array(width * height);
  const vMask = new Uint8Array(width * height);
  const combined = new Uint8Array(width * height);
  const minSepPx = Math.max(7, Math.round(Math.max(width, height) * 0.008));
  const maxSepPx = Math.max(24, Math.round(Math.max(width, height) * 0.030));
  let pairCount = 0;

  const fillPair = (vertical: boolean, loAt: number, hiAt: number, start: number, end: number) => {
    const a0 = Math.max(0, Math.floor(loAt));
    const a1 = Math.min((vertical ? width : height) - 1, Math.ceil(hiAt));
    const s0 = Math.max(0, Math.floor(start));
    const s1 = Math.min((vertical ? height : width) - 1, Math.ceil(end));
    const target = vertical ? vMask : hMask;
    for (let along = s0; along <= s1; along++) {
      for (let across = a0; across <= a1; across++) {
        const idx = vertical ? along * width + across : across * width + along;
        target[idx] = 1;
        combined[idx] = 1;
      }
    }
  };

  for (const vertical of [false, true]) {
    const axisRuns = thinRuns.filter(r => r.vertical === vertical).sort((a, b) => a.at - b.at);
    const candidates: Array<{ i: number; j: number; sep: number; ovStart: number; ovEnd: number }> = [];

    for (let i = 0; i < axisRuns.length; i++) {
      const a = axisRuns[i];
      const spanA = a.end - a.start;
      for (let j = i + 1; j < axisRuns.length; j++) {
        const b = axisRuns[j];
        const sep = b.at - a.at;
        if (sep < minSepPx) continue;
        if (sep > maxSepPx) break;
        const ovStart = Math.max(a.start, b.start);
        const ovEnd = Math.min(a.end, b.end);
        const ovLen = ovEnd - ovStart;
        const maxSpan = Math.max(spanA, b.end - b.start);
        const minSpan = Math.min(spanA, b.end - b.start);
        if (ovLen < Math.max(26, minSpan * 0.55)) continue;
        // True double-line wall skins share aligned wall corners (allow slight T-junction offset)
        if (ovLen < maxSpan * 0.35 && Math.abs(a.start - b.start) > sep * 2.5 && Math.abs(a.end - b.end) > sep * 2.5) {
          continue;
        }

        // Verify hollow wall cavity: interior between the two thin skins should be mostly clear
        let samples = 0;
        let darkInside = 0;
        const stepAlong = Math.max(2, Math.floor(ovLen / 24));
        const innerLo = Math.ceil(a.at + Math.max(2, a.thickness * 0.6));
        const innerHi = Math.floor(b.at - Math.max(2, b.thickness * 0.6));
        if (innerHi >= innerLo) {
          for (let along = ovStart + 2; along <= ovEnd - 2; along += stepAlong) {
            for (let across = innerLo; across <= innerHi; across += 2) {
              samples++;
              const idx = vertical ? along * width + across : across * width + along;
              if (wallInkMask[idx]) darkInside++;
            }
          }
        }
        if (samples > 0 && darkInside / samples > 0.25) continue;
        candidates.push({ i, j, sep, ovStart, ovEnd });
      }
    }

    // Greedy closest-thickness matching using per-run disjoint intervals so one continuous
    // outer wall skin can pair with multiple T-junction-split inner skins without double-pairing furniture.
    candidates.sort((u, v) => u.sep - v.sep || (v.ovEnd - v.ovStart) - (u.ovEnd - u.ovStart));
    const claimed: Array<Array<[number, number]>> = axisRuns.map(() => []);
    const isClaimed = (idx: number, s: number, e: number) =>
      claimed[idx].some(([a, b]) => Math.min(b, e) - Math.max(a, s) > Math.min(10, (e - s) * 0.25));

    for (const c of candidates) {
      if (isClaimed(c.i, c.ovStart, c.ovEnd) || isClaimed(c.j, c.ovStart, c.ovEnd)) continue;
      claimed[c.i].push([c.ovStart, c.ovEnd]);
      claimed[c.j].push([c.ovStart, c.ovEnd]);
      const a = axisRuns[c.i];
      const b = axisRuns[c.j];
      fillPair(vertical, a.at - a.thickness * 0.5, b.at + b.thickness * 0.5, c.ovStart, c.ovEnd);
      pairCount++;
    }
  }

  return { hMask, vMask, combined, pairCount };
};

const hasDoorArcEvidence = (
  arcMask: Uint8Array,
  width: number,
  height: number,
  axis: 'horizontal' | 'vertical',
  gapStartPx: number,
  gapEndPx: number,
  bandCenterPx: number,
) => {
  const gapPx = Math.max(10, gapEndPx - gapStartPx);
  const radius = Math.max(14, Math.min(180, gapPx));
  const radiusMin = radius * 0.58;
  const radiusMax = radius * 1.15;
  const binCount = 7;

  const scoreHinge = (hingeAtStart: boolean, side: -1 | 1) => {
    const bins = new Uint8Array(binCount);
    let arcCount = 0;
    const hingeAlong = hingeAtStart ? gapStartPx : gapEndPx;
    const alongDir = hingeAtStart ? 1 : -1;
    const minAlongPx = Math.max(0, Math.floor(hingeAlong - radius - 10));
    const maxAlongPx = Math.min((axis === 'horizontal' ? width : height) - 1, Math.ceil(hingeAlong + radius + 10));
    const minCrossPx = Math.max(0, Math.floor(bandCenterPx - radius - 10));
    const maxCrossPx = Math.min((axis === 'horizontal' ? height : width) - 1, Math.ceil(bandCenterPx + radius + 10));

    for (let alongPx = minAlongPx; alongPx <= maxAlongPx; alongPx++) {
      for (let crossPx = minCrossPx; crossPx <= maxCrossPx; crossPx++) {
        const x = axis === 'horizontal' ? alongPx : crossPx;
        const y = axis === 'horizontal' ? crossPx : alongPx;
        if (!arcMask[y * width + x]) continue;

        const along = alongDir * (alongPx - hingeAlong);
        const cross = side * (crossPx - bandCenterPx);
        if (along < -3 || cross < -3 || along > radius + 10 || cross > radius + 10) continue;
        const dist = Math.hypot(along, cross);
        if (dist < radiusMin || dist > radiusMax) continue;

        const angle = Math.atan2(Math.max(0, cross), Math.max(0, along));
        if (angle < 0.08 || angle > Math.PI / 2 - 0.08) continue;
        const bin = Math.max(0, Math.min(binCount - 1, Math.floor((angle / (Math.PI / 2)) * binCount)));
        bins[bin] = 1;
        arcCount++;
      }
    }

    let coveredBins = 0;
    for (let i = 0; i < bins.length; i++) coveredBins += bins[i];
    if (arcCount >= Math.max(14, radius * 0.30) && coveredBins >= 4) return true;

    // Secondary check: crisp perpendicular door leaf anchored at hinge + partial quarter-arc (>=3 bins)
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
    return leafHits >= Math.round((leafSamples - 2) * 0.65) && coveredBins >= 3 && arcCount >= Math.max(10, radius * 0.18);
  };

  return (
    scoreHinge(true, 1) ||
    scoreHinge(true, -1) ||
    scoreHinge(false, 1) ||
    scoreHinge(false, -1)
  );
};

const hasWindowGlazingEvidence = (
  data: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  axis: 'horizontal' | 'vertical',
  gapStartPx: number,
  gapEndPx: number,
  bandCenterPx: number,
  wallHalfPx: number,
  bgLum: number,
) => {
  const start = Math.max(0, Math.round(gapStartPx) + 4);
  const end = Math.min((axis === 'horizontal' ? width : height) - 1, Math.round(gapEndPx) - 4);
  const span = end - start + 1;
  if (span < 16) return false;

  const half = Math.max(4, Math.min(18, Math.round(wallHalfPx) + 3));
  const lumCutoff = Math.min(bgLum - 16, 232);
  let glazingCols = 0;
  let clearOutsideCols = 0;
  const outsideOff = half + 6;

  for (let along = start; along <= end; along++) {
    let hasGlazing = false;
    for (let off = -half; off <= half; off++) {
      const c = Math.round(bandCenterPx) + off;
      const x = axis === 'horizontal' ? along : c;
      const y = axis === 'horizontal' ? c : along;
      if (x < 0 || x >= width || y < 0 || y >= height) continue;
      const i = (y * width + x) * 4;
      const r = data[i], g = data[i + 1], b = data[i + 2];
      const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const blueTint = b - r >= 10 && lum < 238;
      if (lum < lumCutoff || blueTint) {
        hasGlazing = true;
        break;
      }
    }
    if (hasGlazing) glazingCols++;

    // Ensure at least one side outside the wall strip is clear (not a solid filled block)
    let sideClear = false;
    for (const dir of [-1, 1]) {
      const c = Math.round(bandCenterPx) + dir * outsideOff;
      const x = axis === 'horizontal' ? along : c;
      const y = axis === 'horizontal' ? c : along;
      if (x < 0 || x >= width || y < 0 || y >= height) {
        sideClear = true;
        break;
      }
      const i = (y * width + x) * 4;
      const lum = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
      if (lum >= bgLum - 28) {
        sideClear = true;
        break;
      }
    }
    if (sideClear) clearOutsideCols++;
  }

  return glazingCols / span >= 0.65 && clearOutsideCols / span >= 0.65;
};

/**
 * Joins collinear wall segments (both exterior perimeter and interior partitions) ONLY when
 * direct pixel evidence confirms a window glazing strip or a door swing arc across the gap,
 * and bridges short door-jamb stubs to perpendicular walls when a door swing arc spans the break.
 */
const joinEvidencedOpeningGaps = (
  input: EmptySpaceWall[],
  bounds: EmptySpaceLayout['bounds'],
  data: Uint8ClampedArray | Uint8Array,
  arcMask: Uint8Array,
  width: number,
  height: number,
  cmPerPixel: number,
  centerX: number,
  centerY: number,
) => {
  // Estimate background paper luminance from image borders
  let borderSum = 0;
  let borderCount = 0;
  for (let x = 0; x < width; x += 16) {
    for (const y of [2, height - 3]) {
      if (y < 0 || y >= height) continue;
      const i = (y * width + x) * 4;
      borderSum += 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
      borderCount++;
    }
  }
  const bgLum = borderCount > 0 ? borderSum / borderCount : 250;

  const walls = input.map(w => ({ ...w }));
  const openings: EmptySpaceOpening[] = [];
  const toPxX = (cmX: number) => centerX + cmX / cmPerPixel;
  const toPxY = (cmY: number) => centerY + cmY / cmPerPixel;

  // Pass A: Collinear wall-to-wall evidenced gaps (iterates until all multi-opening walls merge)
  let changed = true;
  while (changed) {
    changed = false;
    walls.sort((a, b) => bandToKey(a).from - bandToKey(b).from);

    for (let i = 0; i < walls.length && !changed; i++) {
      const wall = walls[i];
      if (wall.controlPoints?.length) continue;
      const a = bandToKey(wall);
      const isExtA = getBoundaryDistance(wall, bounds) < 42;

      for (let j = i + 1; j < walls.length; j++) {
        const next = walls[j];
        if (next.controlPoints?.length) continue;
        const b = bandToKey(next);
        if (a.horizontal !== b.horizontal) continue;
        if (Math.abs(a.fixed - b.fixed) > 6) continue;
        const gapCm = b.from - a.to;
        if (gapCm < 48 || gapCm > 300) continue;
        if (Math.abs(wall.thicknessCm - next.thicknessCm) > Math.max(6, Math.max(wall.thicknessCm, next.thicknessCm) * 0.4)) {
          continue;
        }
        // Reject if another collinear segment sits between them or a perpendicular wall crosses the gap
        if (
          walls.some((other, k) => {
            if (k === i || k === j) return false;
            const c = bandToKey(other);
            if (c.horizontal === a.horizontal) {
              return Math.abs(c.fixed - a.fixed) <= 6 && c.from >= a.to - 4 && c.to <= b.from + 4;
            }
            return c.fixed > a.to + 6 && c.fixed < b.from - 6 && a.fixed >= c.from - 10 && a.fixed <= c.to + 10;
          })
        ) {
          continue;
        }

        const axis: 'horizontal' | 'vertical' = a.horizontal ? 'horizontal' : 'vertical';
        const gapStartPx = a.horizontal ? toPxX(a.to) : toPxY(a.to);
        const gapEndPx = a.horizontal ? toPxX(b.from) : toPxY(b.from);
        const bandCenterPx = a.horizontal ? toPxY(a.fixed) : toPxX(a.fixed);
        const wallHalfPx = Math.max(3, ((wall.thicknessCm + next.thicknessCm) * 0.25) / cmPerPixel);

        const isWindow =
          (isExtA || gapCm >= 75) &&
          hasWindowGlazingEvidence(data, width, height, axis, gapStartPx, gapEndPx, bandCenterPx, wallHalfPx, bgLum);
        const isDoor =
          !isWindow &&
          gapCm <= 155 &&
          hasDoorArcEvidence(arcMask, width, height, axis, gapStartPx, gapEndPx, bandCenterPx);

        if (!isDoor && !isWindow) continue;

        const centerCm = (a.to + b.from) / 2;
        const fixedCm = (a.fixed + b.fixed) / 2;
        openings.push({
          id: `${isWindow ? 'win' : 'door'}-ev-${wall.id}-${next.id}`,
          type: isWindow ? 'window' : 'door',
          x: a.horizontal ? centerCm : fixedCm,
          y: a.horizontal ? fixedCm : centerCm,
          widthCm: gapCm,
          rotation: a.horizontal ? 0 : Math.PI / 2,
          confidence: 0.78,
          reviewStatus: 'pending',
          pixel: {
            centerX: a.horizontal ? toPxX(centerCm) : toPxX(fixedCm),
            centerY: a.horizontal ? toPxY(fixedCm) : toPxY(centerCm),
            spanPx: gapCm / cmPerPixel,
          },
        });

        if (a.horizontal) {
          wall.x1 = a.from;
          wall.x2 = b.to;
          wall.y1 = fixedCm;
          wall.y2 = fixedCm;
        } else {
          wall.y1 = a.from;
          wall.y2 = b.to;
          wall.x1 = fixedCm;
          wall.x2 = fixedCm;
        }
        wall.thicknessCm = (wall.thicknessCm + next.thicknessCm) / 2;
        walls.splice(j, 1);
        changed = true;
        break;
      }
    }
  }

  // Pass B: Door-arc-evidenced T-junction bridging (when a short jamb stub near a corner was filtered out)
  for (const wall of walls) {
    if (wall.controlPoints?.length) continue;
    const a = bandToKey(wall);
    if (a.to - a.from < 55) continue;
    const axis: 'horizontal' | 'vertical' = a.horizontal ? 'horizontal' : 'vertical';

    for (const endDir of [-1, 1] as const) {
      const endPos = endDir > 0 ? a.to : a.from;
      // Skip if endpoint already lands on a perpendicular wall
      const touchesPerp = walls.some(other => {
        if (other === wall) return false;
        const c = bandToKey(other);
        if (c.horizontal === a.horizontal) return false;
        return Math.abs(c.fixed - endPos) <= 14 && a.fixed >= c.from - 14 && a.fixed <= c.to + 14;
      });
      if (touchesPerp) continue;

      let bestDist = Infinity;
      let targetPos = endPos;
      for (const other of walls) {
        if (other === wall) continue;
        const c = bandToKey(other);
        if (c.horizontal === a.horizontal) continue;
        if (a.fixed < c.from - 16 || a.fixed > c.to + 16) continue;
        const dist = (c.fixed - endPos) * endDir;
        if (dist >= 55 && dist <= 185 && dist < bestDist) {
          bestDist = dist;
          targetPos = c.fixed;
        }
      }
      if (!Number.isFinite(bestDist)) continue;

      // Test door swing arc anchored at the detected wall jamb (for full gap or standard 75–115 cm leaf)
      const bandCenterPx = a.horizontal ? toPxY(a.fixed) : toPxX(a.fixed);
      let matchedDoorCm = 0;
      const probeSpans = bestDist <= 130 ? [bestDist] : [Math.min(100, bestDist * 0.72), bestDist * 0.62, bestDist];
      for (const spanCm of probeSpans) {
        const g1 = endDir > 0 ? endPos : endPos - spanCm;
        const g2 = endDir > 0 ? endPos + spanCm : endPos;
        const p1 = a.horizontal ? toPxX(g1) : toPxY(g1);
        const p2 = a.horizontal ? toPxX(g2) : toPxY(g2);
        if (hasDoorArcEvidence(arcMask, width, height, axis, p1, p2, bandCenterPx)) {
          matchedDoorCm = spanCm;
          break;
        }
      }
      if (!matchedDoorCm) continue;

      const doorCenter = endPos + endDir * (matchedDoorCm * 0.5);
      openings.push({
        id: `door-tj-${wall.id}-${endDir > 0 ? 'hi' : 'lo'}`,
        type: 'door',
        x: a.horizontal ? doorCenter : a.fixed,
        y: a.horizontal ? a.fixed : doorCenter,
        widthCm: Math.min(125, matchedDoorCm),
        rotation: a.horizontal ? 0 : Math.PI / 2,
        confidence: 0.72,
        reviewStatus: 'pending',
        pixel: {
          centerX: a.horizontal ? toPxX(doorCenter) : toPxX(a.fixed),
          centerY: a.horizontal ? toPxY(a.fixed) : toPxY(doorCenter),
          spanPx: Math.min(125, matchedDoorCm) / cmPerPixel,
        },
      });
      if (a.horizontal) {
        if (endDir > 0) wall.x2 = targetPos;
        else wall.x1 = targetPos;
      } else {
        if (endDir > 0) wall.y2 = targetPos;
        else wall.y1 = targetPos;
      }
    }
  }

  return { walls, openings };
};

export const analyzeFloorPlanImageData = (
  data: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  imageName = 'floor-plan.png',
): EmptySpaceLayout => {
  const darkThreshold = getAdaptiveDarkThreshold(data);
  const mask = new Uint8Array(width * height);
  const arcMask = new Uint8Array(width * height);
  const arcThreshold = Math.max(darkThreshold + 32, 178);
  let darkCount = 0;
  let minX = width;
  let minY = height;
  let maxX = 0;
  let maxY = 0;

  for (let i = 0; i < width * height; i++) {
    const offset = i * 4;
    const r = data[offset], g = data[offset + 1], b = data[offset + 2], a = data[offset + 3];
    if (a >= 40) {
      const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      if (lum < arcThreshold) arcMask[i] = 1;
    }
    const dark = isDarkPixel(r, g, b, a, darkThreshold);
    if (!dark) continue;
    mask[i] = 1;
    darkCount++;
    const x = i % width;
    const y = Math.floor(i / width);
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }

  if (darkCount === 0) throw new Error('沒有偵測到可用的牆線');

  const cadMask = new Uint8Array(width * height);
  for (let i = 0; i < cadMask.length; i++) cadMask[i] = Number(data[i * 4] < 150);

  const { horizontalWallMask, verticalWallMask, structuralMask } = buildDirectionalWallMasks(mask, width, height);
  const structuralPixelCount = countMaskPixels(structuralMask);
  const useStructuralMasks = structuralPixelCount >= Math.max(120, darkCount * 0.08);

  let wallMask = useStructuralMasks ? structuralMask : mask;
  let hSourceMask = useStructuralMasks ? horizontalWallMask : mask;
  let vSourceMask = useStructuralMasks ? verticalWallMask : mask;
  let jambMask = mask;

  // Fallback for hollow double-line CAD drawings where walls are drawn as thin parallel skins
  if (!useStructuralMasks) {
    const paired = buildDoubleLineWallMasks(mask, width, height);
    const pairedPixels = countMaskPixels(paired.combined);
    if (paired.pairCount >= 3 && pairedPixels >= Math.max(400, darkCount * 0.25)) {
      wallMask = paired.combined;
      hSourceMask = paired.hMask;
      vSourceMask = paired.vMask;
      jambMask = paired.combined;
    }
  }

  const denseBounds = getDenseBounds(wallMask, width, height);
  const horizontalDenseBounds = getDenseBounds(hSourceMask, width, height);
  const verticalDenseBounds = getDenseBounds(vSourceMask, width, height);
  const horizontalBands = mergeBands([
    ...collectHorizontalBands(hSourceMask, width, height),
    ...collectProjectedHorizontalBands(hSourceMask, width, height, horizontalDenseBounds.rowCounts),
  ]);
  const verticalBands = mergeBands([
    ...collectVerticalBands(vSourceMask, width, height),
    ...collectProjectedVerticalBands(vSourceMask, width, height, verticalDenseBounds.colCounts),
  ]);

  if (denseBounds.maxX > denseBounds.minX && denseBounds.maxY > denseBounds.minY) {
    minX = denseBounds.minX;
    minY = denseBounds.minY;
    maxX = denseBounds.maxX;
    maxY = denseBounds.maxY;
  }

  const drawingW = Math.max(1, maxX - minX);
  const drawingH = Math.max(1, maxY - minY);
  const runs = collectRuns(cadMask,width,height,Math.max(24,Math.round(Math.max(drawingW,drawingH)*0.054)));
  const dimensionHint = findDimensionHint(runs,cadMask,width,minY,maxY,minX,maxX);
  const centerX = (minX + maxX) / 2;
  const centerY = (minY + maxY) / 2;
  const scan = (cpp:number) => detectOpeningsInBands(
    arcMask,hSourceMask,vSourceMask,width,height,horizontalBands,verticalBands,cpp,centerX,centerY,
    {minX,minY,maxX,maxY},
  );
  // Bootstrap before cm-based wall filters can discard smaller openings.
  const longPx = Math.max(drawingW,drawingH);
  const drawingBounds = { minX, minY, maxX, maxY };
  const probe = dimensionHint ? undefined :
    scaleFromJambs(jambMask, width, height, drawingBounds) ?? scaleFromGaps(drawingBounds, scan(1300 / longPx));
  const cmPerPixel = dimensionHint
    ? dimensionHint.lengths.reduce((a,b)=>a+b)/(dimensionHint.ticks.at(-1)!-dimensionHint.ticks[0])
    : probe ?? ASSUMED_LONG_SIDE_CM / longPx;
  const bounds = {
    minX: (minX - centerX) * cmPerPixel,
    minY: (minY - centerY) * cmPerPixel,
    maxX: (maxX - centerX) * cmPerPixel,
    maxY: (maxY - centerY) * cmPerPixel,
  };

  const horizontalWalls: EmptySpaceWall[] = horizontalBands.map((band, index) => {
    const y = ((band.start + band.end) / 2 - centerY) * cmPerPixel;
    const thicknessPx = band.end - band.start + 1;
    return {
      id: toWallId('h', index),
      x1: (band.from - centerX) * cmPerPixel,
      y1: y,
      x2: (band.to - centerX) * cmPerPixel,
      y2: y,
      thicknessCm: Math.max(1, thicknessPx * cmPerPixel),
    };
  });
  const verticalWalls: EmptySpaceWall[] = verticalBands.map((band, index) => {
    const x = ((band.start + band.end) / 2 - centerX) * cmPerPixel;
    const thicknessPx = band.end - band.start + 1;
    return {
      id: toWallId('v', index),
      x1: x,
      y1: (band.from - centerY) * cmPerPixel,
      x2: x,
      y2: (band.to - centerY) * cmPerPixel,
      thicknessCm: Math.max(1, thicknessPx * cmPerPixel),
    };
  });

  const structuralCandidates = snapWallEndpoints(mergeWalls([...horizontalWalls, ...verticalWalls]))
    .filter(wall => getWallLengthCm(wall) >= 45);
  const filteredWalls = snapWallEndpoints(filterStructuralWalls(structuralCandidates, bounds, cmPerPixel));
  const interiorJoined = joinInteriorDoorGaps(filteredWalls, bounds);
  const evidenced = joinEvidencedOpeningGaps(
    interiorJoined.walls,
    bounds,
    data,
    arcMask,
    width,
    height,
    cmPerPixel,
    centerX,
    centerY,
  );
  const finalJoinedWalls = snapWallEndpoints(evidenced.walls);
  const walls = finalJoinedWalls
    .sort((a, b) => getWallLengthCm(b) - getWallLengthCm(a))
    .slice(0, 90)
    .map((wall, index) => ({
      ...wall,
      id: toWallId(wall.id.startsWith('h') ? 'h' : 'v', index),
    }))
    .map(wall => ({
      ...wall,
      confidence: getWallConfidence(wall, bounds),
      reviewStatus: 'pending' as const,
      pixel: {
        x1: centerX + wall.x1 / cmPerPixel,
        y1: centerY + wall.y1 / cmPerPixel,
        x2: centerX + wall.x2 / cmPerPixel,
        y2: centerY + wall.y2 / cmPerPixel,
        thicknessPx: Math.max(1, wall.thicknessCm / cmPerPixel),
      },
    }));
  const averageWallConfidence = walls.reduce((sum, wall) => sum + (wall.confidence ?? 0), 0) / Math.max(1, walls.length);
  const openings = scan(cmPerPixel);
  for (const op of [...evidenced.openings, ...interiorJoined.doors]) {
    if (openings.some(o => Math.hypot(o.x - op.x, o.y - op.y) < 42)) continue;
    openings.push({
      ...op,
      pixel: op.pixel ?? {
        centerX: centerX + op.x / cmPerPixel,
        centerY: centerY + op.y / cmPerPixel,
        spanPx: op.widthCm / cmPerPixel,
      },
    });
  }
  const baseLayout: EmptySpaceLayout = {
    dimensionHint,
    source: 'floor_plan',
    imageName,
    generatedAt: Date.now(),
    scale: {
      cmPerPixel,
      confidence: 'estimated',
    },
    bounds,
    sourceImage: {
      widthPx: width,
      heightPx: height,
      drawingBoundsPx: { minX, minY, maxX, maxY },
    },
    walls,
    openings: [],
    rooms: [],
    issues: [],
    diagnostics: {
      imageWidth: width,
      imageHeight: height,
      darkPixelRatio: darkCount / (width * height),
      detectedHorizontalBands: horizontalBands.length,
      detectedVerticalBands: verticalBands.length,
      averageWallConfidence,
    },
  };

  const framed = readFramedPlan(runs,cadMask,width,{minX,minY,maxX,maxY},cmPerPixel);
  const resultWalls = framed?.walls ?? walls;
  const resultOpenings = framed?.openings ?? refineEmptySpaceOpenings(baseLayout, openings, { source: 'scan' });
  const issues = buildLayoutIssues(resultWalls, 'estimated', darkCount / (width * height), resultOpenings.length);
  if (dimensionHint) {
    const issue = issues.find(i => i.id === 'scale-estimated');
    if (issue) issue.detail = '已用圖面連續標註估算比例，請核對數字和單位，或用實測長度校正。';
  }
  const result: EmptySpaceLayout = {
    ...baseLayout, walls:resultWalls, openings:resultOpenings,
    rooms:traceRooms(resultWalls).rooms,
    diagnostics:{...baseLayout.diagnostics,averageWallConfidence:framed ? 0.75 : averageWallConfidence},
    issues,
  };
  if (!result.rooms.length) {
    result.rooms = recoverRoomCandidates(resultWalls);
    if (result.rooms.length) {
      result.issues.push({id:'projected-rooms',targetType:'room',severity:'warning',
        title:'房間邊界待核對',detail:'已跨越短缺口推估區域，未改動牆體。請先核對房間和出入口。'});
    }
  }
  const inferred = framed ? inferPlanScale(result) ?? probe : probe ?? inferPlanScale(result);
  if (!inferred) {
    if (!dimensionHint) result.diagnostics.assumedLongSideCm = ASSUMED_LONG_SIDE_CM;
    return result;
  }
  const resized = rescaleEmptySpaceLayout(result,inferred/cmPerPixel);
  const scaleIssue = issues.find(i=>i.id==='scale-estimated');
  if (scaleIssue) scaleIssue.detail='已依門洞與格局推估比例，請用實際尺寸校正。';
  return {
    ...resized, scale: {cmPerPixel:inferred,confidence:'estimated'},
    issues: [...issues,...resized.issues.filter(i=>i.id.startsWith('opening-scale-'))],
    diagnostics:{...resized.diagnostics, scaleFromDoors:true},
  };
};

export const analyzeFloorPlanForEmptySpace = async (file: File): Promise<EmptySpaceLayout> => {
  const image = await loadImage(file);
  const scaleToCanvas = Math.min(1, MAX_ANALYSIS_SIZE / Math.max(image.naturalWidth, image.naturalHeight));
  const width = Math.max(1, Math.round(image.naturalWidth * scaleToCanvas));
  const height = Math.max(1, Math.round(image.naturalHeight * scaleToCanvas));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('瀏覽器不支援平面圖解析');

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(image, 0, 0, width, height);

  const imageData = ctx.getImageData(0, 0, width, height);
  return analyzeFloorPlanImageData(imageData.data, width, height, file.name);
};
