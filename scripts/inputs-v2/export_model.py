"""Portable numeric-tree exports; training remains in the native libraries."""
from pathlib import Path
import sys,json,math
import numpy as np
from joblib import load
ROOT=Path(__file__).resolve().parents[2]
local=ROOT.parent/'.python-tree-libs'
if local.exists():sys.path.insert(0,str(local))
from features import CATEGORICAL,OUTPUT,make_features

def threshold(value):
 value=float(value)
 if math.isnan(value):raise ValueError('NaN split threshold')
 return value if math.isfinite(value) else ('Infinity' if value>0 else '-Infinity')

def export_artifact(artifact):
 model=artifact['model'];kind=artifact['selection']['model']
 output={'schema':'portable-tree-inputs-v2/1','kind':kind,'variant':artifact['variant'],'numeric':artifact['numeric'],
  'categorical':CATEGORICAL,'categories':[c.tolist() for c in artifact['encoder'].categories_],
  'selection':artifact['selection'],'trainedUntil':artifact.get('training_cutoff'),'trainingIds':artifact.get('training_ids',[])}
 if kind=='RandomForest':
  trees=[]
  for est in model.estimators_:
   t=est.tree_;nodes=[]
   for i in range(t.node_count):
    nodes.append([-1,float(t.value[i,0,0])] if t.children_left[i]<0 else [int(t.feature[i]),threshold(t.threshold[i]),int(t.children_left[i]),int(t.children_right[i]),bool(t.missing_go_to_left[i])])
   trees.append(nodes)
  output.update(trees=trees,aggregation='mean',inputPrecision='float32')
 elif kind=='CatBoost':
  tmp=OUTPUT/'models'/'catboost-export-tmp.json';model.save_model(str(tmp),format='json');raw=json.loads(tmp.read_text(encoding='utf-8'));tmp.unlink()
  index={f['feature_index']:f['flat_feature_index'] for f in raw['features_info']['float_features']}
  trees=[]
  for t in raw['oblivious_trees']:
   splits=[]
   for s in t.get('splits') or []:
    assert s['split_type']=='FloatFeature'
    splits.append([int(index[s['float_feature_index']]),threshold(s['border'])])
   trees.append({'splits':splits,'leaves':t['leaf_values']})
  output.update(trees=trees,aggregation='oblivious',scale=float(raw['scale_and_bias'][0]),bias=float(raw['scale_and_bias'][1][0]),inputPrecision='float32',missingMode='Min')
 elif kind=='XGBoost':
  raw=json.loads(model.get_booster().save_raw(raw_format='json'));learner=raw['learner'];assert learner['objective']['name']=='reg:squarederror'
  base=json.loads(learner['learner_model_param']['base_score']);base=base[0] if isinstance(base,list) else base
  trees=[]
  for t in learner['gradient_booster']['model']['trees']:
   nodes=[]
   for i,left in enumerate(t['left_children']):
    assert not t.get('split_type',[0]*len(t['left_children']))[i]
    nodes.append([-1,float(t['split_conditions'][i])] if left<0 else [int(t['split_indices'][i]),threshold(t['split_conditions'][i]),int(left),int(t['right_children'][i]),bool(t['default_left'][i])])
   trees.append(nodes)
  output.update(trees=trees,aggregation='xgboost',bias=float(base),inputPrecision='float32')
 elif kind=='LightGBM':
  raw=model.booster_.dump_model();assert not raw['average_output']
  trees=[]
  def append(node,nodes):
   index=len(nodes);nodes.append(None)
   if 'leaf_value' in node:nodes[index]=[-1,float(node['leaf_value'])]
   else:
    assert node['decision_type']=='<='
    left=append(node['left_child'],nodes);right=append(node['right_child'],nodes)
    nodes[index]=[int(node['split_feature']),threshold(node['threshold']),left,right,bool(node['default_left']),node['missing_type']]
   return index
  for t in raw['tree_info']:
   nodes=[];append(t['tree_structure'],nodes);trees.append(nodes)
  output.update(trees=trees,aggregation='sum',bias=0.,inputPrecision='float64')
 else:raise ValueError(kind)
 return output

def transform(artifact,features):
 cat=np.array([[r[k] if r[k] is not None else '__MISSING_OR_OMITTED__' for k in CATEGORICAL] for r in features],dtype=object)
 num=np.array([[np.nan if r[k] is None else r[k] for k in artifact['numeric']] for r in features],dtype=float)
 return np.column_stack([num,artifact['encoder'].transform(cat)])

