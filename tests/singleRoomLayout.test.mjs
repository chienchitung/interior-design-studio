import test from 'node:test';
import assert from 'node:assert/strict';
import { createSingleRoomLayout } from '../services/singleRoomLayout.ts';
import { buildFloorPlanModel } from '../services/floorPlanModel.ts';
import { createWalkSpace } from '../services/walkSpace.ts';
import { buildSpaceSummaryReport } from '../services/spaceSummary.ts';

const ALL_ROOM_TYPES = [
  'Living Room',
  'Bedroom',
  'Kitchen',
  'Dining Room',
  'Bathroom',
  'Home Office',
  'Studio Apartment',
];

test('createSingleRoomLayout builds calibrated geometry with zero model warnings and valid walkthrough spawn for all room types', () => {
  for (const roomType of ALL_ROOM_TYPES) {
    const { layout, roomFurniture, heightCm } = createSingleRoomLayout({
      roomType,
      widthCm: 440,
      lengthCm: 360,
      heightCm: 280,
    });

    assert.equal(layout.scale.confidence, 'calibrated');
    assert.equal(layout.walls.length, 4);
    assert.equal(layout.openings.length, 2);
    assert.equal(layout.rooms.length, 1);
    assert.equal(heightCm, 280);

    const model = buildFloorPlanModel(layout, heightCm);
    assert.equal(model.warnings.length, 0, `expected zero model warnings for ${roomType}`);

    const walk = createWalkSpace(layout.bounds, model.pieces, []);
    const spawn = walk.spawn();
    assert.ok(spawn, `expected valid walkthrough spawn for ${roomType}`);

    const report = buildSpaceSummaryReport(layout, heightCm, roomFurniture);
    assert.equal(report.calibrated, true);
    assert.ok(Math.abs(report.totalAreaSqM - 15.84) < 0.05);
    assert.ok(report.furnitureRows.length > 0, `expected starter furniture for ${roomType}`);
  }
});

test('createSingleRoomLayout clamps extreme or invalid dimensions safely', () => {
  const tiny = createSingleRoomLayout({
    roomType: 'Bedroom',
    widthCm: 40,
    lengthCm: 9999,
    heightCm: 100,
  });
  assert.equal(tiny.layout.bounds.maxX - tiny.layout.bounds.minX, 200);
  assert.equal(tiny.layout.bounds.maxY - tiny.layout.bounds.minY, 1200);
  assert.equal(tiny.heightCm, 200);
});
