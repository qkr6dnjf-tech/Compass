import {automaticPrediction} from '../../../lib/automatic-prediction.mjs';
import {mergedRankHistory,rankStatistics,rankCSV} from '../../../lib/rank-history.mjs';
import {sharedNotices,dailyStatus,collectionInfo,updateDaily} from '../../../lib/daily-update';
import {availableNotices,availabilityInfo,RESEARCH_POLICY} from '../../../lib/availability.mjs';
import {publicCollection,publicNotices,publicModelStatus} from '../../../lib/public-data.mjs';
import { env } from 'cloudflare:workers';
import { getChatGPTUser } from '../../chatgpt-auth';
import { requestIdentity,checkWriteOrigin } from '../../../lib/browser-identity.mjs';
import { database,list,get,put,statement,notices,modelVersions,auditEvent,audits } from '../../../lib/repository';
import { DomainError,need,REGIONS,SCHEMA_VERSION,validateNotice,analysis,evaluateAmount,repeatPatterns,rankedPrices,historyBefore } from '../../../lib/domain.mjs';
import {validateModel} from '../../../lib/model.mjs';
import {REGRESSION_VERSION,regressionHistory,finalRateTrainingPlan,trainFinalRateModel,validateRegressionModel} from '../../../lib/final-rate-regression.mjs';
import { makeSimulation,summarize,finalRateResult } from '../../../lib/records.mjs';
export const dynamic='force-dynamic';
async function hash(value:any){const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(value)));return Array.from(new Uint8Array(digest)).map(x=>x.toString(16).padStart(2,'0')).join('');}
async function handler(req:Request,params:Promise<{action:string}>){
 let sessionCookie:string|null=null;
 const reply=(data:any,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'private, no-store','Vary':'Cookie','X-Content-Type-Options':'nosniff',...(sessionCookie?{'Set-Cookie':sessionCookie}:{})}});
 try{
  const {action}=await params;
  if(req.method==='GET'&&(action==='rank-statistics'||action==='rank-csv')){
   const rows=mergedRankHistory(await list('official:g2b-daily','official-update'));
   if(action==='rank-statistics')return reply(rankStatistics(rows));
   return new Response(rankCSV(rows),{headers:{'Content-Type':'text/csv; charset=utf-8','Content-Disposition':'attachment; filename="rank-history.csv"','Cache-Control':'no-store'}});
  }
  if(action==='daily-update'&&req.method==='POST')return reply(await updateDaily(req));
  if(action==='daily-status'&&req.method==='GET')return reply(await dailyStatus());
  if(action==='health'&&req.method==='GET'){await database().prepare('SELECT 1 AS ready').first();const info=collectionInfo(await sharedNotices(),await dailyStatus());return reply({status:'ok',storage:'D1',schemaVersion:SCHEMA_VERSION,publicData:{noticeCount:info.noticeCount,resultCount:info.resultCount,participantRows:info.participantRows},models:{predictionType:'regression',algorithm:'Ridge',target:'final-assessment-rate'},at:new Date().toISOString()});}
  checkWriteOrigin(req);
  const user=await requestIdentity(req,await getChatGPTUser());sessionCookie=user.setCookie;const owner=user.userId,now=new Date().toISOString(),url=new URL(req.url);const testMode=env.BID_COMPASS_TEST_MODE==='local-fixtures'&&['127.0.0.1','localhost'].includes(url.hostname);
  if(req.method==='POST'){
   need((req.headers.get('content-type')||'').startsWith('application/json'),'INVALID_CONTENT','JSON 요청이 필요합니다.');
  }
  const body=req.method==='POST'?await req.text():'';need(body.length<=3000000,'REQUEST_TOO_LARGE','한 번에 3MB 이하로 등록하세요.');let input:any={};if(body){try{input=JSON.parse(body);}catch{throw new DomainError('INVALID_JSON','JSON 형식이 올바르지 않습니다.');}}
  if(action==='bootstrap'&&req.method==='GET'){
   const [ns,models,records]=await Promise.all([notices(owner),modelVersions(owner),list(owner,'simulation')]);return reply({testMode,user:{name:user.displayName,isGuest:user.isGuest},now,notices:ns.map(n=>({...n,result:n.result?{publishedAt:n.result.publishedAt,participantsComplete:n.result.participantsComplete}:null})),models:models.map(m=>({version:m.version,trainingCutoff:m.trainingCutoff,selectionCutoff:m.selectionCutoff,createdAt:m.createdAt,predictionType:m.predictionType||'classification',objective:m.objective||null,testOnly:m.testOnly,researchOnly:!!m.researchOnly,availability:m.availability||null,trainingConfig:m.trainingConfig||null,report:m.report})),records,metrics:{live:summarize(records,ns,{mode:'live'}),practice:summarize(records,ns,{mode:'practice'})},data:{collection:collectionInfo(await sharedNotices(),await dailyStatus()),noticeCount:ns.length,resultCount:ns.filter(n=>n.result).length,officialCount:ns.filter(n=>n.source.type==='official').length,regressionResultCount:regressionHistory(mergedRankHistory(await list('official:g2b-daily','official-update')),ns).length},api:{status:'official-daily',message:'나라장터 공개 자료 동기화'}});
  }
  if(action==='analysis'&&req.method==='GET'){const ns=await notices(owner),n=ns.find(n=>n.id===url.searchParams.get('noticeId'));need(n,'NOTICE_NOT_FOUND','공고를 선택하세요.');const mode=url.searchParams.get('mode');need(['live','practice'].includes(mode||''),'INVALID_MODE','모드를 확인하세요.');const asOf=mode==='practice'?n.predictionAt:now;const models=(await modelVersions(owner)).filter(m=>m.trainingCutoff<asOf&&m.selectionCutoff<asOf).sort((a,b)=>b.createdAt.localeCompare(a.createdAt)||(b.report.trainCount-a.report.trainCount)),version=url.searchParams.get('modelVersion'),model=version?models.find(m=>m.version===version):models[0],policy=model?.availability?.policy||RESEARCH_POLICY;return reply({...analysis(availableNotices(ns,policy),n.region,asOf),availability:availabilityInfo(policy)});}
  if(action==='predict'&&req.method==='POST'){
   need(REGIONS.includes(input.region),'INVALID_REGION','지역을 선택하세요.');need(['live','practice'].includes(input.mode),'INVALID_MODE','실전·과거 연습 모드를 선택하세요.');
   const ns=await notices(owner),n=ns.find(n=>n.id===input.noticeId);need(n,'NOTICE_NOT_FOUND','등록된 공고를 선택하세요.');need(n.region===input.region,'REGION_MISMATCH','공고의 참가제한 지역과 입력 지역이 다릅니다.');need(testMode||n.source.type!=='test-only','TEST_DATA','시험자료로 실제 예측을 제공하지 않습니다.');need(n.publishedAt<=now,'NOTICE_UNPUBLISHED','아직 공개되지 않은 공고입니다.');
   if(input.mode==='practice')need(n.deadlineAt<=now,'NOT_PAST_NOTICE','과거 연습은 마감된 공고만 지원합니다.');
   if(input.mode==='live')need(now<n.deadlineAt&&!n.result,'DEADLINE_PASSED','마감되었거나 결과가 등록된 공고입니다. 과거 연습 모드를 사용하세요.');
   const asOf=input.mode==='practice'?n.predictionAt:now;
   const rows=mergedRankHistory(await list('official:g2b-daily','official-update'));
   const storedModels=await modelVersions(owner);
   if(input.modelVersion)need(storedModels.some(m=>m.version===input.modelVersion&&m.schemaVersion===REGRESSION_VERSION&&m.predictionType==='regression'),'REGRESSION_MODEL_REQUIRED','최종 사정률 회귀 모델을 선택하세요.');
   const {regressionModel,historySnapshot,...output}=automaticPrediction(input.modelVersion?storedModels.filter(m=>m.version===input.modelVersion):storedModels,ns,n,asOf,{rankHistory:rows});
   const ids=new Set(output.automaticDecision.historyIds);
   const prediction={...output,id:crypto.randomUUID(),userId:owner,createdAt:now,mode:input.mode,notice:{...n,result:null},
    modelFingerprint:await hash(regressionModel),datasetFingerprint:await hash(historySnapshot.filter(r=>ids.has(r.id)))};
   await put(owner,'prediction',prediction);return reply(prediction);
  }
  if(action==='save'&&req.method==='POST'){const p=await get(owner,'prediction',input.predictionId);need(p,'PREDICTION_NOT_FOUND','예측 기록을 찾을 수 없습니다.');const prior=input.revisionOf?await get(owner,'simulation',input.revisionOf):(await list(owner,'simulation')).filter(r=>r.notice.id===p.notice.id&&r.mode===p.mode).at(-1)||null;const record=makeSimulation({prediction:p,candidateId:input.candidateId,now,userId:owner,revisionOf:prior?.id||null,prior});record.rootId=record.rootId||record.id;await put(owner,'simulation',record);return reply(record,201);}
  if(action==='record'&&req.method==='GET'){const r=await get(owner,'simulation',url.searchParams.get('id')||'');need(r,'RECORD_NOT_FOUND','기록이 없습니다.');const ns=await notices(owner),n=ns.find(n=>n.id===r.notice.id);let result=null;if(n?.result&&r.amountWon!=null)result=evaluateAmount(r.amountWon,n,r.assumedRank);return reply({record:r,result,rateResult:finalRateResult(r,n),priceMapping:n?.result?rankedPrices(n):[],versions:(await list(owner,'simulation')).filter(x=>x.rootId===r.rootId)});}
  if(action==='metrics'&&req.method==='GET'){const ns=await notices(owner);return reply(summarize(await list(owner,'simulation'),ns,{mode:url.searchParams.get('mode')||'live',region:url.searchParams.get('region')||'',from:url.searchParams.get('from')||'',to:url.searchParams.get('to')||''}));}
  if(action==='import'&&req.method==='POST'){
   need(input.schemaVersion===SCHEMA_VERSION&&Array.isArray(input.notices)&&input.notices.length>0&&input.notices.length<=100,'INVALID_IMPORT','bid-compass/1.0 형식으로 한 번에 1~100건을 등록하세요.');
   const accepted:any[]=[],rejected:any[]=[];const seen=new Set();for(let i=0;i<input.notices.length;i++){try{const n=validateNotice(input.notices[i]);need(testMode||n.source.type!=='test-only','TEST_DATA','시험자료는 운영 저장소에 등록할 수 없습니다.');need(!n.result||n.result.publishedAt<=now,'FUTURE_RESULT','미래의 개찰 결과는 등록할 수 없습니다.');need(!seen.has(n.id),'DUPLICATE_NOTICE','입력 파일 안의 공고가 중복됐습니다.');seen.add(n.id);accepted.push(n);}catch(e:any){rejected.push({index:i,number:input.notices[i]?.number,code:e.code||'INVALID_NOTICE',reason:e.message});}}
   const current=await notices(owner);need(new Set([...current.map(n=>n.id),...accepted.map(n=>n.id)]).size<=600,'DATA_LIMIT','이 버전은 최대 600개 공고를 지원합니다.');
   if(accepted.length)await database().batch(accepted.map(n=>statement(owner,'notice',n)));await auditEvent(owner,'import',accepted.length,{rejected,ids:accepted.map(n=>n.id),source:'user-import'});return reply({accepted:accepted.length,rejected});
  }
  if(action==='notice'&&req.method==='GET'){const n=(await notices(owner)).find(n=>n.id===url.searchParams.get('id'));need(n,'NOTICE_NOT_FOUND','공고를 찾을 수 없습니다.');return reply(n);}
  if(action==='collection'&&req.method==='GET'){const ns=await sharedNotices();return reply({schemaVersion:SCHEMA_VERSION,collection:collectionInfo(ns,await dailyStatus()),notices:ns});}
  if(action==='training-plan'&&req.method==='GET'){
   const policy=url.searchParams.get('availabilityPolicy')||RESEARCH_POLICY,ns=await notices(owner);
   const rows=regressionHistory(mergedRankHistory(await list('official:g2b-daily','official-update')),ns,policy);
   return reply(finalRateTrainingPlan(rows,{trainingCount:Number(url.searchParams.get('trainingCount')||60),availabilityPolicy:policy,now}));
  }
  if(action==='train'&&req.method==='POST'){
   need(!input.jobId,'LEGACY_TRAINING_JOB','이전 후보 분류 학습은 종료됐습니다. 회귀 학습을 새로 실행하세요.');
   const ns=await notices(owner),policy=input.availabilityPolicy||RESEARCH_POLICY;
   const rows=regressionHistory(mergedRankHistory(await list('official:g2b-daily','official-update')),ns,policy);
   const artifact={...trainFinalRateModel(rows,{trainingCount:input.trainingCount??60,availabilityPolicy:policy,now,
    version:`ridge-n${input.trainingCount??60}-${now.replace(/\D/g,'')}-${crypto.randomUUID().slice(0,6)}`}),datasetFingerprint:await hash(rows)};
   await put(owner,'model',artifact);await auditEvent(owner,'train-regression',artifact.report.trainCount,{version:artifact.version,algorithm:'Ridge',target:artifact.objective});return reply(artifact);
  }
  if(action==='model'&&req.method==='GET'){
   const m=(await modelVersions(owner)).find(m=>m.version===url.searchParams.get('version'));need(m,'MODEL_NOT_FOUND','저장된 모델이 없습니다.');
   if(m.predictionType==='regression'){if(m.schemaVersion===REGRESSION_VERSION)validateRegressionModel(m);}else validateModel(m);return reply(m);
  }
  if(action==='export'&&req.method==='GET')return reply({schemaVersion:SCHEMA_VERSION,exportedAt:now,notices:await notices(owner),models:await modelVersions(owner),predictions:await list(owner,'prediction'),simulations:await list(owner,'simulation')});
  if(action==='data'&&req.method==='GET')return reply({audits:await audits(owner),patterns:repeatPatterns(await notices(owner))});
  if(action==='lookup'&&req.method==='POST')throw new DomainError('SOURCE_NOT_CONNECTED','나라장터 자동 조회가 연결되지 않았습니다. 공개 웹 수집 또는 공식 API 연동이 필요합니다. 등록된 자료는 계속 사용할 수 있습니다.',503);
  return reply({code:'NOT_FOUND',message:'지원하지 않는 요청입니다.'},404);
 }catch(error:any){if(error instanceof DomainError)return reply({code:error.code,message:error.message},error.status);console.error('Bid Compass request failed:',error?.name);return reply({code:'SERVICE_UNAVAILABLE',message:'서버 처리에 실패했습니다. 숫자로 대체하지 않았습니다. 잠시 후 다시 시도하세요.'},503);}
}
export async function GET(req:Request,ctx:{params:Promise<{action:string}>}){return handler(req,ctx.params);}
export async function POST(req:Request,ctx:{params:Promise<{action:string}>}){return handler(req,ctx.params);}
