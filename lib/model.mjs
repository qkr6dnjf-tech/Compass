import {treeNames,treeProbability,validEnsemble} from './tree-ensemble.mjs';
import {trainDenseANN,scoreDenseANN,validDenseANN} from './dense-ann.mjs';
import {ANN_EPOCHS,DEFAULT_ANN_LAYERS,supportedArchitecture} from './ann-config.mjs';
import {availableNotices,availabilityInfo,OBSERVED_POLICY} from './availability.mjs';
import {need,DomainError,SCHEMA_VERSION,POLICY_VERSION,historyBefore,rankedPrices,groupPattern,combinations,binFor,amountForRate,evaluateAmount} from './domain.mjs';
export const FEATURE_NAMES=['rate_minus_100','assumed_rank','history_mean','history_std','rank_frequency','pattern_frequency','bin_frequency','log_base','month_sin','month_cos','region_jeonju','region_gunsan','region_iksan'];
const sigmoid=x=>1/(1+Math.exp(-Math.max(-30,Math.min(30,x))));
const mean=a=>a.reduce((s,x)=>s+x,0)/a.length;
function context(notices,n,asOf){const history=historyBefore(notices.filter(x=>x.id!==n.id),n.region,asOf);need(history.length>=5,'INSUFFICIENT_HISTORY','같은 참가제한 지역의 예측시점 이전 6개월 개찰자료가 5건 이상 필요합니다.');const rates=history.map(x=>x.result.expectedPriceWon/x.price.baseWon*100),counts=Array(15).fill(0),patterns={},bins={};for(const h of history){const ranks=rankedPrices(h).filter(p=>p.selected).map(p=>p.rank);ranks.forEach(r=>counts[r-1]++);const key=groupPattern(ranks);patterns[key]=(patterns[key]||0)+1;const bin=binFor(h.result.expectedPriceWon/h.price.baseWon*100).label;bins[bin]=(bins[bin]||0)+1;}const avg=mean(rates);return {history,counts,patterns,bins,mean:avg,std:Math.sqrt(mean(rates.map(r=>(r-avg)**2)))};}
function features(n,c,ctx,rank){const month=new Date(n.predictionAt).getUTCMonth();return [c.rawRate-100,(rank-8)/7,ctx.mean-100,ctx.std,ctx.counts[rank-1]/ctx.history.length,c.conditionalScore,c.frequencyScore,Math.log10(n.price?.baseWon||100000000)-8,Math.sin(month/12*Math.PI*2),Math.cos(month/12*Math.PI*2),+(n.region==='전주'),+(n.region==='군산'),+(n.region==='익산')];}
export function candidatePool(notices,n,rank,asOf){
 need(Number.isInteger(rank)&&rank>=1&&rank<=15,'INVALID_RANK','가격순 번호는 1~15 정수여야 합니다.');const ctx=context(notices,n,asOf),combos=combinations(rank),pool=new Map();
 // Actual target prices are NEVER read: every scenario comes from earlier published notices.
 for(const source of ctx.history.slice(-6)){const prices=rankedPrices(source);for(const combo of combos){const rawRate=mean(combo.map(r=>prices[r-1].rate));if(n.price&&(rawRate<Number(n.price.minimumRatePercent)||rawRate>Number(n.price.maximumRatePercent)))continue;const rate=rawRate.toFixed(5),pattern=groupPattern(combo),conditionalScore=((ctx.patterns[pattern]||0)+1)/(ctx.history.length+35),frequencyScore=((ctx.bins[binFor(rate).label]||0)+1)/(ctx.history.length+30),item={rawRate,rate,combination:combo,sourceNoticeId:source.id,sourcePublishedAt:source.result.publishedAt,pattern,conditionalScore,frequencyScore};const prior=pool.get(rate);if(!prior||item.conditionalScore>prior.conditionalScore)pool.set(rate,item);}}
 const sorted=[...pool.values()].sort((a,b)=>a.rawRate-b.rawRate);need(sorted.length>=2,'INSUFFICIENT_CANDIDATES','유효한 조건부 후보가 부족합니다.');
 // Deterministic, evenly spaced support points; no invented trailing digits or random values.
 const selected=sorted.length<=96?sorted:Array.from({length:96},(_,i)=>sorted[Math.floor(i*(sorted.length-1)/95)]);
 return selected.map(c=>({...c,features:features(n,c,ctx,rank),historyCount:ctx.history.length,conditionalCombinationCount:combos.length}));
}
function fitScaler(rows){return FEATURE_NAMES.map((_,j)=>{const avg=mean(rows.map(x=>x.x[j]));return {mean:avg,std:Math.max(0.000001,Math.sqrt(mean(rows.map(x=>(x.x[j]-avg)**2))))};});}
function normalize(x,scaler){return x.map((v,j)=>Math.max(-8,Math.min(8,(v-scaler[j].mean)/scaler[j].std)));}
function trainANN(rows,hiddenLayers){if(hiddenLayers.length>1)return trainDenseANN(rows,fitScaler(rows),hiddenLayers);const d=FEATURE_NAMES.length,h=8,scaler=fitScaler(rows);const w1=Array.from({length:h},(_,i)=>Array.from({length:d},(_,j)=>Math.sin(1+i*d+j)*0.15)),b1=Array(h).fill(0),w2=Array.from({length:h},(_,i)=>Math.cos(i+1)*0.1);let b2=0;const data=rows.map(r=>({...r,x:normalize(r.x,scaler)})),pos=data.filter(x=>x.y).length,weight=Math.min(30,(data.length-pos)/pos);
 for(let epoch=0;epoch<60;epoch++){const dw1=w1.map(r=>r.map(()=>0)),db1=b1.map(()=>0),dw2=w2.map(()=>0);let db2=0;for(const row of data){const hidden=w1.map((w,i)=>Math.tanh(w.reduce((s,v,j)=>s+v*row.x[j],b1[i]))),pred=sigmoid(hidden.reduce((s,v,i)=>s+v*w2[i],b2)),delta=(pred-row.y)*(row.y?weight:1);db2+=delta;for(let i=0;i<h;i++){dw2[i]+=delta*hidden[i];const dh=delta*w2[i]*(1-hidden[i]**2);db1[i]+=dh;for(let j=0;j<d;j++)dw1[i][j]+=dh*row.x[j];}}const lr=0.09/data.length;for(let i=0;i<h;i++){w2[i]-=lr*dw2[i]+0.0005*w2[i];b1[i]-=lr*db1[i];for(let j=0;j<d;j++)w1[i][j]-=lr*dw1[i][j]+0.0005*w1[i][j];}b2-=lr*db2;}
 return {type:'ann',scaler,w1,b1,w2,b2};}
