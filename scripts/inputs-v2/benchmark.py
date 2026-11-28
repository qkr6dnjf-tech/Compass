"""Two declared input variants x four real tree estimators; final-rate errors only."""
import os,sys
from pathlib import Path
ROOT=Path(__file__).resolve().parents[2]
local=ROOT.parent/'.python-tree-libs'
if local.exists():sys.path.insert(0,str(local))
for key in ['OMP_NUM_THREADS','OPENBLAS_NUM_THREADS','MKL_NUM_THREADS','NUMEXPR_NUM_THREADS']:os.environ[key]='2'
import json,hashlib,time,warnings,platform,importlib.metadata
import numpy as np
import pandas as pd
from joblib import Parallel,delayed,dump,load
from sklearn.preprocessing import OneHotEncoder
from sklearn.ensemble import RandomForestRegressor
from sklearn.model_selection import ParameterSampler
from sklearn.metrics import r2_score
from catboost import CatBoostRegressor
from xgboost import XGBRegressor
from lightgbm import LGBMRegressor
from features import ROOT,OUTPUT,CATEGORICAL,RAW_NUMERIC,ROLLING,EXPANDING,KST,instant,iso,make_features,dump as save_json

SEED=20261128
FOLDS=[('2024-07-01','2025-01-01'),('2025-01-01','2025-07-01'),('2025-07-01','2026-01-01')]
SPACES={
 'RandomForest':{'n_estimators':[200,400],'max_depth':[3,6,None],'min_samples_leaf':[5,15,30],'max_features':[.7,1.]},
 'CatBoost':{'iterations':[200,400,600],'depth':[3,5,7],'learning_rate':[.02,.05,.1],'l2_leaf_reg':[3,10,30],'random_strength':[0,1]},
 'XGBoost':{'n_estimators':[200,400,600],'max_depth':[2,3,5],'learning_rate':[.02,.05,.1],'min_child_weight':[5,15,30],'reg_lambda':[1,10,30],'subsample':[.8,1.],'colsample_bytree':[.8,1.]},
 'LightGBM':{'n_estimators':[200,400,600],'num_leaves':[7,15,31],'learning_rate':[.02,.05,.1],'min_child_samples':[15,30,60],'reg_lambda':[1,10,30],'subsample':[.8,1.],'colsample_bytree':[.8,1.]}}

def estimator(kind,params):
 if kind=='RandomForest':return RandomForestRegressor(random_state=SEED,n_jobs=2,criterion='squared_error',**params)
 if kind=='CatBoost':return CatBoostRegressor(random_seed=SEED,thread_count=2,loss_function='RMSE',nan_mode='Min',verbose=False,allow_writing_files=False,**params)
 if kind=='XGBoost':return XGBRegressor(random_state=SEED,n_jobs=2,objective='reg:squarederror',tree_method='hist',**params)
 if kind=='LightGBM':return LGBMRegressor(random_state=SEED,n_jobs=2,objective='regression',verbosity=-1,deterministic=True,force_col_wise=True,subsample_freq=1,zero_as_missing=False,**params)
 raise ValueError(kind)

def matrix(features,columns,train,valid):
 cat=np.array([[r[k] if r[k] is not None else '__MISSING_OR_OMITTED__' for k in CATEGORICAL] for r in features],dtype=object)
 numeric=[k for k in columns if k not in CATEGORICAL]
 num=np.array([[np.nan if r[k] is None else float(r[k]) for k in numeric] for r in features],dtype=float)
 encoder=OneHotEncoder(handle_unknown='ignore',sparse_output=False,dtype=np.float64)
 a=encoder.fit_transform(cat[train]);b=encoder.transform(cat[valid])
 return np.column_stack([num[train],a]),np.column_stack([num[valid],b]),encoder,numeric

def metrics(y,p):
 if np.any(y<=0): raise ValueError('Actual final rates must be positive for percentage errors')
 errors=p-y
 percent_errors=100*errors/y
 return {'count':len(y),'MAE_pp':float(np.abs(errors).mean()),'RMSE_pp':float(np.sqrt(np.mean(errors**2))),
 'RMSPE_pct':float(np.sqrt(np.mean(percent_errors**2))),'MAPE_pct':float(np.abs(percent_errors).mean()),
 'bias_pp':float(errors.mean()),'R2':float(r2_score(y,p)),'within_0_05_pp':float((np.abs(errors)<=.05).mean()),'within_0_10_pp':float((np.abs(errors)<=.1).mean())}

def trial(variant,kind,params,folds,y,key):
 path=OUTPUT/'trials'/f'{variant}-{kind}-{key}.json'
 if path.exists():return json.loads(path.read_text(encoding='utf-8'))
 errors=[];sizes=[]
 for a,b,xtrain,xvalid in folds:
  model=estimator(kind,params);model.fit(xtrain,y[a]);pred=model.predict(xvalid)
  assert np.isfinite(pred).all();errors+=abs(pred-y[b]).tolist();sizes.append({'train':len(a),'valid':len(b)})
 result={'variant':variant,'model':kind,'params':params,'validation_MAE_pp':float(np.mean(errors)),'fold_sizes':sizes}
 save_json(path,result);print(f'Validated {variant}/{kind}/{key}: {result["validation_MAE_pp"]:.6f}',flush=True);return result

