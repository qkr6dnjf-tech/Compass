import fs from 'node:fs';
import assert from 'node:assert/strict';
import model from '../../data/tree-model-inputs-v2.json' with {type:'json'};
import rows from '../../data/final-rate-inputs-v2.json' with {type:'json'};
import {inputsV2Features,predictTreeV2} from '../../lib/tree-inputs-v2.mjs';
const reference=JSON.parse(fs.readFileSync(new URL('../../analysis/inputs-v2/native-latest-predictions.json',import.meta.url),'utf8'));
let featureGap=0,predictionGap=0;
for(let i=0;i<rows.length;i++){
 const actual=inputsV2Features(rows[i],rows,model.variant).values,expected=reference.features[i];
 for(const [key,value] of Object.entries(expected)){
  if(value==null||typeof value==='string')assert.equal(actual[key],value,`${rows[i].id} ${key}`);
  else {const gap=Math.abs(actual[key]-value);featureGap=Math.max(featureGap,gap);assert(gap<1e-9,`${rows[i].id} ${key}: ${actual[key]} vs ${value}`);}
 }
 const p=predictTreeV2(model,actual),gap=Math.abs(p-reference.predictions[i]);predictionGap=Math.max(predictionGap,gap);
 assert(gap<1e-7,`${rows[i].id} prediction: ${p} vs ${reference.predictions[i]}`);
}
const result={count:rows.length,model:model.kind,variant:model.variant,maxFeatureGap:featureGap,maxPredictionGap:predictionGap,matchedNativeModel:true};
fs.writeFileSync(new URL('../../analysis/inputs-v2/portable-audit.json',import.meta.url),JSON.stringify(result,null,2));console.log(JSON.stringify(result));
