"""Versioned inputs for final-rate tree regression. No estimator is fitted here."""
from pathlib import Path
import csv,json,html,hashlib,math,collections
from functools import lru_cache
from datetime import datetime,timedelta,timezone
import numpy as np

ROOT=Path(__file__).resolve().parents[2]
OUTPUT=ROOT/'analysis/inputs-v2'
KST=timezone(timedelta(hours=9))
SCHEMA='final-rate-inputs-v2'
CATEGORICAL=['region','ordering_agency','demand_agency','industry']
RAW_NUMERIC=['base_won','opening_month_sin','opening_month_cos','opening_weekday','opening_year']
ROLLING=['rate_mean_30','rate_std_30','rate_mean_100','rate_std_100','region_mean_30','region_std_30','agency_mean_30','agency_std_30','region_history_count','agency_history_count']
EXPANDING=['rate_mean_all','rate_std_all','region_mean_all','region_std_all','agency_mean_all','agency_std_all','region_history_count','agency_history_count']

def clean(value):
 if value is None:return None
 value=' '.join(html.unescape(str(value)).split())
 return value or None

@lru_cache(maxsize=12000)
def instant(value):
 value=clean(value)
 if not value:return None
 value=value.replace('/','-').replace('Z','+00:00')
 try:d=datetime.fromisoformat(value)
 except ValueError:return None
 if d.tzinfo is None:d=d.replace(tzinfo=KST)
 return d.astimezone(timezone.utc)

def iso(value):return value.isoformat().replace('+00:00','Z') if value else None

def region(value):
 for name in ['전주','군산','익산']:
  if name in value:return name
 if '전북' in value or '전라북도' in value:return '전북'
 raise ValueError('Unsupported or missing region: '+str(value))

def dump(path,value):path.write_text(json.dumps(value,ensure_ascii=False,indent=2,allow_nan=False),encoding='utf-8')

def prepare_dataset(source_root=None):
 source_root=Path(source_root) if source_root else ROOT.parent
 with (ROOT/'data/final-rate-history.csv').open(encoding='utf-8-sig',newline='') as f:raw=list(csv.DictReader(f))
 rows=[];by_pair=collections.defaultdict(list);by_full={}
 for r in raw:
  full=':'.join([r['notice'],r['order'],r['classification'],r['rebid_order']])
  identifier=full if r['classification'] and r['rebid_order'] else 'dima:'+r['notice']+':'+r['order']
  opened=instant(r['opened']);base=float(r['base_won']);expected=float(r['expected_won']);rate=expected/base*100
  assert opened and base>0 and math.isfinite(rate) and 97<=rate<=103
  assert abs(rate-float(r['actual_final_rate']))<1e-9
  row={'id':identifier,'notice':r['notice'],'order':r['order'],'classification':r['classification'],'rebid_order':r['rebid_order'],'title':r['title'],
   'region':region(r['region']),'base_won':base,'expected_won':expected,'actual_final_rate':rate,'actual_opening_at':iso(opened),
   'available_at':iso(opened+timedelta(days=7)),'reference_at':iso(opened),'reference_basis':'actual-opening research proxy',
   'scheduled_opening_at':None,'ordering_agency':None,'demand_agency':None,'demand_agency_status':'unknown','industry':None,
   'ordering_agency_code':None,'demand_agency_code':None,'source':r['source'],'source_ref':r['source_ref'],'metadata_provenance':{}}
  rows.append(row);by_pair[(r['notice'],r['order'])].append(row);by_full[full]=row
 priorities={}
 def apply(row,values,path,priority):
  if row is None:return
  for key,value in values.items():
   value=clean(value)
   if value and priority>=priorities.get((row['id'],key),-1):
    row[key]=value;priorities[(row['id'],key)]=priority;row['metadata_provenance'][key]=str(path)
 def match(number,order,classification=None,rebid=None):
  if classification is not None and rebid is not None:
   exact=by_full.get(':'.join([str(number),str(order),str(classification),str(rebid)]))
   if exact:return exact
  possible=by_pair.get((str(number),str(order)),[])
  return possible[0] if len(possible)==1 else None
 # Canonical notice openingAt was constructed from the scheduled onbsPrnmntDt,
 # never from actualOpenedAt (scripts/build-public-dataset.mjs).
 canonical=json.loads((ROOT/'data/public-notices.json').read_text(encoding='utf-8-sig'))['notices']
 for n in canonical:
  row=match(n['number'],n['round'],n.get('bidClass'),n.get('rebid'))
  if not row:continue
  apply(row,{'scheduled_opening_at':iso(instant(n['openingAt'])),'industry':n.get('industry')},'data/public-notices.json',20)
  row['reference_at']=iso(instant(n['predictionAt']));row['reference_basis']='canonical pre-deadline predictionAt'
 # Catalogs retain ordering/demand agency fields without bidder personal data.
 catalog_paths=sorted((source_root/'bid-compass/outputs/public-probe').glob('*/catalog*.json'))+sorted((source_root/'bid-compass/outputs/daily').glob('*/catalog*.json'))
 for path in catalog_paths:
  value=json.loads(path.read_text(encoding='utf-8-sig'));entries=value if isinstance(value,list) else value.get('rows',[])
  for n in entries:
   s=n.get('source') or n
   row=match(n.get('id',s.get('bizNo')),n.get('order',s.get('bizOrd')),n.get('classification'),n.get('rebidOrder'))
   apply(row,{'ordering_agency':s.get('pbancInstUntyGrpNm') or n.get('agency'),'ordering_agency_code':s.get('pbancInstUntyGrpNo'),
    'demand_agency':s.get('dmstUntyGrpNm'),'demand_agency_code':s.get('dmstUntyGrpNo'),'industry':s.get('mindNm')},path.relative_to(source_root),10)
 raw_paths=sorted((source_root/'bid-compass/outputs/public-probe').glob('*/raw/*.json'))+sorted((source_root/'bid-compass/outputs/daily').glob('*/raw/*.json'))
 for path in raw_paths:
  if path.name.startswith('list-page'):continue
  value=json.loads(path.read_text(encoding='utf-8-sig'))
  for response in value.get('responses',[]):
   body=response.get('body') or {}
   if not isinstance(body,dict):continue
   p=body.get('pbancInfo') or {};d=body.get('dmItemMap') or {};n=p or d
   number=n.get('bidPbancNo');order=n.get('bidPbancOrd')
   if not number or order is None:continue
   row=match(number,order,p.get('bidClsfNo'),p.get('bidPrgrsOrd'))
   apply(row,{'ordering_agency':n.get('pbancInstUntyGrpNm'),'ordering_agency_code':n.get('pbancInstUntyGrpNo'),
    'demand_agency':n.get('dmstNm'),'demand_agency_code':n.get('dmstUntyGrpNo'),
    'scheduled_opening_at':iso(instant(n.get('onbsPrnmntDt'))),'industry':n.get('mindNm')},path.relative_to(source_root),30 if p else 25)
 for r in rows:
  a=r['ordering_agency'];b=r['demand_agency']
  equal=(a and b and a==b) or (r['ordering_agency_code'] and r['demand_agency_code'] and r['ordering_agency_code']==r['demand_agency_code'])
  if equal:r['demand_agency']=None;r['demand_agency_status']='same-as-ordering'
  elif b:r['demand_agency_status']='different' if a else 'ordering-unknown'
  scheduled=instant(r['scheduled_opening_at'])
  if scheduled:
   local=scheduled.astimezone(KST);angle=2*math.pi*(local.month-1)/12
   r.update(opening_month_sin=math.sin(angle),opening_month_cos=math.cos(angle),opening_weekday=local.weekday(),opening_year=local.year)
  else:r.update(opening_month_sin=None,opening_month_cos=None,opening_weekday=None,opening_year=None)
 rows.sort(key=lambda r:(r['actual_opening_at'],r['id']))
 assert len(rows)==2287 and len({r['id'] for r in rows})==2287
 coverage={key:{'known':sum(r[key] is not None for r in rows),'missing':sum(r[key] is None for r in rows)} for key in ['ordering_agency','industry','scheduled_opening_at']}
 coverage['demand_status']=dict(collections.Counter(r['demand_agency_status'] for r in rows))
 coverage['by_year']={year:{'rows':len(group),'ordering_agency':sum(bool(r['ordering_agency']) for r in group),'scheduled_opening':sum(bool(r['scheduled_opening_at']) for r in group)} for year in sorted({r['actual_opening_at'][:4] for r in rows}) for group in [[r for r in rows if r['actual_opening_at'][:4]==year]]}
 OUTPUT.mkdir(exist_ok=True,parents=True)
 dump(ROOT/'data/final-rate-inputs-v2.json',rows);dump(OUTPUT/'metadata-coverage.json',coverage)
 return rows,coverage

