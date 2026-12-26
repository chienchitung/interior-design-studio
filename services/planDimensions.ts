import type { collectRuns } from './planLinework.ts';
import type { DimensionHint } from '../types';

type Ink = (x: number, y: number) => number;
function sample(ink: Ink, x: number, y: number, w: number, h: number) {
  const pixels: number[] = [];
  for (let j = 0; j < 24; j++)
    for (let i = 0; i < 16; i++) {
      pixels.push(ink(x + Math.floor(((i + 0.5) * w) / 16), y + Math.floor(((j + 0.5) * h) / 24)));
    }
  return pixels;
}

// Match isolated digit glyphs only. Never infer a scale from a single reading.
function digitTemplates() {
  if (typeof document === 'undefined') return [];
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d');
  if (!ctx) return [];
  return ['Arial', 'Helvetica', 'sans-serif', 'monospace'].flatMap((font) =>
    Array.from({ length: 10 }, (_, digit) => {
      ctx.clearRect(0, 0, 64, 64);
      ctx.font = '48px ' + font;
      ctx.fillText(String(digit), 4, 50);
      const data = ctx.getImageData(0, 0, 64, 64).data;
      const ink = (x: number, y: number) => Number(data[(y * 64 + x) * 4 + 3] > 115);
      let l = 64,
        r = 0,
        t = 64,
        b = 0;
      for (let y = 0; y < 64; y++)
        for (let x = 0; x < 64; x++)
          if (ink(x, y)) {
            l = Math.min(l, x);
            r = Math.max(r, x);
            t = Math.min(t, y);
            b = Math.max(b, y);
          }
      return { digit, pixels: sample(ink, l, t, r - l + 1, b - t + 1) };
    }),
  );
}

export interface NormalizedDimensionChain {
  lengthsCm: number[];
  unit: 'cm' | 'mm';
  cmPerPixel: number;
}

// Validate proportional consistency across at least two consecutive dimension segments.
// Automatically converts millimeter CAD strings (e.g. 1640, 1570, 970) to centimetres when
// the raw pixel ratio falls in the millimeter band (5..50 raw-units/px) and all readings >= 200.
export function normalizeDimensionLengths(
  rawLengths: number[],
  pixelSpans: number[],
): NormalizedDimensionChain | undefined {
  if (rawLengths.length < 2 || rawLengths.length !== pixelSpans.length) return;
  if (rawLengths.some((n) => !Number.isFinite(n) || n <= 0)) return;
  if (pixelSpans.some((s) => !Number.isFinite(s) || s <= 0)) return;
  const totalPixels = pixelSpans.reduce((a, b) => a + b, 0);
  const rawTotal = rawLengths.reduce((a, b) => a + b, 0);
  const rawPerPx = rawTotal / totalPixels;

  let unit: 'cm' | 'mm' = 'cm';
  let lengthsCm = rawLengths;
  let cmPerPixel = rawPerPx;

  if (rawPerPx > 5 && rawPerPx <= 50 && rawLengths.every((n) => n >= 200)) {
    unit = 'mm';
    lengthsCm = rawLengths.map((n) => Math.round((n / 10) * 10) / 10);
    cmPerPixel = rawPerPx / 10;
  }

  if (cmPerPixel < 0.1 || cmPerPixel > 5) return;
  if (lengthsCm.some((n, i) => Math.abs(n / pixelSpans[i] / cmPerPixel - 1) > 0.035)) return;
  return { lengthsCm, unit, cmPerPixel };
}

function readHorizontalDigits(
  ink: Ink,
  left: number,
  right: number,
  top: number,
  bottom: number,
  templates: ReturnType<typeof digitTemplates>,
): number | undefined {
  const span = right - left;
  const digits: number[] = [];
  for (let x = Math.ceil(left + span * 0.14); x < right - span * 0.14; x++) {
    const start = x;
    let y0 = bottom,
      y1 = top;
    while (x < right) {
      let filled = false;
      for (let y = top; y < bottom; y++)
        if (ink(x, y)) {
          filled = true;
          y0 = Math.min(y0, y);
          y1 = Math.max(y1, y);
        }
      if (!filled) break;
      x++;
    }
    const h = y1 - y0 + 1;
    if (h < 10 || x - start < 3 || x - start > h || y0 === top) continue;
    const pixels = sample(ink, start, y0, x - start, h);
    let digit = -1,
      best = 0.28;
    for (const template of templates) {
      const score = pixels.reduce((n, p, k) => n + Number(p !== template.pixels[k]), 0) / pixels.length;
      if (score < best) {
        best = score;
        digit = template.digit;
      }
    }
    if (digit < 0) return;
    digits.push(digit);
  }
  if (digits.length < 2 || digits.length > 5) return;
  return Number(digits.join(''));
}

