import assert from 'node:assert/strict';
import test from 'node:test';
import { estimateAlignment, alignmentCrop } from '../services/photoAlignment.ts';

// Sample the same wall edges, window and door at different camera poses.
// Redecoration reverses contrast and replaces the foreground furniture.
function room({
  dx = 0,
  dy = 0,
  angle = 0,
  scale = 1,
  change = false,
  w = 384,
  h = 288,
  other = false,
  grid = false,
} = {}) {
  const pixels = new Uint8Array(w * h);
  const line = (x, y, x1, y1, x2, y2) => x >= x1 && x <= x2 && y >= y1 && y <= y2;
  for (let i = 0; i < pixels.length; i++) {
    const a = ((i % w) + 0.5 - w / 2) * scale,
      b = (Math.floor(i / w) + 0.5 - h / 2) * scale;
    const x = a * Math.cos(angle) - b * Math.sin(angle) + dx + 192,
      y = a * Math.sin(angle) + b * Math.cos(angle) + dy + 144;
    const r = (...args) => line(x, y, ...args);
    let v =
      y < 32 - Math.max(0, 55 - x) * 0.4 - Math.max(0, x - 312) * 0.4
        ? 150
        : y > 230 + Math.max(0, 55 - x) * 0.5 + Math.max(0, x - 312) * 0.5
          ? 90
          : x < 55 || x > 312
            ? 120
            : 200;
    if (r(83, 67, 138, 228)) v = 50;
    if (r(87, 71, 134, 228)) v = 145;
    if (r(185, 62, 293, 170)) v = 30;
    if (r(189, 66, 289, 166) && Math.abs(x - 239) > 2 && Math.abs(y - 120) > 2) v = 239;
    if (r(320, 79, 381, 188)) v = 60;
    if (r(324, 83, 377, 184)) v = 200;
    if (change) {
      v = 255 - v * 0.8;
      if (r(150, 181, 283, 257)) v = 155;
      if (r(39, 159, 89, 240)) v = 40;
    } else if (r(90, 194, 208, 269)) v = 62;
    if (other)
      v =
        r(52, 51, 166, 256) || r(180, 130, 350, 160) || r(211, 172, 312, 201) || r(38, 12, 277, 25)
          ? 155
          : 33;
    if (grid) v = x % 32 < 4 || y % 32 < 4 ? 155 : 33;
    pixels[i] = v;
  }
  return { width: w, height: h, pixels };
}
const base = room();
test('recover a small camera shift, rotation and zoom without relying on colour or identical furniture', () => {
  for (const pose of [
    { dx: 12, dy: -8, angle: 0.03, scale: 1.07, change: true },
    { dx: -19, dy: 13, angle: -0.041, scale: 0.942, change: true },
    { dx: 9, dy: -11, angle: 0, scale: 1, h: 220, change: true },
  ]) {
    const result = estimateAlignment(base, room(pose));
    assert.equal(result.status, 'aligned');
    const t = result.transform;
    assert.ok(Math.abs(t.x * 384 - pose.dx) < 1);
    assert.ok(Math.abs(t.y * 384 - pose.dy) < 1);
    assert.ok(Math.abs(t.angle - pose.angle) < 0.006);
    assert.ok(Math.abs(t.scale - pose.scale) < 0.008);
  }
});

test('preserve an already registered pair without zooming or cropping it', () => {
  assert.equal(estimateAlignment(base, base).status, 'unchanged');
  assert.equal(estimateAlignment(base, room({ change: true })).status, 'unchanged');
});

test('reject ambiguous patterns, different geometry, blank images and invalid thumbnails', () => {
  const grid = room({ grid: true });
  assert.equal(estimateAlignment(grid, room({ grid: true, dx: 14, dy: -6 })).status, 'uncertain');
  assert.equal(estimateAlignment(base, room({ other: true })).status, 'uncertain');
  for (const length of [0, base.pixels.length]) {
    assert.equal(estimateAlignment(base, { ...base, pixels: new Uint8Array(length) }).status, 'uncertain');
  }
});

test('the shared crop stays within both rotated images and rejects excessive cropping', () => {
  for (const angle of [-0.07, 0.08]) {
    const t = { x: 0.05, y: -0.03, scale: 1.1, angle };
    for (const [a, b] of [
      [1.5, 4 / 3],
      [0.75, 0.8],
    ]) {
      const { left, top, width, height } = alignmentCrop(a, b, t);
      for (const x of [left, left + width])
        for (const y of [top, top + height]) {
          assert.ok(Math.abs(x) <= Math.min(1, a) / 2 + 1e-9 && Math.abs(y) <= Math.min(1, 1 / a) / 2 + 1e-9);
          const u = ((x - t.x) * Math.cos(angle) + (y - t.y) * Math.sin(angle)) / t.scale;
          const v = ((y - t.y) * Math.cos(angle) - (x - t.x) * Math.sin(angle)) / t.scale;
          assert.ok(Math.abs(u) <= Math.min(1, b) / 2 && Math.abs(v) <= Math.min(1, 1 / b) / 2);
        }
    }
    assert.equal(alignmentCrop(1.5, 1.5, { ...t, x: 0.6 }), null);
  }
});
