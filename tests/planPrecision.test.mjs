import test from 'node:test';
import assert from 'node:assert/strict';
import { applySuggestions, reviewMatches } from '../services/planRecognition.ts';
import { furnitureSize } from '../services/furnitureSize.ts';
import { buildFloorPlanModel } from '../services/floorPlanModel.ts';
import {
  calibrateReference,
  combineSuggestions,
  conflictingReferences,
  reviewOpenings,
  scaleReferences,
  withReviewedOpenings,
} from '../services/planPrecision.ts';

const bounds = { minX: -400, maxX: 400, minY: -200, maxY: 200 };
const layout = {
  scale: { confidence: 'estimated', cmPerPixel: 1 },
  sourceImage: {
    widthPx: 1000,
    heightPx: 500,
    drawingBoundsPx: { minX: 100, maxX: 900, minY: 50, maxY: 450 },
  },
  walls: [{ id: 'wall', x1: -400, x2: 400, y1: -200, y2: -200, thicknessCm: 12 }],
  bounds,
  openings: [],
  issues: [],
  diagnostics: {},
  rooms: [
    {
      id: 'r',
      name: '區域 1',
      areaSqM: 32,
      polygon: [
        { x: -400, y: -200 },
        { x: 400, y: -200 },
        { x: 400, y: 200 },
        { x: -400, y: 200 },
      ],
    },
  ],
};
const line = { from: [950, 100], to: [950, 500], cm: 320 };
const door = { wall: 1, type: 'door', from: [99, 200], to: [104, 300] };
const bed = { key: 'bedroom_bed', box: [200, 200, 550, 420], rotation: 90 };
const raw = [{ room: 1, dimensions: [line], openings: [door], items: [bed] }];

test('a reviewed length rescales walls, area, furniture and door width from one response without mutating source', () => {
  const [ref] = scaleReferences(layout, raw);
  const calibrated = calibrateReference(layout, ref, 320);
  assert.equal(calibrated.scale.cmPerPixel, 0.8);
  assert.equal(calibrated.walls[0].x1, -320);
  assert.ok(Math.abs(calibrated.rooms[0].areaSqM - 20.48) < 1e-6);
  assert.equal(reviewOpenings(calibrated, raw)[0].widthCm, 80);
  const groups = combineSuggestions(calibrated, [], raw);
  const result = applySuggestions(calibrated, {}, groups);
  const transform = result.furniture.r.transforms.bedroom_bed;
  assert.deepEqual(furnitureSize({ width: 160, height: 95, depth: 210 }, transform), {
    width: 140,
    height: 95,
    depth: 176,
  });
  assert.equal(reviewMatches(layout, raw)[0].items[0].footprint, undefined);
  assert.equal(layout.walls[0].x1, -400);
  assert.equal(calibrateReference(layout, ref, 400).scale.cmPerPixel, 1);
  assert.equal(calibrateReference(layout, ref, 30), undefined);
  assert.equal(calibrateReference(calibrated, ref, 480), undefined);
});

test('prefer local chained labels, flag conflicting scales and reject untrusted or tiny references', () => {
  const hinted = { ...layout, dimensionHint: { lengths: [164, 157], ticks: [100, 304, 500], y: 480 } };
  const refs = scaleReferences(hinted, [
    null,
    {
      dimensions: [
        null,
        { ...line, cm: '320' },
        { ...line, cm: -1 },
        { ...line, from: [9999, 99] },
        { ...line, to: [300, 400] },
        { ...line, to: [950, 120] },
        { ...line, cm: 420 },
      ],
    },
  ]);
  assert.deepEqual(
    refs.map((r) => r.cm),
    [321, 420],
  );
  assert.equal(conflictingReferences(refs), true);
  assert.equal(conflictingReferences(scaleReferences(hinted, raw)), false);
  assert.deepEqual(scaleReferences({ ...layout, locked: true }, raw), []);
  assert.equal(calibrateReference({ ...layout, locked: true }, refs[0], 321), undefined);
});

test('project openings onto known walls and skip malformed, overlapping or off-wall cuts', () => {
  const openings = reviewOpenings(layout, [
    {
      openings: [
        null,
        { ...door, type: 'hall' },
        { ...door, wall: 5 },
        { ...door, from: [NaN, 10] },
        { ...door, from: [100, 0] },
        { ...door, from: [500, 200] },
        { ...door, to: [100, 230] },
        door,
        door,
        { ...door, type: 'window', to: [100, 330] },
      ],
    },
  ]);
  assert.equal(openings.length, 1);
  const [o] = openings;
  assert.equal(o.hostWallId, 'wall');
  assert.equal(o.y, -200);
  assert.equal(o.x, -250);
  assert.equal(o.widthCm, 100);
  assert.equal(o.reviewStatus, 'pending');
  assert.equal(buildFloorPlanModel({ ...layout, openings }, 260).pieces.filter((p) => p.opening).length, 1);
  assert.deepEqual(
    reviewOpenings({ ...layout, openings: [{ ...o, id: 'manual', reviewStatus: 'confirmed' }] }, raw),
    [],
  );
  assert.deepEqual(reviewOpenings({ ...layout, locked: true }, raw), []);
  assert.deepEqual(
    reviewOpenings({ ...layout, walls: [{ ...layout.walls[0], controlPoints: [{ x: 0, y: 20 }] }] }, raw),
    [],
  );
});

test('combine local and cloud evidence once, preserve hand edits and avoid shrinking a dining set to a tabletop', () => {
  const calibrated = calibrateReference(layout, scaleReferences(layout, raw)[0], 320);
  const local = reviewMatches(calibrated, raw);
  const both = combineSuggestions(calibrated, local, [
    { room: 1, items: [bed, { key: 'dining_set', box: [300, 600, 500, 750] }] },
  ]);
  assert.equal(both[0].items.length, 2);
  assert.equal(both[0].items[1].footprint, undefined);
  const existing = {
    r: { items: ['bedroom_bed'], transforms: { bedroom_bed: { dimensions: { height: 123 } } } },
  };
  const merged = applySuggestions(calibrated, existing, both);
  assert.equal(merged.furniture.r.transforms.bedroom_bed.dimensions.height, 123);
  assert.equal(merged.furniture.r.items.length, 2);
});

test('only selected suggestions update the count, keep pending status and preserve other warnings', () => {
  const input = { ...layout, issues: [{ id: 'openings-none', severity: 'warning' }, { id: 'wall-warning' }] };
  const candidates = reviewOpenings(input, raw);
  assert.equal(withReviewedOpenings(input, []), input);
  const next = withReviewedOpenings(input, candidates);
  assert.equal(next.issues[0].title, '目前有 1 個開口');
  assert.equal(next.issues[1], input.issues[1]);
  assert.equal(next.openings[0].reviewStatus, 'pending');
  assert.equal(input.openings.length, 0);
  assert.deepEqual(withReviewedOpenings({ ...input, locked: true }, candidates).openings, []);
});
