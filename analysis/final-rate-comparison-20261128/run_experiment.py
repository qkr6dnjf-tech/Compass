"""Compare final assessment-rate forecasts on exactly the same notice cohort.

All model/configuration choices use pre-2026 validation FINAL-RATE MAE.
DNBP reproduces the paper's input/output structure, not unspecified original code.
"""
import os
for key in ['OMP_NUM_THREADS','OPENBLAS_NUM_THREADS','MKL_NUM_THREADS','NUMEXPR_NUM_THREADS']:
    os.environ[key]='1'
import argparse, hashlib, json, platform, time, warnings
from pathlib import Path
from datetime import datetime
import numpy as np
import pandas as pd
import sklearn
from joblib import Parallel, delayed, dump
from sklearn.compose import TransformedTargetRegressor
from sklearn.ensemble import RandomForestRegressor
from sklearn.exceptions import ConvergenceWarning
from sklearn.linear_model import Ridge, ElasticNet
from sklearn.model_selection import ParameterSampler
from sklearn.neighbors import KNeighborsRegressor
from sklearn.neural_network import MLPRegressor
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler
from sklearn.svm import SVR
from threadpoolctl import threadpool_limits

warnings.filterwarnings('ignore',category=ConvergenceWarning)
HERE=Path(__file__).resolve().parent
SEED=20261128
FOLDS=[('2024-07-01','2025-01-01'),('2025-01-01','2025-07-01'),('2025-07-01','2026-01-01')]
WINDOWS=[30,60,200,None]
PROTOCOL='final-rate-v1-opening-reference-7day-embargo-common60prefix-static-weights-online-history'
MAX_ITER=3000

def write_json(path,value):
    path.write_text(json.dumps(value,ensure_ascii=False,indent=2,default=lambda v:v.item() if isinstance(v,np.generic) else str(v)),encoding='utf-8')

def region_of(value):
    return next((r for r in ['전주','군산','익산'] if r in value),'전북')

def data_for(path):
    rows=sorted(json.loads(path.read_text(encoding='utf-8')),key=lambda r:(r['opened'],r['id']))
    assert len(rows)==2211 and len({r['id'] for r in rows})==2211
    dates=pd.to_datetime([r['opened'] for r in rows]).to_numpy()
    rates=np.array([[p[0]*100/r['base'] for p in r['prices']] for r in rows])
    final=np.array([r['official_expected_won']*100/r['base'] for r in rows])
    four=np.array([[p[0]*100/r['base'] for p in r['prices'] if p[2]==1] for r in rows])
    assert four.shape==(2211,4) and (np.diff(four,axis=1)<=0).all()
    assert np.isfinite(rates).all() and rates.min()>=97 and rates.max()<=103
    # One unit-price contract has a base of only KRW 1,969. Its official
    # two-decimal monetary rounding is small in won but visible in rate points.
    # Keep the official final price as ground truth; never replace it by y4.mean.
    assert np.max(np.abs(four.mean(axis=1)-final)*np.array([r['base'] for r in rows])/100)<.010001
    names=['log10_base','year','month_sin','month_cos','jeonju','gunsan','iksan',
           'title_plant','title_maintenance','title_forest','title_park','title_school','log1p_history_count']
    for w in [30,60,200]:
        names += [f'past_{w}_{stat}_rank_{i}' for stat in ['mean','median','std'] for i in range(1,16)]
    for w in [30,60,200,None]:
        names += [f'past_final_{w or "all"}_{stat}' for stat in ['mean','median','std','q10','q90']]
    names += ['region_final_mean','region_final_median','region_final_std','region_history_log_count']
    keep=[];features=[];available_source=[]
    regions=np.array([region_of(r['region']) for r in rows])
    for i,r in enumerate(rows):
        end=int(np.searchsorted(dates,dates[i]-np.timedelta64(7,'D'),side='left'))
        if end<60:continue
        assert end<=i and (dates[:end]+np.timedelta64(7,'D')<dates[i]).all()
        date=pd.Timestamp(dates[i]);title=r['title'];reg=regions[i]
        x=[np.log10(r['base']),date.year,np.sin(2*np.pi*date.month/12),np.cos(2*np.pi*date.month/12)]
        x += [float(reg==v) for v in ['전주','군산','익산']]
        x += [float(any(t in title for t in tokens)) for tokens in [
            ['식재','식물','수목'],['유지','관리','정비'],['숲','산림','가로수'],['공원','녹지'],['학교','초등','중학','고등']]]
        x += [np.log1p(end)]
        for w in [30,60,200]:
            block=rates[:end][-w:]
            x += np.mean(block,axis=0).tolist()+np.median(block,axis=0).tolist()+np.std(block,axis=0).tolist()
        for w in [30,60,200,None]:
            block=final[:end][-w:] if w else final[:end]
            x += [float(np.mean(block)),float(np.median(block)),float(np.std(block)),float(np.quantile(block,.1)),float(np.quantile(block,.9))]
        regional=final[:end][regions[:end]==reg]
        if not len(regional):regional=final[:end]
        x += [float(regional.mean()),float(np.median(regional)),float(regional.std()),float(np.log1p(sum(regions[:end]==reg)))]
        keep.append(i);features.append(x);available_source.append(end)
    keep=np.array(keep);x=np.array(features)
    assert x.shape==(2151,len(names)) and np.isfinite(x).all()
    meta=pd.DataFrame([{'id':rows[i]['id'],'opened':rows[i]['opened'],'region':regions[i],'base':rows[i]['base'],
        'official_expected_won':rows[i]['official_expected_won'],'source_index':int(i),'available_source_count':available_source[j]} for j,i in enumerate(keep)])
    synth=np.stack([np.linspace(103,97,15)*rows[i]['base']/100 for i in keep])
    assert np.linalg.matrix_rank(synth-synth.mean(axis=0))==1
    y=final[keep];y4=four[keep];dates_used=dates[keep]
    folds=[]
    for first,last in FOLDS:
        train=np.flatnonzero(dates_used<np.datetime64(first)-np.timedelta64(7,'D'))
        valid=np.flatnonzero((dates_used>=np.datetime64(first))&(dates_used<np.datetime64(last)))
        assert len(train) and len(valid) and (dates_used[train]+np.timedelta64(7,'D')<dates_used[valid].min()).all()
        folds.append((train,valid))
    train=np.flatnonzero(dates_used<np.datetime64('2026-01-01')-np.timedelta64(7,'D'))
    test=np.flatnonzero(dates_used>=np.datetime64('2026-01-01'))
    assert len(test)==354 and set(test).isdisjoint(np.concatenate([v for _,v in folds]))
    return {'rows':rows,'x':x,'synth':synth,'y':y,'y4':y4,'meta':meta,'dates':dates_used,'features':names,'folds':folds,'train':train,'test':test}

