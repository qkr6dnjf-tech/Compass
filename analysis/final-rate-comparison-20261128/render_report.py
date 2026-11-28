"""Render the comparison after every method has finished final-rate evaluation."""
import json
from pathlib import Path
import numpy as np
import pandas as pd
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt
import matplotlib.dates as mdates

HERE=Path(__file__).resolve().parent
r=json.loads((HERE/'results.json').read_text(encoding='utf-8'))
audit=json.loads((HERE/'audit.json').read_text(encoding='utf-8'))
lookup={row['method']:row for row in r['results']}
chosen=r['preselected_direct']
names=['past_mean_all',chosen,'DNBP','DNBP_history']
labels={'past_mean_all':'과거 누적 평균',chosen:f'최종 사정률 직접 예측 ({chosen})','DNBP':'DNBP 핵심 구조 재현','DNBP_history':'DNBP + 동일 과거 특성'}
frame=pd.read_csv(HERE/'final-rate-predictions.csv',encoding='utf-8-sig')
pd.DataFrame([{'방식':labels[n],'평가공고수':r['test_count'],'최종사정률_MAE_pp':lookup[n]['MAE_pp'],
              '최종사정률_RMSE_pp':lookup[n]['RMSE_pp'],'오차0.10pp이내비율':lookup[n]['within_0_10_pp']} for n in names]).to_csv(
    HERE/'최종사정률_비교표.csv',index=False,encoding='utf-8-sig',float_format='%.9f')
plt.rcParams.update({'font.family':'Malgun Gothic','axes.unicode_minus':False,'font.size':10})
colors={'past_mean_all':'#64736b',chosen:'#21685a','DNBP':'#b96e33','DNBP_history':'#7763a8'}
order=sorted(names,key=lambda n:lookup[n]['MAE_pp'])
fig,axes=plt.subplots(1,2,figsize=(14,5.4),layout='constrained',gridspec_kw={'width_ratios':[1,1.35]})
axes[0].barh([labels[n] for n in order],[lookup[n]['MAE_pp'] for n in order],color=[colors[n] for n in order])
axes[0].invert_yaxis()
for i,n in enumerate(order):axes[0].text(lookup[n]['MAE_pp']+.004,i,f"{lookup[n]['MAE_pp']:.5f}",va='center')
axes[0].set_xlim(0,max(lookup[n]['MAE_pp'] for n in names)*1.22)
axes[0].set_xlabel('최종 사정률 평균 절대오차 (%p, 낮을수록 좋음)')
axes[0].set_title('연초 학습 모델 고정 · 동일 공고 354건')
base=frame[frame.method=='past_mean_all'].sort_values(['opened','notice_id'])
axes[1].scatter(pd.to_datetime(base.opened),base.actual_final_rate_percent,s=13,alpha=.65,color='#263e39',label='실제 최종 사정률',zorder=3)
for n in names:
    f=frame[frame.method==n].sort_values(['opened','notice_id'])
    axes[1].plot(pd.to_datetime(f.opened),f.predicted_final_rate_percent,color=colors[n],lw=1.1,label=labels[n])
axes[1].set_ylabel('최종 사정률 (%)')
axes[1].set_title('연초 모델 고정 조건의 실제값·예측값')
axes[1].xaxis.set_major_locator(mdates.MonthLocator(interval=2));axes[1].xaxis.set_major_formatter(mdates.DateFormatter('%y.%m'))
axes[1].grid(alpha=.18);axes[1].legend(fontsize=8,loc='best')
fig.savefig(HERE/'final-rate-comparison.png',dpi=180)
plt.close(fig)

lines=['# 최종 사정률 예측 방식 비교','',
'평가 대상은 공고별 최종 사정률 = 공식 예정가격 ÷ 기초금액 × 100이다. 가격순 1~15위 각각의 오차는 이 보고서의 성적에 포함하지 않는다.','',
f"기존 공고 {r['source_count']:,}건을 그대로 사용했고 공식 예정가격을 원자료와 결합했다. 누락·공고 제외 없이 같은 354건을 모든 방법에 평가했다.",
f"최종 평가 기간: {r['test_from']} ~ {r['test_to']}. 모델 학습 공고 수의 상한은 {r['train_count']:,}건이다.",'',
'## 비교 결과','',
'|방식|최종 사정률 MAE (%p)|RMSE (%p)|0.10%p 이내 비율|',
'|---|---:|---:|---:|']
for n in order:
    row=lookup[n]
    lines.append(f"|{labels[n]}|{row['MAE_pp']:.6f}|{row['RMSE_pp']:.6f}|{100*row['within_0_10_pp']:.1f}%|")
