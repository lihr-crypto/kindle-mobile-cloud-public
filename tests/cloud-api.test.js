import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { createApi, quotaInput, parseDefaultLocation } from '../lib/cloud-api.js';
import { renderSvg } from '../lib/render-svg.js';

function fixture(options={}){
  const sqlite=new DatabaseSync(':memory:');sqlite.exec('PRAGMA foreign_keys=ON');
  for(const file of readdirSync(new URL('../drizzle/',import.meta.url)).filter(n=>n.endsWith('.sql')).sort())sqlite.exec(readFileSync(new URL('../drizzle/'+file,import.meta.url),'utf8'));
  const db={prepare(sql){return {bind(...args){const s=sqlite.prepare(sql);return {async first(){return s.get(...args)||null;},async all(){return {results:s.all(...args)};},async run(){return s.run(...args);}};}};}};
  let time=new Date('2026-10-13T09:09:00Z'),failWeather=false;
  const frames=[];const handle=createApi({db,now:()=>time,frameRenderer:async(page,data)=>{frames.push({page,data});return new Uint8Array([137,80,78,71,13,10,26,10]);},weatherReader:async config=>{if(failWeather)throw new Error('offline');return {temperatureC:23,description:config.name,forecast:[]};},...options});
  const call=(path,options={})=>handle(new Request('https://paper.test/api/'+path,{method:options.method||'GET',headers:{'Content-Type':'application/json',...(options.token?{Authorization:'Bearer '+options.token}:{}),...(options.collector?{'X-Collector-Token':options.collector}:{}),...(options.origin?{Origin:options.origin}:{}),...(options.cookie?{Cookie:options.cookie}:{})},body:options.body===undefined?undefined:JSON.stringify(options.body)}));
  const create=async()=>{const r=await call('bootstrap',{method:'POST',body:{}});assert.equal(r.status,200);return {data:await r.json(),cookie:r.headers.get('set-cookie')};};
  return {sqlite,call,create,frames,setTime:value=>time=new Date(value),weatherFailure:()=>failWeather=true,close:()=>sqlite.close()};
}
test('anonymous bootstrap remembers a private board with secure cookies and no account',async()=>{
  const f=fixture();try{const a=await f.create(),b=await f.create();assert.notEqual(a.data.workspaceId,b.data.workspaceId);assert.match(a.cookie,/HttpOnly/);assert.match(a.cookie,/Secure/);const same=await f.call('bootstrap',{method:'POST',body:{token:a.data.token}});assert.equal((await same.json()).workspaceId,a.data.workspaceId);assert.equal((await f.call('mobile')).status,401);assert.equal((await f.call('mobile',{cookie:a.cookie.split(';')[0]})).status,200);}finally{f.close();}
});
test('invalid recovery tokens do not create a new board or overwrite a saved list',async()=>{
  const f=fixture();try{await f.create();for(const token of ['',null,'x'.repeat(64),'a'.repeat(64)])assert.equal((await f.call('bootstrap',{method:'POST',body:{token}})).status,401);assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM boards').get().n,1);}finally{f.close();}
});
test('explicit new board ignores an old cookie while preserving the original board',async()=>{
  const f=fixture();try{const a=await f.create();const r=await f.call('bootstrap',{method:'POST',cookie:a.cookie.split(';')[0],body:{newBoard:true}});assert.equal(r.status,200);assert.notEqual((await r.json()).workspaceId,a.data.workspaceId);assert.equal((await f.call('mobile',{token:a.data.token})).status,200);assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM boards').get().n,2);}finally{f.close();}
});
test('cloud todo CRUD persists and prevents cross-board access',async()=>{
  const f=fixture();try{const a=(await f.create()).data,b=(await f.create()).data;
    const create=await f.call('todos',{token:a.token,method:'POST',body:{title:'手机待办',dueLocal:'2026-10-13T20:00',priority:'high'}});assert.equal(create.status,201);const item=await create.json();assert.equal(item.dueAt,'2026-10-13T11:00:00.000Z');
    assert.equal((await f.call('todos/'+item.id,{token:b.token,method:'PATCH',body:{title:'跨清单修改'}})).status,404);
    assert.equal((await f.call('todos/'+item.id,{token:b.token,method:'DELETE'})).status,404);assert.equal((await(await f.call('todos',{token:b.token})).json()).items.length,0);
    const update=await f.call('todos/'+item.id,{token:a.token,method:'PATCH',body:{title:'已修改',completed:true}});assert.equal(update.status,200);
    const back=await(await f.call('backup',{token:a.token})).json();assert.equal(back.items[0].title,'已修改');assert.equal(back.items[0].completed,true);
    assert.equal((await f.call('todos/'+item.id,{token:a.token,method:'DELETE'})).status,200);assert.equal((await(await f.call('todos',{token:a.token})).json()).items.length,0);
  }finally{f.close();}
});
test('CSRF, malformed deadlines and unsafe titles cannot mutate a board',async()=>{
  const f=fixture();try{const {token}= (await f.create()).data;assert.equal((await f.call('todos',{token,method:'POST',origin:'https://evil.test',body:{title:'不应写入'}})).status,403);assert.equal((await f.call('todos',{token,method:'POST',body:{title:'测试',dueLocal:'2026-02-30T20:00'}})).status,400);assert.equal((await f.call('todos',{token,method:'POST',body:{title:'bad\u0000'}})).status,400);assert.equal((await(await f.call('todos',{token})).json()).items.length,0);}finally{f.close();}
});
test('weather config is private, source failures preserve stale values then expire',async()=>{
  const f=fixture();try{const a=(await f.create()).data,b=(await f.create()).data;await f.call('config',{token:a.token,method:'PATCH',body:{name:'横滨',latitude:35.44,longitude:139.64}});
    const first=await(await f.call('mobile',{token:a.token})).json();assert.equal(first.snapshot.weather.value.description,'横滨');assert.equal((await(await f.call('config',{token:b.token})).json()).name,'东京（示例）');
    f.weatherFailure();f.setTime('2026-10-13T09:26:00Z');const stale=await(await f.call('mobile',{token:a.token})).json();assert.equal(stale.snapshot.weather.status,'stale');assert.equal(stale.snapshot.weather.value.temperatureC,23);
    f.setTime('2026-10-13T12:26:00Z');const expired=await(await f.call('mobile',{token:a.token})).json();assert.equal(expired.snapshot.weather.status,'expired');assert.equal(expired.snapshot.weather.value,null);
  }finally{f.close();}
});
test('browser weather fallback is private and rejects wrong-city and stale observations',async()=>{
  const f=fixture();try{const {token}=(await f.create()).data,location=(await(await f.call('config',{token})).json());
    const payload={current:{time:1791882540,temperature_2m:24,apparent_temperature:25,relative_humidity_2m:60,weather_code:3,wind_speed_10m:8,wind_direction_10m:90},hourly:{time:[1791882000],temperature_2m:[24],precipitation_probability:[0]}};
    const right={latitude:location.latitude,longitude:location.longitude,timeZone:location.timeZone};
    assert.equal((await f.call('weather/cache',{token,method:'POST',body:{location:{...right,latitude:0},payload}})).status,409);
    const stale={...payload,current:{...payload.current,time:1}};assert.equal((await f.call('weather/cache',{token,method:'POST',body:{location:right,payload:stale}})).status,400);
    payload.current.time=Date.parse('2026-10-13T09:00:00Z')/1000;payload.hourly.time=[payload.current.time];
    const response=await f.call('weather/cache',{token,method:'POST',body:{location:right,payload}});assert.equal(response.status,200);const data=await response.json();assert.equal(data.weather.transport,'browser');assert.equal(data.weather.value.temperatureC,24);
    assert.equal((await f.call('weather/cache',{method:'POST',body:{location:right,payload}})).status,401);
  }finally{f.close();}
});
test('quota writer can update only its board quota, never read or edit tasks',async()=>{
  const f=fixture();try{const a=(await f.create()).data,b=(await f.create()).data;const setup=await(await f.call('collector/setup',{token:a.token,method:'POST',body:{}})).json();
    const windows=[{key:'primary',durationMinutes:300,usedPct:30,resetAt:'2026-10-13T12:00:00Z'}];assert.equal((await f.call('collector/quota',{collector:setup.token,method:'POST',body:{windows}})).status,200);
    const read=await(await f.call('mobile',{token:a.token})).json();assert.equal(read.snapshot.quota.value.windows[0].remainingPct,70);assert.equal((await(await f.call('mobile',{token:b.token})).json()).snapshot.quota.status,'unavailable');
    assert.equal((await f.call('todos',{collector:setup.token})).status,401);assert.equal((await f.call('todos',{token:setup.token,method:'POST',body:{title:'不能写'}})).status,401);
    assert.equal((await f.call('collector/quota',{collector:setup.token,method:'POST',body:{windows,fetchedAt:'2026-10-13T08:00:00Z'}})).status,400);
    f.setTime('2026-10-13T10:00:00Z');assert.equal((await(await f.call('mobile',{token:a.token})).json()).snapshot.quota.value,null);
  }finally{f.close();}
});
test('quota normalization removes identity fields and never invents missing percentages',()=>{
  const now=new Date('2026-10-13T09:09:00Z');assert.throws(()=>quotaInput({windows:[{key:'primary',durationMinutes:300,resetAt:null}]},now));const q=quotaInput({accountId:'secret',windows:[{key:'primary',durationMinutes:300,usedPct:120,resetAt:null}]},now);assert.equal(q.value.windows[0].remainingPct,0);assert.equal('accountId'in q,false);
});
test('demo remains clearly separate and never seeds actual todos',async()=>{
  const f=fixture();try{const {token}=(await f.create()).data;const d=await(await f.call('mobile?demo=1',{token})).json();assert.equal(d.snapshot.mode,'demo');assert.equal(d.items.length,3);assert.ok(d.items.every(t=>t.readOnly));assert.equal((await(await f.call('todos',{token})).json()).items.length,0);}finally{f.close();}
});

test('Kindle credential is isolated, read only, revocable and follows selected page',async()=>{
 const f=fixture();try{
  const a=(await f.create()).data,b=(await f.create()).data;
  const setup=await(await f.call('kindle/setup',{token:a.token,method:'POST',body:{}})).json();
  const device=/DEVICE_TOKEN=([a-f0-9]{64})/.exec(setup.config)[1];
  await f.call('todos',{token:a.token,method:'POST',body:{title:'我的测试事项'}});
  assert.equal((await f.call('device/snapshot',{token:a.token})).status,401);
  const data=await(await f.call('device/snapshot',{token:device})).json();assert.equal(data.todos.items[0].title,'我的测试事项');
  assert.equal((await f.call('todos',{token:device,method:'POST',body:{title:'不能写'}})).status,401);
  assert.equal((await f.call('device/snapshot',{token:device,method:'POST',body:{}})).status,403);
  assert.equal((await f.call('backup',{token:device})).status,401);
  assert.equal((await(await f.call('todos',{token:b.token})).json()).items.length,0);
  await f.call('config',{token:a.token,method:'PATCH',body:{selectedPage:'work'}});
  const frame=await f.call('device/frame/current.png',{token:device});assert.equal(frame.status,200);assert.equal(frame.headers.get('content-type'),'image/png');assert.equal(frame.headers.get('x-dashboard-page'),'work');assert.match(frame.headers.get('cache-control'),/no-store/);assert.equal(f.frames[0].page,'work');
  assert.equal((await f.call('device/frame/weather.png',{token:device})).headers.get('x-dashboard-page'),'weather');
  const next=await(await f.call('kindle/setup',{token:a.token,method:'POST',body:{}})).json();const newToken=/DEVICE_TOKEN=([a-f0-9]{64})/.exec(next.config)[1];assert.notEqual(device,newToken);assert.equal((await f.call('device/snapshot',{token:device})).status,401);
  await f.call('kindle/setup',{token:a.token,method:'DELETE'});assert.equal((await f.call('device/snapshot',{token:newToken})).status,401);
 }finally{f.close();}
});

test('browser pairing is single use and creates only a revocable read-only cookie',async()=>{
 const f=fixture();try{
  const a=(await f.create()).data,b=(await f.create()).data;
  await f.call('todos',{token:a.token,method:'POST',body:{title:'浏览器只读事项'}});
  const setup=await(await f.call('kindle/setup',{token:a.token,method:'POST',body:{}})).json();const device=/DEVICE_TOKEN=([a-f0-9]{64})/.exec(setup.config)[1];
  assert.equal((await f.call('device/browser-link',{token:a.token,method:'POST',body:{}})).status,401);
  const link=await(await f.call('device/browser-link',{token:device,method:'POST',body:{}})).json();const code=new URL(link.url).hash.slice('#pair='.length);
  assert.match(code,/^[a-f0-9]{64}$/);assert.equal(new URL(link.url).search,'');assert.equal((await f.call('device/snapshot',{token:code})).status,401);
  assert.equal((await f.call('device/browser-pair',{method:'POST',body:{code},origin:'https://evil.test'})).status,403);
  const pair=await f.call('device/browser-pair',{method:'POST',body:{code}});assert.equal(pair.status,200);const setCookie=pair.headers.get('set-cookie'),cookie=setCookie.split(';')[0];assert.match(setCookie,/HttpOnly/);assert.match(setCookie,/Secure/);assert.match(setCookie,/Path=\/api\/device/);assert.notEqual(cookie.split('=')[1],code);
  assert.equal((await f.call('device/browser-pair',{method:'POST',body:{code}})).status,401);
  const snapshot=await(await f.call('device/snapshot',{cookie})).json();assert.equal(snapshot.todos.items[0].title,'浏览器只读事项');
  assert.equal((await f.call('device/frame/current.png',{cookie})).status,200);assert.equal((await f.call('mobile',{cookie})).status,401);assert.equal((await f.call('backup',{cookie})).status,401);assert.equal((await f.call('todos',{cookie,method:'POST',body:{title:'不能写'}})).status,401);assert.equal((await f.call('device/browser-link',{cookie,method:'POST',body:{}})).status,403);
  assert.equal((await(await f.call('todos',{token:b.token})).json()).items.length,0);
  await f.call('kindle/setup',{token:a.token,method:'POST',body:{}});assert.equal((await f.call('device/snapshot',{cookie})).status,401);
 }finally{f.close();}
});

test('browser pairing rejects expired codes and expired or revoked view sessions',async()=>{
 const f=fixture();try{
  const owner=(await f.create()).data;const setup=await(await f.call('kindle/setup',{token:owner.token,method:'POST',body:{}})).json();const device=/DEVICE_TOKEN=([a-f0-9]{64})/.exec(setup.config)[1];
  const makeCode=async()=>new URL((await(await f.call('device/browser-link',{token:device,method:'POST',body:{}})).json()).url).hash.slice(6);
  const old=await makeCode();f.setTime('2026-10-13T09:15:00Z');assert.equal((await f.call('device/browser-pair',{method:'POST',body:{code:old}})).status,401);
  const code=await makeCode(),pair=await f.call('device/browser-pair',{method:'POST',body:{code}}),cookie=pair.headers.get('set-cookie').split(';')[0];f.setTime('2026-11-14T09:15:00Z');assert.equal((await f.call('device/snapshot',{cookie})).status,401);
  const pending=await makeCode();await f.call('kindle/setup',{token:owner.token,method:'DELETE'});assert.equal((await f.call('device/browser-pair',{method:'POST',body:{code:pending}})).status,401);
 }finally{f.close();}
});

test('a stalled weather source cannot indefinitely block todos, quota or a device snapshot', {timeout:1500},async()=>{
 let finish;const f=fixture({weatherTimeoutMs:25,weatherReader:()=>new Promise(resolve=>{finish=resolve;})});
 try{
  const {token}=(await f.create()).data;await f.call('todos',{token,method:'POST',body:{title:'即使天气超时也显示待办'}});
  const setup=await(await f.call('kindle/setup',{token,method:'POST',body:{}})).json();const device=setup.config.match(/DEVICE_TOKEN=([a-f0-9]{64})/)[1];
  const [mobile,snapshot]=await Promise.all([f.call('mobile',{token}),f.call('device/snapshot',{token:device})]);
  const m=await mobile.json(),d=await snapshot.json();assert.equal(m.items.length,1);assert.equal(m.snapshot.todos.pendingCount,1);assert.equal(d.todos.pendingCount,1);assert.equal(d.weather.status,'unavailable');
  const before=f.sqlite.prepare('SELECT weather FROM boards').get().weather;
  finish({temperatureC:99,description:'晚到天气',forecast:[]});await new Promise(resolve=>setImmediate(resolve));
  assert.equal(f.sqlite.prepare('SELECT weather FROM boards').get().weather,before,'late reply must not overwrite the timed-out result');
  assert.equal((await(await f.call('mobile',{token})).json()).snapshot.todos.pendingCount,1);
 }finally{f.close();}
});

test('Kindle combines future and current pending tasks, retains deadlines, and omits the next-step section',async()=>{
 const f=fixture();try{
  const {token}=(await f.create()).data;
  for(const [title,dueLocal] of [['今天处理','2026-10-13T19:00'],['未来的安排','2026-10-15T12:30']])await f.call('todos',{token,method:'POST',body:{title,dueLocal}});
  const setup=await(await f.call('kindle/setup',{token,method:'POST',body:{}})).json();const device=setup.config.match(/DEVICE_TOKEN=([a-f0-9]{64})/)[1];
  const data=await(await f.call('device/snapshot',{token:device})).json();assert.equal(data.todos.pendingCount,2);assert.deepEqual(data.todos.items.map(t=>t.title),['今天处理','未来的安排']);
  const svg=renderSvg('work',data);assert.match(svg,/未来的安排/);assert.match(svg,/10月15日 12:30/);assert.doesNotMatch(svg,/下一步|先处理优先事项，再切换任务/);
  await f.call('device/frame/work.png',{token:device});assert.equal(f.frames.at(-1).data.todos.pendingCount,2);
 }finally{f.close();}
});
test('Kindle fills five pending slots and reports the remainder without losing future tasks',async()=>{
 const f=fixture();try{
  const {token}=(await f.create()).data;
  for(let i=0;i<6;i++)await f.call('todos',{token,method:'POST',body:{title:'未来事项'+i,dueLocal:`2026-10-${String(14+i).padStart(2,'0')}T12:30`}});
  const snapshot=(await(await f.call('mobile',{token})).json()).snapshot;
  assert.equal(snapshot.todos.pendingCount,6);assert.equal(snapshot.todos.items.length,5);assert.equal(snapshot.todos.hiddenCount,1);
  const svg=renderSvg('work',snapshot);for(let i=0;i<5;i++)assert.match(svg,new RegExp('未来事项'+i));assert.doesNotMatch(svg,/未来事项5/);assert.match(svg,/另有 1 项/);
 }finally{f.close();}
});
test('Kindle frames keep to the six-step type scale and count items that do not fit as remainder',async()=>{
 const f=fixture();try{
  const {token}=(await f.create()).data;
  for(let i=0;i<5;i++)await f.call('todos',{token,method:'POST',body:{title:'很长的待办标题'.repeat(5)+i,dueLocal:`2026-10-${String(14+i).padStart(2,'0')}T12:30`}});
  const snapshot=(await(await f.call('mobile',{token})).json()).snapshot;
  assert.equal(snapshot.todos.items.length,5);assert.equal(snapshot.todos.hiddenCount,0);
  const scale=new Set([26,30,36,52,100,190]),sizes=svg=>[...svg.matchAll(/font-size="(\d+)"/g)].map(m=>Number(m[1]));
  const work=renderSvg('work',snapshot);
  for(const size of sizes(work))assert.ok(scale.has(size),`work page uses off-scale font size ${size}`);
  for(const size of sizes(renderSvg('weather',snapshot)))assert.ok(scale.has(size),`weather page uses off-scale font size ${size}`);
  for(let i=0;i<4;i++)assert.match(work,new RegExp('标题'+i));
  assert.doesNotMatch(work,/标题4/);assert.match(work,/另有 1 项/);
 }finally{f.close();}
});
const claudeWindows=[{key:'primary',durationMinutes:300,usedPct:40,resetAt:'2026-10-13T12:00:00Z'},{key:'secondary',durationMinutes:10080,usedPct:70,resetAt:'2026-10-16T00:00:00Z'}];
async function quotaBoard(f){const {token}=(await f.create()).data,collector=(await(await f.call('collector/setup',{token,method:'POST',body:{}})).json()).token;return {token,collector,post:body=>f.call('collector/quota',{collector,method:'POST',body}),read:async()=>(await(await f.call('mobile',{token})).json()).snapshot,use:quotaProvider=>f.call('config',{token,method:'PATCH',body:{quotaProvider}})};}
test('quota sources are stored separately, follow the setting, and never overwrite each other',async()=>{
  const f=fixture();try{const b=await quotaBoard(f),codex=[{key:'primary',durationMinutes:300,usedPct:30,resetAt:'2026-10-13T12:00:00Z'}];
    assert.equal((await b.post({windows:codex})).status,200);
    assert.equal((await b.post({provider:'claude',windows:claudeWindows})).status,200);
    assert.equal((await b.post({windows:codex})).status,200);
    let snap=await b.read();assert.equal(snap.quotaProvider,'codex');assert.deepEqual(snap.quota.value.windows.map(w=>w.remainingPct),[70]);assert.equal(snap.quotaSources.codex.status,'fresh');assert.equal(snap.quotaSources.claude.status,'fresh');
    assert.equal((await b.use('claude')).status,200);snap=await b.read();assert.equal(snap.quotaProvider,'claude');assert.deepEqual(snap.quota.value.windows.map(w=>w.remainingPct),[60,30]);
    const stored=JSON.parse(f.sqlite.prepare('SELECT quota FROM boards').get().quota);assert.equal(stored.value.windows[0].usedPct,30);assert.equal(stored.claude.value.windows.length,2);
    assert.equal((await b.post({provider:'gpt',windows:codex})).status,400);assert.equal((await b.post({provider:null,windows:codex})).status,400);assert.equal((await b.use('gpt')).status,400);
  }finally{f.close();}
});
test('a quota row from before sources existed reads as codex and survives a claude post',async()=>{
  const f=fixture();try{const b=await quotaBoard(f),old=[{key:'primary',durationMinutes:300,usedPct:10,resetAt:'2026-10-13T12:00:00Z'}];
    f.sqlite.prepare('UPDATE boards SET quota=?').run(JSON.stringify({value:{windows:old.map(w=>({...w,label:'5 小时窗口',remainingPct:90}))},fetchedAt:'2026-10-13T09:05:00.000Z',error:null}));
    assert.deepEqual((await b.read()).quota.value.windows.map(w=>w.remainingPct),[90]);
    assert.equal((await b.post({provider:'claude',windows:claudeWindows})).status,200);assert.deepEqual((await b.read()).quota.value.windows.map(w=>w.remainingPct),[90]);
    assert.equal((await b.post({windows:old,fetchedAt:'2026-10-13T09:00:00Z'})).status,400);assert.equal((await b.post({provider:'claude',windows:claudeWindows,fetchedAt:'2026-10-13T09:00:00Z'})).status,400);
    assert.equal((await b.post({windows:old})).status,200);
  }finally{f.close();}
});
test('a quota post that loses a race re-reads and keeps the other source',async()=>{
  const f=fixture();try{const b=await quotaBoard(f),real=f.sqlite.prepare.bind(f.sqlite);let raced=false;
    f.sqlite.prepare=sql=>{const s=real(sql);if(raced||!sql.startsWith('UPDATE boards SET quota=?'))return s;raced=true;return {get:(...a)=>s.get(...a),all:(...a)=>s.all(...a),run:(...a)=>{real('UPDATE boards SET quota=?').run(JSON.stringify({codex:{value:{windows:[{key:'primary',durationMinutes:300,label:'5 小时窗口',usedPct:20,remainingPct:80,resetAt:null}]},fetchedAt:'2026-10-13T09:08:00.000Z',error:null}}));return s.run(...a);}};};
    assert.equal((await b.post({provider:'claude',windows:claudeWindows})).status,200);
    const stored=JSON.parse(f.sqlite.prepare('SELECT quota FROM boards').get().quota);assert.equal(stored.codex.fetchedAt,'2026-10-13T09:08:00.000Z');assert.equal(stored.claude.value.windows.length,2);
  }finally{f.close();}
});
test('a Claude reading stays visible as a dated snapshot for 12 hours, then expires',async()=>{
  const f=fixture();try{const b=await quotaBoard(f);assert.equal((await b.post({provider:'claude',windows:claudeWindows})).status,200);await b.use('claude');
    f.setTime('2026-10-13T09:19:00Z');assert.equal((await b.read()).quota.status,'fresh');
    f.setTime('2026-10-13T09:39:00Z');let snap=await b.read(),svg=renderSvg('work',snap);assert.equal(snap.quota.status,'stale');assert.deepEqual(snap.quota.value.windows.map(w=>w.remainingPct),[60,30]);
    assert.match(svg,/AI 额度 · Claude/);assert.doesNotMatch(svg,/Codex/);assert.match(svg,/读数截至 18:09/);assert.match(svg,/额度读数截至 18:09/);
    f.setTime('2026-10-13T20:00:00Z');snap=await b.read();svg=renderSvg('work',snap);assert.equal(snap.quota.status,'stale');assert.match(svg,/读数截至 10月13日 18:09/);
    f.setTime('2026-10-14T05:00:00Z');snap=await b.read();svg=renderSvg('work',snap);assert.equal(snap.quota.status,'expired');assert.equal(snap.quota.value,null);assert.match(svg,/正在等待 Claude 额度/);
  }finally{f.close();}
});

test('default location comes from DEFAULT_LOCATION and bad values fall back to the example',()=>{
  assert.deepEqual(parseDefaultLocation('{"name":"A","latitude":1.5,"longitude":2.5,"timeZone":"Asia/Tokyo"}'),{name:'A',latitude:1.5,longitude:2.5,timeZone:'Asia/Tokyo'});
  assert.deepEqual(parseDefaultLocation('{"latitude":999,"name":"","timeZone":"Nowhere/Land"}'),{});
  assert.deepEqual(parseDefaultLocation('not json'),{});
  assert.deepEqual(parseDefaultLocation(undefined),{});
  assert.deepEqual(parseDefaultLocation('{"name":"B","latitude":1.5}'),{name:'B'});
});
