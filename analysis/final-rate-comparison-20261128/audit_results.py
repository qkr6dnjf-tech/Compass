"""Independently recompute final-rate errors from official labels and saved CSV."""
import hashlib,json
from pathlib import Path
import numpy as np
import pandas as pd
import joblib
from threadpoolctl import threadpool_limits
from run_experiment import data_for

HERE=Path(__file__).resolve().parent
r=json.loads((HERE/'results.json').read_text(encoding='utf-8'))
dataset=json.loads((HERE/'dataset.json').read_text(encoding='utf-8'))
assert hashlib.sha256((HERE/'dataset.json').read_bytes()).hexdigest()==r['identity']['dataset_sha256']
source={n['id']:n for n in dataset}
rank_cohort_hash=None
for candidate in [HERE/'../../bid-compass/data/rank-history.json',HERE/'../../data/rank-history.json']:
    if candidate.exists():
        original=json.loads(candidate.read_text(encoding='utf-8'))
        assert {n['id'] for n in original}==set(source)
        for n in original:
            assert n['base']==source[n['id']]['base'] and n['prices']==source[n['id']]['prices']
        rank_cohort_hash=hashlib.sha256(candidate.read_bytes()).hexdigest()
        break
frame=pd.read_csv(HERE/'final-rate-predictions.csv',encoding='utf-8-sig')
expected_ids={n['id'] for n in dataset if n['opened']>='2026-01-01'}
assert len(expected_ids)==354
checks={}
for row in r['results']:
    f=frame[frame.method==row['method']]
    assert len(f)==354 and set(f.notice_id)==expected_ids and not f.notice_id.duplicated().any()
    exact=np.array([source[i]['official_expected_won']*100/source[i]['base'] for i in f.notice_id])
    assert np.max(abs(f.actual_final_rate_percent-exact))<.00000000051
    predicted=f.predicted_final_rate_percent.to_numpy()
    assert np.isfinite(predicted).all() and predicted.min()>=97 and predicted.max()<=103
    mae=float(abs(predicted-exact).mean());rmse=float(np.sqrt(((predicted-exact)**2).mean()))
    assert abs(mae-row['MAE_pp'])<.0000000006 and abs(rmse-row['RMSE_pp'])<.0000000006
    checks[row['method']]={'count':len(f),'same_notice_ids':True,'official_final_labels_reproduced':True,'MAE_pp':mae,'RMSE_pp':rmse}
four=pd.read_csv(HERE/'dnbp-four-output-predictions.csv',encoding='utf-8-sig')
for name,g in four.groupby('method'):
    assert set(g.notice_id)==expected_ids
    means=g[[f'predicted_selected_rate_{j+1}' for j in range(4)]].mean(axis=1).to_numpy()
    assert np.max(abs(means-g.predicted_final_rate))<.0000000011
    final=frame[frame.method==name].set_index('notice_id').loc[g.notice_id]
    assert np.max(abs(final.predicted_final_rate_percent.to_numpy()-means))<.0000000011
plan=json.loads((HERE/'experiment-plan.json').read_text(encoding='utf-8'))
choices=json.loads((HERE/'selected-before-final-evaluation.json').read_text(encoding='utf-8'))
trials=json.loads((HERE/'hyperparameter-trials.json').read_text(encoding='utf-8'))
for name in ['RF','SVR','kNN','ANN','Ridge','ElasticNet','DNBP','DNBP_history']:
    cases=[t for t in trials if t['name']==name]
    assert len(cases)==32
    assert r['best_configurations'][name]['validation_final_MAE_pp']==min(t['validation_final_MAE_pp'] for t in cases)
assert choices['direct']==min(['RF','SVR','kNN','ANN','Ridge','ElasticNet'],key=lambda n:r['best_configurations'][n]['validation_final_MAE_pp'])
data=data_for(HERE/'dataset.json')
restored={}
with threadpool_limits(limits=1):
    for name,config in r['best_configurations'].items():
        model=joblib.load(HERE/f'model-{name}-pre2026.joblib')
        x=data['synth'][:,config['input_indices']] if config['mode']=='dnbp' else data['x']
        predicted=np.clip(model.predict(x[data['test']]),97,103)
        if predicted.ndim==2:predicted=predicted.mean(axis=1)
        saved=frame[frame.method==name].set_index('notice_id').loc[data['meta'].iloc[data['test']].id].predicted_final_rate_percent.to_numpy()
        difference=float(np.max(abs(saved-predicted)))
        assert difference<.000000001
        restored[name]={'prediction_reproduced':True,'input_count':x.shape[1],'max_csv_rounding_difference_pp':difference}
audit={'checks':checks,'all_methods_use_same_354_notices':True,'all_errors_are_final_rate_errors':True,
    'dnbp_average_reproduced':True,'pre2026_validation_choices_reproduced':True,'tuning_configurations':len(trials),
    'tuning_fits':len(trials)*3,'restored_models':restored,'original_rank_cohort_sha256':rank_cohort_hash,'dataset_sha256':r['identity']['dataset_sha256']}
monthly_path=HERE/'monthly-refit-results.json'
if monthly_path.exists():
    monthly=json.loads(monthly_path.read_text(encoding='utf-8'))
    monthly_frame=pd.read_csv(HERE/'monthly-refit-predictions.csv',encoding='utf-8-sig')
    checks_monthly={}
    for result in monthly['results']:
        f=monthly_frame[monthly_frame.method==result['method']]
        assert len(f)==354 and set(f.notice_id)==expected_ids and not f.notice_id.duplicated().any()
        exact=np.array([source[i]['official_expected_won']*100/source[i]['base'] for i in f.notice_id])
        assert np.max(abs(f.actual_final_rate_percent-exact))<.00000000051
        assert (pd.to_datetime(f.history_cutoff)<=pd.to_datetime(f.opened)).all()
        p=f.predicted_final_rate_percent.to_numpy()
        mae=float(abs(p-exact).mean());rmse=float(np.sqrt(((p-exact)**2).mean()))
        assert abs(mae-result['MAE_pp'])<6e-10 and abs(rmse-result['RMSE_pp'])<6e-10
        checks_monthly[result['method']]={'count':354,'official_labels_reproduced':True,'MAE_pp':mae,'RMSE_pp':rmse}
    audit['monthly_refit_check']=checks_monthly
(HERE/'audit.json').write_text(json.dumps(audit,indent=2),encoding='utf-8')
print(json.dumps(audit))
