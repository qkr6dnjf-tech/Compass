import sys,json,math,hashlib
from pathlib import Path
ROOT=Path(__file__).resolve().parents[2]
sys.path.insert(0,str(ROOT.parent/'.python-tree-libs'))
from joblib import load
from benchmark import SPACES
from features import OUTPUT
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt
import numpy as np
from matplotlib.font_manager import FontProperties
r=json.loads((OUTPUT/'results.json').read_text(encoding='utf-8'));lookup={(x['protocol'],x['method']):x for x in r['results']};models=['RandomForest','CatBoost','XGBoost','LightGBM']
lines=['# 입력 v2: 트리 회귀 비교','',
'기존 버전은 유지하고 `experiment/final-rate-inputs-v2` 브랜치에서 입력과 모델을 분리했다. 기본 브랜치는 변경하지 않았다. 새 화면 경로는 `/inputs-v2`다.','',
'전체 2,287건을 유지했다. 모델 학습에는 공식 예정가격 / 기초금액 × 100을 정답으로 사용했다. 가격순 1~15번이나 투찰 순위의 오차는 아래 성적에 포함하지 않는다.','',
'## 두 입력 구성','',
'- 최근 구간: 요청한 30·100건 평균/표본 표준편차를 사용한다. 필요한 건수가 없으면 해당 통계만 결측이며 공고와 원본 입력은 유지한다.',
'- 누적: 해당 시점까지 이용 가능한 과거 전체의 평균/표본 표준편차를 사용한다. 평균은 1건, 표준편차는 2건부터 계산한다.',
'- 두 구성 모두 같은 지역·발주기관의 누적 과거 건수를 그대로 입력한다. 로그, 스케일링, 목표값 변환, 출력 범위 제한은 없다.',
'- 네 모델에 동일한 학습 자료 기준 one-hot 범주 인코딩을 적용했다. CatBoost는 수치 입력으로 학습했고 별도 범주형 CTR을 사용하지 않았다.','',
'## 공통 평가','',
f'2026년 이전 학습 표본 {r["train_pre2026_count"]:,}건, 최종 평가 공고 {r["test_count"]}건이다. 2024년 하반기·2025년 상반기·하반기 세 검증 구간에서 설정을 선택한 뒤 최종 평가를 계산했다. 각 구성·모델마다 12개 설정, 총 96개 설정 × 3구간 = 288회 튜닝 학습을 했다.',
'하이퍼파라미터 탐색 범위와 횟수는 이 실험에서 정한 값이며 전수 최적화가 아니다. 모든 모델은 네이티브 Python 라이브러리로 학습했다.','',
'### 연초 학습 후 고정','',
'|모델|최근 30·100건 MAE (%p)|누적 MAE (%p)|','|---|---:|---:|']
for model in models:lines.append(f'|{model}|{lookup[("annual","rolling/"+model)]["MAE_pp"]:.6f}|{lookup[("annual","expanding/"+model)]["MAE_pp"]:.6f}|')
lines += ['',f'같은 연초 학습 자료의 평균 MAE: **{lookup[("annual","past_mean")]["MAE_pp"]:.6f}%p**. 이 조건에서는 과거 평균이 모든 트리 모델보다 낮았다.','',
'### 월별 재학습','',
'월별 학습 조건도 점수 계산 전에 계획에 적었다. 모델·입력 구성·하이퍼파라미터를 재선택하지 않고 매월 1일 이전에 이용 가능한 결과로 계수/트리를 다시 학습했다. 통계 입력은 각 공고의 예측 기준시점까지 갱신한다. 평균 기준선도 같은 월초 학습 자료로 고정한다. 공고별 이용 가능한 과거 전체 평균도 별도 CSV 성적으로 남겼다.','',
'|모델|최근 30·100건 MAE (%p)|누적 MAE (%p)|','|---|---:|---:|']
for model in models:lines.append(f'|{model}|{lookup[("monthly","rolling/"+model)]["MAE_pp"]:.6f}|{lookup[("monthly","expanding/"+model)]["MAE_pp"]:.6f}|')
c=r['champion'];name=c['variant']+'/'+c['model'];selected=lookup[('monthly',name)];ci=selected['vs_mean']
lines += ['',f'같은 월초 자료 평균의 MAE: **{lookup[("monthly","past_mean")]["MAE_pp"]:.6f}%p**. 월별 조건의 관측 최저값은 누적 XGBoost의 **{selected["MAE_pp"]:.6f}%p**다.',
f'평균 대비 MAE 차이는 {ci["difference_pp"]:+.6f}%p, 월 단위 묶음 부트스트랩 2,000회의 95% 구간은 [{ci["lower95_pp"]:+.6f}, {ci["upper95_pp"]:+.6f}]%p다. 0을 포함하므로 개선이 확실하다고 판단하지 않는다.',
'최근/누적 중 어느 쪽이 항상 좋은 것은 아니었다. 월별 평가에서 RF·CatBoost는 최근 구간 쪽, XGBoost·LightGBM은 누적 쪽의 수치가 더 낮았다.','',
'## 사이트에 연결한 모델','',
f'2026년 이전 검증으로 선택한 모델은 **{c["variant"]} / {c["model"]}**, 검증 MAE는 {c["validation_MAE_pp"]:.6f}%p다. 최종 평가 결과를 보고 선택을 바꾸지 않았다.',
'```json',json.dumps(c['params'],ensure_ascii=False,indent=2),'```',
f'미래 공고 화면에는 이 설정으로 현재 이용 가능한 2,287건을 다시 학습한 모델을 연결했다. 과거 공고는 별도의 월별 평가 기록으로 보여 주며 최신 모델로 재예측하지 않는다. 사이트 입력/추론을 실제 Python 모델과 2,287건 전체에서 대조했고 예측값 최대 차이는 {json.loads((OUTPUT/"portable-audit.json").read_text())["maxPredictionGap"]}이다. 이는 구현 일치 검사이며 예측 정확도를 뜻하지 않는다.','',
'## 자료의 한계','',
'- 발주기관·업종·개찰 예정일 확인: 393건. 이 중 39건은 2025년, 354건은 2026년이다. 나머지 1,894건은 해당 입력을 결측으로 유지했다.',
'- 확인된 393건에서는 수요기관이 모두 발주기관과 같았다. 다른 수요기관을 입력받는 기능은 있지만 그 효과를 이 자료로 학습·평가했다고 주장할 수 없다.',
'- 미확인 개찰 예정일을 실제 개찰시각으로 바꾸지 않았다. 과거 예측 기준시각이 없는 공고에서만 실제 개찰시각을 시간순 검증의 연구용 기준으로 썼다.',
'- 결과 이용 가능 시점은 개찰 후 7일이라는 가정이다. 실제 공개시각 검증이 아니다.',
'- 2026년 자료는 이전 실험에도 사용됐다. 새 외부 검증 자료는 아니다.',
'- 기관 메타데이터가 오래된 자료 대부분에 없어 기관 변수의 효과를 확정하기 어렵다.','',
'## 재현','',
'Python 3.10에서 기록된 라이브러리 버전은 다음과 같다.','```json',json.dumps(r['versions'],indent=2),'```','',
'```sh','python -m pip install -r scripts/inputs-v2/requirements.txt','python scripts/inputs-v2/benchmark.py','python scripts/inputs-v2/export_model.py','node scripts/inputs-v2/verify-portable.mjs','python scripts/inputs-v2/audit.py','```','',
'원자료를 다시 연결할 때는 `python scripts/inputs-v2/features.py`를 먼저 실행한다. 이 명령은 같은 상위 작업 폴더의 기존 수집 캐시가 필요하다. 저장된 `data/final-rate-inputs-v2.json`으로 학습과 비교는 그대로 재현할 수 있다.',
'캐시는 데이터·계획·코드·라이브러리 버전이 일치할 때만 재사용한다. 현재 결과의 최초 실행 데이터 식별자는 results.json에 보존했다.','',
'[입력별 CSV: 최근 구간](features-rolling.csv) · [누적](features-expanding.csv) · [공고별 예측](holdout-predictions.csv) · [전체 성적](model-comparison.csv) · [설정 계획](experiment-plan.json) · [튜닝 전체 기록](hyperparameter-trials.json) · [최종 평가 전 선택값](selected-before-test.json) · [원자료 보유 현황](metadata-coverage.json) · [검산](audit.json)','',
'![MAE 비교](model-comparison.png)','']
(OUTPUT/'README.md').write_text('\n'.join(lines),encoding='utf-8')
(OUTPUT/'search-spaces.json').write_text(json.dumps(SPACES,indent=2),encoding='utf-8')
def safe(v):
 if isinstance(v,dict):return {k:safe(x) for k,x in v.items()}
 if isinstance(v,(list,tuple)):return [safe(x) for x in v]
 if isinstance(v,float) and not math.isfinite(v):return str(v)
 if v is None or isinstance(v,(str,int,float,bool)):return v
 return str(v)
