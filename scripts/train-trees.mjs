import {spawnSync} from 'node:child_process';
import {readFileSync, writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {publicNotices} from '../lib/public-data.mjs';
import {checkedTraining,evaluateModels,scoreModel,FEATURE_NAMES} from '../lib/model.mjs';
import {treeNames,validEnsemble} from '../lib/tree-ensemble.mjs';
import {RESEARCH_POLICY} from '../lib/availability.mjs';

const [count='60', choice='all', output='data/public-tree-models.json'] = process.argv.slice(2);
const algorithms = choice === 'all' ? Object.keys(treeNames) : [choice];
if (!algorithms.every(name => Object.hasOwn(treeNames,name))) throw Error('Expected all, catboost, xgboost or lightgbm.');
const options = {trainingCount:Number(count), availabilityPolicy:RESEARCH_POLICY, now:new Date().toISOString()};
const split = checkedTraining(publicNotices,options);
// Verify numerical parity on every selection and validation candidate. No held-out labels go to Python.
const probes = [...split.tuning,...split.testing].flatMap(c => c.pool.map(p => p.features));
const training = spawnSync(process.env.PYTHON || 'python', [fileURLToPath(new URL('./train-trees.py',import.meta.url))], {
  input:JSON.stringify({algorithms,rows:split.rows,probes}),encoding:'utf8',maxBuffer:32*1024*1024
});
if (training.error || training.status !== 0) throw training.error || Error(training.stderr);
const entries = JSON.parse(training.stdout).map(({model,scores}) => {
  if (!validEnsemble(model,FEATURE_NAMES.length) || scores.length !== probes.length ||
      !probes.every((x,i) => Math.abs(scoreModel(model,x)-scores[i]) < 1e-5)) {
    throw Error('Native/Worker score mismatch: '+model.type);
  }
  return {name:treeNames[model.type],model};
});
const previous = JSON.parse(readFileSync(new URL('../data/public-models.json',import.meta.url)));
const artifact = evaluateModels(split,entries,{...options,
  version:'trees-'+choice+'-n'+count+'-'+options.now.replace(/\D/g,''),
  previousValidationIds:previous.flatMap(m => m.report.validationIds)
});
artifact.datasetFingerprint = createHash('sha256').update(JSON.stringify(publicNotices)).digest('hex');
// Keep each fitted version available for explicit prediction requests.
const artifacts = entries.map(({model}) => {
  const comparison = artifact.report.comparisons.find(row => row.algorithm === model.type);
  const baseline = Math.max(...artifact.report.comparisons.slice(0,2).map(row => row.selectedFirstRate));
  return {...artifact, model, version:artifact.version+'-'+model.type,
    trainingConfig:{...artifact.trainingConfig, comparisonWinner:artifact.model.type},
    report:{...artifact.report, selectedAlgorithm:model.type, improved:comparison.selectedFirstRate>baseline}};
});
writeFileSync(output,JSON.stringify(artifacts));
console.table(artifact.report.comparisons.map(({name,count,selectedFirstRate,anyCandidateFirstRate}) =>
  ({name,count,selectedFirstRate,anyCandidateFirstRate})));
console.log(artifact.version,artifact.model.type,output);
