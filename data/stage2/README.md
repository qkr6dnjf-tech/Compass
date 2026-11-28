# Stage 2 경쟁자료

2026-11-29 기준 기존 자료를 연결한 초기 데이터다. 신규 웹 수집과 Stage 2 학습은 이번 작업에 포함되지 않았다.

## 파일

- notice-competition.csv는 기존 data/final-rate-history.csv의 2,287행을 유지하고 경쟁정보를 추가한 공고별 표다.
- participant-bids.csv는 공고×업체당 한 행인 투찰 기록 43,698행이다.
- 재생성은 저장소 루트에서 node scripts/stage2/export-competition.mjs를 실행한다.

두 표의 공고 연결 키는 notice, order, classification, rebid_order다. 번호와 차수는 문자열로 읽어 앞자리 0을 보존한다. 기업 식별자는 company_id다.

## 보유 범위

전체 참여업체 자료가 있는 공고는 353건이다. 나머지 1,934건은 competition_data_status=missing으로 표시하고 수치는 빈칸이다. 참여업체 0건으로 채우지 않는다. 원본 public-notices.json의 371건 중 기존 2,287건과 연결되는 353건을 포함했다.

participants_complete는 원본 수집 자료의 전체 업체 확인 플래그다. 이번 작업은 공고 식별자·기초금액·예정가격·업체 중복을 검산한 연결 작업이다. 공식 원문을 이번에 다시 수집해 전체 목록을 독립 검증한 결과는 아니다.

## 참여업체 수

participant_count는 원본에서 목록 완전성이 확인된 공고의 전체 업체 수다. price_valid_count는 목록 완전성과 가격규칙이 확인된 공고의 가격조건 통과 업체 수다. observed_*는 실제 보유한 목록에서 계산한 값이다.

여기서 경쟁 정도는 참여업체 수를 뜻한다. 자사 제외 경쟁업체 수는 자사 company_id가 확정되고 실제 참여 목록에 포함된 경우에 한해 전체 수에서 1을 뺀다. 참가자격 보유업체 수·사전 신청업체 수·낙찰확률 1/N과는 의미가 다르다.

## 업체별 사정률

bid_to_base_pct = 업체 투찰금액 / 기초금액 × 100

a_adjusted_equivalent_rate_pct = ((업체 투찰금액 − A값) / (낙찰하한율 / 100) + A값) / 기초금액 × 100

후자는 해당 금액에 대응하는 A값 조정 환산 사정률이다. 실제 최종 사정률은 예정가격 / 기초금액 × 100이다. equivalent_rate_minus_actual_pp는 환산 사정률에서 실제 최종 사정률을 뺀 %p 차이다. 순공사원가나 정수 절상 제약이 지배적이면 이 역산값을 유일한 업체 선택 사정률로 해석하지 않는다. 업체가 직접 입력한 사정률을 확보한 자료도 아니다. 계산의 기준은 lib/domain.mjs의 comparisonRate다.

## 가격과 순위

price_valid는 기존 thresholdForExpected와 단위·상한·eligible 플래그로 계산했다. 별도의 적격심사 통과를 뜻하지 않는다. official_rank와 official_status는 원본 필드를 보존한다.

minimum_valid_price_won은 현재 구현의 유효 하한이다. lowest_valid_bid_won은 가격조건을 통과한 기존 업체의 최저 금액이다. lowest_valid_gap_won은 최저 유효 투찰금액과 유효 하한 사이 간격이다. lowest_valid_tie_count는 그 금액의 업체 수다. 이것을 최종 낙찰업체·확정 계약금액으로 표시하지 않는다.

하한과 같은 금액의 처리, 순공사원가와 금액단위 계산은 Stage 2 학습 전 해당 공고 규칙과 추가 대조해야 한다. 이번 파일의 계산은 기존 구현을 재사용한 초기 판정이다.

## Stage 2 사용 시점

이번 공고의 실제 참여업체 수·업체별 금액·실제 사정률·최저 유효 투찰가는 개찰 후 정답과 평가에 사용한다. 개찰 전 입력으로 쓰는 경쟁 통계는 result_available_at이 예측시점보다 엄격히 이전인 과거 공고에서만 계산한다. 해당 공고 자체도 제외한다.

예를 들어 과거 동일 기관의 평균 참여업체 수, 과거 하한 부근 투찰 밀도와 최저 유효금액 간격을 입력으로 만들 수 있다. 이번 공고의 실제 참여업체 수는 예상 업체 수 모델의 정답으로 사용한다. 이 파일을 그대로 전 열 입력으로 학습하면 미래 정보가 섞인다.

초기 Stage 2는 공고별 표와 업체별 표를 연결해 후보 금액에 대해 하한 통과·경쟁 최저가 미만·동가 여부를 판정하는 것부터 시작한다. Stage 1 예측값은 해당 공고 이전 자료만으로 생성한 외부 예측이어야 한다.

## 주요 열과 수정 방법

| 파일 | 열 | 의미 |
|---|---|---|
| 공고별 | competition_data_status | complete, partial, missing 등 자료 보유 상태 |
| 공고별 | participant_count | 완전한 목록에서 확인한 전체 참여업체 수 |
| 공고별 | price_valid_count | 확인된 가격조건을 통과한 업체 수 |
| 공고별 | observed_min_bid_rate_pct 등 | 보유 업체의 A값 조정 환산 사정률 최솟값·중앙값·최댓값 |
| 공고별 | lowest_valid_bid_won | 기존 업체 중 최저 유효 투찰금액 |
| 공고별 | lowest_valid_gap_won | 최저 유효금액 − 유효 하한 |
| 공고별 | result_available_at | 결과 공개시각 또는 최초 관측시각 |
| 업체별 | company_id | 원본 공개 업체 식별자 |
| 업체별 | amount_won | 원 단위 실제 제출금액 |
| 업체별 | official_rank / official_status | 원본이 기록한 순위·상태 |
| 업체별 | price_valid | 기존 구현으로 판정한 가격조건 통과 여부 |
| 업체별 | equivalent_rate_minus_actual_pp | 환산 사정률 − 실제 최종 사정률 |
| 업체별 | price_minus_minimum_won | 제출금액 − 유효 하한 |

금액 단위는 원, 사정률은 %, 두 사정률의 차이는 %p다. observed_min_bid_rate_pct, observed_median_bid_rate_pct, observed_max_bid_rate_pct는 무효 업체도 포함한 전체 보유 목록의 환산 사정률 통계다.

CSV를 직접 수정할 때는 해당 공고 키, 근거 원문, 확인시각을 함께 점검한다. 업체 행을 바꾸면 공고별 건수와 통계도 함께 갱신한다. 수정 근거는 커밋 설명에 남긴다. 재생성 스크립트는 원본 data/public-notices.json을 읽어 두 CSV를 덮어쓰므로, 영구 정정은 원본 수집자료에도 반영한 뒤 재생성하는 방식을 권장한다.

작은 파일은 GitHub 편집 기능으로 수정할 수 있다. 업체별 CSV는 약 8.6MB이므로 웹 미리보기나 편집 한도에 걸리면 저장소를 내려받아 수정하고 브랜치에서 커밋·PR을 생성한다. UTF-8 BOM 인코딩을 유지하고 차수의 앞자리 0을 보존한다.

