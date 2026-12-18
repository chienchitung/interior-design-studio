import assert from 'node:assert/strict';
import test from 'node:test';
import { collectRuns } from '../services/planLinework.ts';
import { wardrobeCandidates } from '../services/wardrobeSymbols.ts';
import { reviewMatches } from '../services/planRecognition.ts';

function closet(vertical, sloped = true, rod = true) {
  const width = 320;
  const mask = new Uint8Array(width * width);
  const dot = (u, v) => (mask[vertical ? u * width + v : v * width + u] = 1);
  for (let u = 50; u <= 210; u++) {
    dot(u, 40);
    dot(u, 100);
    if (rod) dot(u, 70);
  }
  for (let v = 40; v <= 100; v++) {
    dot(50, v);
    dot(210, v);
    for (let i = 70; i <= 190; i += 20) {
      dot(i + (sloped ? Math.round(0.24 * (v - 70)) : 0), v);
    }
  }
  const layout = {
    scale: { cmPerPixel: 1, confidence: 'calibrated' },
    sourceImage: {
      widthPx: width,
      heightPx: width,
      drawingBoundsPx: { minX: 0, maxX: 320, minY: 0, maxY: 320 },
    },
    rooms: [
      {
        id: 'bedroom',
        polygon: [
          { x: -155, y: -155 },
          { x: 155, y: -155 },
          { x: 155, y: 155 },
          { x: -155, y: 155 },
        ],
      },
    ],
  };
  return reviewMatches(layout, wardrobeCandidates(layout, mask, collectRuns(mask, width, width, 18)));
}
test('a clothes rail plus slanted hanger marks yields real plan dimensions in either orientation', () => {
  for (const vertical of [false, true]) {
    const [group] = closet(vertical);
    assert.equal(group.items.length, 1);
    const [unit] = group.items;
    assert.equal(unit.key, 'wardrobe');
    assert.equal(unit.rotation, vertical ? 90 : 0);
    assert.deepEqual(unit.footprint, { width: 160, depth: 60 });
  }
});
test('reject shelving outlines or slanted hatching without the rail', () => {
  assert.deepEqual(closet(false, false), []);
  assert.deepEqual(closet(true, true, false), []);
});
