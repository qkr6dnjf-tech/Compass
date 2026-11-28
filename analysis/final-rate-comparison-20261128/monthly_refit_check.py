"""Supplementary common monthly-cutoff check, with all hyperparameters fixed.

Added after the annually frozen experiment to check refresh-schedule sensitivity.
No 2026 result is used to select or change any model hyperparameter.
"""
import json,time,warnings
from pathlib import Path
import numpy as np
import pandas as pd
from joblib import Parallel,delayed
from sklearn.exceptions import ConvergenceWarning
from threadpoolctl import threadpool_limits
from run_experiment import data_for,fit_case,score,paired_ci,write_json

HERE=Path(__file__).resolve().parent

def month_features(data):
    """Freeze ALL history features at the start of each target's calendar month."""
    rows=data['rows'];dates=pd.to_datetime([n['opened'] for n in rows]).to_numpy()
    price=np.array([[p[0]*100/n['base'] for p in n['prices']] for n in rows])
    final=np.array([n['official_expected_won']*100/n['base'] for n in rows])
    from run_experiment import region_of
    regions=np.array([region_of(n['region']) for n in rows])
    x=data['x'].copy();months=pd.to_datetime(data['dates']).strftime('%Y-%m').to_numpy()
    for month in sorted(set(months)):
        cutoff=np.datetime64(month+'-01')
        end=int(np.searchsorted(dates,cutoff-np.timedelta64(7,'D'),side='left'))
        assert end>0 and (dates[:end]+np.timedelta64(7,'D')<cutoff).all()
        ids=np.flatnonzero(months==month);x[ids,12]=np.log1p(end)
        values=[]
        for w in [30,60,200]:
            block=price[:end][-w:]
            values += block.mean(axis=0).tolist()+np.median(block,axis=0).tolist()+block.std(axis=0).tolist()
        for w in [30,60,200,None]:
            block=final[:end][-w:] if w else final[:end]
            values += [float(block.mean()),float(np.median(block)),float(block.std()),float(np.quantile(block,.1)),float(np.quantile(block,.9))]
        assert len(values)==155
        x[ids,13:168]=values
        for reg in set(data['meta'].region.iloc[ids]):
            group=ids[data['meta'].region.iloc[ids].to_numpy()==reg]
            vals=final[:end][regions[:end]==reg]
            count=len(vals)
            if not count:vals=final[:end]
            x[group,168:172]=[vals.mean(),np.median(vals),vals.std(),np.log1p(count)]
    assert np.isfinite(x).all()
    result=dict(data);result['x']=x
    return result

def fit_month(name,config,data,train,valid,month):
    warnings.filterwarnings('ignore',category=ConvergenceWarning)
    with threadpool_limits(limits=1):
        pred,_,four,diag=fit_case(config,data,train,valid)
    print(f'Completed monthly {month} {name}',flush=True)
    return name,month,valid,pred,four,diag

def main():
    start=time.perf_counter()
    original=json.loads((HERE/'results.json').read_text(encoding='utf-8'))
    data=month_features(data_for(HERE/'dataset.json'))
    test=data['test'];months=pd.to_datetime(data['dates']).strftime('%Y-%m').to_numpy()
    tasks=[];pools={}
    for month in sorted(set(months[test])):
        train=np.flatnonzero(data['dates']+np.timedelta64(7,'D')<np.datetime64(month+'-01'))
        valid=test[months[test]==month]
        assert len(train) and not set(train)&set(valid)
        pools[month]=(train,valid)
        for name,config in original['best_configurations'].items():
            tasks.append((name,config,train,valid,month))
    results=Parallel(n_jobs=8,prefer='processes',max_nbytes=None)(delayed(fit_month)(name,c,data,t,v,m) for name,c,t,v,m in tasks)
    forecasts={name:np.full(len(data['y']),np.nan) for name in original['best_configurations']}
    forecasts['past_mean_all']=np.full(len(data['y']),np.nan)
    records=[]
    for month,(train,valid) in pools.items():
        forecasts['past_mean_all'][valid]=data['y'][train].mean()
    for name,month,ids,pred,four,diag in results:
        forecasts[name][ids]=pred
    summary=[];truth=data['y'][test]
    for name,pred in forecasts.items():
        assert np.isfinite(pred[test]).all()
        summary.append({'method':name,**score(truth,pred[test]),'paired_vs_mean':paired_ci(truth,pred[test],forecasts['past_mean_all'][test],data['dates'][test])})
        for i in test:
            m=data['meta'].iloc[i];month=months[i]
            records.append({'method':name,'notice_id':m.id,'opened':m.opened,'history_cutoff':month+'-01',
                'actual_final_rate_percent':data['y'][i],'predicted_final_rate_percent':pred[i],
                'absolute_error_pp':abs(pred[i]-data['y'][i])})
    frame=pd.DataFrame(records);frame.to_csv(HERE/'monthly-refit-predictions.csv',index=False,encoding='utf-8-sig',float_format='%.9f')
    # Independent recomputation from the rounded CSV payload.
    saved=pd.read_csv(HERE/'monthly-refit-predictions.csv',encoding='utf-8-sig')
    expected=set(data['meta'].iloc[test].id)
    for row in summary:
        f=saved[saved.method==row['method']]
        assert len(f)==354 and set(f.notice_id)==expected
        check=score(f.actual_final_rate_percent.to_numpy(),f.predicted_final_rate_percent.to_numpy())
        assert abs(check['MAE_pp']-row['MAE_pp'])<1e-9 and abs(check['RMSE_pp']-row['RMSE_pp'])<1e-9
    report={'analysis_type':'Supplementary monthly-cutoff sensitivity analysis added after the frozen-year experiment.',
        'no_retuning':True,'preselected_direct':original['preselected_direct'],'count':len(test),
        'protocol':'Same training pool refreshed at each month start, seven-day embargo, all historical input features frozen at the SAME monthly cutoff for both training and test notices. All original pre-2026 selected hyperparameters held fixed.',
        'results':sorted(summary,key=lambda v:v['MAE_pp']),'all_methods_same_354_cases':True,
        'CSV_metrics_independently_recomputed':True,'seconds':time.perf_counter()-start}
    write_json(HERE/'monthly-refit-results.json',report)
    print(json.dumps(report,ensure_ascii=True),flush=True)

if __name__=='__main__':main()
