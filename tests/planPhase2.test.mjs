import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeDimensionLengths } from '../services/planDimensions.ts';
import { analyzeScaleReferences, scaleReferences } from '../services/planPrecision.ts';
import { preparePlanFusion, suggestNearestRoom } from '../services/planFusion.ts';
import { reviewMatches } from '../services/planRecognition.ts';

function makeTestLayout(overrides = {}) {
  return {
    source: 'floor_plan',
    imageName: 'test-plan.png',
    generatedAt: 1,
    scale: { cmPerPixel: 1, confidence: 'estimated' },
    bounds: { minX: -400, minY: -300, maxX: 400, maxY: 300 },
    sourceImage: {
      widthPx: 800,
      heightPx: 600,
      drawingBoundsPx: { minX: 40, minY: 40, maxX: 760, maxY: 560 },
    },
    walls: [],
    openings: [],
    rooms: [
      {
        id: 'room-living',
        name: '客廳',
        type: 'living',
        areaSqM: 16,
        polygon: [
          { x: -300, y: -200 },
          { x: 100, y: -200 },
          { x: 100, y: 200 },
          { x: -300, y: 200 },
        ],
      },
      {
        id: 'room-bed',
        name: '主臥室',
        type: 'bedroom',
        areaSqM: 12,
        polygon: [
          { x: 100, y: -200 },
          { x: 350, y: -200 },
          { x: 350, y: 100 },
          { x: 100, y: 100 },
        ],
      },
    ],
    issues: [],
    ...overrides,
  };
}

test('normalizeDimensionLengths keeps cm chains and auto-converts millimeter CAD chains to cm', () => {
  const cmChain = normalizeDimensionLengths([164, 157, 97], [164, 157, 97]);
  assert.ok(cmChain);
  assert.equal(cmChain.unit, 'cm');
  assert.deepEqual(cmChain.lengthsCm, [164, 157, 97]);
  assert.equal(cmChain.cmPerPixel, 1);

  const mmChain = normalizeDimensionLengths([1640, 1570, 970], [164, 157, 97]);
  assert.ok(mmChain);
  assert.equal(mmChain.unit, 'mm');
  assert.deepEqual(mmChain.lengthsCm, [164, 157, 97]);
  assert.equal(mmChain.cmPerPixel, 1);

  // Reject inconsistent segment ratios (> 3.5% drift)
  assert.equal(normalizeDimensionLengths([164, 300, 97], [164, 157, 97]), undefined);
  // Reject single-segment input
  assert.equal(normalizeDimensionLengths([300], [150]), undefined);
});

test('scaleReferences and analyzeScaleReferences handle vertical hints, mm/m units, and multi-line consensus', () => {
  const layout = makeTestLayout({
    dimensionHint: {
      axis: 'vertical',
      x: 32,
      y: 80,
      ticks: [80, 280, 480],
      lengths: [200, 200],
      unit: 'mm',
    },
  });
  const aiRows = [
    {
      room: 1,
      dimensions: [
        { from: [100, 100], to: [100, 700], cm: 4800, unit: 'mm' }, // span 480 px -> 1.0 cm/px (longest!)
        { from: [200, 100], to: [200, 300], cm: 1.6, unit: 'm' }, // span 160 px -> 1.0 cm/px
      ],
    },
  ];
  const refs = scaleReferences(layout, aiRows);
  assert.equal(refs.length, 3);
  assert.equal(refs[0].source, '本機');
  assert.equal(refs[0].cm, 400);
  assert.equal(refs[1].cm, 480);
  assert.equal(refs[2].cm, 160);

  const analysis = analyzeScaleReferences(refs);
  assert.ok(analysis);
  assert.equal(analysis.conflicting, false);
  assert.equal(analysis.inlierCount, 3);
  assert.equal(analysis.maxDiscrepancyPct, 0);
  // All 3 agree at 1.0 cm/px; index 1 has the longest pixel span (480px)
  assert.equal(analysis.recommendedIndex, 1);

  // Add a conflicting outlier reference (20% off) -> flagged, while consensus picks an inlier
  const withOutlier = [
    ...refs,
    { from: { x: 100, y: 500 }, to: { x: 300, y: 500 }, cm: 250, source: 'AI', label: '250' },
  ];
  const conflict = analyzeScaleReferences(withOutlier);
  assert.ok(conflict);
  assert.equal(conflict.conflicting, true);
  assert.equal(conflict.maxDiscrepancyPct, 25);
  assert.equal(conflict.inlierCount, 3);
  assert.notEqual(conflict.recommendedIndex, 3);
});

test('suggestNearestRoom and manualAssignments recover unassigned furniture safely inside target room', () => {
  const layout = makeTestLayout();
  // Place a bed slightly south of room-bed (y=130 in model coords -> image y = 430 -> norm y = 717)
  // Model origin (0,0) = image center (400, 300). x=220 -> imgX=620 -> normX=775.
  // Box centered at (normY=717, normX=775), width ~180cm (225 normX), height ~200cm (333 normY)
  const raw = [
    {
      room: 0,
      use: 'bedroom',
      items: [{ key: 'bedroom_bed', box: [550, 662, 883, 887], rotation: 0 }],
    },
  ];
  const fusion = preparePlanFusion(layout, raw);
  assert.equal(fusion.unassigned.length, 1);

  const suggestion = suggestNearestRoom(layout, fusion.unassigned[0].box, layout.rooms);
  assert.ok(suggestion);
  assert.equal(suggestion.roomId, 'room-bed');
  assert.ok(suggestion.distanceCm > 0 && suggestion.distanceCm < 60);

  // Default behavior (no manualAssignments): unassigned item stays excluded
  const defaultMatches = reviewMatches(layout, fusion.forRooms(layout.rooms), true);
  assert.equal(defaultMatches.reduce((n, g) => n + g.items.length, 0), 0);

  // With manualAssignments: item is snapped inside room-bed and survives strict reviewMatches
  const recoveredRows = fusion.forRooms(layout.rooms, { 0: 'room-bed' });
  const recoveredMatches = reviewMatches(layout, recoveredRows, true);
  const bedRoom = recoveredMatches.find((g) => g.id === 'room-bed');
  assert.ok(bedRoom);
  assert.equal(bedRoom.items.length, 1);
  assert.equal(bedRoom.items[0].key, 'bedroom_bed');
});
