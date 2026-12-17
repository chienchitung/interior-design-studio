import test from 'node:test';
import assert from 'node:assert/strict';
import { inferPlanScale, predictRoom } from '../services/planLearning.ts';
import { buildFloorPlanModel, clearDoorWidth } from '../services/floorPlanModel.ts';
import { createSampleApartmentData } from '../services/sampleFloorPlan.ts';
import { createWalkSpace } from '../services/walkSpace.ts';

test('learned scale is resolution invariant and skips low evidence or known lengths', () => {
  const { layout } = createSampleApartmentData();
  function input(k) {
    return {
      ...layout,
      locked: false,
      scale: { confidence: 'estimated', cmPerPixel: 0.7 / k },
      sourceImage: { drawingBoundsPx: { minX: 0, minY: 0, maxX: 1000 * k, maxY: 740 * k } },
      openings: [73, 75, 79].map((w) => ({ type: 'door', pixel: { spanPx: w * k } })),
    };
  }
  const plan = input(1);
  assert.ok(inferPlanScale(plan) > 0.9 && inferPlanScale(plan) < 1.4);
  assert.equal(inferPlanScale(plan), inferPlanScale(input(2)) * 2);
  for (const override of [
    { locked: true },
    { dimensionHint: {} },
    { scale: { confidence: 'calibrated' } },
    { openings: plan.openings.slice(0, 1) },
    { openings: plan.openings.map((o) => ({ ...o, openingStyle: 'sliding' })) },
  ])
    assert.equal(inferPlanScale({ ...plan, ...override }), undefined);
  assert.equal(predictRoom(layout, layout.rooms[0]), 'living');
});

test('walk boundaries follow rendered frame, including frameless and clipped doors', () => {
  const wall = { id: 'w', x1: -200, y1: 0, x2: 200, y2: 0, thicknessCm: 16 };
  const bounds = { minX: -200, minY: -200, maxX: 200, maxY: 200 };
  for (const openingStyle of ['open', 'sliding', 'swing']) {
    const o = { id: 'door', type: 'door', x: 0, y: 0, rotation: 0, widthCm: 90, openingStyle };
    const layout = { walls: [wall], openings: [o] };
    const { pieces } = buildFloorPlanModel(layout, 260);
    const space = createWalkSpace(bounds, pieces, []);
    assert.equal(clearDoorWidth(layout, o), openingStyle === 'open' ? 90 : 87);
    assert.equal(space.clear(29, 0), openingStyle === 'open');
    assert.ok(space.clear(28, 0));
    assert.equal(clearDoorWidth({ ...layout, openings: [{ ...o, x: 180 }] }, o), null);
  }
});
