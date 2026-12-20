import test from 'node:test';
import assert from 'node:assert/strict';
import { buildFloorPlanModel } from '../services/floorPlanModel.ts';
import { createWalkSpace } from '../services/walkSpace.ts';
import { createSampleApartmentData } from '../services/sampleFloorPlan.ts';
import { insidePolygon, traceRooms } from '../services/planRooms.ts';
import { buildSpaceSummaryReport } from '../services/spaceSummary.ts';

const bounds = { minX:-300, maxX:300, minY:-250, maxY:250 };
const wall = { id:'wall', x1:0, x2:0, y1:-250, y2:250, thicknessCm:12 };
const opening = { id:'opening', type:'door', x:0, y:0, widthCm:90, rotation:Math.PI/2 };
function walk(type) {
  const { pieces } = buildFloorPlanModel({walls:[wall],openings:[{...opening,type}]},260);
  return createWalkSpace(bounds, pieces, []);
}
test('walk through door but stop at window or solid wall, even with a long step', () => {
  for (const [type,z,passes] of [['door',0,true],['door',90,false],['window',0,false]]) {
    const space = walk(type);
    const pose = { x:-110, z, yaw:0, pitch:0 };
    space.move(pose,220,0);
    assert.equal(pose.x > 0,passes);
    assert.ok(space.clear(pose.x,pose.z));
  }
});
test('bounds, furniture and diagonal wall block movement', () => {
  const {pieces} = buildFloorPlanModel({walls:[{...wall,x1:-250,x2:250}],openings:[]},260);
  const space = createWalkSpace(bounds,pieces,[{minX:100,maxX:200,minY:-200,maxY:-100}]);
  assert.ok(!space.clear(105,-140));
  assert.ok(!space.clear(30,30));
  assert.ok(!space.clear(290,0));
  const pose = space.spawn();
  assert.ok(pose && space.clear(pose.x,pose.z));
});
test('no valid start on a fully obstructed plan', () => {
  assert.equal(createWalkSpace(bounds,[],[bounds]).spawn(),null);
});

test('entry routes account for furniture blocking an interior or exterior door', () => {
  const {layout, heightCm} = createSampleApartmentData();
  const {pieces} = buildFloorPlanModel(layout, heightCm);
  const {outline} = traceRooms(layout.walls);
  const blocked = (obstacles) => createWalkSpace(layout.bounds, pieces, obstacles, outline)
    .unreachableRooms(layout.rooms).map(r => r.id);
  assert.deepEqual(blocked([]), []);
  assert.deepEqual(blocked([{minX:25,maxX:50,minY:-160,maxY:-55}]), ['sample-master']);
  assert.equal(blocked([{minX:-355,maxX:-190,minY:300,maxY:345}]).length, layout.rooms.length);
  assert.equal(createWalkSpace(layout.bounds, pieces, []).unreachableRooms(layout.rooms), null);
  assert.equal(createWalkSpace(layout.bounds, [], [], outline).unreachableRooms(layout.rooms), null);
});

test('findPath steers around walls through doorways and reaches deep inside every sample room', () => {
  const { layout, roomFurniture, heightCm } = createSampleApartmentData();
  const { pieces } = buildFloorPlanModel(layout, heightCm);
  const { outline } = traceRooms(layout.walls);
  const report = buildSpaceSummaryReport(layout, heightCm, roomFurniture, new Map());

  const nonBlocking = new Set(['area_rug', 'wall_art', 'kitchen_upper', 'kitchen_hood']);
  const obstacles = [];
  for (const [roomId, bundle] of Object.entries(roomFurniture)) {
    const room = layout.rooms.find((r) => r.id === roomId);
    for (const key of bundle.items) {
      if (nonBlocking.has(key.split('#')[0])) continue;
      const t = bundle.transforms[key];
      const row = report.furnitureRows.find((r) => r.roomName === room.name && r.key === key);
      if (!t || !row) continue;
      const rot = ((t.rotationDeg ?? 0) % 180) !== 0;
      const w = rot ? row.depthCm : row.widthCm;
      const d = rot ? row.widthCm : row.depthCm;
      const cx = t.originCm.x + (t.offsetXcm ?? 0);
      const cz = t.originCm.y + (t.offsetZcm ?? 0);
      obstacles.push({ minX: cx - w / 2, maxX: cx + w / 2, minY: cz - d / 2, maxY: cz + d / 2 });
    }
  }

  const space = createWalkSpace(layout.bounds, pieces, obstacles, outline);
  const living = layout.rooms.find((r) => r.id === 'sample-living');
  const spawn = space.spawn(living.polygon);
  assert.ok(spawn && insidePolygon(living.polygon, spawn.x, spawn.z), 'expected spawn inside living room');

  // Must be able to pathfind from living room into every other room including deep inside bathroom & bedroom
  for (const room of layout.rooms) {
    const cx = room.polygon.reduce((s, p) => s + p.x, 0) / room.polygon.length;
    const cz = room.polygon.reduce((s, p) => s + p.y, 0) / room.polygon.length;
    const spot = space.nearestClear(cx, cz, 200, room.polygon);
    assert.ok(spot, `expected walkable spot inside ${room.name}`);
    const path = space.findPath(spawn.x, spawn.z, spot.x, spot.y);
    assert.ok(path && path.length > 0, `expected doorway path from living room to ${room.name}`);
  }
  assert.ok(space.findPath(spawn.x, spawn.z, 280, 55), 'expected full path deep into bathroom near tub/toilet');
  assert.ok(space.findPath(spawn.x, spawn.z, 280, -305), 'expected full path to north side of master bed');
});

test('walkthrough checks the measured clear height after allowing for the frame', () => {
  function passable(heightCm, openingStyle) {
    const door = { ...opening, heightCm, openingStyle };
    const { pieces } = buildFloorPlanModel({ walls: [wall], openings: [door] }, 260);
    const pose = { x: -60, z: 0, yaw: 0, pitch: 0 };
    createWalkSpace(bounds, pieces, []).move(pose, 120, 0);
    return pose.x > 0;
  }
  assert.equal(passable(181, 'swing'), false);
  assert.equal(passable(181.5, 'swing'), true);
  assert.equal(passable(180, 'open'), true);
  assert.equal(passable(179.9, 'open'), false);
});

test('entry framing keeps the standing point and skips targets behind walls or outside the preferred room', () => {
  const entry = { id:'entry', x1:-300, x2:300, y1:250, y2:250, thicknessCm:12 };
  const door = { ...opening, x:0, y:250, rotation:0, hostWallId:'entry' };
  const polygon = [{x:-300,y:-250},{x:300,y:-250},{x:300,y:250},{x:-300,y:250}];
  const room = (walls) => createWalkSpace(bounds,
    buildFloorPlanModel({walls:[entry,...walls],openings:[door]},260).pieces,[],polygon);
  const subject = { x:120, y:-50 };
  const straight = room([]).spawn(polygon);
  const framed = room([]).spawn(polygon,[subject]);
  assert.deepEqual([framed.x,framed.z],[straight.x,straight.z]);
  assert.ok(framed.yaw < -0.35 && framed.pitch < -0.2);
  const blocked = room([{ ...entry,id:'partition',y1:40,y2:40 }]);
  assert.deepEqual(blocked.spawn(polygon,[subject]),straight);
  const halfRoom = polygon.map(p=>({...p,x:Math.min(p.x,60)}));
  assert.deepEqual(room([]).spawn(halfRoom,[subject]),straight);
});
