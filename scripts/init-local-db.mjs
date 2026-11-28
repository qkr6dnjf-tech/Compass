import './sites-env.mjs';
import {readFileSync,readdirSync,existsSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
if(!existsSync('dist/server/wrangler.json'))throw new Error('먼저 npm run build를 실행하세요.');
const sql=readdirSync('drizzle').filter(name=>name.endsWith('.sql')).sort()
 .map(name=>readFileSync(`drizzle/${name}`,'utf8')).join('\n')
 .replaceAll('CREATE TABLE `','CREATE TABLE IF NOT EXISTS `')
 .replaceAll('CREATE INDEX `','CREATE INDEX IF NOT EXISTS `');
const result=spawnSync(process.execPath,['node_modules/wrangler/bin/wrangler.js','d1','execute','site-creator-d1','--local',
 '--config','dist/server/wrangler.json','--persist-to','.wrangler/state','--command',sql],{stdio:'inherit'});
if(result.error)throw result.error;
process.exit(result.status??1);
