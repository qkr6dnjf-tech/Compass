# 입력 v2

작업 브랜치는 `experiment/final-rate-inputs-v2`, 기준 커밋은 `4edd501`입니다. 기존 Ridge 버전의 파일은 그대로 두고 새 모듈·API·화면을 추가했습니다. 공개 사이트와 기존 PR #3에 덮어쓰지 않습니다.

## 버전 구성

- 기존 화면/API: `/`, `/api/predict`. 기존 동작을 유지합니다.
- 새 화면/API: `/inputs-v2`, `/api/inputs-v2`.
- 입력 계산·사이트 추론: `lib/tree-inputs-v2.mjs`.
- 데이터 연결·학습·모델 내보내기: `scripts/inputs-v2/`.
- 비교 결과: [보고서](analysis/inputs-v2/README.md), [공고별 예측 CSV](analysis/inputs-v2/holdout-predictions.csv).

## 입력

원본 범주형은 지역, 발주기관, 수요기관, 입찰 업종 네 개입니다. 수요기관은 발주기관과 다를 때만 입력합니다. 확인되지 않은 기관을 지역명이나 다른 값으로 채우지 않습니다. 기관명이 같은지 비교할 때 양쪽 공백을 정리하며, 기관 이름 변경을 추정해 합치거나 유사 이름을 임의 병합하지 않습니다. 기관 코드도 원자료에 보존하지만 모델의 입력·기관 통계 그룹에는 기관명을 사용합니다.

기초금액은 원 단위 숫자 그대로입니다. 개찰 예정 월은 `sin(2π×(월−1)/12)`, `cos(2π×(월−1)/12)` 두 값, 요일은 월요일 0~일요일 6, 연도는 네 자리 숫자입니다. 예정시각이 없으면 달력 입력은 결측이며 실제 개찰시각으로 대신하지 않습니다.

숫자 입력에는 로그와 표준화를 적용하지 않습니다. 지역·기관·업종은 학습 자료만으로 만든 one-hot 인코딩을 네 모델에 공통 적용하고, 처음 보는 범주는 모두 0으로 인코딩합니다. 원자료의 기관명은 모델 학습 전에 임의의 크기 순서 숫자로 바꾸지 않습니다. 동일 기관이라 생략한 수요기관과 미확인 수요기관은 인코더의 결측 범주로 처리합니다. 확인된 기관이 다른 경우의 원문 이름은 그대로 둡니다.

## 비교하는 통계 두 종류

| 최근 구간 | 누적 |
|---|---|
| rate_mean_30, rate_std_30 | rate_mean_all, rate_std_all |
| rate_mean_100, rate_std_100 | 위의 누적 전역 통계로 통합 |
| region_mean_30, region_std_30 | region_mean_all, region_std_all |
| agency_mean_30, agency_std_30 | agency_mean_all, agency_std_all |
| region_history_count | region_history_count |
| agency_history_count | agency_history_count |

최근 구간은 필요한 30·100건이 없으면 해당 평균·표준편차만 결측입니다. 공고 행과 원본 입력은 남깁니다. 누적 방식은 평균 1건, 표본 표준편차 2건부터 계산합니다. 표준편차 분모는 `n−1`입니다. 전체 평균으로 대체하지 않습니다.

지역·기관 과거 공고 수는 사용 가능한 누적 자료의 실제 건수입니다. 알려진 기관인데 과거 이력이 없으면 0, 기관 자체가 미확인이면 건수도 결측입니다. 기관 미확인 공고를 한 기관으로 모아 통계를 계산하지 않습니다.

인코딩 전 열 수는 최근 구간 19개, 누적 17개입니다. 범주형 one-hot 인코딩 뒤의 열 수는 각 학습 구간에 실제 등장한 범주 수에 따라 달라집니다. 사용자 요청에 없던 제목 키워드·가격순 1~15 통계·건수 로그는 추가하지 않았습니다.

## 모델과 평가

RandomForest는 scikit-learn, CatBoost·XGBoost·LightGBM은 각각 해당 네이티브 라이브러리로 학습합니다. 제곱오차 계열 손실로 학습하고, 최종 사정률 MAE로 설정을 선택합니다. 각 모델과 통계 구성별 12개 설정, 3개 시간순 구간을 비교합니다. 시드는 20261128, 비교 작업은 2개, 모델당 CPU 스레드는 2개입니다.

[실험 계획](analysis/inputs-v2/experiment-plan.json)에 모든 고정 규칙을 기록했습니다. [탐색 범위](analysis/inputs-v2/search-spaces.json)와 [실제 학습 라이브러리 설정](analysis/inputs-v2/fitted-parameters.json)도 확인할 수 있습니다. 지정하지 않은 라이브러리 기본값은 기록된 라이브러리 버전의 값이며, 튜닝하지 않은 값까지 최적이라고 주장하지 않습니다.