DIRECT_SPACES={
 'RF':{'n_estimators':[150,300],'max_depth':[None,3,6,10],'min_samples_leaf':[1,5,15,30],'max_features':[.35,.7,1.]},
 'SVR':{'C':[.03,.1,.3,1.,3.,10.],'epsilon':[.02,.1,.3,.5],'gamma':['scale',.001,.01,.1]},
 'kNN':{'n_neighbors':[3,5,10,15,25,30],'weights':['uniform','distance'],'p':[1,2]},
 'ANN':{'hidden_layer_sizes':[(16,16),(32,32),(64,32),(64,64),(128,64),(16,16,16),(32,32,16),(64,32,16),(64,64,32),(128,64,32)],
        'activation':['relu','tanh'],'alpha':[.0001,.01,.1,1.,10.],'learning_rate_init':[.0003,.001,.003]},
 'Ridge':{'alpha':[.001,.01,.1,1.,10.,100.,1000.,10000.]},
 'ElasticNet':{'alpha':[.0001,.001,.01,.1,.3,1.,3.,10.],'l1_ratio':[.1,.5,.9,1.]},
}
DNBP_SPACE={'hidden_layer_sizes':[(16,16,16,16),(32,32,32,32),(64,64,64,64)],
 'activation':['relu','tanh'],'alpha':[.0001,.01,.1,1.,10.],'learning_rate_init':[.0003,.001,.003]}

def make_model(kind,params,seed=SEED):
    if kind=='RF':reg=RandomForestRegressor(random_state=seed,n_jobs=1,**params)
    elif kind=='SVR':reg=make_pipeline(StandardScaler(),SVR(cache_size=128,**params))
    elif kind=='kNN':reg=make_pipeline(StandardScaler(),KNeighborsRegressor(n_jobs=1,**params))
    elif kind=='Ridge':reg=make_pipeline(StandardScaler(),Ridge(**params))
    elif kind=='ElasticNet':reg=make_pipeline(StandardScaler(),ElasticNet(max_iter=10000,tol=1e-5,random_state=seed,**params))
    else:reg=make_pipeline(StandardScaler(),MLPRegressor(solver='adam',random_state=seed,max_iter=MAX_ITER,
        early_stopping=False,tol=1e-5,n_iter_no_change=40,**params))
    return TransformedTargetRegressor(regressor=reg,transformer=StandardScaler())

