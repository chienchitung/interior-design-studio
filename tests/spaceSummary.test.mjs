import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSpaceSummaryReport,
  formatSpaceSummaryCsv,
  formatSpaceSummaryMarkdown,
  polygonAreaSqM,
  sqMToPing,
} from '../services/spaceSummary.ts';
import { createSampleApartmentData } from '../services/sampleFloorPlan.ts';
import { computeGlbNormalizationScale } from '../services/customGlbLoader.ts';
import { buildFloorPlanModel } from '../services/floorPlanModel.ts';
import { isolatedRooms, traceRooms } from '../services/planRooms.ts';
import { createWalkSpace } from '../services/walkSpace.ts';

test('polygonAreaSqM and sqMToPing compute accurate Taiwanese Ping and square meters', () => {
  const rect = [
    { x: 0, y: 0 },
    { x: 840, y: 0 },
    { x: 840, y: 700 },
    { x: 0, y: 700 },
  ];
  const area = polygonAreaSqM(rect);
  assert.ok(Math.abs(area - 58.8) < 1e-6);
  const ping = sqMToPing(area);
  assert.ok(Math.abs(ping - 17.787) < 0.01);
});

test('sample apartment has zero opening warnings, reachable rooms, and valid walkthrough spawn', () => {
  const { layout, roomFurniture, heightCm } = createSampleApartmentData();
  const model = buildFloorPlanModel(layout, heightCm);
  assert.equal(model.warnings.length, 0, `unexpected warnings: ${model.warnings.join(', ')}`);

  const { outline } = traceRooms(layout.walls);
  assert.ok(outline.length >= 4);
  assert.equal(isolatedRooms(layout.rooms, model.pieces).length, 0);

  const walk = createWalkSpace(layout.bounds, model.pieces, [], outline);
  const spawn = walk.spawn();
  assert.ok(spawn !== null, 'expected a valid walkthrough spawn inside sample apartment');

  const report = buildSpaceSummaryReport(layout, heightCm, roomFurniture, new Map(), [
    { id: 'glb-1', name: 'Nordic Lounge Chair', widthCm: 82, depthCm: 78, heightCm: 76 },
  ]);
  assert.equal(report.calibrated, true);
  assert.equal(report.rooms.length, 4);
  assert.ok(report.rooms.some((r) => r.id === 'sample-bath' && r.name === '衛浴'));
  assert.ok(Math.abs(report.totalAreaSqM - 58.8) < 0.1);
  assert.ok(report.furnitureRows.some((r) => r.source === 'custom_glb' && r.label === 'Nordic Lounge Chair'));
  assert.ok(report.furnitureRows.some((r) => r.key === 'wardrobe' && r.widthCm === 180));
  assert.ok(report.furnitureRows.some((r) => r.key === 'bath_vanity'));
  assert.ok(report.furnitureRows.some((r) => r.key === 'bath_toilet'));
  assert.ok(report.furnitureRows.some((r) => r.key === 'bath_tub'));
  assert.ok(report.furnitureRows.some((r) => r.key === 'kitchen_fridge'));
  assert.ok(report.furnitureRows.some((r) => r.key === 'kitchen_sink'));
  assert.ok(report.furnitureRows.some((r) => r.key === 'kitchen_hob'));

  // Kitchen ergonomics and Taiwanese renovation budget tiers
  assert.ok(report.kitchenErgonomics !== null, 'expected kitchen ergonomics report on sample apartment');
  assert.equal(report.kitchenErgonomics.hasTriangle, true);
  assert.equal(report.kitchenErgonomics.verdict, 'optimal');
  assert.ok(report.kitchenErgonomics.prepCounterCm >= 60);
  assert.equal(report.budgetEstimate.tiers.length, 3);
  assert.ok(report.budgetEstimate.cabinetLinearMeters > 3);
  assert.ok(report.budgetEstimate.tiers[0].minWan < report.budgetEstimate.tiers[1].minWan);
  assert.ok(report.budgetEstimate.tiers[1].minWan < report.budgetEstimate.tiers[2].minWan);

  // Living sofa (-Z front) rotated 90° faces -X West directly toward TV console (+Z front rotated 90° faces +X East)
  assert.equal(roomFurniture['sample-living'].transforms.living_sofa?.rotationDeg, 90);
  assert.equal(roomFurniture['sample-living'].transforms.living_tv_console?.rotationDeg, 90);

  const md = formatSpaceSummaryMarkdown(report, layout.imageName);
  assert.ok(md.includes('Nordic Lounge Chair') && md.includes('坪'));
  assert.ok(md.includes('廚房動線與檯面檢核') && md.includes('台灣常見裝修預算參考區間'));
  const csv = formatSpaceSummaryCsv(report);
  assert.ok(csv.startsWith('\uFEFF') && csv.includes('Nordic Lounge Chair'));
});

test('computeGlbNormalizationScale normalizes mm, cm, tiny, and meter assets', () => {
  assert.equal(computeGlbNormalizationScale({ x: 2200, y: 850, z: 900 }), 0.001);
  assert.equal(computeGlbNormalizationScale({ x: 220, y: 85, z: 90 }), 0.01);
  assert.equal(computeGlbNormalizationScale({ x: 2.2, y: 0.85, z: 0.9 }), 1);
  assert.equal(computeGlbNormalizationScale({ x: 0.05, y: 0.02, z: 0.02 }), 20);
});

test('spec sheet uses final local dimensions per room once and ignores orphaned furniture', () => {
  const {layout, heightCm} = createSampleApartmentData();
  const furniture = {
    'sample-living': { items: ['plant'], transforms: {} },
    'sample-master': { items: ['plant'], transforms: { plant: {scale: 0.9} } },
    'whole': {items: ['wardrobe#2'], transforms: {}},
    'removed': {items: ['bookcase'], transforms: {}},
  };
  const sizes = new Map([
    ['sample-living', {plant: {width: 63, depth: 58, height: 89}}],
    ['sample-master', {plant: {width: 56.7, depth: 52.2, height: 80.1}}],
    ['whole', {'wardrobe#2': {width: 120, depth: 60, height: 238.5}}],
  ]);
  const report = buildSpaceSummaryReport(layout, heightCm, furniture, sizes);
  assert.deepEqual(report.furnitureRows.map(r => [r.roomName, r.widthCm, r.depthCm, r.heightCm]), [
    ['客餐廚空間', 63, 58, 89],
    ['主臥室', 56.7, 52.2, 80.1],
    ['全屋配置', 120, 60, 238.5],
  ]);
  assert.ok(formatSpaceSummaryCsv(report).includes('"238.5"'));
  assert.ok(formatSpaceSummaryMarkdown(report).includes('238.5'));
});
