import test from 'node:test';
import assert from 'node:assert/strict';
import history from '../data/rank-history.json' with {type:'json'};
import reference from './data/final-rate-reference.json' with {type:'json'};
import {regressionHistory,regressionFeatures,historyBeforeTarget,fitRidge,predictRidge,finalRateTrainingPlan,trainFinalRateModel,validateRegressionModel} from '../lib/final-rate-regression.mjs';
import {finalRateResult,makeSimulation,summarize} from '../lib/records.mjs';
const rows=regressionHistory(history),now='2026-11-28T00:00:00Z';
const features=r=>regressionFeatures(r,historyBeforeTarget(rows,new Date(r.referenceAt).toISOString(),r.id),new Date(r.referenceAt).toISOString());

test('all 2211 official labels are retained, including the fractional unit-price result',()=>{
 assert.equal(rows.length,2211);
 const r=rows.find(r=>r.id==='20220517002:000:0:000');assert.equal(r.base,1969);assert.equal(r.expectedPriceWon,1953.9);
 assert.equal(r.finalRate,1953.9/1969*100);
});
test('172 feature values and Ridge predictions agree with the independent sklearn reference',()=>{
 const training=reference.train_ids.map(id=>rows.find(r=>r.id===id)),model=fitRidge(training.map(features),training.map(r=>r.finalRate));
 for(const c of reference.cases){const x=features(rows.find(r=>r.id===c.id));assert.equal(x.length,172);
  x.forEach((v,j)=>assert(Math.abs(v-c.features[j])<1e-9,`${c.id}, feature ${j}`));
  assert(Math.abs(predictRidge(model,x)-c.predicted)<1e-8,`${c.id}: sklearn prediction mismatch`);
 }
});
test('30, 60 and 200 training cases share the same disjoint 20-case validation block',()=>{
 const plans=[30,60,200].map(trainingCount=>finalRateTrainingPlan(rows,{trainingCount,now}));
 for(const p of plans){assert(p.ready);assert.equal(p.trainingCount,p.requestedTrainingCount);assert.equal(p.testIds.length,20);assert.deepEqual(p.testIds,plans[0].testIds);
  assert(p.trainingIds.every(id=>!p.testIds.includes(id)));const start=Math.min(...p.testIds.map(id=>rows.find(r=>r.id===id).referenceAt));
  assert(p.trainingIds.every(id=>rows.find(r=>r.id===id).availableAt<start));
 }
});
test('saved regression weights survive JSON round-trip and report final-rate errors',()=>{
 const artifact=trainFinalRateModel(rows,{trainingCount:30,now}),copy=JSON.parse(JSON.stringify(artifact));validateRegressionModel(copy);
 assert.equal(copy.predictionType,'regression');assert.equal(copy.report.trainCount,30);
 assert(copy.report.comparisons.every(r=>Number.isFinite(r.MAE_pp)&&Number.isFinite(r.RMSE_pp)&&r.count===20));
 const r=rows.at(-1);assert.equal(predictRidge(copy.model,features(r)),predictRidge(artifact.model,features(r)));
 copy.model.coefficients[0]=null;assert.throws(()=>validateRegressionModel(copy),e=>e.code==='MODEL_CORRUPT');
});
test('regression records score the predicted rate, independently of bid conversion and competitor data',()=>{
 const n={id:'notice',price:{baseWon:100000000},result:{expectedPriceWon:100100000,participants:[],participantsComplete:false}};
 const r={predictedFinalRate:99.9,selectedRate:'99.90000',amountWon:null,notice:{id:'notice'},mode:'practice',savedAt:now,id:'saved',candidates:[]};
 const scored=finalRateResult(r,n);assert(Math.abs(scored.errorPP+.2)<1e-10);
 const summary=summarize([r],[n],{mode:'practice'});assert.equal(summary.finalRateCount,1);assert(Math.abs(summary.finalRateMAE-.2)<1e-10);assert(Math.abs(summary.finalRateRMSE-.2)<1e-10);
});
test('rate-only predictions can be saved before money conditions are reviewed',()=>{
 const p={userId:'u',id:'p',mode:'practice',createdAt:now,predictionType:'regression',predictedFinalRate:99.9,notice:{id:'n',deadlineAt:'2026-01-01T00:00:00Z',price:{}},condition:{assumedPriceRank:null},candidates:[{id:'regression-result',rate:'99.90000',amountWon:null}]};
 const r=makeSimulation({prediction:p,candidateId:'regression-result',now,userId:'u'});assert.equal(r.amountWon,null);assert.equal(r.predictedFinalRate,99.9);assert.equal(r.assumedRank,null);
});
test('insufficient data never silently reduces the requested training count',()=>{
 const p=finalRateTrainingPlan(rows.slice(0,100),{trainingCount:200,now});assert(!p.ready);
 assert.throws(()=>trainFinalRateModel(rows.slice(0,100),{trainingCount:200,now}),e=>e.code==='INSUFFICIENT_TRAINING_DATA');
});

test('the base input preserves raw won values with no log or rounding',()=>{
 const r=rows.at(-1),past=historyBeforeTarget(rows,new Date(r.referenceAt).toISOString(),r.id),at=new Date(r.referenceAt).toISOString();
 assert.equal(regressionFeatures(r,past,at)[0],r.base);assert.equal(regressionFeatures({...r,base:r.base+1},past,at)[0]-regressionFeatures(r,past,at)[0],1);
});
