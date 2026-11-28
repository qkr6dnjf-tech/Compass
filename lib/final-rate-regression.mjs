import officialLabels from '../data/final-rate-labels.json' with {type:'json'};
import {need,amountForRate,binFor} from './domain.mjs';
import {availableNotices,availabilityInfo,RESEARCH_POLICY} from './availability.mjs';

export const REGRESSION_VERSION='final-rate-ridge/2-raw-won';
export const DEFAULT_TRAINING_COUNT=60;
export const RIDGE_ALPHA=1000;
export const VALIDATION_COUNT=20;
const DAY=86400000;
const average=a=>a.reduce((s,x)=>s+x,0)/a.length;
const regionOf=s=>['전주','군산','익산'].find(r=>s.includes(r))||'전북';
const openedTime=s=>Date.parse(s.includes('T')?s:s.replace(' ','T')+'+09:00');
const quantile=(sorted,q)=>{const p=(sorted.length-1)*q,i=Math.floor(p);return sorted[i]+(sorted[Math.min(i+1,sorted.length-1)]-sorted[i])*(p-i);};
function stats(values){const sorted=values.slice().sort((a,b)=>a-b),mean=average(values);return [mean,quantile(sorted,.5),Math.sqrt(average(values.map(x=>(x-mean)**2))),quantile(sorted,.1),quantile(sorted,.9)];}

// Official expected prices are the regression labels; do not substitute the
// average of the four preliminary prices for a missing official result.
export function regressionHistory(rankHistory,notices=[],policy=RESEARCH_POLICY){
 const info=availabilityInfo(policy),byId=new Map();
 for(const r of rankHistory){
  const expected=r.expectedPriceWon??officialLabels[r.id],opened=openedTime(r.opened);
  if(!info.researchOnly)continue;
  need(Number.isFinite(expected)&&expected>0,'MISSING_FINAL_LABEL','공식 예정가격이 없는 과거 자료입니다.');
  byId.set(r.id,{id:r.id,title:r.title,region:regionOf(r.region),base:r.base,prices:r.prices,
   openedAt:opened,referenceAt:opened,availableAt:opened+7*DAY,expectedPriceWon:expected});
 }
 for(const n of availableNotices(notices,policy)){
  if(!n.result)continue;
  byId.delete(n.id);
  if(Number(n.price?.minimumRatePercent)!==97||Number(n.price?.maximumRatePercent)!==103)continue;
  const prices=n.result.prices.map(p=>[p.amountWon,p.drawNo,Number(p.selected),p.drawCount??null]).sort((a,b)=>b[0]-a[0]||a[1]-b[1]);
  byId.set(n.id,{id:n.id,title:n.title,region:regionOf(n.region),base:n.price.baseWon,prices,
   openedAt:Date.parse(n.result.actualOpenedAt||n.openingAt),referenceAt:Date.parse(n.predictionAt),
   availableAt:Date.parse(n.result.publishedAt),expectedPriceWon:n.result.expectedPriceWon});
 }
 const rows=[...byId.values()].sort((a,b)=>a.openedAt-b.openedAt||a.id.localeCompare(b.id));
 for(const r of rows){
  r.finalRate=r.expectedPriceWon/r.base*100;
  need(r.base>0&&Number.isFinite(r.referenceAt)&&r.availableAt>=r.openedAt&&r.prices.length===15&&new Set(r.prices.map(p=>p[1])).size===15&&r.prices.filter(p=>p[2]===1).length===4&&
   Number.isFinite(r.finalRate)&&r.finalRate>=97&&r.finalRate<=103&&r.prices.every(p=>p[0]*100/r.base>=97&&p[0]*100/r.base<=103),
   'INVALID_REGRESSION_HISTORY','과거 자료의 예정가격·예비가격을 확인할 수 없습니다.');
 }
 return rows;
}
export function historyBeforeTarget(rows,asOf,id){const at=Date.parse(asOf);need(Number.isFinite(at),'INVALID_DATE','예측 기준시각을 확인하세요.');return rows.filter(r=>r.id!==id&&r.availableAt<at&&r.openedAt<at);}

