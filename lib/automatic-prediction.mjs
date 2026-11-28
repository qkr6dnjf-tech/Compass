import {regressionHistory,directRegressionPrediction} from './final-rate-regression.mjs';
import {availableNotices,RESEARCH_POLICY} from './availability.mjs';

export function automaticPrediction(models,notices,notice,asOf,{rankHistory=/** @type {any[]} */([])}={}){
 const at=Date.parse(asOf);
 const knownPrices=rankHistory.filter(r=>r.id!==notice.id&&Date.parse(r.opened.replace(' ','T')+'+09:00')+7*86400000<at);
 const knownNotices=availableNotices(notices,RESEARCH_POLICY).filter(n=>n.id!==notice.id&&n.result&&Date.parse(n.result.publishedAt)<at);
 const rows=regressionHistory(knownPrices,knownNotices);
 return {...directRegressionPrediction(models,rows,notice,asOf),historySnapshot:rows};
}
