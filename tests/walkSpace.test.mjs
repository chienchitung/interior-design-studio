import test from 'node:test';
import assert from 'node:assert/strict';
import { buildFloorPlanModel } from '../services/floorPlanModel.ts';
import { createWalkSpace } from '../services/walkSpace.ts';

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
