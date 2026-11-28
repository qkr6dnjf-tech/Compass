"""Rebuild official final-rate labels for the existing 2,211-case cohort.

Requires the original local collection cache. dataset.json is also distributed
with the experiment, so running the benchmark does not require recollection.
"""
import hashlib,json
from pathlib import Path

HERE=Path(__file__).resolve().parent
ROOT=HERE.parent.parent
rank_path=ROOT/'bid-compass/data/rank-history.json'
rank=json.loads(rank_path.read_text(encoding='utf-8'))
sources={}
for folder in [ROOT/'bid-compass/outputs/public-probe',ROOT/'bid-compass/outputs/daily']:
    for path in sorted(folder.glob('*/normalized/*.json')):
        j=json.loads(path.read_text(encoding='utf-8-sig'));n=j['notice']
        key=':'.join([n['id'],n['order'],str(n['classification']),n['rebidOrder']])
        sources[key]={'expected':n['officialScheduledPrice'],'base':n['baseAmount'],
            'path':str(path.relative_to(ROOT)),'deadline':n.get('submissionDeadline')}
for n in json.loads((ROOT/'rank-analysis/collection.json').read_text(encoding='utf-8-sig'))['notices']:
    if n.get('result'):
        sources[n['id']]={'expected':n['result']['expectedPriceWon'],'base':n['price']['baseWon'],
            'path':'rank-analysis/collection.json','deadline':n['deadlineAt']}
for path in sorted((ROOT/'rank-analysis/years').glob('*.json')):
    j=json.loads(path.read_text(encoding='utf-8'))
    sources[j['id']]={'expected':j.get('expected'),'base':j.get('base'),
        'path':str(path.relative_to(ROOT)),'deadline':None}
rows=[]
for n in rank:
    s=sources[n['id']]
    assert s['expected']>0 and n['base']==s['base']
    chosen=[p for p in n['prices'] if p[2]==1]
    selected_mean=sum(p[0] for p in chosen)/4
    assert len(chosen)==4 and abs(selected_mean-s['expected'])<=.010001
    rows.append({**n,'official_expected_won':s['expected'],
        'actual_final_rate':s['expected']*100/n['base'],
        'selected_four_rates':[p[0]*100/n['base'] for p in chosen],
        'ground_truth_source':s['path'],'deadline':s.get('deadline'),
        'selected_mean_rounding_difference_won':selected_mean-s['expected']})
assert len(rows)==2211
(HERE/'dataset.json').write_text(json.dumps(rows,ensure_ascii=False,separators=(',',':')),encoding='utf-8')
print(json.dumps({'cohort_count':len(rows),'source_sha256':hashlib.sha256(rank_path.read_bytes()).hexdigest(),
    'max_selected_average_rounding_difference_won':max(abs(r['selected_mean_rounding_difference_won']) for r in rows)}))
