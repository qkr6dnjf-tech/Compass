import test from 'node:test';
import assert from 'node:assert/strict';
import fixture from './data/tree-inputs-v2-fixture.json' with {type:'json'};
import {inputsV2Features,predictTreeV2,encodeTreeInputs} from '../lib/tree-inputs-v2.mjs';

for(const model of fixture.models)test(`${model.artifact.kind} portable predictions match the native library, including missing and unseen values`,()=>{
 for(let i=0;i<fixture.features.length;i++){
  const actual=predictTreeV2(model.artifact,fixture.features[i]),expected=model.expected[i];
  assert(Math.abs(actual-expected)<1e-7,`${i}: ${actual} versus ${expected}`);
 }
});
const history=Array.from({length:40},(_,i)=>({id:'past'+i,region:'전주',ordering_agency:'기관A',actual_final_rate:99+i*.01,
 actual_opening_at:new Date(Date.UTC(2025,0,1+i)).toISOString(),available_at:new Date(Date.UTC(2025,0,8+i)).toISOString()}));
const target={id:'target',region:'전주',base_won:123456789,ordering_agency:'기관B',demand_agency:'기관B',industry:'조경식재',scheduled_opening_at:'2026-01-05T10:00:00+09:00',reference_at:'2026-01-01T00:00:00+09:00'};

test('raw won/counts have no log/scaler; only month is cyclic and weekday/year are numerical',()=>{
 const x=inputsV2Features(target,history,'rolling').values;
 assert.equal(x.base_won,123456789);assert.equal(x.region_history_count,40);assert.equal(x.agency_history_count,0);
 assert.equal(x.opening_month_sin,0);assert.equal(x.opening_month_cos,1);assert.equal(x.opening_weekday,0);assert.equal(x.opening_year,2026);assert.equal(x.demand_agency,null);
});
test('keep raw inputs and notice when 30/100 historical cases are missing; do not substitute means',()=>{
 const x=inputsV2Features(target,history.slice(0,20),'rolling').values;
 assert.equal(x.base_won,target.base_won);for(const key of ['rate_mean_30','rate_std_30','rate_mean_100','rate_std_100','region_mean_30','agency_mean_30'])assert.equal(x[key],null,key);
 assert.equal(x.region_history_count,20);assert.equal(x.agency_history_count,0);
});
test('expanding statistics use all available past data; singleton sample standard deviation is missing',()=>{
 const x=inputsV2Features({...target,ordering_agency:'기관A'},history.slice(0,1),'expanding').values;
 assert.equal(x.rate_mean_all,99);assert.equal(x.rate_std_all,null);assert.equal(x.agency_history_count,1);
 const unknown=inputsV2Features({...target,ordering_agency:null},history,'expanding').values;assert.equal(unknown.agency_mean_all,null);assert.equal(unknown.agency_history_count,null);
});
test('target/future results never enter inputs; actual opening cannot substitute for scheduled calendar',()=>{
 const baseline=inputsV2Features(target,history,'expanding');
 const extra=[...history,{...history[0],id:target.id,actual_final_rate:103},{...history[0],id:'future',actual_final_rate:1,available_at:'2026-02-01T00:00:00Z'}];
 assert.deepEqual(inputsV2Features(target,extra,'expanding'),baseline);
 const unknown=inputsV2Features({...target,scheduled_opening_at:null,actual_opening_at:'2026-01-05T10:00:00+09:00'},history,'expanding').values;
 assert.equal(unknown.opening_month_sin,null);assert.equal(unknown.opening_weekday,null);assert.equal(unknown.opening_year,null);
});
