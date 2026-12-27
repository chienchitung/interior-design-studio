import test from 'node:test';
import assert from 'node:assert/strict';

import {
  applySceneActionsToState,
  extractSceneActionsFromAIText,
  parseLocalSceneActions,
  stripSceneActionTag,
} from '../services/studioSceneActions.ts';
import { DEFAULT_SCENE_PREFS } from '../services/pbrMaterials.ts';

const MOCK_LAYOUT = {
  imageName: 'demo.png',
  sourceImage: { widthPx: 1000, heightPx: 800, drawingBoundsPx: { minX: 0, maxX: 1000, minY: 0, maxY: 800 } },
  scale: { cmPerPixel: 1, confidence: 'calibrated' },
  bounds: { minX: 0, maxX: 800, minY: 0, maxY: 600 },
  walls: [],
  openings: [],
  rooms: [
    { id: 'sample-living', name: '客餐廚空間', polygon: [] },
    { id: 'sample-master', name: '主臥室', polygon: [] },
    { id: 'sample-bath', name: '浴室', polygon: [] },
  ],
};

test('parseLocalSceneActions parses multi-item add, custom Hex color, and floor edits', () => {
  const res1 = parseLocalSceneActions('在客廳加一盞落地燈和一盆琴葉榕');
  assert.equal(res1.isDirectCommand, true);
  assert.equal(res1.actions.length, 2);
  assert.equal(res1.actions[0].type, 'add_furniture');
  assert.equal(res1.actions[0].kind, 'floor_lamp');
  assert.equal(res1.actions[0].roomQuery, '客廳');
  assert.equal(res1.actions[1].kind, 'plant');

  const res2 = parseLocalSceneActions('把客廳沙發換成霧霾藍，地板改田字拼橡木，開夜晚暖燈');
  assert.equal(res2.isDirectCommand, true);
  assert.ok(res2.actions.some((a) => a.type === 'update_furniture_finish' && a.kind === 'living_sofa' && a.customColorHex === '#5f768c'));
  assert.ok(res2.actions.some((a) => a.type === 'update_scene_materials' && a.floorFinish === 'parquet_square'));
  assert.ok(res2.actions.some((a) => a.type === 'update_scene_materials' && a.lightingPreset === 'evening'));

  const advisory = parseLocalSceneActions('請問我們兩人一貓，客廳預算大概要抓多少？');
  assert.equal(advisory.isDirectCommand, false);
});

test('extractSceneActionsFromAIText parses valid tags, ignores invalid kinds, and strips cleanly', () => {
  const reply = `好的，我已幫你把客廳沙發換成焦糖真皮並加上落地燈。\n[空間指令: [{"type":"update_furniture_finish","kind":"living_sofa","finishPreset":"cognac_leather"},{"type":"add_furniture","kind":"floor_lamp","roomQuery":"客廳"},{"type":"add_furniture","kind":"nonexistent_ufo"}]]`;
  const actions = extractSceneActionsFromAIText(reply);
  assert.equal(actions.length, 2);
  assert.equal(actions[0].type, 'update_furniture_finish');
  assert.equal(actions[1].type, 'add_furniture');
  assert.equal(stripSceneActionTag(reply), '好的，我已幫你把客廳沙發換成焦糖真皮並加上落地燈。');
});

test('applySceneActionsToState resolves Chinese room aliases, adds indexed duplicates, and applies custom Hex colors', () => {
  const initialFurniture = {
    'sample-living': {
      items: ['living_sofa', 'plant'],
      transforms: {
        living_sofa: { offsetXcm: 0, offsetZcm: 0, rotationDeg: 90, scale: 1 },
      },
    },
    'sample-master': {
      items: ['bedroom_bed', 'wardrobe'],
      transforms: {},
    },
  };

  const res = applySceneActionsToState(
    [
      { type: 'add_furniture', kind: 'plant', roomQuery: '客廳' },
      { type: 'update_furniture_finish', kind: 'living_sofa', customColorHex: '#5f768c', customSurface: 'fabric' },
      { type: 'update_furniture_finish', kind: 'wardrobe', roomQuery: '主臥', finishPreset: 'matte_cream' },
      { type: 'update_scene_materials', floorFinish: 'parquet_square', lightingPreset: 'warm' },
    ],
    {
      layout: MOCK_LAYOUT,
      roomFurniture: initialFurniture,
      scenePrefs: DEFAULT_SCENE_PREFS,
      selectedRoomId: 'sample-living',
    },
  );

  assert.deepEqual(res.nextRoomFurniture['sample-living'].items, ['living_sofa', 'plant', 'plant#2']);
  assert.equal(res.nextRoomFurniture['sample-living'].transforms.living_sofa.customColorHex, '#5f768c');
  assert.equal(res.nextRoomFurniture['sample-living'].transforms.living_sofa.customSurface, 'fabric');
  assert.equal(res.nextRoomFurniture['sample-master'].transforms.wardrobe.finishPreset, 'matte_cream');
  assert.equal(res.nextScenePrefs.floorFinish, 'parquet_square');
  assert.equal(res.nextScenePrefs.lightingPreset, 'warm');
  assert.ok(res.appliedSummaries.length >= 4);
  // Original state stays untouched (pure for Undo/Redo)
  assert.deepEqual(initialFurniture['sample-living'].items, ['living_sofa', 'plant']);
});