export function findDimensionHint(
  runs: ReturnType<typeof collectRuns>,
  mask: Uint8Array,
  width: number,
  minY: number,
  maxY: number,
  minX?: number,
  maxX?: number,
): DimensionHint | undefined {
  const hLines = runs.filter((r) => !r.vertical && r.thickness <= 3 && (r.at < minY || r.at > maxY));
  const vLines =
    minX !== undefined && maxX !== undefined
      ? runs.filter((r) => r.vertical && r.thickness <= 3 && (r.at < minX || r.at > maxX))
      : [];
  if ((!hLines.length && !vLines.length) || hLines.length + vLines.length > 90) return;
  const templates = digitTemplates();
  const ink: Ink = (x, y) => mask[y * width + x] ?? 0;
  const candidates: Array<{ hint: DimensionHint; span: number }> = [];

  for (const line of hLines) {
    const ticks = runs
      .filter(
        (r) =>
          r.vertical &&
          r.thickness <= 4 &&
          r.at >= line.start - 5 &&
          r.at <= line.end + 5 &&
          r.start < line.at &&
          r.end >= line.at - 2,
      )
      .map((r) => r.at)
      .sort((a, b) => a - b);
    const rawLengths: number[] = [];
    const spans: number[] = [];
    for (let i = 1; i < ticks.length; i++) {
      const left = ticks[i - 1],
        right = ticks[i],
        span = right - left;
      if (span < 45 || span > 1000) break;
      const top = Math.max(0, Math.round(line.at - Math.min(60, span * 0.65)));
      const bottom = Math.floor(line.at - 4);
      const val = readHorizontalDigits(ink, left, right, top, bottom, templates);
      if (val === undefined) break;
      rawLengths.push(val);
      spans.push(span);
    }
    if (rawLengths.length !== ticks.length - 1) continue;
    const normalized = normalizeDimensionLengths(rawLengths, spans);
    if (!normalized) continue;
    candidates.push({
      hint: {
        lengths: normalized.lengthsCm,
        ticks,
        y: line.at,
        axis: 'horizontal',
        unit: normalized.unit,
      },
      span: ticks[ticks.length - 1] - ticks[0],
    });
  }

  for (const line of vLines) {
    const ticks = runs
      .filter(
        (r) =>
          !r.vertical &&
          r.thickness <= 4 &&
          r.at >= line.start - 5 &&
          r.at <= line.end + 5 &&
          r.start < line.at + 2 &&
          r.end > line.at - 2,
      )
      .map((r) => r.at)
      .sort((a, b) => a - b);
    const rawLengths: number[] = [];
    const spans: number[] = [];
    for (let i = 1; i < ticks.length; i++) {
      const topTick = ticks[i - 1],
        bottomTick = ticks[i],
        span = bottomTick - topTick;
      if (span < 45 || span > 1000) break;
      // Read horizontal digits printed beside vertical dimension lines (left or right margin)
      const bandTop = Math.round(topTick + span * 0.14);
      const bandBottom = Math.round(bottomTick - span * 0.14);
      const leftBand = Math.max(0, Math.round(line.at - Math.min(72, span * 0.65)));
      const rightBand = Math.min(width - 1, Math.round(line.at + Math.min(72, span * 0.65)));
      const val =
        readHorizontalDigits(ink, leftBand, Math.max(leftBand + 1, Math.floor(line.at - 4)), bandTop, bandBottom, templates) ??
        readHorizontalDigits(ink, Math.min(rightBand - 1, Math.ceil(line.at + 4)), rightBand, bandTop, bandBottom, templates);
      if (val === undefined) break;
      rawLengths.push(val);
      spans.push(span);
    }
    if (rawLengths.length !== ticks.length - 1) continue;
    const normalized = normalizeDimensionLengths(rawLengths, spans);
    if (!normalized) continue;
    candidates.push({
      hint: {
        lengths: normalized.lengthsCm,
        ticks,
        y: ticks[0],
        x: line.at,
        axis: 'vertical',
        unit: normalized.unit,
      },
      span: ticks[ticks.length - 1] - ticks[0],
    });
  }

  return candidates.sort((a, b) => b.span - a.span)[0]?.hint;
}
