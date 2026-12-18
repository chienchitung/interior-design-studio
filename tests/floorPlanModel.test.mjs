// Run with node --test tests/floorPlanModel.test.mjs (Node 22.18+).
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildFloorPlanModel, checkPlacements, doorClearance, doorProfile, openingElevation, fitInitialPosition } from '../services/floorPlanModel.ts';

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

test('explicit vertical measurements survive clipping and the door lining is deducted only once',()=>{
  const openings=[{...door,heightCm:226.5},{...windowOp,heightCm:155}];
  const model=height=>buildFloorPlanModel({walls:[wall],openings},height).pieces.filter(p=>p.opening);
  const [entry,window]=model(230);
  assert.equal(doorProfile(entry).clearHeight,225);
  assert.equal(window.sill,85);
  assert.equal(window.head,230);
  assert.equal(model(260)[1].head,240);
  assert.equal(openingElevation(openings[1],230).clipped,true);
  assert.equal(openingElevation({...door,heightCm:NaN}).height,210);
  assert.equal(openingElevation({...windowOp,heightCm:0}).height,120);
  assert.equal(model(90).length,1);
});

test('imported pieces stay near their original positions without overlapping an adjacent cabinet',()=>{
  const layout={bounds:{minX:0,minY:0,maxX:600,maxY:450},walls:[wall],rooms:[]};
  const first=fitInitialPosition(layout,null,130,46,30,40,[],true);
  const next=fitInitialPosition(layout,null,130,127,30,40,[{minX:100,maxX:160,minY:first.y-40,maxY:first.y+40}],true);
  assert.equal(first.y,48);
  assert.ok(next.y>first.y+80 && next.y<131);
  assert.equal(first.x,next.x);
});

test('clearance shows the same capped height as the 3D model and ignores low objects below windows', () => {
  const entry = { ...door, heightCm: 240 };
  const layout = {
    bounds: { minX: 0, minY: 0, maxX: 600, maxY: 450 },
    rooms: [],
    walls: [wall],
    openings: [entry, windowOp],
  };
  assert.deepEqual(doorClearance(layout, entry, 220), { width: 87, height: 218.5 });
  const parts = [{ minX: 320, minY: 12, maxX: 400, maxY: 82 }];
  const warnings = maxH => checkPlacements(layout, null, [{ label: 'bench', parts, maxH }]);
  assert.ok(!warnings(84).some(text => text.includes('門窗')));
  assert.ok(warnings(100).some(text => text.includes('門窗')));
});
