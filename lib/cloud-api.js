import { makeCalendar, localToDate, dateKey } from './time.js';
import { astronomy } from './astronomy.js';
import { parseWeather } from './weather.js';

import { createWeatherReader } from './cloud-weather.js';
import { withDeadline } from './deadline.js';

export const DEFAULT_CONFIG={name:'东京（示例）',latitude:35.68,longitude:139.69,timeZone:'Asia/Tokyo',locationConfirmed:true,selectedPage:'weather',locationMode:'fixed',locationUpdatedAt:null,quotaProvider:'codex'};
// 部署时用环境变量 DEFAULT_LOCATION（JSON）设置新清单的默认地区，真实地区不写进仓库。
export function parseDefaultLocation(raw){
  if(raw==null||raw==='')return {};
  try{
    const v=typeof raw==='string'?JSON.parse(raw):raw;if(!v||typeof v!=='object'||Array.isArray(v))throw new Error('not an object');
    const out={};
    if(typeof v.name==='string'&&v.name.trim()&&v.name.length<=60&&!/[\u0000-\u001f]/.test(v.name))out.name=v.name;
    for(const [key,max]of [['latitude',90],['longitude',180]])if(typeof v[key]==='number'&&Number.isFinite(v[key])&&Math.abs(v[key])<=max)out[key]=v[key];
    if(('latitude'in out)!==('longitude'in out)){delete out.latitude;delete out.longitude;console.warn('DEFAULT_LOCATION 需要同时提供有效的 latitude 和 longitude，已忽略坐标');}
    if(typeof v.timeZone==='string'){try{new Intl.DateTimeFormat('en',{timeZone:v.timeZone});out.timeZone=v.timeZone;}catch{}}
    return out;
  }catch{console.warn('DEFAULT_LOCATION 无效，已使用示例地区');return {};}
}
const COOKIE='paper_board', tokenPattern=/^[a-f0-9]{64}$/;
const DEVICE_COOKIE='paper_device';
const token=()=>Array.from(crypto.getRandomValues(new Uint8Array(32)),v=>v.toString(16).padStart(2,'0')).join('');
export async function digest(value){return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value))),v=>v.toString(16).padStart(2,'0')).join('');}
const parse=value=>value?JSON.parse(value):null;
export const QUOTA_PROVIDERS=['codex','claude'];
// [fresh, expired] in ms. Codex is polled every few minutes; Claude is a snapshot pushed on demand, so it stays usable for hours.
const QUOTA_AGE={codex:[10*60000,30*60000],claude:[15*60000,12*3600000]};
const providerOf=config=>config?.quotaProvider==='claude'?'claude':'codex';
// Stored as {codex:{…},claude:{…}} with the codex reading also mirrored at the top level, so code from before
// quota sources existed still reads it. A bare reading without either key is an old codex reading.
function quotaSlots(raw){const saved=parse(raw);if(!saved||typeof saved!=='object')return {};if('codex'in saved||'claude'in saved)return {codex:saved.codex,claude:saved.claude};return 'value'in saved||'fetchedAt'in saved?{codex:saved}:{};}
const quotaText=slots=>JSON.stringify({...(slots.codex||{}),codex:slots.codex,claude:slots.claude});
const quotaView=(slots,provider,now)=>sourceView(slots[provider],now,...QUOTA_AGE[provider]);
const signature=config=>JSON.stringify([config.latitude,config.longitude,config.timeZone]);
function fail(message,status=400){const e=new Error(message);e.status=status;throw e;}
function authorizeToken(value){return typeof value==='string'&&tokenPattern.test(value);}
function cookieToken(request,name=COOKIE){const cookie=request.headers.get('cookie')||'';return cookie.split(';').map(x=>x.trim()).find(x=>x.startsWith(name+'='))?.slice(name.length+1)||null;}
function originOK(request){const origin=request.headers.get('origin');if(!origin)return true;try{return new URL(origin).host===new URL(request.url).host;}catch{return false;}}
async function body(request){
  if(!request.headers.get('content-type')?.startsWith('application/json'))fail('请求需要 JSON');
  const reader=request.body?.getReader();if(!reader)return {};
  const chunks=[];let total=0;
  while(true){const {value,done}=await reader.read();if(done)break;total+=value.length;if(total>16384){await reader.cancel();fail('请求内容过长',413);}chunks.push(value);}
  const bytes=new Uint8Array(total);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}
  try{return JSON.parse(new TextDecoder().decode(bytes)||'{}');}catch{fail('请求内容不是有效 JSON');}
}
function configPatch(input){
  if(!input||typeof input!=='object'||Array.isArray(input))fail('地区设置无效');
  const allowed=new Set(Object.keys(DEFAULT_CONFIG));if(Object.keys(input).some(k=>!allowed.has(k)))fail('未知设置字段');
  if('name'in input&&(typeof input.name!=='string'||!input.name.trim()||input.name.length>60||/[\u0000-\u001f]/.test(input.name)))fail('地区名称无效');
  for(const [key,max]of [['latitude',90],['longitude',180]])if(key in input&&(typeof input[key]!=='number'||!Number.isFinite(input[key])||Math.abs(input[key])>max))fail('经纬度超出范围');
  if('timeZone'in input){if(typeof input.timeZone!=='string')fail('时区无效');try{new Intl.DateTimeFormat('en',{timeZone:input.timeZone});}catch{fail('时区无效');}}
  if('locationConfirmed'in input&&typeof input.locationConfirmed!=='boolean')fail('地区状态无效');
  if('selectedPage'in input&&!['weather','work'].includes(input.selectedPage))fail('页面无效');
  if('locationMode'in input&&!['fixed','device'].includes(input.locationMode))fail('定位模式无效');
  if('quotaProvider'in input&&!QUOTA_PROVIDERS.includes(input.quotaProvider))fail('额度来源无效');
  if('locationUpdatedAt'in input&&input.locationUpdatedAt!==null&&(typeof input.locationUpdatedAt!=='string'||!Number.isFinite(Date.parse(input.locationUpdatedAt))))fail('定位时间无效');
  return input;
}
function todoInput(input,config,partial=false){
  if(!input||typeof input!=='object'||Array.isArray(input))fail('待办格式无效');const result={};
  if(!partial||'title'in input){if(typeof input.title!=='string'||!input.title.trim()||[...input.title.trim()].length>100||/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(input.title))fail('事项标题应为 1–100 个字符');result.title=input.title.trim();}
  if('completed'in input){if(typeof input.completed!=='boolean')fail('完成状态无效');result.completed=input.completed;}
  if('priority'in input){if(!['normal','high'].includes(input.priority))fail('优先级无效');result.priority=input.priority;}
  if('dueLocal'in input){try{result.dueAt=input.dueLocal?localToDate(input.dueLocal,config.timeZone).toISOString():null;}catch(error){fail(error.message);}}
  return result;
}
function mapTodo(row){return {id:row.id,title:row.title,dueAt:row.due_at,priority:row.priority,completed:!!row.completed,createdAt:row.created_at,updatedAt:row.updated_at};}
function selectedTodos(items,now,zone){
  const day=dateKey(now,zone),pending=items.filter(t=>!t.completed);
  const done=items.filter(t=>t.completed&&dateKey(new Date(t.updatedAt),zone)===day),score=t=>t.dueAt&&new Date(t.dueAt)<now?0:t.priority==='high'?1:2;
  pending.sort((a,b)=>score(a)-score(b)||(a.dueAt?Date.parse(a.dueAt):Infinity)-(b.dueAt?Date.parse(b.dueAt):Infinity)||a.id-b.id);done.sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt));
  const chosen=pending.slice(0,5);if(chosen.length<5&&done.length)chosen.push(done[0]);return {items:chosen,pendingCount:pending.length,completedCount:done.length,hiddenCount:Math.max(0,pending.length-5)};
}
export function sourceView(value,now,freshMs,expireMs){
  if(!value?.value||!value.fetchedAt)return {status:'unavailable',value:null,fetchedAt:null,error:value?.error||null,diagnostic:value?.diagnostic||null};
  const age=now-new Date(value.fetchedAt),status=age>expireMs?'expired':age>freshMs||value.error?'stale':'fresh';return {status,value:status==='expired'?null:value.value,fetchedAt:value.fetchedAt,error:value.error||null,transport:value.transport||'cloud'};
}
export function quotaInput(input,now){
  if(!input||!Array.isArray(input.windows)||!input.windows.length||input.windows.length>2)fail('没有有效的额度窗口');const seen=new Set();
  const windows=input.windows.map(item=>{
    if(!item||!['primary','secondary'].includes(item.key)||seen.has(item.key))fail('额度窗口无效');seen.add(item.key);
    if(typeof item.usedPct!=='number'||!Number.isFinite(item.usedPct))fail('额度比例无效');
    const durationMinutes=item.durationMinutes;if(typeof durationMinutes!=='number'||!Number.isFinite(durationMinutes)||durationMinutes<=0)fail('额度周期无效');
    const resetAt=item.resetAt;if(resetAt!==null&&(typeof resetAt!=='string'||!Number.isFinite(Date.parse(resetAt))||!/(Z|[+-]\d{2}:\d{2})$/.test(resetAt)))fail('额度重置时间无效');
    return {key:item.key,durationMinutes,label:durationMinutes===300?'5 小时窗口':durationMinutes===10080?'本周窗口':`${durationMinutes/60} 小时窗口`,usedPct:item.usedPct,remainingPct:Math.max(0,Math.min(100,100-item.usedPct)),resetAt:resetAt?new Date(resetAt).toISOString():null};
  });
  const fetchedAt=input.fetchedAt||now.toISOString();if(typeof fetchedAt!=='string'||!Number.isFinite(Date.parse(fetchedAt))||new Date(fetchedAt)-now>5*60000)fail('采集时间无效');return {value:{windows},fetchedAt:new Date(fetchedAt).toISOString(),error:null};
}
function demo(){
  const now=new Date('2026-10-13T18:09:00+09:00'),config={...DEFAULT_CONFIG,name:'东京（示例）',latitude:35.68,longitude:139.69};
  const items=[{id:1,title:'确认 Dashboard 布局',dueAt:'2026-10-13T19:00:00+09:00',priority:'high',completed:false},{id:2,title:'阅读 30 分钟',dueAt:'2026-10-13T20:00:00+09:00',priority:'normal',completed:false},{id:3,title:'整理明日待办',dueAt:'2026-10-13T21:00:00+09:00',priority:'normal',completed:false}].map(t=>({...t,readOnly:true,createdAt:now.toISOString(),updatedAt:now.toISOString()}));
  const weather={value:{temperatureC:24,feelsLikeC:25,humidityPct:68,windKph:9,windDirection:'东北',description:'多云',maxTempC:26,minTempC:19,sunset:'2026-10-13T17:09:00+09:00',forecast:[24,23,22,21,21,20,20,22].map((temperatureC,i)=>({at:new Date(new Date('2026-10-13T18:00:00+09:00').getTime()+i*2*3600000).toISOString(),temperatureC,rainPct:[60,35,20,10,10,5,5,10][i]}))},fetchedAt:now.toISOString()};
  const quota=quotaInput({windows:[{key:'primary',durationMinutes:300,usedPct:22,resetAt:'2026-10-13T21:27:00+09:00'},{key:'secondary',durationMinutes:10080,usedPct:36,resetAt:'2026-10-16T08:00:00+09:00'}]},now);
  return {snapshot:{version:1,mode:'demo',hosting:'cloud',generatedAt:now.toISOString(),location:config,calendar:makeCalendar(now,config.timeZone),astronomy:astronomy(now,config),weather:sourceView(weather,now,1800000,7200000),quota:sourceView(quota,now,600000,1800000),todos:selectedTodos(items,now,config.timeZone),device:{connected:false,batteryPct:null},selectedPage:'weather',quotaProvider:'codex',quotaSources:{codex:{status:'fresh',fetchedAt:now.toISOString()},claude:{status:'unavailable',fetchedAt:null}}},items};
}

