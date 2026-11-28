import test from 'node:test';
import assert from 'node:assert/strict';
import models from '../data/public-tree-models.json' with {type:'json'};
import {publicNotices} from '../lib/public-data.mjs';
import {automaticPrediction} from '../lib/automatic-prediction.mjs';

test('automatic and explicitly selected tree models use eligible versions', () => {
  const target = publicNotices.filter(n => n.result).sort((a,b) => b.predictionAt.localeCompare(a.predictionAt))[0];
  const run = (version, asOf=target.predictionAt) =>
    automaticPrediction(models,publicNotices,target,asOf,{modelVersion:version});
  assert.equal(run('').modelVersion,models.find(m => m.model.type === m.trainingConfig.comparisonWinner).version);
  for (const m of models) {
    const result = run(m.version);
    assert.equal(result.modelVersion,m.version);
    assert(Number.isFinite(result.candidates[0].score));
    assert.throws(() => run(m.version,m.selectionCutoff),{code:'MODEL_NOT_AVAILABLE'});
  }
});
