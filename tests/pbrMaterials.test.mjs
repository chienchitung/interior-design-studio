import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildNeuralCameraPose,
  computeShadowCameraConfig,
  createFabricFurnitureMaterial,
  createFloorMaterial,
  createPlasterWallMaterial,
  createRugMaterial,
  createWindowGlassMaterial,
  createWoodFurnitureMaterial,
  FLOOR_FINISH_PRESETS,
  LIGHTING_PRESETS,
  WALL_FINISH_PRESETS,
} from '../services/pbrMaterials.ts';

test('computeShadowCameraConfig covers large offset floor plans without clipping', () => {
  const bounds = { minX: 200, maxX: 1600, minY: -400, maxY: 800 };
  const cfg = computeShadowCameraConfig(bounds, 280);
  assert.equal(cfg.centerX, 9);
  assert.equal(cfg.centerZ, 2);
  // Half extent must cover at least half the longest floor span (7m)
  assert.ok(cfg.halfExtent > 7, `expected halfExtent > 7, got ${cfg.halfExtent}`);
  assert.ok(cfg.near > 0 && cfg.far > cfg.near);
  assert.ok(cfg.position[1] > 5, 'sun height should sit above the building');
});

test('buildNeuralCameraPose outputs Nerfstudio-compatible intrinsics and 4x4 transform', () => {
  const pose = buildNeuralCameraPose({
    xCm: 250,
    yCm: 155,
    zCm: -120,
    yawRad: Math.PI / 2,
    pitchRad: 0,
    fovDeg: 68,
    widthPx: 1280,
    heightPx: 720,
  });

  assert.equal(pose.w, 1280);
  assert.equal(pose.h, 720);
  assert.equal(pose.cx, 640);
  assert.equal(pose.cy, 360);
  assert.ok(pose.fl_x > 500 && pose.fl_x === pose.fl_y);
  assert.equal(pose.transform_matrix.length, 4);
  assert.deepEqual(pose.transform_matrix[3], [0, 0, 0, 1]);
  assert.equal(pose.transform_matrix[0][3], 2.5);
  assert.equal(pose.transform_matrix[1][3], 1.55);
  assert.equal(pose.transform_matrix[2][3], -1.2);
});

test('PBR material helpers work safely in headless environments and expose presets', () => {
  assert.deepEqual(Object.keys(LIGHTING_PRESETS).sort(), ['daylight', 'evening', 'warm']);
  assert.deepEqual(
    Object.keys(FLOOR_FINISH_PRESETS).sort(),
    ['ash', 'herringbone', 'marble', 'oak', 'parquet_square', 'terrazzo', 'walnut'],
  );
  assert.deepEqual(Object.keys(WALL_FINISH_PRESETS).sort(), ['sage_green', 'slate_gray', 'wabi_beige', 'warm_white']);

  const floor = createFloorMaterial('parquet_square', true, 6, 4);
  const oak = createFloorMaterial('oak', true, 6, 4);
  const marble = createFloorMaterial('marble', false, 4, 4);
  const wall = createPlasterWallMaterial(WALL_FINISH_PRESETS.sage_green.colorHex);
  const wood = createWoodFurnitureMaterial(0x8b6b4c);
  const fabric = createFabricFurnitureMaterial(0xd9cbb5);
  const rug = createRugMaterial(0xd9cbb5, 0x67755e);
  const glass = createWindowGlassMaterial();

  assert.ok(floor.roughness > 0 && oak.roughness > 0.6 && marble.roughness < 0.3 && wall.roughness > 0.8);
  assert.ok(wood.roughness > 0 && fabric.roughness > 0.8);
  assert.ok(rug.roughness > 0.9 && glass.transparent === true);
});
