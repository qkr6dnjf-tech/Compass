import {need,evaluateAmount} from './domain.mjs';
export function makeSimulation({prediction,candidateId,now,userId,revisionOf=null,prior=null}){
 need(prediction.userId===userId,'NOT_FOUND','예측 기록을 찾을 수 없습니다.');
 const candidate=prediction.candidates.find(c=>c.id===candidateId);need(candidate,'INVALID_CANDIDATE','해당 예측이 반환한 후보를 선택하세요.');need(candidate.amountWon!=null||prediction.predictionType==='regression','MISSING_AMOUNT','금액정보·가격조건을 확인하고 새로 예측하세요.');
 if(revisionOf)need(prior&&prior.userId===userId&&prior.notice.id===prediction.notice.id&&prior.mode===prediction.mode,'INVALID_REVISION','같은 공고·모드의 본인 기록만 변경할 수 있습니다.');
 const eligible=prediction.mode==='live'&&now<prediction.notice.deadlineAt&&prediction.createdAt<prediction.notice.deadlineAt&&(!prediction.notice.result||now<prediction.notice.result.publishedAt);
 return {id:crypto.randomUUID(),rootId:prior?.rootId||prior?.id||`${prediction.mode}:${prediction.notice.id}`,revisionOf,userId,mode:prediction.mode,savedAt:now,eligibleLive:eligible,eligibilityReason:eligible?'개찰 전·마감 전 서버 저장':prediction.mode==='practice'?'과거 연습 기록': '마감 후 변경: 실전 성적 제외',automatic:!!prediction.automatic,predictionType:prediction.predictionType||'classification',objective:prediction.objective||null,predictedFinalRate:prediction.predictedFinalRate??null,recommendationMethod:prediction.recommendationMethod||null,methodLabel:prediction.methodLabel||null,automaticDecision:prediction.automaticDecision||null,notice:prediction.notice,assumedRank:prediction.condition.assumedPriceRank,predictionId:prediction.id,modelVersion:prediction.modelVersion,availability:prediction.availability||null,researchOnly:!!prediction.researchOnly,trainingCount:prediction.trainingCount||null,trainingConfig:prediction.trainingConfig||null,trainingCutoff:prediction.trainingCutoff,analysisAsOf:prediction.analysisAsOf,candidates:prediction.candidates,selectedCandidateId:candidateId,selectedRate:candidate.rate,amountWon:candidate.amountWon,calculation:prediction.notice.price};
}
export function latestScored(records,mode){const groups=new Map();for(const r of records.filter(r=>r.mode===mode&&(mode==='practice'||r.eligibleLive)).sort((a,b)=>a.savedAt.localeCompare(b.savedAt)||a.id.localeCompare(b.id))){groups.set(r.rootId||r.id,r);}return [...groups.values()];}
export function summarize(records,notices,{mode='live',region='',from='',to=''}={}){
 const rows=latestScored(records,mode).filter(r=>(!region||r.notice.region===region)&&(!from||r.savedAt>=from)&&(!to||r.savedAt<=to)),detail=rows.map(r=>{const n=notices.find(n=>n.id===r.notice.id);if(!n?.result)return {record:r,result:null};try{return {record:r,rateResult:finalRateResult(r,n),result:r.amountWon==null?null:evaluateAmount(r.amountWon,n,r.assumedRank),both:r.candidates.filter(c=>c.amountWon!=null).map(c=>evaluateAmount(c.amountWon,n,r.assumedRank))};}catch{return {record:r,rateResult:finalRateResult(r,n),result:null};}}),completed=detail.filter(x=>x.result),ranked=completed.filter(x=>x.result.rank!=null||['below-lower','other-price-condition','above-expected','invalid-unit'].includes(x.result.status));
 const rate=(xs,fn)=>xs.length?xs.filter(fn).length/xs.length:null,diffs=ranked.filter(x=>x.result.amountDifference!=null).map(x=>x.result.amountDifference);
 const rateResults=detail.map(x=>x.rateResult).filter(Boolean),errors=rateResults.map(r=>r.errorPP);
 return {finalRateCount:errors.length,finalRateMAE:errors.length?errors.reduce((s,e)=>s+Math.abs(e),0)/errors.length:null,finalRateRMSE:errors.length?Math.sqrt(errors.reduce((s,e)=>s+e*e,0)/errors.length):null,finalRateBias:errors.length?errors.reduce((s,e)=>s+e,0)/errors.length:null,savedCount:rows.length,completedCount:rateResults.length,evaluableCount:ranked.length,numberHitRate:rate(completed.filter(x=>x.result.assumedHit!=null),x=>x.result.assumedHit),selectedFirstRate:rate(ranked,x=>x.result.first),anyCandidateFirstRate:rate(ranked,x=>x.both.some(r=>r.first)),belowRate:rate(ranked,x=>x.result.status==='below-lower'),higherRate:rate(ranked,x=>x.result.status==='higher'),meanAmountDifference:diffs.length?diffs.reduce((a,b)=>a+b,0)/diffs.length:null,detail};
}

export function finalRateResult(record,notice){
 if(!notice?.result||!(notice.price?.baseWon>0))return null;
 const predicted=record.predictedFinalRate??Number(record.selectedRate),actual=notice.result.expectedPriceWon/notice.price.baseWon*100;
 if(!Number.isFinite(predicted)||!Number.isFinite(actual))return null;
 const errorPP=predicted-actual;
 return {predictedFinalRate:predicted,actualFinalRate:actual,errorPP,absoluteErrorPP:Math.abs(errorPP)};
}