function trainBoost(rows){const pos=rows.filter(x=>x.y).length,weight=Math.min(30,(rows.length-pos)/pos),bias=0,pred=rows.map(()=>bias),stumps=[];const cuts=FEATURE_NAMES.map((_,j)=>{const a=rows.map(r=>r.x[j]).sort((a,b)=>a-b);return [.2,.4,.6,.8].map(q=>a[Math.floor(q*(a.length-1))]);});
 for(let round=0;round<24;round++){const residual=rows.map((r,i)=>(r.y-sigmoid(pred[i]))*(r.y?weight:1));let best=null;for(let j=0;j<FEATURE_NAMES.length;j++)for(const threshold of cuts[j]){let sl=0,sr=0,nl=0,nr=0;for(let i=0;i<rows.length;i++){if(rows[i].x[j]<=threshold){sl+=residual[i];nl++;}else{sr+=residual[i];nr++;}}if(!nl||!nr)continue;const left=sl/nl,right=sr/nr,gain=sl*sl/nl+sr*sr/nr;if(!best||gain>best.gain)best={feature:j,threshold,left:left*.15,right:right*.15,gain};}if(!best)break;stumps.push(best);for(let i=0;i<rows.length;i++)pred[i]+=rows[i].x[best.feature]<=best.threshold?best.left:best.right;}
 return {type:'boost',bias,stumps};}
