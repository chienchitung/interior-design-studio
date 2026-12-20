import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { roomProbabilities } from '../../services/planLearning.ts';
import { roomLabels } from '../../services/roomWeights.ts';

assert.ok(process.argv.length > 2, 'Pass a rooms-test.json or rooms-val.json reference file');
for (const path of process.argv.slice(2)) {
  const { features, scores, labels } = JSON.parse(readFileSync(path, 'utf8'));
  let correct = 0,
    accepted = 0,
    acceptedCorrect = 0;
  assert.ok(features.length && features.length === scores.length && labels.length === scores.length);
  for (const [i, row] of features.entries()) {
    const probabilities = roomProbabilities(row);
    assert.equal(probabilities.length, scores[i].length);
    for (const [j, p] of probabilities.entries()) {
      assert.ok(Math.abs(p - scores[i][j]) < 1e-9, 'Python / TypeScript mismatch at room ' + i);
    }
    const p = Math.max(...probabilities);
    const hit = Number(roomLabels[probabilities.indexOf(p)] === labels[i]);
    correct += hit;
    if (p >= 0.6) {
      accepted++;
      acceptedCorrect += hit;
    }
  }
  console.log(path, { rooms: labels.length, correct, accepted, acceptedCorrect });
}