/** @param {{db?: D1Database, now?:()=>Date, weatherReader?:(config:any, now?:Date)=>Promise<any>, frameRenderer?:(page:string, snapshot:any, origin:string)=>Promise<any>, weatherTimeoutMs?:number, defaultLocation?:Partial<{name:string, latitude:number, longitude:number, timeZone:string}>}} [options] */
export function createApi({db,now=()=>new Date(),weatherReader,frameRenderer,weatherTimeoutMs=20000,defaultLocation={}}={}){
  weatherReader ??= createWeatherReader({db});
  const pendingWeather=new Map();
  async function rows(board){const result=await db.prepare('SELECT * FROM todos WHERE board_id=? ORDER BY id DESC').bind(board.id).all();return result.results.map(mapTodo);}
  async function weatherFor(board,config,force=false){
    const sig=signature(config),saved=parse(board.weather),old=saved?.signature===sig?saved:null;
    if(old?.cloudRetryAt&&now()<new Date(old.cloudRetryAt))return old;
    if(!force&&old?.attemptedAt&&now()-new Date(old.attemptedAt)<15*60000)return old;
    if(force&&old?.attemptedAt&&now()-new Date(old.attemptedAt)<60000)return old;
    const key=board.id+sig;if(pendingWeather.has(key))return pendingWeather.get(key);
    const job=(async()=>{let value;
      try{const read=await withDeadline(()=>weatherReader(config,now()),weatherTimeoutMs,'天气查询超时');const {_fetchedAt,...weather}=read;value={value:weather,signature:sig,fetchedAt:_fetchedAt||now().toISOString(),attemptedAt:now().toISOString(),error:null};}
      catch(error){value={...old,signature:sig,attemptedAt:now().toISOString(),error:'天气服务暂时连接失败',cloudRetryAt:error.upstreamStatus===429?new Date(now().getTime()+15*60000).toISOString():null,diagnostic:{name:error.name||'Error',upstreamStatus:error.upstreamStatus||null,invalidPayload:error.message==='天气响应缺少温度'}};}
      await db.prepare('UPDATE boards SET weather=? WHERE id=?').bind(JSON.stringify(value),board.id).run();return value;
    })().finally(()=>pendingWeather.delete(key));pendingWeather.set(key,job);return job;
  }
  async function snapshot(board,config){
    const items=await rows(board),time=now(),weather=await weatherFor(board,config),slots=quotaSlots(board.quota),provider=providerOf(config);
    const sources=Object.fromEntries(QUOTA_PROVIDERS.map(name=>{const view=quotaView(slots,name,time);return [name,{status:view.status,fetchedAt:view.fetchedAt}];}));
    return {version:1,mode:'live',hosting:'cloud',generatedAt:time.toISOString(),location:config,calendar:makeCalendar(time,config.timeZone),astronomy:astronomy(time,config),weather:sourceView(weather,time,30*60000,2*3600000),quota:quotaView(slots,provider,time),quotaProvider:provider,quotaSources:sources,todos:selectedTodos(items,time,config.timeZone),device:{connected:false,batteryPct:null},selectedPage:config.selectedPage};
  }
  return async function handle(request){
    const url=new URL(request.url),path=url.pathname.replace(/^\/api\/?/,'');
    const json=(value,status=200,headers={})=>new Response(JSON.stringify(value),{status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer',...headers}});
    try{
      if(['POST','PATCH','DELETE','PUT'].includes(request.method)&&!originOK(request))return json({error:'请求来源不匹配'},403);
      if(request.method==='GET'&&path==='health')return json({ok:true,hosting:'cloud',version:'0.3.0'});
      if(!db)return json({error:'云端存储尚未连接'},503);
      if(request.method==='POST'&&path==='bootstrap'){
        const input=await body(request);if(!input||typeof input!=='object'||Array.isArray(input))fail('连接参数无效');
        if('token'in input&&!authorizeToken(input.token))fail('专属链接无效',401);
        if('newBoard'in input&&typeof input.newBoard!=='boolean')fail('新清单选项无效');
        if(input.newBoard&&input.token)fail('新清单不能同时使用恢复链接');
        let key=input.newBoard?null:input.token||cookieToken(request),board;
        if(key){if(!authorizeToken(key))fail('专属链接无效',401);board=await db.prepare('SELECT * FROM boards WHERE token_hash=?').bind(await digest(key)).first();if(!board)fail('专属清单未找到，请使用保存的链接',401);}
        else{key=token();const id=crypto.randomUUID();await db.prepare('INSERT INTO boards(id,token_hash,config,created_at) VALUES (?,?,?,?)').bind(id,await digest(key),JSON.stringify({...DEFAULT_CONFIG,...defaultLocation}),now().toISOString()).run();board={id};}
        const secure=url.protocol==='https:'?'; Secure':'';return json({token:key,workspaceId:board.id},200,{'Set-Cookie':`${COOKIE}=${key}; HttpOnly; SameSite=Lax; Path=/; Max-Age=31536000${secure}`});
      }
      if(request.method==='POST'&&path==='collector/quota'){
        const key=request.headers.get('x-collector-token');if(!authorizeToken(key))fail('采集凭据无效',401);
        const board=await db.prepare('SELECT id,quota FROM boards WHERE collector_hash=?').bind(await digest(key)).first();if(!board)fail('采集凭据无效',401);
        const input=await body(request);if(!input||typeof input!=='object'||Array.isArray(input))fail('没有有效的额度窗口');
        const {provider='codex',...reading}=input;if(!QUOTA_PROVIDERS.includes(provider))fail('额度来源无效');
        const value=quotaInput(reading,now());
        // Only this source's slot changes. The write is conditional on the raw text we read, so a concurrent post from the other source is never lost.
        for(let attempt=0;;attempt++){
          const row=attempt?await db.prepare('SELECT quota FROM boards WHERE id=?').bind(board.id).first():board,slots=quotaSlots(row?.quota);
          if(slots[provider]?.fetchedAt>value.fetchedAt)fail('旧额度不能覆盖新读数');
          const result=await db.prepare('UPDATE boards SET quota=? WHERE id=? AND quota IS ?').bind(quotaText({...slots,[provider]:value}),board.id,row?.quota??null).run();
          if((result?.meta?.changes??result?.changes)>0)break;
          if(attempt>=3)fail('额度暂时写入失败，请稍后重试',409);
        }
        return json({ok:true,provider,fetchedAt:value.fetchedAt});
      }
      if(request.method==='POST'&&path==='device/browser-pair'){
        const input=await body(request);if(!authorizeToken(input?.code))fail('连接码无效或已过期',401);
        const pair=await db.prepare("DELETE FROM device_browser_sessions WHERE hash=? AND kind='pair' AND expires_at>? AND generation=(SELECT device_hash FROM boards WHERE id=device_browser_sessions.board_id) RETURNING board_id,generation").bind(await digest(input.code),now().toISOString()).first();
        if(!pair)fail('连接码无效或已过期，请重新打开启动入口',401);
        const session=token(),expiresAt=new Date(now().getTime()+30*24*3600000).toISOString();
        await db.prepare('INSERT INTO device_browser_sessions(hash,board_id,generation,kind,expires_at) VALUES (?,?,?,?,?)').bind(await digest(session),pair.board_id,pair.generation,'view',expiresAt).run();
        return json({ok:true},200,{'Set-Cookie':`${DEVICE_COOKIE}=${session}; HttpOnly; SameSite=Lax; Path=/api/device; Max-Age=2592000${url.protocol==='https:'?'; Secure':''}`});
      }
      if(path.startsWith('device/')){
        const key=request.headers.get('authorization')?.replace(/^Bearer /,'');
        let board;
        if(key){if(!authorizeToken(key))fail('设备凭据无效',401);board=await db.prepare('SELECT * FROM boards WHERE device_hash=?').bind(await digest(key)).first();}
        else{const session=cookieToken(request,DEVICE_COOKIE);if(!authorizeToken(session))fail('设备凭据无效',401);board=await db.prepare("SELECT b.* FROM device_browser_sessions s JOIN boards b ON b.id=s.board_id WHERE s.hash=? AND s.kind='view' AND s.expires_at>? AND s.generation=b.device_hash").bind(await digest(session),now().toISOString()).first();}
        if(!board)fail('设备凭据无效',401);
        if(request.method==='POST'&&path==='device/browser-link'&&key){
          await body(request);const code=token(),expiresAt=new Date(now().getTime()+5*60000).toISOString();
          await db.prepare("DELETE FROM device_browser_sessions WHERE expires_at<=? OR (board_id=? AND kind='pair')").bind(now().toISOString(),board.id).run();
          await db.prepare('INSERT INTO device_browser_sessions(hash,board_id,generation,kind,expires_at) VALUES (?,?,?,?,?)').bind(await digest(code),board.id,board.device_hash,'pair',expiresAt).run();
          return json({url:url.origin+'/kindle.html#pair='+code,expiresAt});
        }
        if(request.method!=='GET')fail('设备连接只允许读取',403);
        const config=parse(board.config);
        if(path==='device/snapshot')return json(await snapshot(board,config));
        const match=path.match(/^device\/frame\/(current|weather|work)\.png$/);
        if(!match)return json({error:'入口不存在'},404);
        if(!frameRenderer)fail('图片服务未连接',503);
        const data=await snapshot(board,config),page=match[1]==='current'?config.selectedPage:match[1];
        const png=await frameRenderer(page,data,url.origin);
        return new Response(png,{headers:{'Content-Type':'image/png','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Dashboard-Page':page,'X-Dashboard-Generated-At':data.generatedAt}});
      }
      const key=request.headers.get('authorization')?.replace(/^Bearer /,'')||cookieToken(request);
      if(!authorizeToken(key))fail('清单连接未建立，请刷新重试',401);
      const board=await db.prepare('SELECT * FROM boards WHERE token_hash=?').bind(await digest(key)).first();if(!board)fail('专属清单未找到',401);const config=parse(board.config);
      if(request.method==='GET'&&path==='mobile'){
        if(url.searchParams.get('demo')==='1')return json(demo());
        return json({snapshot:await snapshot(board,config),items:await rows(board)});
      }
      if(request.method==='POST'&&path==='kindle/setup'){await body(request);const key=token();await db.prepare('UPDATE boards SET device_hash=? WHERE id=?').bind(await digest(key),board.id).run();return json({filename:'dashboard.conf',config:'DASHBOARD_URL='+url.origin+'\nDEVICE_TOKEN='+key+'\nFBINK_PATH=auto\nPOLL_SECONDS=60\n'});}
      if(request.method==='DELETE'&&path==='kindle/setup'){await db.prepare('UPDATE boards SET device_hash=NULL WHERE id=?').bind(board.id).run();return json({ok:true});}
      if(request.method==='GET'&&path==='backup')return json({version:1,exportedAt:now().toISOString(),location:config,items:await rows(board)});
      if(request.method==='POST'&&path==='weather/cache'){
        const input=await body(request);if(!input?.location||signature(input.location)!==signature(config))fail('地区已变化，请重新读取天气',409);
        let value;try{value=parseWeather(input.payload||{},config,now());}catch{fail('天气数据不完整');}
        if(!value.observedAt||Math.abs(now()-new Date(value.observedAt))>3*3600000)fail('天气观测时间无效');
        const old=parse(board.weather),time=now().toISOString();
        const saved={value,signature:signature(config),transport:'browser',fetchedAt:time,attemptedAt:time,error:null,cloudRetryAt:old?.cloudRetryAt||null};
        await db.prepare('UPDATE boards SET weather=? WHERE id=?').bind(JSON.stringify(saved),board.id).run();return json({weather:sourceView(saved,now(),30*60000,2*3600000)});
      }
      if(request.method==='GET'&&path==='config')return json(config);
      if(request.method==='PATCH'&&path==='config'){const next={...config,...configPatch(await body(request))};await db.prepare('UPDATE boards SET config=? WHERE id=?').bind(JSON.stringify(next),board.id).run();return json(next);}
      if(request.method==='POST'&&path==='refresh'){await weatherFor(board,config,true);return json({ok:true});}
      if(request.method==='POST'&&path==='collector/setup'){await body(request);const key=token();await db.prepare('UPDATE boards SET collector_hash=? WHERE id=?').bind(await digest(key),board.id).run();return json({endpoint:url.origin+'/api/collector/quota',token:key});}
      if(request.method==='GET'&&path==='todos')return json({items:await rows(board)});
      if(request.method==='POST'&&path==='todos'){
        const value=todoInput(await body(request),config),time=now().toISOString();
        const result=await db.prepare('INSERT INTO todos(board_id,title,due_at,priority,completed,created_at,updated_at) VALUES (?,?,?,?,?,?,?) RETURNING *').bind(board.id,value.title,value.dueAt||null,value.priority||'normal',value.completed?1:0,time,time).first();return json(mapTodo(result),201);
      }
      const match=path.match(/^todos\/(\d+)$/);
      if(match&&['PATCH','DELETE'].includes(request.method)){
        const item=await db.prepare('SELECT * FROM todos WHERE id=? AND board_id=?').bind(Number(match[1]),board.id).first();if(!item)fail('待办不存在',404);
        if(request.method==='DELETE'){await db.prepare('DELETE FROM todos WHERE id=? AND board_id=?').bind(item.id,board.id).run();return json({ok:true});}
        const value={...mapTodo(item),...todoInput(await body(request),config,true)},updatedAt=now().toISOString();
        await db.prepare('UPDATE todos SET title=?,due_at=?,priority=?,completed=?,updated_at=? WHERE id=? AND board_id=?').bind(value.title,value.dueAt,value.priority,value.completed?1:0,updatedAt,item.id,board.id).run();return json({...value,updatedAt});
      }
      return json({error:'入口不存在'},404);
    }catch(error){return json({error:error.status?error.message:'请求暂时失败，请稍后重试'},error.status||500);}
  };
}
