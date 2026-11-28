import test from 'node:test';
import assert from 'node:assert/strict';
import history from '../data/rank-history.json' with {type:'json'};
import models from '../data/public-models.json' with {type:'json'};
import {publicNotices} from '../lib/public-data.mjs';
import {regressionHistory,trainFinalRateModel} from '../lib/final-rate-regression.mjs';
import {automaticPrediction} from '../lib/automatic-prediction.mjs';
const target=publicNotices.filter(n=>n.result).sort((a,b)=>b.predictionAt.localeCompare(a.predictionAt))[0];

test('automatic inference returns one continuous final-rate prediction and ignores legacy classifiers',()=>{
 const result=automaticPrediction(models,publicNotices,target,target.predictionAt,{rankHistory:history});
 assert.equal(result.predictionType,'regression');assert.equal(result.recommendationMethod,'direct-regression');assert.equal(result.candidates.length,1);
 assert.equal(result.condition.assumedPriceRank,null);assert.equal(result.candidates[0].score,null);assert.deepEqual(result.candidates[0].combination,[]);
 assert.equal(result.candidates[0].rate,result.predictedFinalRate.toFixed(5));assert.equal(result.trainingCount,60);
 const bad=models.map(m=>({...m,model:{type:'corrupt'}}));
 assert.deepEqual(automaticPrediction(bad,publicNotices,target,target.predictionAt,{rankHistory:history}),result);
});
test('target and future labels cannot affect prediction or training',()=>{
 const baseline=automaticPrediction([],publicNotices,target,target.predictionAt,{rankHistory:history});
 const changed=structuredClone(publicNotices);for(const n of changed.filter(n=>n.predictionAt>=target.predictionAt))if(n.result){n.result.expectedPriceWon=1;n.result.prices.forEach(p=>p.amountWon=1);}
 const futureHistory=history.map(r=>baseline.automaticDecision.historyIds.includes(r.id)?r:{...r,expectedPriceWon:1,prices:r.prices.map(p=>[1,...p.slice(1)])});
 const actual=automaticPrediction([],changed,changed.find(n=>n.id===target.id),target.predictionAt,{rankHistory:futureHistory});
 assert.deepEqual(actual,baseline);
 assert(!baseline.automaticDecision.historyIds.includes(target.id));
 for(const r of baseline.historySnapshot)assert(r.availableAt<Date.parse(target.predictionAt));
});
test('no past data produces a visible error rather than a classifier or mean fallback',()=>{
 assert.throws(()=>automaticPrediction(models,[],target,target.predictionAt),e=>e.code==='INSUFFICIENT_REGRESSION_HISTORY');
});

test('an eligible saved regression model is used and corrupt weights cannot fall back silently',()=>{
 const rows=regressionHistory(history,publicNotices),model=trainFinalRateModel(rows,{trainingCount:30,now:'2026-09-01T00:00:00Z'});
 const output=automaticPrediction([model],publicNotices,target,target.predictionAt,{rankHistory:history});
 assert.equal(output.modelVersion,model.version);assert.equal(output.trainingCount,30);assert.equal(output.automaticDecision.fittedForNotice,false);
 model.model.coefficients[0]=null;
 assert.throws(()=>automaticPrediction([model],publicNotices,target,target.predictionAt,{rankHistory:history}),e=>e.code==='MODEL_CORRUPT');
});

test('obsolete log-base models are not applied to raw-KRW features',()=>{
 const rows=regressionHistory(history,publicNotices),model=trainFinalRateModel(rows,{trainingCount:30,now:'2026-09-01T00:00:00Z'});
 model.schemaVersion='final-rate-ridge/1';model.trainingConfig.baseAmountTransform='log10';
 const output=automaticPrediction([model],publicNotices,target,target.predictionAt,{rankHistory:history});
 assert.equal(output.automaticDecision.fittedForNotice,true);assert.equal(output.trainingConfig.baseAmountTransform,'raw-won');
});