export function scoreModel(model,x){let value;if(Object.hasOwn(treeNames,model.type)){value=treeProbability(model,x);}else if(model.type==='ann'&&model.format==='dense-v2'){value=scoreDenseANN(model,x);}else if(model.type==='ann'){const z=normalize(x,model.scaler),h=model.w1.map((w,i)=>Math.tanh(w.reduce((s,v,j)=>s+v*z[j],model.b1[i])));value=sigmoid(h.reduce((s,v,i)=>s+v*model.w2[i],model.b2));}else if(model.type==='boost'){value=sigmoid(model.stumps.reduce((s,t)=>s+(x[t.feature]<=t.threshold?t.left:t.right),model.bias));}else throw new DomainError('MODEL_CORRUPT','지원되지 않는 모델 형식입니다.');need(Number.isFinite(value),'MODEL_EXECUTION_FAILED','모델 실행에서 유효한 값을 얻지 못했습니다.');return value;}
export function choosePair(pool,scorer){const ordered=pool.map(c=>({...c,score:scorer(c)})).sort((a,b)=>b.score-a.score||Math.abs(a.rawRate-100)-Math.abs(b.rawRate-100)||a.rawRate-b.rawRate);const first=ordered[0],second=ordered.find(c=>Math.abs(Math.round(Number(c.rate)*100000)-Math.round(Number(first.rate)*100000))>=20000&&binFor(c.rate).label!==binFor(first.rate).label);need(second,'INSUFFICIENT_SEPARATION','최소 0.200%p 간격의 서로 다른 두 구간을 만들 수 없습니다.');return [first,second];}
function predeterminedRank(history,n){const h=historyBefore(history.filter(x=>x.id!==n.id),n.region,n.predictionAt),counts=Array(15).fill(0);for(const x of h)for(const p of rankedPrices(x).filter(p=>p.selected))counts[p.rank-1]++;return counts.indexOf(Math.max(...counts))+1;}
function prepareRows(notices,targets){const rows=[],cases=[],excluded=[];for(const n of targets){try{need(n.price?.conditionsReviewed&&!n.price.unsupportedConditions.length&&n.result?.participantsComplete,'INCOMPLETE_LABEL','전체 업체와 가격조건이 확인된 결과가 필요합니다.');const rank=predeterminedRank(notices,n),pool=candidatePool(notices,n,rank,n.predictionAt);const labels=pool.map(c=>{const evaluation=evaluateAmount(amountForRate(c.rate,n.price),n,rank);need(evaluation.rank!==null||['below-lower','other-price-condition'].includes(evaluation.status),'INCOMPLETE_LABEL','유효 경쟁업체 자료가 부족합니다.');return +evaluation.first;});rows.push(...pool.map((c,i)=>({x:c.features,y:labels[i]})));cases.push({n,rank,pool,labels});}catch(e){excluded.push({id:n.id,code:e.code||'ERROR',reason:e.message});}}return {rows,cases,excluded};}
function metrics(cases,scorer){let first=0,any=0,below=0,higher=0,hit=0;const diffs=[];for(const c of cases){const pair=choosePair(c.pool,scorer),results=pair.map(p=>evaluateAmount(amountForRate(p.rate,c.n.price),c.n,c.rank)),a=results[0];first+=+a.first;any+=+results.some(r=>r.first);below+=+(a.status==='below-lower');higher+=+(a.status==='higher');hit+=+a.assumedHit;if(a.amountDifference!=null)diffs.push(a.amountDifference);}const n=cases.length;return {count:n,selectedFirstRate:n?first/n:null,anyCandidateFirstRate:n?any/n:null,numberHitRate:n?hit/n:null,belowRate:n?below/n:null,higherRate:n?higher/n:null,meanAmountDifference:diffs.length?mean(diffs):null};}
export function validateModel(artifact){
 need(artifact?.schemaVersion===SCHEMA_VERSION&&artifact?.policyVersion===POLICY_VERSION&&artifact.featureNames?.join('|')===FEATURE_NAMES.join('|'),'MODEL_CORRUPT','모델·전처리 버전이 일치하지 않습니다.');
 need(artifact.model&&(['ann','boost'].includes(artifact.model.type)||Object.hasOwn(treeNames,artifact.model.type)),'MODEL_CORRUPT','학습된 ANN/부스팅 모델이 필요합니다.');
 need(Number.isFinite(Date.parse(artifact.trainingCutoff))&&typeof artifact.version==='string'&&artifact.report,'MODEL_CORRUPT','모델 메타데이터가 없습니다.');
 const m=artifact.model,d=FEATURE_NAMES.length,nums=x=>Array.isArray(x)&&x.every(Number.isFinite);
 if(m.type==='ann'){
  const scaler=m.scaler?.length===d&&m.scaler.every(s=>Number.isFinite(s.mean)&&Number.isFinite(s.std)&&s.std>0);
  const weights=m.format==='dense-v2'?validDenseANN(m,d):!m.format&&m.w1?.length===8&&m.w1.every(w=>nums(w)&&w.length===d)&&nums(m.b1)&&m.b1.length===8&&nums(m.w2)&&m.w2.length===8&&Number.isFinite(m.b2);
  const hiddenLayers=m.format==='dense-v2'?m.hiddenLayers:[8];
  need(scaler&&weights,'MODEL_CORRUPT','ANN 가중치 또는 전처리 규칙이 손상되었습니다.');
  if(artifact.trainingConfig?.annHiddenLayers)need(JSON.stringify(artifact.trainingConfig.annHiddenLayers)===JSON.stringify(hiddenLayers),'MODEL_CORRUPT','ANN 설정과 저장된 가중치 구조가 다릅니다.');
 }else if(Object.hasOwn(treeNames,m.type)){
  need(validEnsemble(m,d),'MODEL_CORRUPT','트리 모델 구조가 손상되었습니다.');
 }else need(Number.isFinite(m.bias)&&Array.isArray(m.stumps)&&m.stumps.length<=100&&m.stumps.every(s=>Number.isInteger(s.feature)&&s.feature>=0&&s.feature<d&&[s.threshold,s.left,s.right].every(Number.isFinite)),'MODEL_CORRUPT','부스팅 가중치가 손상되었습니다.');
 scoreModel(m,Array(d).fill(0));return artifact;
}
export const TRAINING_PRESETS=[30,60,200];
export const VALIDATION_COUNT=10;
function prepareTrainingSplit(notices,{trainingCount=30,now=new Date().toISOString(),allowTest=false,availabilityPolicy=OBSERVED_POLICY}={}){
 notices=availableNotices(notices,availabilityPolicy);
 need(Number.isInteger(trainingCount)&&trainingCount>=20&&trainingCount<=400,'INVALID_TRAINING_COUNT','학습 공고 수는 20~400 사이의 정수여야 합니다.');
 const all=notices.filter(n=>n.result&&n.result.publishedAt<now&&(allowTest||n.source.type!=='test-only')).sort((a,b)=>a.predictionAt.localeCompare(b.predictionAt)||a.id.localeCompare(b.id));
 const prepared=prepareRows(all,all),eligible=prepared.cases;
 // Same latest holdout windows for every training count. Count choice cannot move test dates.
 const testing=eligible.slice(-VALIDATION_COUNT),testStart=testing[0]?.n.predictionAt||now;
 const tunePool=eligible.filter(c=>c.n.predictionAt<testStart&&c.n.result.publishedAt<testStart);
 const tuning=tunePool.slice(-VALIDATION_COUNT),tuneStart=tuning[0]?.n.predictionAt||testStart;
 const trainPool=tunePool.filter(c=>c.n.predictionAt<tuneStart&&c.n.result.publishedAt<tuneStart);
 const training=trainPool.slice(-trainingCount),rows=training.flatMap(c=>c.pool.map((v,i)=>({x:v.features,y:c.labels[i]})));
 const positiveSamples=rows.filter(x=>x.y).length;
 const enough=training.length===trainingCount&&tuning.length===VALIDATION_COUNT&&testing.length===VALIDATION_COUNT;
 const reason=!enough?`학습 ${trainingCount}건, 모델 선택 10건, 최종 검증 10건이 필요합니다. 현재 학습 후보 ${trainPool.length}건·모델 선택 ${tuning.length}건·최종 검증 ${testing.length}건입니다.`:positiveSamples<3?'선택 범위에 가격 단독 1순위 양성 표본이 3개 미만입니다. 학습 범위를 변경하거나 자료를 추가하세요.':null;
 const used=new Set([...training,...tuning,...testing].map(c=>c.n.id));
 const temporalExcluded=eligible.filter(c=>!used.has(c.n.id)&&c.n.predictionAt>=training[0]?.n.predictionAt).map(c=>({id:c.n.id,code:'TEMPORAL_OVERLAP',reason:'다음 구간의 예측시점까지 결과가 공개되지 않아 시간순 분리에서 제외'}));
 const summary={availability:availabilityInfo(availabilityPolicy),observedOnlyCount:all.filter(n=>n.result.publicationTimeBasis==='first-observed').length,requestedTrainingCount:trainingCount,trainingAvailable:trainPool.length,trainingCount:training.length,selectionCount:tuning.length,validationCount:testing.length,requiredSelectionCount:VALIDATION_COUNT,requiredValidationCount:VALIDATION_COUNT,totalEligible:eligible.length,totalCompleted:all.length,positiveSamples,ready:enough&&positiveSamples>=3,reason,excluded:[...prepared.excluded,...temporalExcluded],period:{trainFrom:training[0]?.n.predictionAt||null,trainEnd:training.length?training.map(c=>c.n.result.publishedAt).sort().at(-1):null,selectionFrom:tuning[0]?.n.predictionAt||null,selectionEnd:tuning.length?tuning.map(c=>c.n.result.publishedAt).sort().at(-1):null,testFrom:testing[0]?.n.predictionAt||null,testTo:testing.length?testing.map(c=>c.n.result.publishedAt).sort().at(-1):null}};
 return {summary,training,tuning,testing,rows};
}
export function trainingPlan(notices,options={}){return prepareTrainingSplit(notices,options).summary;}
function finishTraining(prepared,ann,options){
 const models=[{name:'ANN',model:ann},{name:'부스팅',model:trainBoost(prepared.rows)}];
 return evaluateModels(prepared,models,options);
}
export function evaluateModels(prepared,models,{version='',trainingCount=30,now=new Date().toISOString(),allowTest=false,availabilityPolicy=OBSERVED_POLICY,annHiddenLayers=DEFAULT_ANN_LAYERS,previousValidationIds=[]}={}){
 const {summary,training,tuning,testing,rows}=prepared;
 const evaluate=(cases,entry)=>({name:entry.name,algorithm:entry.model.type,...metrics(cases,c=>scoreModel(entry.model,c.features))});
 const selectionMetrics=models.map(entry=>evaluate(tuning,entry));
 const best=selectionMetrics.reduce((best,row,i)=>row.selectedFirstRate>selectionMetrics[best].selectedFirstRate?i:best,0);
 const model=models[best].model;
 const comparisons=[{name:'단순 빈도',...metrics(testing,c=>c.frequencyScore)},{name:'조건부 확률모형',...metrics(testing,c=>c.conditionalScore)},...models.map(entry=>evaluate(testing,entry))];
 const selected=comparisons[2+best],baseline=Math.max(comparisons[0].selectedFirstRate,comparisons[1].selectedFirstRate),validationIds=[...tuning,...testing].map(c=>c.n.id);
 return validateModel({schemaVersion:SCHEMA_VERSION,policyVersion:POLICY_VERSION,featureNames:FEATURE_NAMES,version:version||`ml-n${trainingCount}-${now.replace(/\D/g,'')}`,createdAt:now,trainingCutoff:summary.period.trainEnd,selectionCutoff:summary.period.selectionEnd,dataAsOf:now,model,testOnly:allowTest,availability:availabilityInfo(availabilityPolicy),researchOnly:availabilityPolicy!==OBSERVED_POLICY,trainingConfig:{...(models.some(entry=>entry.model.type==='ann')?{annHiddenLayers:[...annHiddenLayers],annEpochs:ANN_EPOCHS}:{}),availabilityPolicy,trainingCount,selectionCount:VALIDATION_COUNT,validationCount:VALIDATION_COUNT,selection:'latest-eligible-before-fixed-holdouts',historyMonths:6},report:{objective:'금액 조건 충족 + 양의 잔차 + 유효 업체보다 낮은 금액의 단독 가격 1순위',requestedTrainingCount:trainingCount,trainCount:training.length,tuningCount:tuning.length,testCount:testing.length,trainSamples:rows.length,positiveSamples:summary.positiveSamples,comparisons,selectionMetrics,selectedAlgorithm:model.type,improved:selected.selectedFirstRate>baseline,trainingNoticeIds:training.map(c=>c.n.id),selectionNoticeIds:tuning.map(c=>c.n.id),testNoticeIds:testing.map(c=>c.n.id),validationIds,validationReusedCount:validationIds.filter(id=>previousValidationIds.includes(id)).length,period:summary.period,excluded:summary.excluded,limitations:['모델점수는 보정된 성공확률이 아닙니다.','후보 A를 사전에 선택하는 고정 규칙으로 평가합니다.','동일 자료에서 학습 건수를 바꿔도 모델 선택·최종 검증 구간은 고정합니다.','과거 특징 계산용 선행자료는 학습 공고 수와 별도입니다.']}});
}
export function checkedTraining(notices,options){
 const annHiddenLayers=options.annHiddenLayers===undefined?DEFAULT_ANN_LAYERS:options.annHiddenLayers;
 need(supportedArchitecture(annHiddenLayers),'INVALID_ANN_ARCHITECTURE','지원하는 ANN 은닉층 구성을 선택하세요.');
 const prepared=prepareTrainingSplit(notices,options),{summary}=prepared;
 need(summary.ready,summary.positiveSamples<3&&summary.trainingCount===(options.trainingCount??30)?'INSUFFICIENT_POSITIVES':'INSUFFICIENT_TRAINING_DATA',summary.reason||'학습자료가 부족합니다.');
 return prepared;
}
export function trainModels(notices,options={}){
 const prepared=checkedTraining(notices,options),ann=trainANN(prepared.rows,options.annHiddenLayers===undefined?DEFAULT_ANN_LAYERS:options.annHiddenLayers);
 return finishTraining(prepared,ann,options);
}
export function trainModelStep(notices,options,resume=null){
 const prepared=checkedTraining(notices,options),ann=trainDenseANN(prepared.rows,fitScaler(prepared.rows),options.annHiddenLayers,{resume,epochs:5});
 return ann.completedEpochs<ANN_EPOCHS?{ann,artifact:null}:{ann:null,artifact:finishTraining(prepared,ann,options)};
}
export function predict(artifact,notices,n,rank,asOf,{allowTest=false}={}){validateModel(artifact);need(allowTest||!artifact.testOnly,'TEST_MODEL','시험용 모델은 실제 예측에 사용할 수 없습니다.');need(artifact.trainingCutoff<asOf&&artifact.selectionCutoff<asOf,'MODEL_AFTER_TARGET','이 공고의 예측시점 전에 학습·모델 선택이 끝난 버전이 필요합니다.');notices=availableNotices(notices,artifact.availability?.policy||OBSERVED_POLICY);const pool=candidatePool(notices,n,rank,asOf),pair=choosePair(pool,c=>scoreModel(artifact.model,c.features));return {modelVersion:artifact.version,availability:artifact.availability||availabilityInfo(),researchOnly:!!artifact.researchOnly,trainingCount:artifact.report.trainCount,trainingConfig:artifact.trainingConfig||null,trainingCutoff:artifact.trainingCutoff,analysisAsOf:asOf,condition:{assumedPriceRank:rank,order:'가격 내림차순 · 1번 최고 / 15번 최저',combinationsPerScenario:364,scenarioType:artifact.researchOnly?'past-price-distribution-research-assumption':'past-published-price-distribution'},candidates:pair.map((c,i)=>({id:`candidate-${i+1}`,rate:c.rate,rawRate:c.rawRate,interval:binFor(c.rate),score:c.score,amountWon:n.price?.conditionsReviewed&&!n.price.unsupportedConditions.length?amountForRate(c.rate,n.price):null,combination:c.combination,sourceNoticeId:c.sourceNoticeId,sourcePublishedAt:c.sourcePublishedAt,explanation:`이전 공고 ${c.sourceNoticeId}의 가격비율을 이용한 조건부 조합 ${c.combination.join('·')}. 이번 공고의 실제 15가격이 아닙니다.`,features:c.features})),precisionNote:'다섯 자리는 과거 가격비율의 조합 평균을 계산·반올림한 출력 정밀도입니다. 다섯 자리 예측 정확도를 뜻하지 않습니다.'};}