test('parseLocalSceneActions and applySceneActionsToState handle P2 Taiwanese-home furniture kinds accurately', () => {
  const parsed = parseLocalSceneActions('客廳加一張 L 型沙發、單人休閒椅和龜背芋，主臥放梳妝台，玄關加鞋櫃，餐廳放餐邊櫃');
  assert.equal(parsed.isDirectCommand, true);
  const kinds = parsed.actions.map((a) => a.type === 'add_furniture' && a.kind);
  assert.ok(kinds.includes('living_sofa_l'), 'Expected living_sofa_l');
  assert.ok(kinds.includes('lounge_chair'), 'Expected lounge_chair');
  assert.ok(kinds.includes('plant_monstera'), 'Expected plant_monstera');
  assert.ok(kinds.includes('vanity_desk'), 'Expected vanity_desk');
  assert.ok(kinds.includes('shoe_cabinet'), 'Expected shoe_cabinet');
  assert.ok(kinds.includes('sideboard'), 'Expected sideboard');

  const applied = applySceneActionsToState(parsed.actions, {
    layout: MOCK_LAYOUT,
    roomFurniture: {
      'sample-living': { items: [], transforms: {} },
      'sample-master': { items: [], transforms: {} },
    },
    scenePrefs: DEFAULT_SCENE_PREFS,
    selectedRoomId: 'sample-living',
  });
  assert.ok(applied.nextRoomFurniture['sample-living'].items.includes('living_sofa_l'));
  assert.ok(applied.nextRoomFurniture['sample-living'].items.includes('lounge_chair'));
  assert.ok(applied.nextRoomFurniture['sample-living'].items.includes('plant_monstera'));
  assert.ok(applied.nextRoomFurniture['sample-living'].items.includes('shoe_cabinet'));
  assert.ok(applied.nextRoomFurniture['sample-living'].items.includes('sideboard'));
  assert.ok(applied.nextRoomFurniture['sample-master'].items.includes('vanity_desk'));
});

test('parseLocalSceneActions handles P3 small-home essentials and focusedRoomId per-room wall/floor overrides', () => {
  const parsed = parseLocalSceneActions('加一張單人加大床、穿鞋椅、洗烘衣機和乾濕分離玻璃拉門，牆面改鼠尾草綠');
  assert.equal(parsed.isDirectCommand, true);
  const addKinds = parsed.actions.filter((a) => a.type === 'add_furniture').map((a) => a.kind);
  assert.ok(addKinds.includes('single_bed'));
  assert.ok(addKinds.includes('entry_bench'));
  assert.ok(addKinds.includes('washer_dryer'));
  assert.ok(addKinds.includes('shower_screen'));

  const applied = applySceneActionsToState(parsed.actions, {
    layout: MOCK_LAYOUT,
    roomFurniture: {
      'sample-living': { items: [], transforms: {} },
      'sample-master': { items: [], transforms: {} },
    },
    scenePrefs: { ...DEFAULT_SCENE_PREFS, wallFinish: 'warm_white', roomWallFinishes: {} },
    selectedRoomId: 'sample-living',
    focusedRoomId: 'sample-master',
  });

  // Focused room automatically receives un-scoped additions and independent wall paint!
  assert.ok(applied.nextRoomFurniture['sample-master'].items.includes('single_bed'));
  assert.equal(applied.nextScenePrefs.wallFinish, 'warm_white');
  assert.equal(applied.nextScenePrefs.roomWallFinishes?.['sample-master'], 'sage_green');
});