def fit_case(config,data,train,valid,seed=SEED):
    if config['window']:train=train[-config['window']:]
    kind=config['kind'];mode=config['mode'];x=data['x']
    if mode=='dnbp':
        x=data['synth'][:,config['input_indices']]
    y=data['y4'] if mode in ['dnbp','dnbp_history'] else data['y']
    est=make_model(kind,config['params'],seed)
    start=time.perf_counter();est.fit(x[train],y[train])
    pred=np.clip(est.predict(x[valid]),97,103)
    four=None
    if mode in ['dnbp','dnbp_history']:
        four=np.sort(pred,axis=1)[:,::-1]
        pred=four.mean(axis=1)
    assert pred.shape==(len(valid),) and np.isfinite(pred).all()
    reg=est.regressor_.steps[-1][1] if hasattr(est.regressor_,'steps') else est.regressor_
    n_iter=getattr(reg,'n_iter_',None)
    iteration=int(np.max(n_iter)) if n_iter is not None else 0
    limit=bool(kind in ['ANN','DNBP'] and iteration>=MAX_ITER)
    return pred,est,four,{'seconds':time.perf_counter()-start,'iterations':iteration,'iteration_limit':limit,'train_count':len(train)}

def score(y,p):
    err=np.asarray(p)-np.asarray(y)
    return {'MAE_pp':float(abs(err).mean()),'RMSE_pp':float(np.sqrt(np.mean(err**2))),
        'bias_pp':float(err.mean()),'median_absolute_error_pp':float(np.median(abs(err))),
        'within_0_01_pp':float((abs(err)<=.01).mean()),'within_0_05_pp':float((abs(err)<=.05).mean()),'within_0_10_pp':float((abs(err)<=.1).mean())}

def run_trial(config,data,identity):
    warnings.filterwarnings('ignore',category=ConvergenceWarning)
    key=hashlib.sha256(json.dumps({'config':config,'identity':identity},sort_keys=True).encode()).hexdigest()[:20]
    path=HERE/'trials'/f'{config["name"]}-{key}.json'
    if path.exists():return json.loads(path.read_text(encoding='utf-8'))
    errors=[];diagnostics=[]
    for train,valid in data['folds']:
        pred,_,_,diag=fit_case(config,data,train,valid)
        errors += abs(data['y'][valid]-pred).tolist()
        diagnostics.append(diag)
    result={**config,'validation_final_MAE_pp':float(np.mean(errors)),'fold_diagnostics':diagnostics}
    write_json(path,result)
    print(f"Completed {config['name']} #{config['trial']}: final MAE={result['validation_final_MAE_pp']:.6f}",flush=True)
    return result

def baseline_prediction(data,indices,window=None,scope='all',frozen_train=None):
    predictions=[]
    for i in indices:
        available=np.flatnonzero(data['dates']+np.timedelta64(7,'D')<data['dates'][i]) if frozen_train is None else frozen_train
        if scope=='region':
            regional=available[data['meta'].region.to_numpy()[available]==data['meta'].iloc[i].region]
            if len(regional)>=20:available=regional
        if window:available=available[-window:]
        assert len(available)>0 and (data['dates'][available]+np.timedelta64(7,'D')<data['dates'][i]).all()
        predictions.append(data['y'][available].mean())
    return np.array(predictions)

def paired_ci(y,first,second,dates,repeats=3000):
    error=abs(first-y)-abs(second-y)
    months=pd.to_datetime(dates).strftime('%Y-%m').to_numpy()
    groups=[np.flatnonzero(months==month) for month in sorted(set(months))]
    rng=np.random.default_rng(SEED)
    dist=[np.concatenate([error[groups[j]] for j in rng.integers(0,len(groups),len(groups))]).mean() for _ in range(repeats)]
    return {'MAE_difference_vs_mean_pp':float(error.mean()),'month_block_bootstrap_95pct':np.quantile(dist,[.025,.975]).tolist(),'months':len(groups),'resamples':repeats}

