'use client';
import {useEffect,useState} from 'react';
import {Download,RefreshCw} from 'lucide-react';
type Any=any;
const date=(v:Any)=>v?new Date(v).toLocaleDateString('ko-KR',{timeZone:'Asia/Seoul'}):'—';
const error=(v:Any)=>v==null?'—':`${Number(v).toFixed(5)}%p`;

export default function ModelPanel({models,completedCount,busy,onTrain,onDownload,onData}:Any){
 const [countInput,setCountInput]=useState('60'),[plan,setPlan]=useState<Any>(null),[planError,setPlanError]=useState(''),[checking,setChecking]=useState(false),[viewVersion,setViewVersion]=useState('');
 const count=Number(countInput),valid=Number.isInteger(count)&&count>=20&&count<=2000;
 const regressionModels=models.filter((m:Any)=>m.predictionType==='regression'&&m.trainingConfig?.baseAmountTransform==='raw-won'),legacy=models.filter((m:Any)=>m.predictionType!=='regression'||m.trainingConfig?.baseAmountTransform!=='raw-won');
 const selected=regressionModels.find((m:Any)=>m.version===viewVersion)||regressionModels.at(-1);
 useEffect(()=>{setViewVersion(regressionModels.at(-1)?.version||'');},[models.length]);
 useEffect(()=>{
  setPlan(null);setPlanError('');if(!valid){setChecking(false);return;}
  const controller=new AbortController();setChecking(true);
  const timer=setTimeout(async()=>{try{const r=await fetch(`/api/training-plan?trainingCount=${count}`,{cache:'no-store',signal:controller.signal}),body:Any=await r.json();if(!r.ok)throw new Error(body.message);if(!controller.signal.aborted)setPlan(body);}catch(e:Any){if(!controller.signal.aborted)setPlanError(e.message);}finally{if(!controller.signal.aborted)setChecking(false);}},180);
  return()=>{clearTimeout(timer);controller.abort();};
 },[count,valid,completedCount,models.length]);
 return <div className="model-workspace">
  <section className="panel training-panel">
   <div className="section-title"><h2>최종 사정률 학습</h2><span className="tag neutral">개찰자료 {plan?.totalResultCount??completedCount}건</span></div>
   <p className="muted compact">예정가격 ÷ 기초금액 × 100을 학습합니다. 모델은 Ridge 회귀입니다. 기초금액은 원 단위로 입력합니다.</p>
   <div className="training-controls"><div><label className="field-title" id="training-count-label">학습 공고 수</label><div className="count-presets" role="group" aria-labelledby="training-count-label">{[30,60,200].map(n=><button key={n} aria-pressed={count===n} className={count===n?'selected':''} onClick={()=>setCountInput(String(n))}>{n}건</button>)}</div></div><label className="custom-count">직접 입력<div><input type="number" aria-label="학습 공고 수 직접 입력" min="20" max="2000" step="1" value={countInput} onChange={e=>setCountInput(e.target.value)}/><span>건</span></div></label><button className="primary" disabled={!!busy||checking||!valid||!plan?.ready} aria-describedby="training-status" onClick={()=>onTrain(count,'opening-plus-7d')}><RefreshCw size={16} className={busy==='train'?'spin':''}/>{busy==='train'?'회귀 학습 중…':`${valid?count+'건 ':''}학습 실행`}</button></div>
   <div className={`training-readiness ${plan?.ready?'ready':''}`}><div><strong>{checking?'자료 확인 중':planError?'확인 실패':plan?.ready?'학습 가능':'자료 부족'}</strong><span>학습 가능 {plan?.trainingAvailable??'—'}건</span></div><div id="training-status" role="status" className="plan-status">{!valid?'20~2,000 사이의 정수를 입력하세요.':checking?'자료 확인 중…':planError||plan?.reason||'자료 확인 대기'}</div>{!checking&&plan&&!plan.ready&&<button className="text-button" onClick={onData}>자료 확인</button>}</div>
   <div className="training-allocation"><div><span>최근 공고로 학습</span><strong>{valid?count:'—'}<small>건</small></strong></div><span className="allocation-arrow">→</span><div><span>이후 공고로 검증</span><strong>20<small>건</small></strong></div></div>
   {plan?.ready&&<div className="training-period"><span>학습 <b>{date(plan.period.trainFrom)} ~ {date(plan.period.trainEnd)}</b></span><span>검증 <b>{date(plan.period.testFrom)} ~ {date(plan.period.testTo)}</b></span></div>}
   <details className="method-details"><summary>학습 기준</summary><p>입력은 기초금액·지역·공고명·시기와 과거 통계 172개입니다. 출력은 최종 사정률 하나입니다. 기초금액에 로그를 취하지 않고, 학습 자료의 평균·표준편차로 표준화합니다. 정규화 강도는 1,000으로 고정돼 있습니다. 이전 로그 입력 실험의 설정을 유지한 값으로, 원 단위 입력에서 다시 튜닝한 값은 아닙니다.</p><p>검증할 20건은 학습에서 제외합니다. 학습 공고 수를 바꿔도 검증 공고는 같습니다. 과거 통계를 계산할 선행 자료는 학습 건수와 별도입니다.</p><p>공개시각이 확인되지 않은 자료는 개찰 후 7일부터 쓸 수 있다고 가정합니다. 과거 연습에서 당시 사용할 수 있는 저장 모델이 없으면 이전 자료 60건으로 회귀 모델을 학습합니다.</p></details>
  </section>
  <section className="panel model-report"><div className="section-title"><h2>최종 사정률 오차</h2>{regressionModels.length>0&&<select aria-label="검증할 모델 버전" value={selected?.version||''} onChange={e=>setViewVersion(e.target.value)}>{regressionModels.slice().reverse().map((m:Any)=><option key={m.version} value={m.version}>{m.report.trainCount}건 · Ridge · {date(m.createdAt)} · {m.version.slice(-6)}</option>)}</select>}</div>
   {!selected?<div className="plain-empty"><strong>저장된 회귀 모델 없음</strong><p>학습을 실행하면 검증 공고 20건의 오차가 표시됩니다.</p></div>:<><div className="model-report-meta"><span>Ridge 회귀</span><span>학습 {selected.report.trainCount}건</span><span>검증 {selected.report.testCount}건</span><span>{date(selected.report.period.testFrom)} ~ {date(selected.report.period.testTo)}</span></div><div className="table-scroll"><table><thead><tr><th>방식</th><th>MAE</th><th>RMSE</th><th>평균 오차</th><th>검증 건수</th></tr></thead><tbody>{selected.report.comparisons.map((c:Any)=><tr key={c.name}><td>{c.name}</td><td>{error(c.MAE_pp)}</td><td>{error(c.RMSE_pp)}</td><td>{error(c.bias_pp)}</td><td>{c.count}건</td></tr>)}</tbody></table></div><p className="micro">예측 최종 사정률과 실제 최종 사정률의 차이입니다. MAE·RMSE는 낮을수록 좋습니다.</p><details className="method-details"><summary>모델 정보</summary><p>학습 종료 {date(selected.trainingCutoff)} · {selected.version}</p><p>{selected.availability?.note}</p><button className="text-button" onClick={()=>onDownload(selected.version)}><Download size={15}/> 모델 다운로드</button></details></>}
  </section>
  <section className="panel"><div className="section-title"><h2>학습 이력</h2><span className="micro">회귀 모델 {regressionModels.length}개</span></div>{regressionModels.length?<div className="table-scroll"><table><thead><tr><th>학습일</th><th>학습 건수</th><th>검증 기간</th><th/></tr></thead><tbody>{regressionModels.slice().reverse().map((m:Any)=><tr key={m.version}><td>{date(m.createdAt)}</td><td>{m.report.trainCount}건</td><td>{date(m.report.period.testFrom)} ~ {date(m.report.period.testTo)}</td><td><button className="text-button" onClick={()=>setViewVersion(m.version)}>성적 보기</button><button className="icon-button" aria-label={`${m.version} 다운로드`} onClick={()=>onDownload(m.version)}><Download size={15}/></button></td></tr>)}</tbody></table></div>:<p className="muted compact">학습 이력이 없습니다.</p>}
   {legacy.length>0&&<details className="method-details"><summary>이전 모델 {legacy.length}개</summary><p>이 모델들은 현재 사정률 예측에 사용하지 않습니다.</p>{legacy.slice().reverse().map((m:Any)=><p key={m.version}>{date(m.createdAt)} · {m.report.trainCount}건 <button className="text-button" onClick={()=>onDownload(m.version)}>다운로드</button></p>)}</details>}
  </section>
 </div>;
}