lines += ['',f"세 가지 기본 방식 중 최종 평가에서 가장 낮은 MAE: **{labels[min(['past_mean_all',chosen,'DNBP'],key=lambda n:lookup[n]['MAE_pp'])]}**.",
    f"직접 예측 모델은 2026년 평가 전에 **{chosen}**를 선택했다. RF·SVR·kNN·ANN·Ridge·ElasticNet 각각의 설정을 세 과거 구간에서 최종 사정률 MAE로 비교했다.",'',
'## 과거 평균 대비 차이','',
'음수이면 해당 방법의 MAE가 과거 평균보다 낮다. 월 단위 묶음 부트스트랩 3,000회로 계산했다. 95% 구간이 0을 포함하면 이 결과에서 뚜렷한 오차 개선이 확인됐다고 해석하지 않는다.','',
'|방식|MAE 차이 (%p)|95% 구간|','|---|---:|---|']
for n in names[1:]:
    ci=lookup[n]['paired_vs_mean'];lo,hi=ci['month_block_bootstrap_95pct']
    lines.append(f"|{labels[n]}|{ci['MAE_difference_vs_mean_pp']:+.6f}|[{lo:+.6f}, {hi:+.6f}]|")
lines += ['', '## 데이터와 시간순 검증','',
'- 2,211개 공고의 공식 예정가격을 기존 수집 원자료에서 찾아 연결했다. 네 선정 예비가격의 평균과 공식 예정가격 사이 금액 차이는 최대 약 0.01원이다. 기초금액이 1,969원인 단가 공고도 제외하지 않고 공식 예정가격을 정답으로 유지했다.',
'- 처음 60개는 과거 통계 입력을 만들 선행 자료다. 이후 공통 2,151개 공고에서 모델 학습·검증·평가 대상을 구성했다. 과거 평균도 이 공통 공고 집합의 이전 결과만 사용한다.',
'- 설정 선택: 2024년 하반기, 2025년 상반기, 2025년 하반기의 세 구간. 각 구간 시작 7일 이전 공고만 학습한다.',
'- 2026년은 이번 설정 선택에 사용하지 않았다. 다만 이전 실험에서도 사용한 기간이므로 완전히 새로 수집한 외부 검증 자료는 아니다.',
'- ML 가중치는 각 검증 구간 시작 전, 최종 평가는 2026년 시작 전에 고정한다. 과거 통계 입력과 누적 평균은 각 공고 기준으로 7일이 넘게 지난 자료만 갱신해서 쓴다.',
'- 2026년 이전에 고정한 과거 평균(past_mean_frozen), 기간·지역을 과거 검증에서 선택한 평균(past_mean_tuned)도 별도 CSV에 함께 공개했다.',
'- 원자료 대부분의 실제 투찰 마감시각·최초 공개시각을 확인하지 못했으므로, 개찰시각을 예측 기준시점으로 삼고 개찰 후 7일부터 자료를 이용할 수 있다고 가정했다. 실전 마감시각을 검증한 성적이 아니다.',
'- 모든 입력·출력 표준화는 학습 공고에만 적합한다. 오차는 반올림 전 예측값으로 계산하며 표시 자릿수와 예측 정확도는 구분한다.','',
'## 모델과 DNBP 재현 범위','',
f"직접 예측은 입찰 전 공고 정보와 당시 이용 가능한 과거 가격·최종 사정률 통계 {r['feature_count']}개를 사용해 최종 사정률 하나를 출력한다.",
'DNBP 핵심 구조 재현은 기초금액에 97~103% 균등 사정률 15개를 곱한 입력으로 선정될 네 사정률을 회귀하고, 네 예측값의 산술평균을 최종 사정률로 사용한다. 전체 15개 입력 또는 논문 최상위 조합 a,g,h,i,j,k를 비교했다. 같은 예가 범위에서는 이 입력들이 기초금액의 상수배이므로 표본 간 입력 행렬의 선형 차원은 1이다.',
'논문은 층별 노드 수·옵티마이저 등 세부 설정이 충분히 제시되지 않아 완전 동일 재현을 주장하지 않는다. 은닉층 네 개(각 16·32·64노드), ReLU·tanh, 정규화 강도, 학습률 등을 사전에 정한 범위에서 튜닝했다. 선정 네 출력은 높은 가격순으로 정렬해 정답을 일관되게 만들었다. 최종 평가에는 일반적인 MAE·RMSE를 사용했으며 논문의 비표준 식(2)을 그대로 사용하지 않았다.',
'DNBP_history는 직접 예측과 동일한 과거 특성을 넣는 추가 비교다. 원문 DNBP와 구분하며, 입력 정보 차이를 줄인 네 출력 신경망의 결과를 확인하기 위한 것이다.',
'학습 공고 수 후보는 30·60·200·전체다. 각 모델 32개 설정 × 3구간, 전체 8개 모델군에서 768회 튜닝 학습을 수행했다. 탐색한 설정 중에서 고른 결과이며 전체 가능한 설정의 전수 최적화를 뜻하지 않는다.','',
'## 선택된 세부 설정','']
for name in [chosen,'DNBP','DNBP_history']:
    c=r['best_configurations'][name]
    lines += [f'### {name}','',f"학습 공고 수: {c['window'] or '전체'}",f"과거 검증 최종 사정률 MAE: {c['validation_final_MAE_pp']:.6f}%p",'',
        '```json',json.dumps(c['params'],ensure_ascii=False,indent=2),'```','']
    if c.get('input_indices') is not None:lines += [f"균등 가격 입력 인덱스(0부터): {c['input_indices']}",'']
    fit=lookup[name]['fit']
    if c['kind'] in ['ANN','DNBP']:
        lines += [f"최종 적합 반복 수: {fit['iterations']}. 반복 한도 도달 여부: {fit['iteration_limit']}.",'']
