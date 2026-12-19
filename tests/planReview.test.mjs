import assert from 'node:assert/strict';
import test from 'node:test';
import { planReview } from '../services/planReview.ts';

test('short review keeps original labels and never confirms the remaining model', () => {
  const layout = {
    walls: [
      { id: 'a', confidence: 1 },
      { id: 'b', confidence: 0.55 },
      { id: 'c', confidence: 0.8 },
    ],
    openings: [
      { id: 'a', type: 'door', confidence: 0.85 },
      { id: 'b', type: 'window', confidence: 0.7 },
    ],
    issues: [
      { targetType: 'opening', targetId: 'a', severity: 'warning' },
      { targetType: 'model', severity: 'error' },
    ],
  };
  const { priority, all } = planReview(layout);
  assert.deepEqual(
    priority.map((item) => item.label),
    ['牆線 2', '門口 1'],
  );
  assert.equal(all.length, 4);
  assert.equal(layout.walls[2].reviewStatus, undefined);
  layout.walls[1].reviewStatus = 'confirmed';
  layout.openings[0].reviewStatus = 'confirmed';
  assert.deepEqual(planReview(layout).priority, []);
  assert.equal(planReview(layout).all.length, 2);
});
test('missing confidence needs review, unrelated warnings do not flag everything', () => {
  const result = planReview({
    walls: [{ id: 'w' }, { id: 'k', confidence: 0.8 }],
    openings: [],
    issues: [{ targetType: 'opening', targetId: 'k', severity: 'warning' }],
  });
  assert.deepEqual(
    result.priority.map((item) => item.id),
    ['w'],
  );
});
