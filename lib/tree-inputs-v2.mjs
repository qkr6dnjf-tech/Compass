import {need} from './domain.mjs';
export const INPUT_SCHEMA='final-rate-inputs-v2';
export const CATEGORICAL_V2=['region','ordering_agency','demand_agency','industry'];
export const RAW_NUMERIC_V2=['base_won','opening_month_sin','opening_month_cos','opening_weekday','opening_year'];
export const ROLLING_V2=['rate_mean_30','rate_std_30','rate_mean_100','rate_std_100','region_mean_30','region_std_30','agency_mean_30','agency_std_30','region_history_count','agency_history_count'];
export const EXPANDING_V2=['rate_mean_all','rate_std_all','region_mean_all','region_std_all','agency_mean_all','agency_std_all','region_history_count','agency_history_count'];
const clean=v=>v==null?null:String(v).trim().replace(/\s+/g,' ')||null;
function timestamp(value){if(!value)return NaN;const text=String(value).replaceAll('/','-').replace(' ','T');return Date.parse(/(?:Z|[+-]\d\d:\d\d)$/.test(text)?text:text+'+09:00');}
function pair(values,required){if(values.length<required)return [null,null];const mean=values.reduce((s,v)=>s+v,0)/values.length;return [mean,values.length>=2?Math.sqrt(values.reduce((s,v)=>s+(v-mean)**2,0)/(values.length-1)):null];}

export function inputsV2Features(target,rows,variant){
 const cutoff=timestamp(target.reference_at);need(Number.isFinite(cutoff),'INVALID_REFERENCE_TIME','예측 기준시각을 확인하세요.');
 const past=rows.filter(r=>r.id!==target.id&&timestamp(r.available_at)<cutoff&&timestamp(r.actual_opening_at)<cutoff)
  .sort((a,b)=>a.actual_opening_at.localeCompare(b.actual_opening_at)||a.id.localeCompare(b.id));
 const region=clean(target.region),agency=clean(target.ordering_agency),demand=clean(target.demand_agency);
 const out={region,ordering_agency:agency,demand_agency:demand&&demand!==agency?demand:null,industry:clean(target.industry),base_won:Number(target.base_won)};
 need(['전북','전주','군산','익산'].includes(region),'INVALID_REGION','지역은 전북·전주·군산·익산 중 선택하세요.');
 need(Number.isSafeInteger(out.base_won)&&out.base_won>0,'INVALID_BASE','기초금액은 양의 원 단위 정수로 입력하세요.');
 const scheduled=timestamp(target.scheduled_opening_at);
 if(Number.isFinite(scheduled)){
  const d=new Date(scheduled+9*3600000),angle=2*Math.PI*d.getUTCMonth()/12;
  Object.assign(out,{opening_month_sin:Math.sin(angle),opening_month_cos:Math.cos(angle),opening_weekday:(d.getUTCDay()+6)%7,opening_year:d.getUTCFullYear()});
 }else Object.assign(out,{opening_month_sin:null,opening_month_cos:null,opening_weekday:null,opening_year:null});
 const regional=past.filter(r=>r.region===region),agencyRows=agency?past.filter(r=>r.ordering_agency===agency):[];
 const values=block=>block.map(r=>r.actual_final_rate);
 if(variant==='rolling'){
  for(const size of [30,100]){const [mean,std]=pair(values(past.slice(-size)),size);out[`rate_mean_${size}`]=mean;out[`rate_std_${size}`]=std;}
  [out.region_mean_30,out.region_std_30]=pair(values(regional.slice(-30)),30);
  [out.agency_mean_30,out.agency_std_30]=pair(values(agencyRows.slice(-30)),30);
 }else{
  need(variant==='expanding','INVALID_FEATURE_VARIANT','과거 통계 구성을 확인하세요.');
  for(const [prefix,block] of [['rate',past],['region',regional],['agency',agencyRows]]){
   const [mean,std]=pair(values(block),1);out[`${prefix}_mean_all`]=mean;out[`${prefix}_std_all`]=std;
  }
 }
 out.region_history_count=regional.length;out.agency_history_count=agency?agencyRows.length:null;
 return {schema:INPUT_SCHEMA,variant,values:out,historyIds:past.map(r=>r.id),historyCount:past.length};
}

export function encodeTreeInputs(artifact,features){
 need(artifact.schema==='portable-tree-inputs-v2/1'&&artifact.categorical.length===artifact.categories.length,'INVALID_TREE_MODEL','트리 모델의 입력 버전을 확인하세요.');
 const numeric=artifact.numeric.map(key=>features[key]==null?NaN:Number(features[key]));
 for(let i=0;i<artifact.categorical.length;i++){
  const value=features[artifact.categorical[i]]??'__MISSING_OR_OMITTED__';
  numeric.push(...artifact.categories[i].map(category=>Number(category===value)));
 }
 return numeric;
}
function leafValue(tree,x,kind){
 let index=0,steps=0;
 while(true){
  const node=tree[index];need(node&&++steps<=tree.length,'INVALID_TREE_MODEL','트리 구조를 확인하세요.');
  if(node[0]===-1)return node[1];
  let value=x[node[0]],left;
  if(kind==='LightGBM'){
   const missing=node[5];if(Number.isNaN(value)&&missing!=='NaN')value=0;
   left=(missing==='NaN'&&Number.isNaN(value))||(missing==='Zero'&&value===0)?node[4]:value<=node[1];
  }else left=Number.isNaN(value)?node[4]:kind==='XGBoost'?value<Math.fround(Number(node[1])):value<=node[1];
  index=left?node[2]:node[3];
 }
}
export function predictTreeV2(artifact,features){
 const encoded=encodeTreeInputs(artifact,features),x=artifact.inputPrecision==='float32'?encoded.map(Math.fround):encoded;
 let result;
 if(artifact.kind==='CatBoost'){
  let sum=0;
  for(const tree of artifact.trees){let index=0;for(let i=0;i<tree.splits.length;i++){const [feature,border]=tree.splits[i];if(x[feature]>Math.fround(Number(border)))index+=2**i;}sum+=tree.leaves[index];}
  result=artifact.bias+artifact.scale*sum;
 }else if(artifact.kind==='XGBoost'){
  result=Math.fround(artifact.bias);for(const tree of artifact.trees)result=Math.fround(result+Math.fround(leafValue(tree,x,artifact.kind)));
 }else{
  need(['RandomForest','LightGBM'].includes(artifact.kind),'INVALID_TREE_MODEL','지원하는 트리 회귀 모델이 아닙니다.');
  result=artifact.trees.reduce((sum,tree)=>sum+leafValue(tree,x,artifact.kind),0);
  if(artifact.kind==='RandomForest')result/=artifact.trees.length;
 }
 need(Number.isFinite(result),'TREE_PREDICTION_FAILED','사정률 예측에 실패했습니다.');return result;
}