def paired_ci(y,p,baseline,dates):
 months=np.array([instant(d).astimezone(KST).strftime('%Y-%m') for d in dates]);groups=[np.flatnonzero(months==m) for m in sorted(set(months))]
 difference=abs(p-y)-abs(baseline-y);rng=np.random.default_rng(SEED);means=[]
 for _ in range(2000):
  ids=np.concatenate([groups[j] for j in rng.integers(0,len(groups),len(groups))]);means.append(float(difference[ids].mean()))
 return {'difference_pp':float(difference.mean()),'lower95_pp':float(np.quantile(means,.025)),'upper95_pp':float(np.quantile(means,.975))}

def fit_selected(selected,variant,features,columns,train,valid,y,path=None):
 a,b,encoder,numeric=matrix(features,columns,train,valid);model=estimator(selected['model'],selected['params']);model.fit(a,y[train]);pred=np.asarray(model.predict(b),dtype=float)
 artifact={'model':model,'encoder':encoder,'numeric':numeric,'variant':variant,'selection':selected,'training_indices':train.tolist()}
 if path:dump(artifact,path)
 return pred,artifact

def main():
 start=time.perf_counter();rows=json.loads((ROOT/'data/final-rate-inputs-v2.json').read_text(encoding='utf-8'))
 dates=np.array([instant(r['reference_at']).timestamp() for r in rows]);available=np.array([instant(r['available_at']).timestamp() for r in rows]);y=np.array([r['actual_final_rate'] for r in rows])
 assert len(rows)==2287
 test=np.flatnonzero(dates>=instant('2026-01-01').timestamp());train=np.flatnonzero(available<instant('2026-01-01').timestamp());assert len(test)==354
 assert not set(train)&set(test)
 plan=json.loads((OUTPUT/'experiment-plan.json').read_text(encoding='utf-8'))
 identity=hashlib.sha256((ROOT/'data/final-rate-inputs-v2.json').read_bytes()+(OUTPUT/'experiment-plan.json').read_bytes()+Path(__file__).read_bytes()+Path(__file__).with_name('features.py').read_bytes()+json.dumps({p:importlib.metadata.version(p) for p in ['scikit-learn','catboost','xgboost','lightgbm']},sort_keys=True).encode()).hexdigest()
 (OUTPUT/'trials').mkdir(exist_ok=True);(OUTPUT/'models').mkdir(exist_ok=True)
 feature_sets={};jobs=[]
 for variant in ['rolling','expanding']:
  features,columns=make_features(rows,variant);feature_sets[variant]=(features,columns)
  with (OUTPUT/f'features-{variant}.csv').open('w',encoding='utf-8-sig',newline='') as file:
   import csv
   writer=csv.DictWriter(file,fieldnames=['notice_id','reference_at','actual_final_rate']+columns);writer.writeheader()
   for r,x in zip(rows,features):writer.writerow({'notice_id':r['id'],'reference_at':r['reference_at'],'actual_final_rate':r['actual_final_rate'],**x})
  folds=[]
  for first,last in FOLDS:
   a=np.flatnonzero(available<instant(first).timestamp());b=np.flatnonzero((dates>=instant(first).timestamp())&(dates<instant(last).timestamp()))
   assert len(a) and len(b) and not set(a)&set(b)
   xtrain,xvalid,_,_=matrix(features,columns,a,b);folds.append((a,b,xtrain,xvalid))
  for kind,space in SPACES.items():
   for i,params in enumerate(ParameterSampler(space,n_iter=12,random_state=SEED)):
    params={k:(v.item() if isinstance(v,np.generic) else v) for k,v in params.items()}
    key=hashlib.sha256(json.dumps({'identity':identity,'kind':kind,'variant':variant,'params':params},sort_keys=True).encode()).hexdigest()[:14]
    jobs.append((variant,kind,params,folds,y,key))
 print(f'Planned {len(jobs)} configurations x {len(FOLDS)} validation folds; train={len(train)}, holdout={len(test)}',flush=True)
 trials=Parallel(n_jobs=2,prefer='threads')(delayed(trial)(*job) for job in jobs)
 selected=[]
 for variant in feature_sets:
  for kind in SPACES:selected.append(min([t for t in trials if t['variant']==variant and t['model']==kind],key=lambda t:t['validation_MAE_pp']))
 champion=min(selected,key=lambda s:s['validation_MAE_pp'])
 save_json(OUTPUT/'selected-before-test.json',{'dataset_identity':identity,'selected':selected,'champion':champion,'test_notice_ids':[rows[i]['id'] for i in test]})
 save_json(OUTPUT/'hyperparameter-trials.json',trials)
 print('Validation choices saved before holdout evaluation.',flush=True)
 annual={};monthly={};artifacts={}
 for s in selected:
  variant=s['variant'];name=variant+'/'+s['model'];features,columns=feature_sets[variant]
  pred,artifact=fit_selected(s,variant,features,columns,train,test,y,OUTPUT/'models'/f'pre2026-{variant}-{s["model"]}.joblib')
  annual[name]=pred;artifacts[name]=artifact
  print('Annual test computed '+name,flush=True)
 # This supplementary update rule was written in the plan before scoring.
 months=np.array([instant(rows[i]['reference_at']).astimezone(KST).strftime('%Y-%m') for i in test])
 for s in selected:
  variant=s['variant'];name=variant+'/'+s['model'];features,columns=feature_sets[variant];pred=np.full(len(test),np.nan)
  for month in sorted(set(months)):
   cutoff=instant(month+'-01').timestamp();a=np.flatnonzero(available<cutoff);positions=np.flatnonzero(months==month);b=test[positions]
   assert not set(a)&set(b);p,_=fit_selected(s,variant,features,columns,a,b,y);pred[positions]=p
  monthly[name]=pred;print('Monthly test computed '+name,flush=True)
 annual_mean=np.full(len(test),y[train].mean());monthly_mean=np.zeros(len(test));online_mean=np.zeros(len(test))
 for j,i in enumerate(test):
  a=np.flatnonzero(available<instant(instant(rows[i]['reference_at']).astimezone(KST).strftime('%Y-%m')+'-01').timestamp());monthly_mean[j]=y[a].mean()
  a=np.flatnonzero((available<dates[i])&(np.arange(len(rows))!=i));online_mean[j]=y[a].mean()
 records=[];summary=[];testdates=[rows[i]['reference_at'] for i in test]
 for protocol,forecasts,baseline in [('annual',annual,annual_mean),('monthly',monthly,monthly_mean)]:
  forecasts['past_mean']=baseline
  for name,pred in forecasts.items():
   summary.append({'protocol':protocol,'method':name,**metrics(y[test],pred),'vs_mean':paired_ci(y[test],pred,baseline,testdates)})
   for j,i in enumerate(test):records.append({'protocol':protocol,'method':name,'notice_id':rows[i]['id'],'reference_at':rows[i]['reference_at'],'actual_final_rate':y[i],'predicted_final_rate':pred[j],'error_pp':pred[j]-y[i]})
 summary.append({'protocol':'online','method':'past_mean',**metrics(y[test],online_mean)})
 pd.DataFrame(records).to_csv(OUTPUT/'holdout-predictions.csv',index=False,encoding='utf-8-sig',float_format='%.12f')
 saved=pd.read_csv(OUTPUT/'holdout-predictions.csv',encoding='utf-8-sig');expected={rows[i]['id'] for i in test}
 for row in summary:
  if row['protocol']=='online':continue
  f=saved[(saved.protocol==row['protocol'])&(saved.method==row['method'])]
  assert len(f)==354 and set(f.notice_id)==expected
  assert abs(np.mean(abs(f.predicted_final_rate-f.actual_final_rate))-row['MAE_pp'])<1e-9
 now=instant('2026-11-28T23:59:59+09:00').timestamp();latest_train=np.flatnonzero(available<now)
 name=champion['variant']+'/'+champion['model'];features,columns=feature_sets[champion['variant']]
 _,latest=fit_selected(champion,champion['variant'],features,columns,latest_train,test,y,OUTPUT/'models'/'latest-champion.joblib')
 latest['training_cutoff']=max(rows[i]['available_at'] for i in latest_train);latest['training_ids']=[rows[i]['id'] for i in latest_train]
 dump(latest,OUTPUT/'models'/'latest-champion.joblib')
 result={'schema':'final-rate-inputs-v2','dataset_identity':identity,'rows':len(rows),'train_pre2026_count':len(train),'test_count':len(test),'latest_train_count':len(latest_train),
  'test_from':min(testdates),'test_to':max(testdates),'configurations':len(trials),'tuning_fits':len(trials)*3,'selected':selected,'champion':champion,'results':summary,
  'versions':{p:importlib.metadata.version(p) for p in ['numpy','pandas','scikit-learn','catboost','xgboost','lightgbm','narwhals']},'seconds':time.perf_counter()-start,
  'metadata_coverage':json.loads((OUTPUT/'metadata-coverage.json').read_text(encoding='utf-8'))}
 save_json(OUTPUT/'results.json',result)
 pd.DataFrame([{k:v for k,v in r.items() if k!='vs_mean'} for r in summary]).to_csv(OUTPUT/'model-comparison.csv',index=False,encoding='utf-8-sig')
 print(json.dumps({'champion':champion,'seconds':result['seconds'],'results':[{k:r[k] for k in ['protocol','method','MAE_pp','RMSE_pp']} for r in summary]}),flush=True)

if __name__=='__main__':main()