def make_fixture():
 from sklearn.preprocessing import OneHotEncoder
 from benchmark import estimator
 rng=np.random.default_rng(20261128)
 raw=[]
 for i in range(80):raw.append({'base_won':float(10000000+i*11937),'opening_year':None if i%4==0 else float(2025+i%2),'rate_mean_30':None if i%3==0 else float(100+math.sin(i)),
  'region':['전주','군산','익산','전북'][i%4],'ordering_agency':'기관'+str(i%3),'demand_agency':None,'industry':'조경식재'})
 encoder=OneHotEncoder(handle_unknown='ignore',sparse_output=False).fit(np.array([[r[k] if r[k] is not None else '__MISSING_OR_OMITTED__' for k in CATEGORICAL] for r in raw],dtype=object))
 y=np.array([100+.6*math.sin(i*.3)+.2*(i%3) for i in range(len(raw))]);artifacts=[]
 params={'RandomForest':{'n_estimators':7,'max_depth':4,'min_samples_leaf':2},'CatBoost':{'iterations':7,'depth':3,'learning_rate':.1},'XGBoost':{'n_estimators':7,'max_depth':3,'learning_rate':.1},'LightGBM':{'n_estimators':7,'num_leaves':7,'min_child_samples':3,'learning_rate':.1}}
 test=raw[:10]+[{**raw[0],'ordering_agency':'unseen','base_won':None,'opening_year':None,'rate_mean_30':None}]
 for kind,p in params.items():
  a={'encoder':encoder,'numeric':['base_won','opening_year','rate_mean_30'],'variant':'fixture','selection':{'model':kind,'params':p}}
  model=estimator(kind,p);a['model']=model;model.fit(transform(a,raw),y)
  artifacts.append({'artifact':export_artifact(a),'expected':model.predict(transform(a,test)).tolist()})
 target=ROOT/'tests/data/tree-inputs-v2-fixture.json';target.parent.mkdir(exist_ok=True)
 target.write_text(json.dumps({'purpose':'Synthetic numerical export verification, NOT bidding performance','features':test,'models':artifacts},ensure_ascii=False,allow_nan=False),encoding='utf-8')
 print('Native four-model export fixture saved.')

def main():
 results=json.loads((OUTPUT/'results.json').read_text(encoding='utf-8'));rows=json.loads((ROOT/'data/final-rate-inputs-v2.json').read_text(encoding='utf-8'))
 latest=load(OUTPUT/'models/latest-champion.joblib');portable=export_artifact(latest)
 portable['dataIdentity']=results['dataset_identity'];portable['trainingCount']=results['latest_train_count']
 (ROOT/'data/tree-model-inputs-v2.json').write_text(json.dumps(portable,ensure_ascii=False,allow_nan=False,separators=(',',':')),encoding='utf-8')
 features,_=make_features(rows,latest['variant']);expected=latest['model'].predict(transform(latest,features))
 (OUTPUT/'native-latest-predictions.json').write_text(json.dumps({'purpose':'Serialization audit only; latest model refits these labels, NOT holdout performance','ids':[r['id'] for r in rows],'features':features,'predictions':expected.tolist()},ensure_ascii=False,allow_nan=False),encoding='utf-8')
 # Store the actual historical monthly predictions as replay records, not live inference.
 import pandas as pd
 predictions=pd.read_csv(OUTPUT/'holdout-predictions.csv',encoding='utf-8-sig');chosen=results['champion']['variant']+'/'+results['champion']['model']
 public={'schema':'final-rate-inputs-v2','champion':results['champion'],'results':results['results'],'metadata_coverage':results['metadata_coverage'],
  'test_count':results['test_count'],'train_count':results['train_pre2026_count'],'latest_train_count':results['latest_train_count'],
  'historical_predictions':predictions[(predictions.protocol=='monthly')&(predictions.method==chosen)].to_dict(orient='records')}
 (ROOT/'data/tree-report-inputs-v2.json').write_text(json.dumps(public,ensure_ascii=False,allow_nan=False),encoding='utf-8')
 print('Exported latest native model and historical replay report.')

if __name__=='__main__':
 if '--fixture' in sys.argv:make_fixture()
 else:main()
