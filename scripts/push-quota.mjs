import { setTimeout } from 'node:timers/promises';
import { collectQuota } from '../lib/cli-quota.js';
import { readCollectorConfig } from '../lib/collector-config.js';

const path=process.argv[2];if(!path)throw new Error('Usage: node scripts/push-quota.mjs /path/to/collector-config.json [--once]');
const {endpoint,token}=readCollectorConfig(path);
async function update(){
  const value=await collectQuota();
  const response=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json','X-Collector-Token':token},body:JSON.stringify({...value,fetchedAt:new Date().toISOString()}),redirect:'error',signal:AbortSignal.timeout(20000)});
  if(!response.ok)throw new Error('Cloud update failed: HTTP '+response.status);
  console.log('Codex quota updated at '+new Date().toISOString());
}
if(process.argv.includes('--once'))await update();
else while(true){try{await update();}catch{console.error('Quota update failed; retrying in five minutes.');}await setTimeout(5*60000);}