lines += ['## 파일과 재현','',
'- dataset.json: 2,211개 공고의 공식 예정가격, 선정 네 가격, 출처 경로, 기존 가격 자료.',
'- experiment-plan.json / selected-before-final-evaluation.json: 데이터 해시·평가 계획·2026년 평가 전 선택한 설정.',
'- method-comparison.csv: 모든 직접 모델 및 기준선의 최종 사정률 오차.',
'- final-rate-predictions.csv: 같은 354개 공고에서 각 방법의 최종 사정률 실제값·예측값·오차.',
'- dnbp-four-output-predictions.csv: DNBP의 네 출력과 그 평균. 실제 선정 번호를 예측한 적중 성적이 아니다.',
'- monthly-comparison.csv: 월별 최종 사정률 오차.',
'- hyperparameter-trials.json / trials/: 모든 설정의 과거 검증 오차와 학습 진단.',
'- audit.json: 공식 최종값·오차·동일 평가 공고·DNBP 네 값 평균을 독립 재계산한 검사 결과.',
'- model-*-pre2026.joblib: 2026년 이전 학습 자료로 적합한 평가용 모델.',
'- final-rate-comparison.png: 공통 공고의 최종 사정률 비교 그림.','',
'```powershell','python run_experiment.py --jobs 4','python audit_results.py','python render_report.py','```','',
'기존 trials/ 결과는 데이터 해시·특성 목록·설정·시드·프로토콜이 같은 경우에만 재사용한다. 학습 로직을 바꾸면 PROTOCOL 값을 갱신하거나 새 실험 폴더를 사용해야 한다.',
'[DNBP 원문](https://koreascience.kr/article/JAKO202305062334676.pdf)', '']
monthly_path=HERE/'monthly-refit-results.json'
if monthly_path.exists():
    monthly=json.loads(monthly_path.read_text(encoding='utf-8'))
    ml={row['method']:row for row in monthly['results']}
    ml_labels={**labels,'RF':'RF (평가 결과에서 관측한 추가 모델)','ElasticNet':'ElasticNet (평가 결과의 직접 모델 최저값)'}
    show=list(dict.fromkeys(['past_mean_all',chosen,'DNBP','DNBP_history','RF','ElasticNet']))
    lines += ['', '## 갱신 주기를 맞춘 추가 비교','',
        '위 연초 동결 결과를 확인한 뒤, 평균만 계속 갱신되는 조건의 영향을 확인하기 위해 추가한 민감도 분석이다. 모델 종류·학습 공고 수·하이퍼파라미터는 앞서 2026년 이전에 선택한 값을 그대로 유지했고 재튜닝하지 않았다.',
        '이번에는 세 방식 모두 매월 1일에 같은 공통 과거 공고 집합으로 갱신한다. 학습 자료와 예측에 쓰는 과거 통계 입력도 동일한 월초 기준시점에 고정하고 7일 유예를 적용한다. 직접 회귀의 역사적 학습 입력에도 같은 월초 기준을 적용했다.',
        '새로운 독립 외부 검증이나 사전에 등록한 주 분석으로 해석하지 않는다. 최초 결과를 대체하지 않고 함께 공개한다.', '',
        '|방식|최종 사정률 MAE (%p)|RMSE (%p)|평균 대비 MAE 차이의 95% 구간|','|---|---:|---:|---|']
    for n in show:
        lo,hi=ml[n]['paired_vs_mean']['month_block_bootstrap_95pct']
        lines.append(f"|{ml_labels[n]}|{ml[n]['MAE_pp']:.6f}|{ml[n]['RMSE_pp']:.6f}|[{lo:+.6f}, {hi:+.6f}]|")
    lines += ['', 'RF·ElasticNet 행은 같은 설정의 추가 관측 결과다. 직접 예측의 사전 선택 모델은 Ridge이며, 2026년 결과를 보고 RF나 ElasticNet으로 선택을 바꾼 것이 아니다.',
        'monthly-refit-predictions.csv와 monthly-refit-results.json에 공고별 예측값과 독립 재계산 결과를 저장했다. 재현 명령: `python monthly_refit_check.py`.', '']
    pd.DataFrame([{'방식':ml_labels[n],'평가공고수':354,'최종사정률_MAE_pp':ml[n]['MAE_pp'],
                  '최종사정률_RMSE_pp':ml[n]['RMSE_pp']} for n in show]).to_csv(
        HERE/'월별재학습_최종사정률_비교표.csv',index=False,encoding='utf-8-sig',float_format='%.9f')
    fig,ax=plt.subplots(figsize=(10,4.7),layout='constrained')
    primary_show=['past_mean_all',chosen,'DNBP']
    positions=np.arange(3)
    ax.barh(positions-.18,[lookup[n]['MAE_pp'] for n in primary_show],height=.34,label='연초 모델 고정',color='#a8b8af')
    ax.barh(positions+.18,[ml[n]['MAE_pp'] for n in primary_show],height=.34,label='월별 동일 기준 갱신',color='#286751')
    for i,n in enumerate(primary_show):
        ax.text(lookup[n]['MAE_pp']+.003,i-.18,f"{lookup[n]['MAE_pp']:.5f}",va='center',fontsize=9)
        ax.text(ml[n]['MAE_pp']+.003,i+.18,f"{ml[n]['MAE_pp']:.5f}",va='center',fontsize=9)
    ax.set_yticks(positions,[labels[n] for n in primary_show]);ax.invert_yaxis()
    ax.set_xlim(0,max(lookup[n]['MAE_pp'] for n in primary_show)*1.2)
    ax.set_xlabel('최종 사정률 평균 절대오차 (%p, 낮을수록 좋음)')
    ax.set_title('같은 공고 354건 · 갱신 조건에 따른 추가 비교')
    fig.legend(*ax.get_legend_handles_labels(),loc='outside lower center',ncol=2)
    fig.savefig(HERE/'refresh-schedule-comparison.png',dpi=180);plt.close(fig)
(HERE/'README.md').write_text('\n'.join(lines),encoding='utf-8')
print('Rendered final-rate comparison figure and report')
