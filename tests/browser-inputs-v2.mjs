import {homedir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {mkdirSync,writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const {chromium}=await import(process.env.BID_COMPASS_PLAYWRIGHT_MODULE||pathToFileURL(join(homedir(),'.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs')).href);
const base=process.env.BID_COMPASS_TEST_URL||'http://127.0.0.1:5183';
const browser=await chromium.launch({channel:'msedge',headless:true});mkdirSync('outputs',{recursive:true});
try{
 const page=await browser.newPage({viewport:{width:1440,height:1050}}),errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(base+'/inputs-v2',{waitUntil:'networkidle',timeout:90000});
 await page.getByRole('heading',{name:'최종 사정률 · 트리 모델 비교'}).waitFor();
 const response=await page.request.get(base+'/api/inputs-v2');assert(response.ok(),await response.text());const data=await response.json();
 assert.equal(data.schema,'final-rate-inputs-v2');assert.equal(data.test_count,354);assert.equal(data.cases.length,354);assert.equal(data.model.kind,'XGBoost');assert.equal(data.model.variant,'expanding');
 await page.getByLabel('평가 갱신 조건').selectOption('monthly');await page.getByText(/0을 포함하므로 개선이 확실하다고 판단하지 않습니다/).waitFor();await page.getByRole('cell',{name:'0.62652',exact:true}).waitFor();assert.equal(await page.locator('.v2-panel').nth(1).locator('tbody tr').count(),9);
 await page.screenshot({path:'outputs/inputs-v2-desktop.png',fullPage:true});
 const scheduled=new Date(Date.now()+7*86400000+9*3600000).toISOString().slice(0,16);
 const agency=data.cases.find(c=>c.notice.region==='전주'&&c.notice.ordering_agency)?.notice.ordering_agency||'기관 입력 검증용';
 await page.getByLabel('입찰 지역',{exact:true}).selectOption('전주');await page.getByLabel('기초금액 원 단위').fill('123456789');await page.getByLabel('발주기관',{exact:true}).fill(agency);await page.getByLabel('수요기관 — 발주기관과 다를 때만').fill(agency);await page.getByLabel('입찰 업종',{exact:true}).fill('조경식재');await page.getByLabel('개찰 예정일시 (한국 시간)').fill(scheduled);
 const resultResponse=page.waitForResponse(r=>r.url().endsWith('/api/inputs-v2')&&r.request().method()==='POST');await page.getByRole('button',{name:'최종 사정률 예측',exact:true}).click();const result=await (await resultResponse).json();
 assert.equal(result.features.base_won,123456789);assert.equal(result.features.demand_agency,null);assert.equal(result.predictionType,'regression');assert.equal(result.model,'XGBoost');assert(Number.isFinite(result.predictedFinalRate));assert.equal(await page.getByLabel('v2 예측 최종 사정률').textContent(),result.displayRate+'%');
 assert(!Object.hasOwn(result.features,'actual_final_rate'));assert(!Object.hasOwn(result.features,'expected_won'));assert.equal(result.trainingCount,2287);
 const invalid=await page.request.post(base+'/api/inputs-v2',{headers:{Origin:base},data:{...result.input,scheduled_opening_at:'2025-01-01T10:00:00+09:00'}});assert.equal(invalid.status(),422);assert.equal((await invalid.json()).code,'FUTURE_NOTICE_REQUIRED');
 const same=await page.request.post(base+'/api/inputs-v2',{headers:{Origin:base},data:{...result.input,actual_final_rate:1,expected_won:1}});assert(same.ok());const unchanged=await same.json();assert.equal(unchanged.predictedFinalRate,result.predictedFinalRate);
 await page.setViewportSize({width:390,height:844});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);await page.screenshot({path:'outputs/inputs-v2-mobile.png',fullPage:true});
 assert.deepEqual(errors,[]);writeFileSync('outputs/browser-inputs-v2.json',JSON.stringify({passed:true,origin:base,rows:2287,testCount:354,formInputWon:result.features.base_won,model:result.model,variant:result.variant,checked:['same test table','historical replay','new raw input forecast','same demand omitted','target fields ignored','past forecast rejected','mobile width'],pageErrors:errors},null,2));console.log('Inputs v2 browser workflow passed.');
}finally{await browser.close();}
