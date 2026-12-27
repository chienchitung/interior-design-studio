import test from 'node:test';
import assert from 'node:assert/strict';
import { createSampleApartmentData } from '../services/sampleFloorPlan.ts';
import { exportProjectToJson, parseImportedProjectJson } from '../services/projectStorage.ts';
import { DEFAULT_SCENE_PREFS } from '../services/pbrMaterials.ts';

test('exportProjectToJson and parseImportedProjectJson preserve layout, furniture, and per-room wall/floor finishes', async () => {
  const { layout, roomFurniture, heightCm } = createSampleApartmentData();
  const json = await exportProjectToJson(
    {
      config: {
        style: 'Japandi',
        roomType: 'Living Room',
        prompt: '溫潤奶油木質小宅',
        floorPlan: null,
        realScenes: [],
      },
      versionRecords: [],
      historyIndex: -1,
      currentProjectBrief: null,
      roomDimensions: { length: '600', width: '450', height: String(heightCm) },
      lightingTime: 'afternoon',
      floorPlanLayout: layout,
      roomFurniture: {
        ...roomFurniture,
        'sample-study': {
          items: ['single_bed', 'office_desk'],
          transforms: {
            single_bed: { offsetXcm: 10, offsetZcm: -5, rotationDeg: 90, scale: 1 },
          },
        },
      },
      floorPlanFurnishings: [],
      floorPlanFurnitureTransforms: {},
      selectedFloorPlanRoomId: 'sample-study',
      scenePrefs: {
        ...DEFAULT_SCENE_PREFS,
        floorFinish: 'parquet_square',
        roomFloorFinishes: { 'sample-master': 'walnut' },
        wallFinish: 'warm_white',
        roomWallFinishes: { 'sample-master': 'sage_green', 'sample-study': 'wabi_beige' },
      },
    },
    '方案 B · 侘寂北歐',
  );

  const { name, project } = parseImportedProjectJson(json);
  assert.equal(name, '方案 B · 侘寂北歐');
  assert.equal(project.config.style, 'Japandi');
  assert.equal(project.floorPlanLayout?.rooms.length, layout.rooms.length);
  assert.deepEqual(project.roomFurniture?.['sample-study']?.items, ['single_bed', 'office_desk']);
  assert.equal(project.scenePrefs?.roomWallFinishes?.['sample-master'], 'sage_green');
  assert.equal(project.scenePrefs?.roomFloorFinishes?.['sample-master'], 'walnut');
});

test('parseImportedProjectJson rejects malformed or non-RoomWise JSON with friendly error', () => {
  assert.throws(() => parseImportedProjectJson('{invalid'), /專案檔案格式不正確/);
  assert.throws(() => parseImportedProjectJson(JSON.stringify({ schema: 'other', foo: 1 })), /RoomWise/);
});
