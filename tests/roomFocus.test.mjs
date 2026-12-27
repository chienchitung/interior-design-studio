import test from 'node:test';
import assert from 'node:assert/strict';
import { createSampleApartmentData } from '../services/sampleFloorPlan.ts';
import { buildFloorPlanModel } from '../services/floorPlanModel.ts';
import { createWalkSpace } from '../services/walkSpace.ts';
import { insidePolygon, traceRooms } from '../services/planRooms.ts';
import { getRoomBoundsCm, isPointInFocusedRoom, wallPieceBordersRoom } from '../services/roomFocus.ts';

test('getRoomBoundsCm computes exact dimensions and center for sample apartment rooms', () => {
  const { layout } = createSampleApartmentData();
  const master = layout.rooms.find((r) => r.id === 'sample-master');
  assert.ok(master);
  const bounds = getRoomBoundsCm(master);
  assert.deepEqual(bounds, {
    minX: 60,
    maxX: 420,
    minY: -350,
    maxY: -50,
    centerX: 240,
    centerY: -200,
    widthCm: 360,
    depthCm: 300,
  });
});

test('wallPieceBordersRoom isolates only the walls bordering the focused room and hides distant rooms', () => {
  const { layout, heightCm } = createSampleApartmentData();
  const model = buildFloorPlanModel(layout, heightCm);
  const master = layout.rooms.find((r) => r.id === 'sample-master');
  const study = layout.rooms.find((r) => r.id === 'sample-study');
  assert.ok(master && study);

  const masterPieces = model.pieces.filter((p) => wallPieceBordersRoom(p, master));
  const studyPieces = model.pieces.filter((p) => wallPieceBordersRoom(p, study));

  assert.ok(masterPieces.length > 0 && masterPieces.length < model.pieces.length);
  assert.ok(studyPieces.length > 0 && studyPieces.length < model.pieces.length);

  // Master bedroom window must border master, NOT study
  assert.ok(masterPieces.some((p) => p.opening?.id === 'op-bed-win'));
  assert.ok(!studyPieces.some((p) => p.opening?.id === 'op-bed-win'));

  // Study window and entry door must border study, NOT master
  assert.ok(studyPieces.some((p) => p.opening?.id === 'op-study-win'));
  assert.ok(!masterPieces.some((p) => p.opening?.id === 'op-study-win'));
  assert.ok(!masterPieces.some((p) => p.opening?.id === 'op-entry'));
});

test('isPointInFocusedRoom distinguishes furniture/GLBs inside the focused room vs adjacent rooms', () => {
  const { layout } = createSampleApartmentData();
  const bath = layout.rooms.find((r) => r.id === 'sample-bath');
  assert.ok(bath);

  // Inside bathroom (x: 60..420, y: -50..110)
  assert.equal(isPointInFocusedRoom(200, 30, bath), true);
  // Living room sofa (-125, -135) is clearly outside bathroom
  assert.equal(isPointInFocusedRoom(-125, -135, bath), false);
  // Study desk (335, 230) is clearly outside bathroom
  assert.equal(isPointInFocusedRoom(335, 230, bath), false);
});

test('walkSpace.spawn with preferRoomOverEntry spawns inside the focused room instead of the exterior entry', () => {
  const { layout, heightCm } = createSampleApartmentData();
  const model = buildFloorPlanModel(layout, heightCm);
  const { outline } = traceRooms(layout.walls);
  const space = createWalkSpace(layout.bounds, model.pieces, [], outline);
  const master = layout.rooms.find((r) => r.id === 'sample-master');
  const bath = layout.rooms.find((r) => r.id === 'sample-bath');
  assert.ok(master && bath);

  const masterPose = space.spawn(master.polygon, [], { preferRoomOverEntry: true });
  assert.ok(masterPose);
  assert.equal(insidePolygon(master.polygon, masterPose.x, masterPose.z), true);

  const bathPose = space.spawn(bath.polygon, [], { preferRoomOverEntry: true });
  assert.ok(bathPose);
  assert.equal(insidePolygon(bath.polygon, bathPose.x, bathPose.z), true);
});
