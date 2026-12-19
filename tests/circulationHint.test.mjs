import test from 'node:test';
import assert from 'node:assert/strict';
import { circulationHint } from '../services/circulation.ts';

const bed = { key: 'bedroom_bed' };
const wardrobe = { key: 'wardrobe' };
const route = { id: 'room', name: '客廳', width: 63, near: bed };
const all = () => true;
test('hint targets the selected movable object and keeps the original issue index', () => {
  const checks = [
    { title: '開向未知', uncertain: true, blocker: bed },
    { title: '櫃前受阻', item: wardrobe, blocker: bed },
  ];
  const result = circulationHint(checks, [route], 4, (i) => i === wardrobe);
  assert.equal(result.issue, 1);
  assert.equal(result.item, wardrobe);
  assert.equal(circulationHint(checks, [route], 4, all).item, bed);
  assert.equal(circulationHint(checks.slice(0, 1), [route], 4, all).room, 'room');
});
test('ignore small rounding differences, fixed assets, and unrelated furniture', () => {
  assert.equal(circulationHint([], [{ ...route, width: 74 }], 4, all), undefined);
  assert.equal(
    circulationHint([], [route], 4, (i) => i === wardrobe),
    undefined,
  );
  assert.equal(circulationHint([{ blocker: { custom: 'x' } }], [], 4, all), undefined);
});
