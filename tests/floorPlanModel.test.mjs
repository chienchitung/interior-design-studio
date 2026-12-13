// Run with node --test tests/floorPlanModel.test.mjs (Node 22.18+).
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildFloorPlanModel, checkPlacements } from '../services/floorPlanModel.ts';

const wall = { id: 'main', x1: 0, y1: 0, x2: 600, y2: 0, thicknessCm: 15 };
const door = { id: 'D', x: 90, y: 0, rotation: 0, widthCm: 90, type: 'door' };
const windowOp = { ...door, id: 'W', type: 'window', x: 380, widthCm: 235, sillHeightCm: 85 };

test('preserves measured widths and vertical wall above openings', () => {
  const { pieces, warnings } = buildFloorPlanModel({walls: [wall], openings: [door, windowOp]}, 270);
  assert.deepEqual(warnings, []);
  assert.deepEqual(pieces.filter(p => p.opening).map(p => [p.length, p.sill, p.head]),
    [[90,0,210],[235,85,205]]);
  assert.equal(pieces.reduce((sum,p) => sum+p.length,0),600);
});

test('cuts one host and prioritizes reviewed openings over overlaps', () => {
  const parallel = {...wall, id: 'other', y1: 20, y2: 20};
  const { pieces, warnings } = buildFloorPlanModel({walls: [wall,parallel], openings: [
    door, {...door,id:'confirmed',reviewStatus:'confirmed'}, {...door,id:'lost',hostWallId:'gone'}
  ]},260);
  assert.deepEqual(warnings.sort(),['D','lost']);
  assert.deepEqual(pieces.filter(p => p.opening).map(p => p.id),['main']);
});

test('curved wall uses arc length with one pair of window posts', () => {
  const curved = {...wall,controlPoints:[{x:300,y:200}]};
  const {pieces} = buildFloorPlanModel({walls:[curved],openings:[{...windowOp,x:300,y:100}]},260);
  const cut = pieces.filter(p => p.opening);
  assert.ok(cut.length > 1);
  assert.ok(Math.abs(cut.reduce((sum,p)=>sum+p.length,0)-235)<1e-6);
  assert.equal(cut.filter(p => p.left).length,1);
  assert.equal(cut.filter(p => p.right).length,1);
});

test('impossible sill stays solid and clipped ends are reported', () => {
  const {pieces,warnings} = buildFloorPlanModel({walls:[wall], openings:[
    {...windowOp,sillHeightCm:300}, {...door,x:10}
  ]},260);
  assert.deepEqual(warnings.sort(),['D','W']);
  assert.ok(pieces.every(p => p.length > 0 && p.opening?.type !== 'window'));
});

test('concave rooms and disconnected parts are checked separately', () => {
  const polygon = [[0,0],[600,0],[600,500],[310,500],[310,200],[290,200],[290,500],[0,500]]
    .map(([x,y]) => ({x,y}));
  const layout = {rooms:[{id:'room',polygon}], walls:[wall],openings:[]};
  const part = (minX,maxX) => ({minX,maxX,minY:300,maxY:400});
  const check = parts => checkPlacements(layout,'room',[{label:'test',parts}]);
  assert.deepEqual(check([part(100,200),part(400,500)]),[]);
  assert.ok(check([part(100,500)]).some(w => w.includes('超出')));
});

import { joinInteriorDoorGaps, refineEmptySpaceOpenings } from '../services/floorPlanLayoutService.ts';

test('a gap between matching interior runs becomes a reviewable doorway', () => {
  const bounds = {minX:0, minY:-300,maxX:600,maxY:300};
  const runs = [{...wall,x2:220},{...wall,id:'second',x1:310}];
  const joined = joinInteriorDoorGaps(runs,bounds);
  assert.equal(joined.walls.length,1);
  const openings = refineEmptySpaceOpenings(joined,joined.doors);
  assert.equal(openings.length,1);
  assert.equal(openings[0].reviewStatus,'pending');
  assert.equal(openings[0].widthCm,90);
  assert.equal(openings[0].hostWallId,'main');
  assert.equal(runs[0].x2,220);
  assert.equal(joinInteriorDoorGaps(runs,{...bounds,minY:0}).doors.length,0);
  const crossing = {...wall,id:'cross',x1:250,x2:250,y1:-200,y2:200};
  assert.equal(joinInteriorDoorGaps([...runs,crossing],bounds).doors.length,0);
});

test('wide windows survive refinement', () => {
  assert.equal(refineEmptySpaceOpenings({walls:[wall]}, [windowOp])[0].widthCm,235);
});
