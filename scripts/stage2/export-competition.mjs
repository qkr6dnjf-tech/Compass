import fs from 'node:fs';
import {comparisonRate,thresholdForExpected} from '../../lib/domain.mjs';

const source=JSON.parse(fs.readFileSync('data/public-notices.json','utf8')).notices;
function parseCSV(text) {
  const rows=[]; let row=[],cell='',quoted=false;
  for(let i=0;i<text.length;i++){
    const c=text[i];
    if(c==='"'){if(quoted&&text[i+1]==='"'){cell+='"';i++;}else quoted=!quoted;}
    else if(!quoted&&(c===','||c==='\n')){row.push(cell);cell='';if(c==='\n'){rows.push(row);row=[];}}
    else if(c!=='\r'||quoted)cell+=c;
  }
  if(cell||row.length){row.push(cell);rows.push(row);}
  return rows;
}
const original=parseCSV(fs.readFileSync('data/final-rate-history.csv','utf8').replace(/^\uFEFF/,''));
const header=original.shift();
const records=original.filter(r=>r.length===header.length).map(r=>Object.fromEntries(header.map((k,i)=>[k,r[i]])));
const index=new Map(source.map(n=>[n.number+':'+n.round,n]));
const detail=[];const summaries=[];let covered=0;
function median(a){const s=[...a].sort((a,b)=>a-b);const i=Math.floor(s.length/2);return s.length%2?s[i]:(s[i-1]+s[i])/2;}
for(const row of records){
 const key=row.notice+':'+row.order,n=index.get(key);
 if(!n){summaries.push({...row,competition_data_status:'missing'});continue;}
 if((row.classification&&row.classification!==n.bidClass)||(row.rebid_order&&row.rebid_order!==n.rebid)){
   summaries.push({...row,competition_data_status:'identity_mismatch'});continue;
 }
 const p=n.price,result=n.result;
 if(Number(row.base_won)!==p.baseWon||Number(row.expected_won)!==result.expectedPriceWon)throw Error('Price mismatch '+key);
 const rules=p.conditionsReviewed&&p.unsupportedConditions.length===0;
 const minimum=rules?thresholdForExpected(result.expectedPriceWon,p):null;
 const participants=result.participants;
 if(new Set(participants.map(x=>x.companyId)).size!==participants.length)throw Error('Duplicate company '+key);
 const bids=participants.map(b=>{
  const valid=rules?b.eligible&&b.amountWon>=minimum&&(!p.expectedPriceCeiling||b.amountWon<=result.expectedPriceWon)&&b.amountWon%p.unitWon===0:null;
  const rate=comparisonRate(b.amountWon,p);
  if(!Number.isFinite(rate))throw Error('Invalid rate '+key);
  return {notice:row.notice,order:row.order,classification:n.bidClass,rebid_order:n.rebid,
   company_id:b.companyId,company_name:b.name,amount_won:b.amountWon,official_rank:b.officialRank??'',
   official_status:b.status,eligible_flag:b.eligible,price_valid:valid,
   bid_to_base_pct:b.amountWon/p.baseWon*100,a_adjusted_equivalent_rate_pct:rate,
   equivalent_rate_minus_actual_pp:rate-Number(row.actual_final_rate),
   price_minus_minimum_won:rules?b.amountWon-minimum:null};
 });
 const valid=bids.filter(b=>b.price_valid===true).sort((a,b)=>a.amount_won-b.amount_won);
 const first=valid[0],rates=bids.map(b=>b.a_adjusted_equivalent_rate_pct);
 const complete=result.participantsComplete===true;
 const sum={...row,competition_data_status:complete?'complete':'partial',
   participants_complete:complete,observed_participant_count:bids.length,participant_count:complete?bids.length:null,
   observed_price_valid_count:rules?valid.length:null,price_valid_count:complete&&rules?valid.length:null,
   observed_min_bid_rate_pct:rates.length?Math.min(...rates):null,observed_median_bid_rate_pct:rates.length?median(rates):null,
   observed_max_bid_rate_pct:rates.length?Math.max(...rates):null,
   minimum_valid_price_won:minimum,
   lowest_valid_bid_won:complete&&rules?(first?.amount_won??null):null,
   lowest_valid_equivalent_rate_pct:complete&&rules?(first?.a_adjusted_equivalent_rate_pct??null):null,
   lowest_valid_gap_won:complete&&rules&&first?first.amount_won-minimum:null,
   lowest_valid_tie_count:complete&&rules&&first?valid.filter(b=>b.amount_won===first.amount_won).length:null,
   a_won:p.aWon,lower_rate_pct:p.lowerRatePercent,unit_won:p.unitWon,pure_cost_base_won:p.pureCost?.baseWon??null,
   result_available_at:result.officialPublishedAt||result.firstObservedAt||result.publishedAt,
   availability_basis:result.officialPublishedAt?'official-publication':'first-observation',
   competition_source_ref:'data/public-notices.json#'+n.id};
 summaries.push(sum);detail.push(...bids);covered++;
}
function write(path,rows,keys){
 const escape=v=>'"'+String(v??'').replaceAll('"','""')+'"';
 fs.writeFileSync(path,'\uFEFF'+[keys,...rows.map(r=>keys.map(k=>r[k]))].map(r=>r.map(escape).join(',')).join('\n')+'\n');
}
const summaryKeys=[...new Set(summaries.flatMap(Object.keys))];
write('data/stage2/notice-competition.csv',summaries,summaryKeys);
write('data/stage2/participant-bids.csv',detail,Object.keys(detail[0]));
console.log(JSON.stringify({notices:summaries.length,covered,missing:summaries.length-covered,participantRows:detail.length}));
