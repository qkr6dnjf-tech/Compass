import history from '../../../data/final-rate-inputs-v2.json';
import model from '../../../data/tree-model-inputs-v2.json';
import report from '../../../data/tree-report-inputs-v2.json';
import {inputsV2Features,predictTreeV2} from '../../../lib/tree-inputs-v2.mjs';
import {checkWriteOrigin} from '../../../lib/browser-identity.mjs';
import {need,DomainError} from '../../../lib/domain.mjs';
export const dynamic='force-dynamic';
const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
export async function GET(){
 const byId=new Map(history.map(r=>[r.id,r]));
 return Response.json({...report,model:{kind:model.kind,variant:model.variant,trainingCount:model.trainingCount,trainedUntil:model.trainedUntil,dataIdentity:model.dataIdentity},
  cases:report.historical_predictions.map(p=>({...p,notice:byId.get(p.notice_id)}))},{headers});
}
export async function POST(req:Request){
 try{
  checkWriteOrigin(req);need((req.headers.get('content-type')||'').startsWith('application/json'),'INVALID_CONTENT','JSON 요청이 필요합니다.');
  const text=await req.text();need(text.length<=20000,'REQUEST_TOO_LARGE','입력값이 너무 깁니다.');
  let body:any;try{body=JSON.parse(text);}catch{throw new DomainError('INVALID_JSON','JSON 형식을 확인하세요.');}
  const now=new Date().toISOString(),scheduled=String(body.scheduled_opening_at||'');
  const scheduledMs=Date.parse(/(?:Z|[+-]\d\d:\d\d)$/.test(scheduled)?scheduled:scheduled+'+09:00');
  need(Number.isFinite(scheduledMs)&&scheduledMs>Date.parse(now),'FUTURE_NOTICE_REQUIRED','미래 공고의 개찰 예정일시를 입력하세요. 과거 공고는 아래 평가 결과에서 확인할 수 있습니다.');
  need(typeof body.ordering_agency==='string'&&body.ordering_agency.trim().length>0,'AGENCY_REQUIRED','발주기관을 입력하세요.');
  need(typeof body.industry==='string'&&body.industry.trim().length>0,'INDUSTRY_REQUIRED','입찰 업종을 입력하세요.');
  need(Date.parse(model.trainedUntil)<=Date.parse(now),'MODEL_AFTER_TARGET','모델 학습시점 이후 공고만 예측할 수 있습니다.');
  const target={id:'future:'+crypto.randomUUID(),region:body.region,base_won:Number(body.base_won),ordering_agency:body.ordering_agency,
   demand_agency:body.demand_agency||null,industry:body.industry,scheduled_opening_at:new Date(scheduledMs).toISOString(),reference_at:now};
  const features=inputsV2Features(target,history,model.variant),prediction=predictTreeV2(model,features.values);
  return Response.json({schema:'final-rate-inputs-v2',predictionType:'regression',model:model.kind,variant:model.variant,
   predictedFinalRate:prediction,displayRate:prediction.toFixed(5),input:target,features:features.values,historyCount:features.historyCount,
   trainedUntil:model.trainedUntil,trainingCount:model.trainingCount,dataIdentity:model.dataIdentity},{headers});
 }catch(error:any){if(error instanceof DomainError)return Response.json({code:error.code,message:error.message},{status:error.status,headers});throw error;}
}
