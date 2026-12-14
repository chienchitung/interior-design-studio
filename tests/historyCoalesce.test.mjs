import test from 'node:test';
import assert from 'node:assert/strict';
import {
  areScenePrefsEqual,
  classifySnapshotChange,
  isTransformOnlyFurnitureChange,
  shouldCoalesceHistoryPush,
} from '../services/historyCoalesce.ts';

const baseLayout = {
  imageName: 'demo.png',
  widthPx: 1000,
  heightPx: 800,
  scale: { cmPerPixel: 1, confidence: 'verified', label: '1:1' },
  bounds: { minX: 0, maxX: 600, minY: 0, maxY: 500 },
  walls: [],
  openings: [],
  rooms: [],
};

const baseScene = {
  lightingPreset: 'daylight',
  floorFinish: 'oak',
  roomFloorFinishes: {},
  wallFinish: 'warm_white',
  cabinetFinish: 'style',
  renderQuality: 'high',
};

test('isTransformOnlyFurnitureChange detects rotation/position slider updates without item changes', () => {
  const prev = {
    living: {
      items: ['sofa', 'coffee_table'],
      transforms: { sofa: { x: 0, y: 0, rot: 0 } },
    },
  };
  const next = {
    living: {
      items: ['sofa', 'coffee_table'],
      transforms: { sofa: { x: 0, y: 0, rot: 45 } },
    },
  };
  assert.equal(isTransformOnlyFurnitureChange(prev, next), true);
});

test('isTransformOnlyFurnitureChange returns false when items are added or removed', () => {
  const prev = {
    living: {
      items: ['sofa'],
      transforms: {},
    },
  };
  const next = {
    living: {
      items: ['sofa', 'coffee_table'],
      transforms: {},
    },
  };
  assert.equal(isTransformOnlyFurnitureChange(prev, next), false);
});

test('classifySnapshotChange distinguishes transform, height, scene, structural, and none', () => {
  const snapA = {
    layout: baseLayout,
    furniture: { living: { items: ['sofa'], transforms: { sofa: { x: 0, y: 0, rot: 0 } } } },
    scenePrefs: baseScene,
    heightCm: '280',
  };

  assert.equal(classifySnapshotChange(snapA, { ...snapA, scenePrefs: { ...baseScene } }), 'none');

  const snapRot = {
    ...snapA,
    furniture: { living: { items: ['sofa'], transforms: { sofa: { x: 0, y: 0, rot: 90 } } } },
  };
  assert.equal(classifySnapshotChange(snapA, snapRot), 'transform');

  const snapHeight = { ...snapA, heightCm: '300' };
  assert.equal(classifySnapshotChange(snapA, snapHeight), 'height');

  const snapScene = { ...snapA, scenePrefs: { ...baseScene, wallFinish: 'sage_green' } };
  assert.equal(classifySnapshotChange(snapA, snapScene), 'scene');

  const snapAdded = {
    ...snapA,
    furniture: { living: { items: ['sofa', 'plant'], transforms: { sofa: { x: 0, y: 0, rot: 0 } } } },
  };
  assert.equal(classifySnapshotChange(snapA, snapAdded), 'structural');
});

test('shouldCoalesceHistoryPush coalesces rapid slider drags within window but splits slow or structural edits', () => {
  assert.equal(
    shouldCoalesceHistoryPush({
      prevKind: 'transform',
      prevTimestamp: 1000,
      now: 1120,
      nextKind: 'transform',
    }),
    true,
  );

  // Exceeds 650ms pause -> new undo step
  assert.equal(
    shouldCoalesceHistoryPush({
      prevKind: 'transform',
      prevTimestamp: 1000,
      now: 1800,
      nextKind: 'transform',
    }),
    false,
  );

  // Structural item addition is never coalesced
  assert.equal(
    shouldCoalesceHistoryPush({
      prevKind: 'structural',
      prevTimestamp: 1000,
      now: 1050,
      nextKind: 'structural',
    }),
    false,
  );

  // Scene preset toggle is never coalesced
  assert.equal(
    shouldCoalesceHistoryPush({
      prevKind: 'scene',
      prevTimestamp: 1000,
      now: 1100,
      nextKind: 'scene',
    }),
    false,
  );
});

test('areScenePrefsEqual compares room floor overrides deeply', () => {
  const a = { ...baseScene, roomFloorFinishes: { bath: 'terrazzo' } };
  const b = { ...baseScene, roomFloorFinishes: { bath: 'terrazzo' } };
  const c = { ...baseScene, roomFloorFinishes: { bath: 'white_oak' } };
  assert.equal(areScenePrefsEqual(a, b), true);
  assert.equal(areScenePrefsEqual(a, c), false);
});