2026년 이전의 세 구간에서 입력 구성·모델·하이퍼파라미터를 선택하고 같은 2026년 공고 354건을 최종 평가합니다. 연초 고정과 월별 재학습은 점수를 보기 전부터 별도 조건으로 정했습니다. 최종 평가 성적으로 모델을 다시 고르지 않습니다. 수치 출력은 97~103으로 자르지 않고 반올림 전 값으로 오차를 계산합니다.

원 단위 입력을 유지해도 트리 알고리즘의 내부 구간화·분할과 부동소수점 정밀도가 없어지는 것은 아닙니다. RF·XGBoost·CatBoost의 사이트 추론은 각 네이티브 모델의 float32 입력/경계 동작을 따르고, LightGBM은 해당 모델의 double 비교와 결측 분기를 따릅니다. one-hot 범주 인코딩을 공통으로 사용하므로 CatBoost의 별도 범주형 CTR 기능은 사용하지 않았습니다. 네 라이브러리 예측값과 결측·새 범주를 포함해 대조했습니다.

## 자료 보유 범위

전체 2,287건 중 발주기관·업종·개찰 예정일을 확인한 것은 393건입니다. 나머지 1,894건은 해당 값을 결측으로 유지했습니다. 확인된 393건의 수요기관은 모두 발주기관과 같아 다른 기관의 효과는 검증하지 못했습니다. 2026년 이전에 기관 정보가 있는 자료는 39건뿐이므로, 모델의 기관 변수 효과를 강하게 해석하지 않습니다.

과거 결과 이용시점은 개찰 후 7일이라는 연구 가정입니다. 과거 예측시각이 확인된 정규화 공고는 그 시각을 사용하고, 없는 공고는 실제 개찰시각을 연구용 기준으로 사용합니다. 대상 공고의 결과와 그 시점 이후 결과는 과거 통계에서 제외합니다. 월·요일·연도 입력에 쓰는 개찰 예정일은 이 연구용 기준시각과 별개입니다.

## 화면에서의 예측

과거 공고 화면은 월별 평가 때 저장한 예측값을 보여 줍니다. 최신 모델로 과거 정답을 다시 예측하지 않습니다. 새 공고 입력은 앞으로 개찰할 공고만 받으며, 사전에 선택된 설정으로 현재 자료 2,287건을 다시 학습한 모델을 씁니다. 새 버전 화면은 기존 모의투찰 기록을 덮어쓰지 않습니다. 새 공고 입력과 예측값은 서버 저장소에 기록하지 않고 응답으로만 돌려줍니다.

## 실행

기존 개발 환경에서 `npm run dev -- --port 5183`을 실행한 뒤 `/inputs-v2`로 접속합니다. 이 저장소의 실행 스크립트는 5173 기본값을 먼저 주므로 실제 Local 주소를 확인하세요. Python 패키지는 `scripts/inputs-v2/requirements.txt`에 있습니다. D드라이브의 로컬 전용 라이브러리 폴더가 있으면 실험 코드가 이를 먼저 사용합니다. 기존 Python 환경의 패키지는 바꾸지 않았습니다.

```sh
node --test tests/tree-inputs-v2.test.mjs
node scripts/inputs-v2/verify-portable.mjs
python scripts/inputs-v2/audit.py
```

새 데이터의 원자료 연결에는 기존 수집 캐시가 필요하지만 저장된 버전별 JSON으로 학습과 평가를 재현할 수 있습니다. 학습 코드는 데이터·계획·코드·라이브러리 버전이 바뀌면 캐시를 다시 계산합니다.

새 API의 본문은 최대 20,000자입니다. 미래 예측에는 지역·원 단위 기초금액·발주기관·업종·개찰 예정일시를 입력하고 수요기관은 선택입니다. 출력의 소수점 다섯 자리는 표시 형식이며 정확도 보장이 아닙니다.

## 참고 문서

- [RandomForest 결측값 처리](https://scikit-learn.org/1.7/modules/generated/sklearn.ensemble.RandomForestRegressor.html)
- [CatBoost 수치 결측값 처리](https://catboost.ai/docs/en/concepts/algorithm-missing-values-processing)
- [CatBoost JSON 내보내기](https://catboost.ai/docs/en/features/export-model-to-json)
- [XGBoost 모델 저장](https://xgboost.readthedocs.io/en/stable/tutorials/saving_model.html)
- [LightGBM 결측값 처리](https://lightgbm.readthedocs.io/en/stable/Advanced-Topics.html)
- [LightGBM 4.7.0 분기 구현](https://github.com/microsoft/LightGBM/blob/v4.7.0/include/LightGBM/tree.h)
