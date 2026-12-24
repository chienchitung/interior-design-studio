import assert from 'node:assert/strict';
import test from 'node:test';
import { comparisonSources, proposalReferences } from '../services/proposalComparison.ts';

const plan = new File(['original'], 'plan.png');
const config = { floorPlan: plan, realScenes: [] };
const version = (id, references) => ({
  id,
  references,
  title: '提案',
  source: 'manual_generate',
  imageUrl: 'blob:' + id,
});

test('first proposal compares with its actual plan even after storage and replacement', () => {
  const v1 = structuredClone(version('one', proposalReferences(config)));
  const [source] = comparisonSources(
    [v1],
    0,
    { floorPlan: new File(['new'], 'plan.png'), realScenes: [] },
    null,
  );
  assert.equal(source.label, '原始平面圖');
  assert.equal(source.image.size, plan.size);
});

test('photos, the floor plan and original 3D camera are individually selectable', () => {
  const input = {
    ...config,
    realScenes: [new File(['a'], 'a'), new File(['b'], 'b')],
    reference3DSnapshot: new Blob(['capture']),
  };
  const options = comparisonSources([version('one', proposalReferences(input))], 0, input, null);
  assert.deepEqual(
    options.map((s) => s.kind),
    ['photo', 'photo', 'plan', 'snapshot'],
  );
  assert.deepEqual(
    options.map((v) => v.image),
    [...input.realScenes, plan, input.reference3DSnapshot],
  );
});

test('edits use their actual parent, while an explicit side-by-side choice has priority', () => {
  const versions = [
    version('one'),
    version('two'),
    { ...version('three', { ...proposalReferences(config), parentId: 'one' }), source: 'magic_edit' },
  ];
  const images = (selected) => comparisonSources(versions, 2, config, selected).map((s) => s.image);
  assert.deepEqual(images(null), ['blob:one', plan, 'blob:two']);
  assert.deepEqual(images(1), ['blob:two', 'blob:one', plan]);
  assert.deepEqual(images(0), images(null));
  assert.deepEqual(images(2), images(null));
});

test('legacy proposals distinguish current uploads and never compare a version to itself', () => {
  const v = version('old');
  assert.equal(comparisonSources([v], 0, config, null)[0].label, '目前平面圖');
  const empty = { floorPlan: null, realScenes: [] };
  assert.deepEqual(comparisonSources([v], 0, empty, null), []);
  assert.deepEqual(comparisonSources([], -1, empty, null), []);
  assert.equal(comparisonSources([v, version('new')], 0, empty, null)[0].image, 'blob:new');
});
