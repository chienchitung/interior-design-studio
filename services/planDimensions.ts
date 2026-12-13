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
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d')!;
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

export function findDimensionHint(
  runs: ReturnType<typeof collectRuns>,
  mask: Uint8Array,
  width: number,
  minY: number,
  maxY: number,
): DimensionHint | undefined {
  const lines = runs.filter((r) => !r.vertical && r.thickness <= 3 && (r.at < minY || r.at > maxY));
  if (!lines.length || lines.length > 60) return;
  const templates = digitTemplates();
  const ink: Ink = (x, y) => mask[y * width + x] ?? 0;
  const candidates: DimensionHint[] = [];
  for (const line of lines) {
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
      .map((r) => r.at);
    const lengths: number[] = [];
    for (let i = 1; i < ticks.length; i++) {
      const left = ticks[i - 1],
        right = ticks[i],
        span = right - left;
      if (span < 45 || span > 1000) break;
      const top = Math.max(0, Math.round(line.at - Math.min(60, span * 0.65)));
      const bottom = Math.floor(line.at - 4);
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
        if (digit < 0) break;
        digits.push(digit);
      }
      if (digits.length < 2 || digits.length > 4) break;
      lengths.push(Number(digits.join('')));
    }
    if (lengths.length < 2 || lengths.length !== ticks.length - 1) continue;
    const pixels = ticks[ticks.length - 1] - ticks[0],
      total = lengths.reduce((a, b) => a + b);
    const cpp = total / pixels;
    if (
      cpp < 0.1 ||
      cpp > 5 ||
      lengths.some((n, i) => Math.abs(n / (ticks[i + 1] - ticks[i]) / cpp - 1) > 0.035)
    )
      continue;
    candidates.push({ lengths, ticks, y: line.at });
  }
  return candidates.sort((a, b) => b.ticks.at(-1)! - b.ticks[0] - (a.ticks.at(-1)! - a.ticks[0]))[0];
}