params={}
for path in (OUTPUT/'models').glob('pre2026-*.joblib'):
 artifact=load(path);model=artifact['model'];params[path.name]=safe(model.get_all_params() if hasattr(model,'get_all_params') else model.get_params())
(OUTPUT/'fitted-parameters.json').write_text(json.dumps(params,ensure_ascii=False,indent=2),encoding='utf-8')
plt.rcParams.update({'font.family':'Malgun Gothic','axes.unicode_minus':False})
fig,axes=plt.subplots(1,2,figsize=(12,4.5),layout='constrained',sharex=True,sharey=True)
all_values=[x['MAE_pp'] for x in r['results']];limits=(min(all_values)-.004,max(all_values)+.008)
for ax,protocol,title in zip(axes,['annual','monthly'],['연초 학습 후 고정','매월 재학습']):
 for variant,offset,color,lbl in [('rolling',-.12,'#789a89','최근 30·100건'),('expanding',.12,'#245d45','누적')]:
  values=[lookup[(protocol,variant+'/'+m)]['MAE_pp'] for m in models];positions=np.arange(4)+offset
  ax.scatter(values,positions,c=color,label=lbl,s=45)
  for value,y in zip(values,positions):ax.text(value+.0005,y,f'{value:.5f}',va='center',fontsize=8)
 ax.axvline(lookup[(protocol,'past_mean')]['MAE_pp'],c='#a76128',ls='--',label='같은 학습 자료 평균')
 ax.set_yticks(np.arange(4),models);ax.set_ylim(3.5,-.5);ax.set_title(title);ax.set_xlim(*limits);ax.grid(axis='x',alpha=.15);ax.set_xlabel('최종 사정률 MAE (%p, 낮을수록 좋음)')
fig.legend(*axes[0].get_legend_handles_labels(),loc='outside lower center',ncol=3)
fig.savefig(OUTPUT/'model-comparison.png',dpi=180);plt.close(fig)
print('Rendered report, model settings and figure.')
