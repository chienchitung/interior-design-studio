import test from 'node:test';
import assert from 'node:assert/strict';
import { createSampleApartmentData } from '../services/sampleFloorPlan.ts';
import { buildSpatialOrientationBrief } from '../services/spatialBrief.ts';

test('buildSpatialOrientationBrief outputs compass-anchored room size, windows, doors, and furniture sides', () => {
  const { layout, roomFurniture, heightCm } = createSampleApartmentData();

  const livingBrief = buildSpatialOrientationBrief(layout, roomFurniture, 'Living Room', heightCm);
  assert.match(livingBrief, /目標空間：客餐廚空間/);
  assert.match(livingBrief, /已實測校正/);
  assert.match(livingBrief, /採光窗戶方位：北牆\(圖上方\)/);
  assert.match(livingBrief, /沙發/);
  assert.match(livingBrief, /電視櫃/);

  const masterBrief = buildSpatialOrientationBrief(layout, roomFurniture, 'Bedroom', heightCm);
  assert.match(masterBrief, /目標空間：主臥室/);
  assert.match(masterBrief, /雙人床/);
  assert.match(masterBrief, /衣櫃/);

  // Explicit selectedRoomId takes precedence over generic roomType matching
  const bathBrief = buildSpatialOrientationBrief(layout, roomFurniture, 'Living Room', heightCm, 'sample-bath');
  assert.match(bathBrief, /目標空間：衛浴/);
  assert.match(bathBrief, /浴缸/);
});

test('buildSpatialOrientationBrief returns empty string when layout is absent', () => {
  assert.equal(buildSpatialOrientationBrief(null, {}, 'Living Room', 280), '');
});