def pair_stats(values,required):
 if len(values)<required:return None,None
 return float(np.mean(values)),float(np.std(values,ddof=1)) if len(values)>=2 else None

def feature_row(target,rows,variant):
 cutoff=instant(target['reference_at'])
 past=[r for r in rows if r['id']!=target['id'] and instant(r['available_at'])<cutoff and instant(r['actual_opening_at'])<cutoff]
 regional=[r for r in past if r['region']==target['region']]
 agency=[r for r in past if target['ordering_agency'] and r['ordering_agency']==target['ordering_agency']]
 out={key:target.get(key) for key in CATEGORICAL+RAW_NUMERIC}
 values=lambda block:[r['actual_final_rate'] for r in block]
 if variant=='rolling':
  for size in [30,100]:out[f'rate_mean_{size}'],out[f'rate_std_{size}']=pair_stats(values(past[-size:]),size)
  out['region_mean_30'],out['region_std_30']=pair_stats(values(regional[-30:]),30)
  out['agency_mean_30'],out['agency_std_30']=pair_stats(values(agency[-30:]),30)
 elif variant=='expanding':
  for prefix,block in [('rate',past),('region',regional),('agency',agency)]:out[prefix+'_mean_all'],out[prefix+'_std_all']=pair_stats(values(block),1)
 else:raise ValueError(variant)
 out['region_history_count']=len(regional)
 out['agency_history_count']=len(agency) if target['ordering_agency'] else None
 return out,[r['id'] for r in past]

def make_features(rows,variant):
 columns=CATEGORICAL+RAW_NUMERIC+(ROLLING if variant=='rolling' else EXPANDING)
 result=[]
 for target in rows:
  x,_=feature_row(target,rows,variant)
  result.append(x)
 return result,columns

if __name__=='__main__':
 rows,coverage=prepare_dataset();print(json.dumps({'rows':len(rows),'coverage':coverage},ensure_ascii=True))
