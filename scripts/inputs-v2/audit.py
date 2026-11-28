import json,csv,hashlib,math
from pathlib import Path
import numpy as np,pandas as pd
from features import ROOT,OUTPUT,instant
r=json.loads((OUTPUT/'results.json').read_text(encoding='utf-8'));rows=json.loads((ROOT/'data/final-rate-inputs-v2.json').read_text(encoding='utf-8'))
byid={x['id']:x for x in rows};pred=pd.read_csv(OUTPUT/'holdout-predictions.csv',encoding='utf-8-sig');checks=[]
expected=set(r['selected'][0] and [x['id'] for x in rows if instant(x['reference_at'])>=instant('2026-01-01')])
for (protocol,method),block in pred.groupby(['protocol','method']):
 assert len(block)==354 and set(block.notice_id)==expected
 actual=np.array([byid[i]['expected_won']/byid[i]['base_won']*100 for i in block.notice_id]);assert np.max(abs(actual-block.actual_final_rate.to_numpy()))<1e-9
 mae=float(np.mean(abs(block.predicted_final_rate.to_numpy()-actual)));rmse=float(np.sqrt(np.mean((block.predicted_final_rate.to_numpy()-actual)**2)))
 summary=next(x for x in r['results'] if x['protocol']==protocol and x['method']==method)
 assert abs(mae-summary['MAE_pp'])<1e-9 and abs(rmse-summary['RMSE_pp'])<1e-9
 relative=(block.predicted_final_rate.to_numpy()-actual)/actual*100
 assert abs(np.mean(abs(relative))-summary['MAPE_pct'])<1e-9
 assert abs(np.sqrt(np.mean(relative**2))-summary['RMSPE_pct'])<1e-9
 checks.append({'protocol':protocol,'method':method,'rows':len(block),'official_labels_reproduced':True,'MAE_pp':mae,'RMSE_pp':rmse})
selected=json.loads((OUTPUT/'selected-before-test.json').read_text(encoding='utf-8'));trials=json.loads((OUTPUT/'hyperparameter-trials.json').read_text(encoding='utf-8'))
assert len(trials)==96 and r['tuning_fits']==288
for choice in selected['selected']:assert choice==min([t for t in trials if t['model']==choice['model'] and t['variant']==choice['variant']],key=lambda t:t['validation_MAE_pp'])
assert selected['champion']==min(selected['selected'],key=lambda t:t['validation_MAE_pp'])
assert all(instant(x['available_at'])>instant(x['actual_opening_at']) for x in rows)
pairs=[(x['notice'],x['order']) for x in rows];assert len(pairs)==len(set(pairs))
portable=json.loads((OUTPUT/'portable-audit.json').read_text(encoding='utf-8'))
result={'same_354_notices_for_all':True,'all_scores_are_final_rate_errors':True,'no_duplicate_notice_order':True,'pre2026_validation_choices_reproduced':True,'metrics':checks,'portable':portable,
 'source_dataset_sha256':hashlib.sha256((ROOT/'data/final-rate-inputs-v2.json').read_bytes()).hexdigest(),'configurations':96,'validation_fits':288}
(OUTPUT/'audit.json').write_text(json.dumps(result,ensure_ascii=False,indent=2),encoding='utf-8');print(json.dumps({k:v for k,v in result.items() if k!='metrics'},ensure_ascii=True))