// 172 inputs; base is raw KRW (the earlier benchmark used log10(base)). Statistics of
// already available results only: no target result, draw number or candidate.
export function regressionFeatures(notice,past,asOf){
 need(past.length>=60,'INSUFFICIENT_REGRESSION_HISTORY','과거 통계를 만들 개찰자료가 60건 이상 필요합니다.');
 const base=notice.price?.baseWon??notice.base,title=notice.title,region=regionOf(notice.region),date=new Date(Date.parse(asOf)+9*3600000),month=date.getUTCMonth()+1;
 need(Number.isFinite(base)&&base>0,'MISSING_BASE','기초금액이 필요합니다.');
 const x=[base,date.getUTCFullYear(),Math.sin(2*Math.PI*month/12),Math.cos(2*Math.PI*month/12),...['전주','군산','익산'].map(r=>Number(r===region))];
 x.push(...[['식재','식물','수목'],['유지','관리','정비'],['숲','산림','가로수'],['공원','녹지'],['학교','초등','중학','고등']].map(words=>Number(words.some(w=>title.includes(w)))),Math.log1p(past.length));
 for(const count of [30,60,200]){
  const block=past.slice(-count),columns=Array.from({length:15},(_,j)=>block.map(r=>r.prices[j][0]*100/r.base)),s=columns.map(stats);
  for(const j of [0,1,2])x.push(...s.map(v=>v[j]));
 }
 for(const count of [30,60,200,null])x.push(...stats((count?past.slice(-count):past).map(r=>r.finalRate)));
 const regional=past.filter(r=>r.region===region),s=stats((regional.length?regional:past).map(r=>r.finalRate));
 x.push(s[0],s[1],s[2],Math.log1p(regional.length));
 need(x.length===172&&x.every(Number.isFinite),'INVALID_REGRESSION_FEATURES','회귀 입력을 계산하지 못했습니다.');return x;
}
function samplesBefore(rows,now){
 const at=Date.parse(now),known=rows.filter(r=>r.availableAt<at&&r.openedAt<at),times=known.map(r=>r.availableAt).sort((a,b)=>a-b);
 return known.filter(r=>{let lo=0,hi=times.length;while(lo<hi){const mid=(lo+hi)>>>1;if(times[mid]<r.referenceAt)lo=mid+1;else hi=mid;}return lo>=60;});
}
function checkCount(count){need(Number.isInteger(count)&&count>=20&&count<=2000,'INVALID_TRAINING_COUNT','학습 공고 수는 20~2,000건 사이로 입력하세요.');}
export function finalRateTrainingPlan(rows,{trainingCount=DEFAULT_TRAINING_COUNT,now=new Date().toISOString(),availabilityPolicy=RESEARCH_POLICY}={}){
 checkCount(trainingCount);const samples=samplesBefore(rows,now),validation=samples.slice(-VALIDATION_COUNT),boundary=validation.length?Math.min(...validation.map(r=>r.referenceAt)):0;
 const pool=samples.filter(r=>r.availableAt<boundary),training=pool.slice(-trainingCount),ready=validation.length===VALIDATION_COUNT&&training.length===trainingCount;
 return {objective:'final-assessment-rate',predictionType:'regression',algorithm:'Ridge',alpha:RIDGE_ALPHA,requestedTrainingCount:trainingCount,
  totalResultCount:rows.length,eligibleCount:samples.length,trainingAvailable:pool.length,trainingCount:training.length,testCount:validation.length,
  ready,reason:ready?`학습 ${trainingCount}건 · 검증 ${VALIDATION_COUNT}건`:`학습 ${trainingCount}건과 검증 ${VALIDATION_COUNT}건이 필요합니다. 현재 학습 가능 ${pool.length}건입니다.`,
  availability:availabilityInfo(availabilityPolicy),period:{trainFrom:training[0]?new Date(training[0].openedAt).toISOString():null,trainEnd:training.length?new Date(Math.max(...training.map(r=>r.availableAt))).toISOString():null,testFrom:validation[0]?new Date(validation[0].openedAt).toISOString():null,testTo:validation.length?new Date(validation.at(-1).openedAt).toISOString():null},excluded:[],trainingIds:training.map(r=>r.id),testIds:validation.map(r=>r.id)};
}
// Train-only standardization, then a Cholesky solve of (X'X + alpha I)b = X'y.
export function fitRidge(x,y,alpha=RIDGE_ALPHA){
 need(x.length===y.length&&x.length>1&&alpha>0,'INVALID_REGRESSION_TRAINING','회귀 학습자료가 올바르지 않습니다.');
 const n=x.length,d=x[0].length,means=Array(d).fill(0),scales=Array(d).fill(0),intercept=average(y);
 for(const row of x)for(let j=0;j<d;j++)means[j]+=row[j]/n;
 for(const row of x)for(let j=0;j<d;j++)scales[j]+=(row[j]-means[j])**2/n;
 for(let j=0;j<d;j++)scales[j]=Math.sqrt(scales[j])<=1e-12*Math.max(1,Math.abs(means[j]))?1:Math.sqrt(scales[j]);
 const a=Array.from({length:d},()=>new Float64Array(d)),b=new Float64Array(d);
 for(let i=0;i<n;i++){
  const z=x[i].map((v,j)=>(v-means[j])/scales[j]),target=y[i]-intercept;
  for(let j=0;j<d;j++){b[j]+=z[j]*target;for(let k=0;k<=j;k++)a[j][k]+=z[j]*z[k];}
 }
 for(let j=0;j<d;j++)a[j][j]+=alpha;
 for(let j=0;j<d;j++)for(let k=0;k<=j;k++){let sum=a[j][k];for(let p=0;p<k;p++)sum-=a[j][p]*a[k][p];a[j][k]=j===k?Math.sqrt(sum):sum/a[k][k];}
 const v=new Float64Array(d),coefficients=Array(d).fill(0);
 for(let j=0;j<d;j++){let sum=b[j];for(let k=0;k<j;k++)sum-=a[j][k]*v[k];v[j]=sum/a[j][j];}
 for(let j=d-1;j>=0;j--){let sum=v[j];for(let k=j+1;k<d;k++)sum-=a[k][j]*coefficients[k];coefficients[j]=sum/a[j][j];}
 need([...means,...scales,...coefficients,intercept].every(Number.isFinite),'REGRESSION_FIT_FAILED','회귀 모델 학습에 실패했습니다.');
 return {type:'ridge-regression',alpha,means,scales,coefficients,intercept};
}
export function validateRegressionModel(artifact){
 const m=artifact?.model;
 need(artifact?.schemaVersion===REGRESSION_VERSION&&artifact.predictionType==='regression'&&m?.type==='ridge-regression'&&m.alpha>0&&
  [m.means,m.scales,m.coefficients].every(a=>Array.isArray(a)&&a.length===172&&a.every(Number.isFinite))&&m.scales.every(x=>x>0)&&Number.isFinite(m.intercept)&&
  Number.isFinite(Date.parse(artifact.trainingCutoff))&&Array.isArray(artifact.report?.trainingNoticeIds),'MODEL_CORRUPT','최종 사정률 회귀 모델 파일을 확인하세요.');return artifact;
}
export function predictRidge(model,x){need(x.length===model.coefficients.length,'INVALID_REGRESSION_FEATURES','입력 개수가 모델과 다릅니다.');const value=model.intercept+x.reduce((s,v,j)=>s+(v-model.means[j])/model.scales[j]*model.coefficients[j],0);need(Number.isFinite(value),'REGRESSION_PREDICTION_FAILED','최종 사정률을 계산하지 못했습니다.');return Math.max(97,Math.min(103,value));}
function metrics(actual,pred){const errors=pred.map((v,i)=>v-actual[i]);return {count:actual.length,MAE_pp:average(errors.map(Math.abs)),RMSE_pp:Math.sqrt(average(errors.map(e=>e*e))),bias_pp:average(errors)};}
function fitArtifact(rows,training,{version,now,availabilityPolicy,validation=[]}){
 const x=training.map(r=>regressionFeatures(r,historyBeforeTarget(rows,new Date(r.referenceAt).toISOString(),r.id),new Date(r.referenceAt).toISOString()));
 const model=fitRidge(x,training.map(r=>r.finalRate)),availability=availabilityInfo(availabilityPolicy),cutoff=new Date(Math.max(...training.map(r=>r.availableAt))).toISOString();
 const artifact={schemaVersion:REGRESSION_VERSION,objective:'final-assessment-rate',predictionType:'regression',version,createdAt:now,trainingCutoff:cutoff,
  selectionCutoff:validation.length?new Date(Math.max(...validation.map(r=>r.availableAt))).toISOString():cutoff,researchOnly:availability.researchOnly,availability,model,
  trainingConfig:{trainingCount:training.length,baseAmountTransform:'raw-won',algorithm:'Ridge',alpha:RIDGE_ALPHA,featureCount:172,availabilityPolicy},
  report:{objective:'예정가격 / 기초금액 × 100',trainCount:training.length,testCount:validation.length,selectedAlgorithm:'ridge-regression',trainingNoticeIds:training.map(r=>r.id),testNoticeIds:validation.map(r=>r.id),validationIds:validation.map(r=>r.id),comparisons:[],period:{trainFrom:new Date(training[0].openedAt).toISOString(),trainEnd:cutoff,testFrom:validation[0]?new Date(validation[0].openedAt).toISOString():null,testTo:validation.length?new Date(validation.at(-1).openedAt).toISOString():null}}};
 if(validation.length){
  const actual=validation.map(r=>r.finalRate),pred=validation.map(r=>predictRidge(model,regressionFeatures(r,historyBeforeTarget(rows,new Date(r.referenceAt).toISOString(),r.id),new Date(r.referenceAt).toISOString())));
  artifact.report.comparisons=[{name:'Ridge 회귀',...metrics(actual,pred)},{name:'학습 공고 평균',...metrics(actual,actual.map(()=>model.intercept))}];
 }
 return validateRegressionModel(artifact);
}
export function trainFinalRateModel(rows,options={}){
 const now=options.now||new Date().toISOString(),availabilityPolicy=options.availabilityPolicy||RESEARCH_POLICY,plan=finalRateTrainingPlan(rows,{...options,now,availabilityPolicy});
 need(plan.ready,'INSUFFICIENT_TRAINING_DATA',plan.reason);
 const ids=new Set(plan.trainingIds),tests=new Set(plan.testIds);
 return fitArtifact(rows,rows.filter(r=>ids.has(r.id)),{now,availabilityPolicy,version:options.version||`ridge-${now.replace(/\D/g,'')}`,validation:rows.filter(r=>tests.has(r.id))});
}
export function directRegressionPrediction(models,rows,notice,asOf){
 need(Number(notice.price?.minimumRatePercent)===97&&Number(notice.price?.maximumRatePercent)===103,'AUTO_RANGE_UNSUPPORTED','최종 사정률 회귀는 예가 범위 ±3% 공고를 지원합니다.');
 const past=historyBeforeTarget(rows,asOf,notice.id),eligible=samplesBefore(past,asOf);
 let artifact=models.filter(m=>m.schemaVersion===REGRESSION_VERSION&&m.predictionType==='regression'&&m.trainingCutoff<asOf&&m.selectionCutoff<asOf&&m.availability?.policy===RESEARCH_POLICY&&
  !m.report?.trainingNoticeIds?.includes(notice.id)&&!m.report?.testNoticeIds?.includes(notice.id)).sort((a,b)=>b.createdAt.localeCompare(a.createdAt))[0];
 const fittedForNotice=!artifact;
 if(!artifact){need(eligible.length>=DEFAULT_TRAINING_COUNT,'INSUFFICIENT_REGRESSION_HISTORY',`최종 사정률 회귀에 쓸 과거 학습자료가 ${DEFAULT_TRAINING_COUNT}건 필요합니다. 현재 ${eligible.length}건입니다.`);
  artifact=fitArtifact(past,eligible.slice(-DEFAULT_TRAINING_COUNT),{now:asOf,availabilityPolicy:RESEARCH_POLICY,version:`ridge-auto-${DEFAULT_TRAINING_COUNT}-${eligible.at(-1).id}`});}
 validateRegressionModel(artifact);
 const rawRate=predictRidge(artifact.model,regressionFeatures(notice,past,asOf)),rate=rawRate.toFixed(5),canPrice=notice.price.conditionsReviewed&&!notice.price.unsupportedConditions.length;
 return {automatic:true,objective:'final-assessment-rate',predictionType:'regression',predictedFinalRate:rawRate,recommendationMethod:'direct-regression',methodLabel:'최종 사정률 회귀 · Ridge',modelVersion:artifact.version,
  availability:artifact.availability,researchOnly:artifact.researchOnly,trainingCount:artifact.report.trainCount,trainingConfig:artifact.trainingConfig,trainingCutoff:artifact.trainingCutoff,analysisAsOf:asOf,
  condition:{assumedPriceRank:null,scenarioType:'direct-final-rate-regression'},
  candidates:[{id:'regression-result',rate,rawRate,interval:binFor(rate),score:null,amountWon:canPrice?amountForRate(rate,notice.price):null,combination:[],explanation:'공고 정보와 과거 통계로 최종 사정률을 직접 예측했습니다.'}],
  automaticDecision:{predictionRule:'Ridge 회귀로 최종 사정률 한 개 예측',fittedForNotice,historyCount:past.length,historyIds:past.map(r=>r.id),trainingIds:artifact.report.trainingNoticeIds},
  precisionNote:'소수점 다섯 자리는 표시 자릿수입니다. 예측 정확도를 뜻하지 않습니다.',regressionModel:artifact};
}