def main():
    parser=argparse.ArgumentParser();parser.add_argument('--jobs',type=int,default=4)
    args=parser.parse_args();start=time.perf_counter();path=HERE/'dataset.json';data=data_for(path)
    (HERE/'trials').mkdir(exist_ok=True)
    identity={'dataset_sha256':hashlib.sha256(path.read_bytes()).hexdigest(),'protocol':PROTOCOL,'seed':SEED,'max_iter':MAX_ITER,
              'features':data['features'],'folds':FOLDS,'sklearn':sklearn.__version__}
    write_json(HERE/'experiment-plan.json',{**identity,'metric':'FINAL assessment-rate MAE in percentage points',
        'cohort_count':len(data['rows']),'usable_count':len(data['y']),'test_count':len(data['test']),'train_count':len(data['train']),
        'test_start':'2026-01-01','input_reference':'Opening timestamp is a proxy forecast date. Every source result embargoed for 7 days; deadline verified only in 368 source records.',
        'dnbp':'Structural adaptation: synthetic 15 uniformly spaced reserve prices times base; train-only scaling; four selected-rate outputs sorted by price; their arithmetic mean predicts final rate. Original layer widths, optimizer and output ordering were unspecified, so our declared tuning choices fill these gaps.'})
    print(json.dumps({'cohort':len(data['rows']),'usable':len(data['y']),'train':len(data['train']),'test':len(data['test']),
        'features':data['x'].shape[1],'folds':[(len(t),len(v)) for t,v in data['folds']]}),flush=True)
    best={};all_trials=[]
    for name,space in list(DIRECT_SPACES.items())+[('DNBP',DNBP_SPACE),('DNBP_history',DNBP_SPACE)]:
        configs=[]
        for wi,window in enumerate(WINDOWS):
            for j,p in enumerate(ParameterSampler(space,n_iter=8,random_state=SEED+wi)):
                mode='dnbp' if name=='DNBP' else 'dnbp_history' if name=='DNBP_history' else 'direct'
                mask=list(range(15)) if j%2==0 else [0,6,7,8,9,10]
                configs.append({'name':name,'kind':'DNBP' if name.startswith('DNBP') else name,'mode':mode,
                    'trial':len(configs)+1,'window':window,'params':p,'input_indices':mask if name=='DNBP' else None})
        print(f'Search {name}: {len(configs)} configurations x 3 pre-2026 folds',flush=True)
        with threadpool_limits(limits=1):
            trials=Parallel(n_jobs=args.jobs,prefer='processes',max_nbytes=None)(delayed(run_trial)(c,data,identity) for c in configs)
        winner=min(trials,key=lambda r:r['validation_final_MAE_pp']);best[name]=winner;all_trials += trials
        print(json.dumps({'best':winner},ensure_ascii=True),flush=True)
    baseline_trials=[]
    for scope in ['all','region']:
        for window in WINDOWS:
            errors=[]
            for _,valid in data['folds']:
                pred=baseline_prediction(data,valid,window,scope)
                errors += abs(pred-data['y'][valid]).tolist()
            baseline_trials.append({'scope':scope,'window':window,'validation_final_MAE_pp':float(np.mean(errors))})
    baseline_choice=min(baseline_trials,key=lambda r:r['validation_final_MAE_pp'])
    direct_choice=min(DIRECT_SPACES,key=lambda name:best[name]['validation_final_MAE_pp'])
    choices={'direct':direct_choice,'historical_mean':baseline_choice,'DNBP':best['DNBP'],'DNBP_history':best['DNBP_history']}
    # Written before the final-rate targets from the 2026 holdout are scored.
    write_json(HERE/'selected-before-final-evaluation.json',choices)
    test=data['test'];y=data['y'][test];predictions={};results=[];component_rows=[]
    with threadpool_limits(limits=1):
        for name,config in best.items():
            print('Final 2026 evaluation:',name,flush=True)
            pred,model,four,diag=fit_case(config,data,data['train'],test)
            predictions[name]=pred
            results.append({'method':name,**score(y,pred),'validation_final_MAE_pp':config['validation_final_MAE_pp'],
                'config':config,'fit':diag})
            dump(model,HERE/f'model-{name}-pre2026.joblib',compress=3)
            if four is not None:
                for pos,i in enumerate(test):
                    component_rows.append({'method':name,'notice_id':data['meta'].iloc[i].id,
                        **{f'predicted_selected_rate_{j+1}':float(four[pos,j]) for j in range(4)},'predicted_final_rate':float(pred[pos])})
    for name,window,scope,frozen in [('past_mean_all',None,'all',None),('past_mean_tuned',baseline_choice['window'],baseline_choice['scope'],None),
            ('past_mean_frozen',None,'all',data['train'])]:
        pred=baseline_prediction(data,test,window,scope,frozen);predictions[name]=pred
        results.append({'method':name,**score(y,pred),'config':{'window':window,'scope':scope,'frozen':frozen is not None}})
    reference=predictions['past_mean_all'];primary=['past_mean_all',direct_choice,'DNBP','DNBP_history']
    for row in results:
        row['paired_vs_mean']=paired_ci(y,predictions[row['method']],reference,data['dates'][test])
    export=[]
    for name,pred in predictions.items():
        for pos,i in enumerate(test):
            m=data['meta'].iloc[i]
            export.append({'method':name,'notice_id':m.id,'opened':m.opened,'base_won':m.base,'official_expected_won':m.official_expected_won,
                'actual_final_rate_percent':float(y[pos]),'predicted_final_rate_percent':float(pred[pos]),
                'signed_error_pp':float(pred[pos]-y[pos]),'absolute_error_pp':float(abs(pred[pos]-y[pos]))})
    pd.DataFrame(export).to_csv(HERE/'final-rate-predictions.csv',index=False,encoding='utf-8-sig',float_format='%.9f')
    pd.DataFrame(component_rows).to_csv(HERE/'dnbp-four-output-predictions.csv',index=False,encoding='utf-8-sig',float_format='%.9f')
    pd.DataFrame([{k:v for k,v in r.items() if k not in ['config','fit','paired_vs_mean']} for r in results]).sort_values('MAE_pp').to_csv(
        HERE/'method-comparison.csv',index=False,encoding='utf-8-sig')
    monthly=[]
    for name,pred in predictions.items():
        months=pd.to_datetime(data['dates'][test]).strftime('%Y-%m').to_numpy()
        for month in sorted(set(months)):
            ids=np.flatnonzero(months==month);monthly.append({'method':name,'month':month,'count':len(ids),**score(y[ids],pred[ids])})
    pd.DataFrame(monthly).to_csv(HERE/'monthly-comparison.csv',index=False,encoding='utf-8-sig')
    write_json(HERE/'hyperparameter-trials.json',all_trials)
    report={'created_at':datetime.now().isoformat(),'identity':identity,'source_count':len(data['rows']),'feature_count':len(data['features']),
        'train_count':len(data['train']),'test_count':len(test),'test_from':data['meta'].iloc[test[0]].opened,'test_to':data['meta'].iloc[test[-1]].opened,
        'validation_blocks':FOLDS,'baseline_validation':baseline_trials,'best_configurations':best,'preselected_direct':direct_choice,
        'primary_methods':primary,'results':sorted(results,key=lambda r:r['MAE_pp']),
        'best_observed_primary':min((r for r in results if r['method'] in primary),key=lambda r:r['MAE_pp'])['method'],
        'target':'100 * official expected price / base amount; one final assessment rate per notice, not a per-rank score.',
        'protocol':'ML weights frozen before each half-year validation block and before 2026. Dynamic history inputs and past-mean baseline only use results from strictly more than 7 days earlier. The same 60-record warmup and eligible notice cohort apply to all methods.',
        'dnbp_adaptation':'Paper-inspired structural replication, not an exact reproduction. Four hidden layers, train-only X/Y standardization, four price-sorted selected-rate outputs, arithmetic mean. Input mask and hyperparameters chosen on final-rate validation MAE.',
        'additional_control':'DNBP_history uses exactly the same causal features as direct regression, allowing a matched-input check of the four-output architecture.',
        'limitations':['Opening time is a forecast-date proxy; actual deadlines are unavailable for most of the historical cohort.',
            'First-publication times are not verified; a seven-day embargo is a research assumption.',
            '2026 was used in prior experiments for other targets; it is separated from this configuration search, not a brand-new external dataset.',
            'DNBP paper did not specify enough implementation details for exact replication.'],
        'versions':{'python':platform.python_version(),'numpy':np.__version__,'pandas':pd.__version__,'sklearn':sklearn.__version__},
        'total_seconds':time.perf_counter()-start}
    write_json(HERE/'results.json',report)
    print(json.dumps({'primary':primary,'chosen_direct':direct_choice,'ranking':[{'method':r['method'],'MAE_pp':r['MAE_pp'],'RMSE_pp':r['RMSE_pp'],'CI':r['paired_vs_mean']} for r in report['results']],
        'seconds':report['total_seconds']},ensure_ascii=True),flush=True)

if __name__=='__main__':main()
