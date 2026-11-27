const $ = id => document.getElementById(id);
let data = null, items = [], activeView = 'today', messageTimer, locationDirty = false;
let runtimeToken = '', connected = false, bootstrapping = false, pendingNewBoard = false;
let requestedTokenPresent = new URLSearchParams(location.hash.slice(1)).has('board');
const TOKEN_KEY = 'paper_cloud_token';
const WEATHER_RETRY_KEY = 'paper_cloud_weather_retry_at';
const WEATHER_COOLDOWN = 15 * 60 * 1000;
let browserWeatherPending = null, browserWeatherFailure = null;
let browserWeatherRetryAt = readWeatherRetryAt();
let demo = new URLSearchParams(location.search).get('demo') === '1';
const labels = {fresh:'已更新',stale:'旧值',expired:'已过期',unavailable:'待连接'};
function notice(message) { $('message').textContent=message;$('message').hidden=false;clearTimeout(messageTimer);messageTimer=setTimeout(()=>$('message').hidden=true,5000); }
async function api(path, options={}) {
  let response;
  try { response=await fetch(path,{...options,credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/json',...options.headers}}); }
  catch { throw new Error(navigator.onLine?'网络连接失败，请稍后重试':'当前离线，联网后可继续更新'); }
  let value;
  try { value=await response.json(); } catch { throw new Error('服务暂时无法返回数据，请稍后重试'); }
  if(!response.ok){const message=value.error||'请求失败';if(response.status===401)showRecovery('清单连接已失效。请重试连接，或使用保存的专属链接恢复。');const error=new Error(message);error.status=response.status;throw error;}
  return value;
}
function showRecovery(message) {connected=false;locationTracker?.setVisible(false);$('connection-recovery').hidden=false;$('recovery-error').textContent=message;$('app').hidden=true;$('connection').textContent='连接待恢复';}
function rememberedToken() {
  const hash=new URLSearchParams(location.hash.slice(1));
  if(hash.has('board'))return hash.get('board')||'';
  try {return localStorage.getItem(TOKEN_KEY)||'';} catch {return '';}
}
async function bootstrap(token=runtimeToken,forceNew=pendingNewBoard) {
  if(bootstrapping)return;
  bootstrapping=true;$('retry-connection').disabled=true;$('new-workspace').disabled=true;$('connection').textContent='正在连接云端清单…';
  try {
    if((requestedTokenPresent&&!token)||(token&&!/^[a-f0-9]{64}$/i.test(token)))throw new Error('保存的专属链接格式不正确。请用原链接重试；现有清单不会被替换。');
    const result=await api('/api/bootstrap',{method:'POST',body:JSON.stringify(forceNew?{newBoard:true}:token?{token}:{})});
    if(!/^[a-f0-9]{64}$/i.test(result.token||''))throw new Error('清单连接信息不完整，请稍后重试');
    runtimeToken=result.token;
    pendingNewBoard=false;
    requestedTokenPresent=true;
    try {localStorage.setItem(TOKEN_KEY,runtimeToken);} catch {notice('浏览器暂时无法记住清单，请在设置中保存专属链接');}
    if(new URLSearchParams(location.hash.slice(1)).has('board'))history.replaceState(null,'',location.pathname+location.search);
    connected=true;$('connection-recovery').hidden=true;await reload();
  } catch(e) {showRecovery(e.message);} finally {bootstrapping=false;$('retry-connection').disabled=false;$('new-workspace').disabled=false;}
}
function downloadJson(value,filename) {
  const url=URL.createObjectURL(new Blob([JSON.stringify(value,null,2)+'\n'],{type:'application/json'}));
  const link=element('a');link.href=url;link.download=filename;document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function readWeatherRetryAt() {
  try {const value=Number(localStorage.getItem(WEATHER_RETRY_KEY));return Number.isFinite(value)&&value>0?value:0;} catch {return 0;}
}
function postponeBrowserWeather(retryAfter=null) {
  let requestedDelay=0;
  if(retryAfter){const seconds=Number(retryAfter);requestedDelay=Number.isFinite(seconds)?Math.max(0,seconds*1000):Math.max(0,Date.parse(retryAfter)-Date.now());}
  browserWeatherRetryAt=Math.max(browserWeatherRetryAt,Date.now()+WEATHER_COOLDOWN,Number.isFinite(requestedDelay)?Date.now()+requestedDelay:0);
  try {localStorage.setItem(WEATHER_RETRY_KEY,String(browserWeatherRetryAt));} catch {}
}
function weatherLocationSignature(location) {return JSON.stringify([location.latitude,location.longitude,location.timeZone]);}
function sameWeatherContext(location,token) {return connected&&!demo&&runtimeToken===token&&data&&weatherLocationSignature(data.location)===weatherLocationSignature(location);}
function maybeBrowserWeather() {
  if(!connected||demo||!data||data.weather.status==='fresh')return;
  if(browserWeatherPending)return browserWeatherPending;
  // Failed requests back off across reloads; fresh cloud caches cover successful reads.
  browserWeatherRetryAt=Math.max(browserWeatherRetryAt,readWeatherRetryAt());
  if(Date.now()<browserWeatherRetryAt)return;
  const location={latitude:data.location.latitude,longitude:data.location.longitude,timeZone:data.location.timeZone},token=runtimeToken;
  const params=new URLSearchParams({latitude:String(location.latitude),longitude:String(location.longitude),timezone:location.timeZone,timeformat:'unixtime',forecast_days:'2',current:'temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m,wind_direction_10m',hourly:'temperature_2m,precipitation_probability',daily:'temperature_2m_max,temperature_2m_min,sunset'});
  browserWeatherPending=(async()=>{
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),15000);
    try {
      const response=await fetch(`https://api.open-meteo.com/v1/forecast?${params}`,{method:'GET',mode:'cors',credentials:'omit',referrerPolicy:'no-referrer',signal:controller.signal});
      if(!response.ok){postponeBrowserWeather(response.status===429?response.headers.get('Retry-After'):null);throw new Error(`天气服务返回 HTTP ${response.status}`);}
      const payload=await response.json();
      if(payload.error)throw new Error('天气服务暂时无法提供预报');
      if(!sameWeatherContext(location,token))return;
      const result=await api('/api/weather/cache',{method:'POST',body:JSON.stringify({location,payload})});
      if(!sameWeatherContext(location,token))return;
      if(result.weather?.status!=='fresh'||!result.weather.value)throw new Error('天气数据未被云端接受');
      browserWeatherFailure=null;data.weather=result.weather;renderWeather();
    } catch(e) {
      if(e.status===409||!sameWeatherContext(location,token))return;
      postponeBrowserWeather();
      if(sameWeatherContext(location,token)){
        const message=e.name==='AbortError'?'天气备用查询超时':e instanceof TypeError?'天气备用连接失败':e.message;
        browserWeatherFailure={signature:weatherLocationSignature(location),message};renderWeather();notice(message+'，稍后自动重试');
      }
    } finally {clearTimeout(timer);}
  })().finally(()=>{browserWeatherPending=null;});
  return browserWeatherPending;
}
const number = (value,suffix='') => typeof value==='number'&&Number.isFinite(value)?Math.round(value)+suffix:'—'+suffix;
function parts(iso) { return Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:data.location.timeZone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(iso)).map(p=>[p.type,p.value])); }
function key(iso) { const p=parts(iso);return `${p.year}-${p.month}-${p.day}`; }
function clock(iso) { const p=parts(iso);return `${p.hour}:${p.minute}`; }
function stamp(iso) { if(!iso)return '等待更新';const p=parts(iso);return `${Number(p.month)}/${Number(p.day)} ${p.hour}:${p.minute}`; }
function dueLabel(task) {
  if(!task.dueAt)return '无截止时间';
  const past=!task.completed && new Date(task.dueAt)<new Date(data.generatedAt);
  return `${past?'逾期 · ':''}${key(task.dueAt)===key(data.generatedAt)?'今天 ':stamp(task.dueAt).split(' ')[0]+' '}${clock(task.dueAt)}`;
}
function localInput(iso) { if(!iso)return '';const p=parts(iso);return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`; }
function element(tag,text,className) { const node=document.createElement(tag);if(text!=null)node.textContent=text;if(className)node.className=className;return node; }
function svgElement(tag,attributes,text) { const node=document.createElementNS('http://www.w3.org/2000/svg',tag);for(const [name,value]of Object.entries(attributes))node.setAttribute(name,value);if(text!=null)node.textContent=text;return node; }
function navigate(view) {activeView=view;document.querySelectorAll('[data-view]').forEach(e=>e.hidden=e.dataset.view!==view);document.querySelectorAll('[data-nav]').forEach(e=>e.setAttribute('aria-pressed',String(e.dataset.nav===view)));window.scrollTo({top:0,behavior:'auto'});}
document.querySelectorAll('[data-nav]').forEach(button=>button.onclick=()=>navigate(button.dataset.nav));

function renderMoon() {
  const a=data.astronomy,svg=$('moon');svg.replaceChildren();
  svg.append(svgElement('circle',{cx:50,cy:50,r:45,fill:'#000'}));
  const side=a.waxing?1:-1,k=1-2*a.illuminatedPct/100,edge=[],terminator=[];
  for(let i=0;i<=80;i++){const y=-45+90*i/80,half=Math.sqrt(Math.max(0,45*45-y*y));edge.push([50+side*half,50+y]);terminator.unshift([50+side*k*half,50+y]);}
  svg.append(svgElement('polygon',{points:[...edge,...terminator].map(p=>p.join(',')).join(' '),fill:'#fff'}),svgElement('circle',{cx:50,cy:50,r:45,fill:'none',stroke:'#000','stroke-width':2}));
  $('moon-name').textContent=a.phaseName;$('moon-light').textContent=`照亮 ${a.illuminatedPct}%`;
  $('moon-rise').textContent='月出 '+(a.moonrise?clock(a.moonrise):'今日无事件');$('moon-set').textContent='月落 '+(a.moonset?clock(a.moonset):'今日无事件');
  $('full-moon').textContent=`距满月 ${a.daysToFullMoon} 天`;
  $('solar-term').textContent=a.nextSolarTerm?`${a.nextSolarTerm.name} · ${stamp(a.nextSolarTerm.at).split(' ')[0]}`:'';
}
function renderChart() {
  const svg=$('weather-chart'),points=data.weather.value?.forecast||[];svg.replaceChildren();
  if(!points.length){svg.append(svgElement('text',{x:180,y:65,'text-anchor':'middle','font-size':16,fill:'#666'},'天气预报待更新'));return;}
  const amountMode=data.weather.value?.provider==='MET Norway'&&!points.some(p=>typeof p.rainPct==='number');
  const maxRain=Math.max(1,...points.map(p=>p.rainMm||0));
  const temperatures=points.map(p=>p.temperatureC).filter(v=>typeof v==='number'),min=Math.min(...temperatures),max=Math.max(...temperatures),range=Math.max(1,max-min);
  const x=i=>16+i*328/7,y=temp=>16+(max-temp)/range*38;let last=null;
  points.forEach((p,i)=>{
    const px=x(i);
    if(typeof p.temperatureC==='number'){
      const py=y(p.temperatureC);
      if(last)svg.append(svgElement('line',{x1:last.x,y1:last.y,x2:px,y2:py,stroke:'#000','stroke-width':2}));
      svg.append(svgElement('rect',{x:px-2,y:py-2,width:4,height:4,fill:'#fff',stroke:'#000','stroke-width':1.5}),svgElement('text',{x:px,y:py-7,'font-size':12,'font-weight':700,'text-anchor':'middle'},number(p.temperatureC,'°')));last={x:px,y:py};
    }else last=null;
    const rain=amountMode?p.rainMm:p.rainPct;
    if(typeof rain==='number'){const h=amountMode?Math.max(0,rain)/maxRain*42:Math.max(0,Math.min(100,rain))*.42;svg.append(svgElement('rect',{x:px-9,y:109-h,width:18,height:h,fill:i?'#999':'#000'}),svgElement('text',{x:px,y:104-h,'font-size':10,'text-anchor':'middle'},number(rain,amountMode?'mm':'%',amountMode?1:0)));}
    svg.append(svgElement('text',{x:px,y:127,'font-size':11,'text-anchor':'middle'},`${Number(parts(p.at).hour)}时`));
    if(i&&key(p.at)!==key(points[i-1].at))svg.append(svgElement('text',{x:px,y:142,'font-size':10,'text-anchor':'middle'},'次日'));
  });
  svg.append(svgElement('line',{x1:0,y1:109,x2:360,y2:109,stroke:'#000'}));
}
function renderCalendar() {
  const c=data.calendar,root=$('month-calendar');root.replaceChildren();root.append(element('div',`${c.year}年${c.month}月`,'month-title'));
  ['一','二','三','四','五','六','日'].forEach(value=>root.append(element('div',value,'weekday')));
  const days=new Set(items.filter(t=>!t.completed&&t.dueAt).map(t=>key(t.dueAt)));
  c.weeks.flat().forEach(day=>{const date=`${c.year}-${String(c.month).padStart(2,'0')}-${String(day).padStart(2,'0')}`;root.append(element('div',day||'',`day${day===c.day?' today':''}${day&&days.has(date)?' has-event':''}`));});
}
function renderWeather() {
  const w=data.weather.value,a=data.astronomy;
  const retrying=data.weather.status!=='fresh'&&browserWeatherFailure?.signature===weatherLocationSignature(data.location)&&browserWeatherRetryAt>Date.now();
  $('city').textContent=data.location.name;$('weather-status').textContent=`${labels[data.weather.status]}${data.weather.transport==='browser'?' · 手机更新':''} · ${data.weather.fetchedAt?clock(data.weather.fetchedAt):'—'}${retrying?' · '+Math.ceil((browserWeatherRetryAt-Date.now())/60000)+'分后重试':''}`;
  $('temperature').textContent=number(w?.temperatureC,'°');$('weather-name').textContent=w?.description||'待更新';$('high-low').textContent=`${w?.rangeLabel?w.rangeLabel+' ':''}${number(w?.maxTempC,'°')} / ${number(w?.minTempC,'°')}`;
  $('chart-key').textContent=`${w?.provider||'Open-Meteo'}${w?.forecastOnly?' · 预报':''} · 温度 °C · ${w?.provider==='MET Norway'?'降雨量 mm（各点未来 '+[...new Set((w.forecast||[]).map(p=>p.rainHours))].join('/')+' 时）':'降雨概率 %'} · 每两小时`;
  $('humidity').textContent=number(w?.humidityPct,'%');$('feels-like').textContent=number(w?.feelsLikeC,'°');$('wind').textContent=`${w?.windDirection||'—'} ${number(w?.windKph,' km/h')}`;$('sunset').textContent=w?.sunset||a.sunset?clock(w?.sunset||a.sunset):'今日无事件';
  const wet=(w?.forecast||[]).slice(0,4).filter(p=>p.rainPct>=50);
  $('weather-advice').textContent=data.weather.status!=='fresh'?(retrying?browserWeatherFailure.message+' · '+(w?'保留旧预报，请留意实际天气':'等待下一次更新'):w?'预报为旧值，请留意实际天气':'天气正在等待更新'):wet.length?`${Number(parts(wet[0].at).hour)}时有雨风险，最高${number(Math.max(...wet.map(p=>p.rainPct)),'%')} · 出门带伞`:(w?.forecast||[]).some(p=>typeof p.rainPct==='number')?'近期降雨风险较低，按计划出行':(w?.forecast||[]).some(p=>p.rainMm>0)?'预报时段有降雨 · 出门带伞':'降雨概率未提供，请查看降雨量走势';
  $('lunar').textContent=data.calendar.lunarDate;renderMoon();renderChart();renderCalendar();
  $('year-days').textContent=data.calendar.remainingDays;$('year-progress-label').textContent=`已过 ${data.calendar.yearProgressPct.toFixed(1)}%`;$('year-progress').setAttribute('aria-valuenow',data.calendar.yearProgressPct);$('year-progress').firstElementChild.style.width=data.calendar.yearProgressPct+'%';
}
function taskRow(task,compact=false) {
  const row=element('article',null,'task'+(task.completed?' completed':'')),line=element('div',null,'task-line');
  const checkbox=element('input');checkbox.type='checkbox';checkbox.checked=task.completed;checkbox.disabled=demo;checkbox.setAttribute('aria-label',`${task.completed?'重新打开':'完成'} ${task.title}`);
  checkbox.onchange=async()=>{checkbox.disabled=true;try{await api(`/api/todos/${task.id}`,{method:'PATCH',body:JSON.stringify({completed:checkbox.checked})});await reload();}catch(e){checkbox.checked=task.completed;notice(e.message);}finally{checkbox.disabled=demo;}};
  const body=element('div',null,'task-main');body.append(element('p',task.title,'task-title'),element('p',`${task.priority==='high'?'优先 · ':''}${dueLabel(task)}${task.completed?' · 已完成':''}`,'meta'));line.append(checkbox,body);row.append(line);
  if(!compact&&!demo){const tools=element('div',null,'task-tools'),edit=element('button','编辑','secondary'),remove=element('button','删除','secondary');edit.onclick=()=>openTodo(task);remove.onclick=async()=>{if(!confirm('删除这条待办？此操作无法撤销。'))return;try{await api(`/api/todos/${task.id}`,{method:'DELETE'});await reload();notice('已删除待办');}catch(e){notice(e.message);}};tools.append(edit,remove);row.append(tools);}
  return row;
}
function renderTasks() {
  const today=key(data.generatedAt),pending=items.filter(t=>!t.completed),score=t=>t.dueAt&&new Date(t.dueAt)<new Date(data.generatedAt)?0:t.priority==='high'?1:2;
  const current=pending.filter(t=>!t.dueAt||key(t.dueAt)<=today).sort((a,b)=>score(a)-score(b)||(a.dueAt?Date.parse(a.dueAt):Infinity)-(b.dueAt?Date.parse(b.dueAt):Infinity)||a.id-b.id);
  const future=pending.filter(t=>t.dueAt&&key(t.dueAt)>today).sort((a,b)=>a.dueAt.localeCompare(b.dueAt));
  const completed=items.filter(t=>t.completed).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt));
  $('task-count').textContent=`${current.length} 项今日待处理 · ${future.length} 项未来待办`;
  for(const [id,list]of [['todo-list',current],['future-agenda',future],['completed-todos',completed]]){const root=$(id);root.replaceChildren();list.forEach(t=>root.append(taskRow(t)));if(!list.length)root.append(element('p',id==='todo-list'?'今天暂无待办，点右上角添加。':'暂无事项','empty'));}
  $('future-events').hidden=!future.length;$('completed-events').hidden=!completed.length;$('add-todo').disabled=demo;
  const root=$('today-agenda');root.replaceChildren();current.slice(0,3).forEach(t=>root.append(taskRow(t,true)));if(!current.length)root.append(element('p','今天暂无待办','empty'));
  if(current.length){const more=element('button','查看全部事项','secondary small-button');more.onclick=()=>navigate('work');root.append(more);}
}
function renderQuota() {
  const claude=data.quotaProvider==='claude',name=claude?'Claude':'Codex';
  $('quota-status').textContent=claude&&data.quota.status==='stale'?`${name} · 截至 ${stamp(data.quota.fetchedAt)}`:`${name} · ${labels[data.quota.status]} · ${data.quota.fetchedAt?clock(data.quota.fetchedAt):'—'}`;
  const windows=data.quota.value?.windows||[],root=$('quota-windows'),now=new Date(data.generatedAt);root.replaceChildren();
  for(const [keyName,fallback]of [['primary','短周期窗口'],['secondary','周额度窗口']]){
    const q=windows.find(q=>q.key===keyName),waiting=q?.resetAt&&new Date(q.resetAt)<=now,section=element('section',null,'quota-window');
    section.append(element('h3',q?.label||fallback),element('div',q&&!waiting?number(q.remainingPct,'%'):'—','quota-value'));
    const progress=element('div',null,'progress'),fill=element('span');fill.style.width=q&&!waiting?q.remainingPct+'%':'0%';progress.append(fill);section.append(progress,element('p',waiting?'已到重置时间，等待更新':q?.resetAt?'重置 '+stamp(q.resetAt):'等待读取额度'));root.append(section);
  }
  $('quota-note').textContent=data.quota.status==='fresh'?'以上百分比表示剩余额度':data.quota.value?(claude?'这是定时快照，不是实时读数；百分比表示剩余额度':'额度为旧值，等待连接恢复'):`等待 ${name} 额度连接`;
}
function renderQuotaSources() {
  const sources=data.quotaSources||{};
  $('quota-sources').textContent=['codex','claude'].map(key=>{const s=sources[key];return `${key==='claude'?'Claude':'Codex'}：${!s||s.status==='unavailable'?'暂无数据':'更新于 '+stamp(s.fetchedAt)+(s.status==='expired'?'（已过期）':'')}`;}).join('；');
}
function render() {
  $('demo-note').hidden=!demo;$('header-date').textContent=`${data.calendar.month}月${data.calendar.day}日 · ${data.calendar.weekday}`;
  $('connection').textContent=demo?'固定示例数据':'云端已连接 · '+stamp(data.generatedAt);
  $('toggle-demo').textContent=demo?'返回实时数据':'查看排版示例';renderWeather();renderTasks();renderQuota();tick();
  $('settings-city').textContent=`${data.location.name} · ${data.location.timeZone}`;
  if(!locationDirty){$('location-name').value=data.location.name;$('latitude').value=data.location.latitude;$('longitude').value=data.location.longitude;$('time-zone').value=data.location.timeZone;}
  document.querySelectorAll('#location-form input,#location-form button').forEach(e=>e.disabled=demo);$('use-location').disabled=demo||!geoAvailable;$('refresh').disabled=demo;$('download-backup').disabled=demo;$('download-collector').disabled=demo;$('download-kindle').disabled=demo;$('revoke-kindle').disabled=demo;$('kindle-page').disabled=demo;$('kindle-page').value=data.selectedPage;$('quota-provider').disabled=demo;$('quota-provider').value=data.quotaProvider||'codex';renderQuotaSources();renderLocationStatus();
}
function tick() { if(data)$('clock').textContent=demo?data.calendar.time:clock(new Date()); }
let reloadSequence=0;
async function reload() {const sequence=++reloadSequence,owner=runtimeToken,example=demo;const result=await api('/api/mobile'+(example?'?demo=1':''));if(sequence!==reloadSequence||owner!==runtimeToken||example!==demo)return;data=result.snapshot;items=result.items;$('connection-recovery').hidden=true;$('app').hidden=false;connected=true;render();void reconcileLocationFollowing();void maybeBrowserWeather();}
function openTodo(task=null) {$('todo-form').reset();$('todo-id').value=task?.id||'';$('todo-heading').textContent=task?'编辑待办':'添加待办';if(task){$('todo-title').value=task.title;$('todo-due').value=localInput(task.dueAt);$('todo-priority').value=task.priority;}$('todo-dialog').showModal();$('todo-title').focus();}
$('add-todo').onclick=()=>openTodo();$('close-todo').onclick=()=>$('todo-dialog').close();
$('todo-form').onsubmit=async event=>{event.preventDefault();$('save-todo').disabled=true;try{const id=$('todo-id').value;await api(id?`/api/todos/${id}`:'/api/todos',{method:id?'PATCH':'POST',body:JSON.stringify({title:$('todo-title').value,dueLocal:$('todo-due').value,priority:$('todo-priority').value})});$('todo-dialog').close();await reload();notice(id?'已保存修改':'已添加待办');}catch(e){notice(e.message);}finally{$('save-todo').disabled=false;}};
$('toggle-demo').onclick=async()=>{const previous=demo;locationTracker?.setVisible(false);demo=!demo;try{await reload();}catch(e){demo=previous;notice(e.message);}};
$('refresh').onclick=async()=>{try{await api('/api/refresh',{method:'POST',body:'{}'});notice('正在刷新天气和额度');setTimeout(()=>reload().catch(e=>notice(e.message)),2000);}catch(e){notice(e.message);}};
$('retry-connection').onclick=()=>bootstrap();
$('new-workspace').onclick=()=>{if(!confirm('创建新清单并更换此浏览器的连接？原清单会保留，但需要原专属链接才能再次打开。'))return;try{localStorage.removeItem(TOKEN_KEY);}catch{}if(new URLSearchParams(location.hash.slice(1)).has('board'))history.replaceState(null,'',location.pathname+location.search);locationTracker?.stop();runtimeToken='';requestedTokenPresent=false;pendingNewBoard=true;data=null;items=[];bootstrap('',true);};
$('save-link').onclick=async()=>{if(!runtimeToken)return notice('请先恢复清单连接');const url=location.origin+'/mobile.html#board='+runtimeToken;try{await navigator.clipboard.writeText(url);notice('专属链接已复制，请粘贴到自己的备忘录');}catch{$('private-link').value=url;$('link-dialog').showModal();$('private-link').focus();$('private-link').select();}};
$('close-link').onclick=()=>{$('link-dialog').close();$('private-link').value='';};
$('download-backup').onclick=async()=>{$('download-backup').disabled=true;try{downloadJson(await api('/api/backup'),'paper-workspace-'+key(new Date())+'.json');notice('备份已生成，请保存到“文件”');}catch(e){notice(e.message);}finally{$('download-backup').disabled=demo;}};
$('download-collector').onclick=async()=>{$('download-collector').disabled=true;try{const config=await api('/api/collector/setup',{method:'POST',body:'{}'});if(typeof config.endpoint!=='string'||typeof config.token!=='string')throw new Error('采集配置不完整，请稍后重试');downloadJson({endpoint:config.endpoint,token:config.token},'collector-config.json');notice('采集配置已生成，请妥善保存');}catch(e){notice(e.message);}finally{$('download-collector').disabled=demo;}};
$('download-kindle').onclick=async()=>{$('download-kindle').disabled=true;try{const value=await api('/api/kindle/setup',{method:'POST',body:'{}'});const url=URL.createObjectURL(new Blob([value.config],{type:'text/plain'}));const a=element('a');a.href=url;a.download=value.filename;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);notice('Kindle 配置已生成，旧配置已失效');}catch(e){notice(e.message);}finally{$('download-kindle').disabled=demo;}};
$('revoke-kindle').onclick=async()=>{if(!confirm('停用 Kindle 连接？屏幕会保留旧画面，重新生成配置后才能更新。'))return;try{await api('/api/kindle/setup',{method:'DELETE'});notice('Kindle 连接已停用');}catch(e){notice(e.message);}};
$('kindle-page').onchange=async()=>{try{await api('/api/config',{method:'PATCH',body:JSON.stringify({selectedPage:$('kindle-page').value})});await reload();notice('Kindle 下次更新时切换页面');}catch(e){notice(e.message);}};
$('quota-provider').onchange=async()=>{try{await api('/api/config',{method:'PATCH',body:JSON.stringify({quotaProvider:$('quota-provider').value})});await reload();notice('额度来源已切换，Kindle 下次更新时生效');}catch(e){notice(e.message);}};
// The preference belongs to this browser AND board, never another shared link.
let locationTracker=null,followBoard='',followKey='',followEnabled=false,followState='stopped',followLoading=null;
let locationWrites=Promise.resolve();
const geoAvailable=window.isSecureContext&&!!navigator.geolocation;
function renderLocationStatus(){
  if(!data)return;
  $('use-location').textContent=followEnabled?'停止位置跟随':'开启位置跟随';
  $('use-location').setAttribute('aria-pressed',String(followEnabled));
  const states={locating:'正在获取位置',saving:'正在更新地点',following:'前台跟随中',paused:'已暂停 · 保留最后位置',waiting:'定位暂不可用 · 保留最后位置',imprecise:'定位范围过大 · 保留最后位置',offline:'地点上传失败 · 联网后重试',denied:'未获定位权限 · 保留原地点',unavailable:'当前浏览器无法定位',stopped:'位置跟随未开启'};
  $('location-status').textContent=(followEnabled?states[followState]||states.locating:followState==='denied'?states.denied:data.location.locationMode==='fixed'?'使用固定地区':states.stopped)+(data.location.locationUpdatedAt?' · 最后定位 '+stamp(data.location.locationUpdatedAt):'');
}
function rememberFollowing(value){followEnabled=value;try{if(followKey)localStorage.setItem(followKey,value?'1':'0');}catch{}renderLocationStatus();}
async function positionName(fix){
  // Only live, consented device positions reach the client-only geocoder.
  const fallback=`定位 ${fix.latitude.toFixed(3)}, ${fix.longitude.toFixed(3)}`;
  if(Date.now()-fix.timestamp>45000)return fallback;
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),6000);
  try{
    const query=new URLSearchParams({latitude:String(Math.round(fix.latitude*1000)/1000),longitude:String(Math.round(fix.longitude*1000)/1000),localityLanguage:'zh'});
    const response=await fetch('https://api.bigdatacloud.net/data/reverse-geocode-client?'+query,{credentials:'omit',referrerPolicy:'no-referrer',signal:controller.signal});
    if(!response.ok)return fallback;
    const place=await response.json(),clean=value=>typeof value==='string'?value.replace(/[\u0000-\u001f\u007f]/g,'').trim():'';
    const city=clean(place.city),local=clean(place.localityName||place.locality),region=clean(place.principalSubdivision);
    return (local?(city&&!local.includes(city)?city+' '+local:local):city||region||fallback).slice(0,60);
  }catch{return fallback;}finally{clearTimeout(timer);}
}
function queueLocation(write){const pending=locationWrites.catch(()=>{}).then(write);locationWrites=pending;return pending;}
async function reconcileLocationFollowing(){
  if(!geoAvailable||!connected||demo){locationTracker?.setVisible(false);return;}
  if(followBoard!==runtimeToken){
    if(followLoading)return;
    const owner=runtimeToken;locationTracker?.stop();
    followLoading=(async()=>{
      const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(owner));
      const key='paper_cloud_follow_'+Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
      if(owner!==runtimeToken||!connected||demo)return;
      followBoard=owner;followKey=key;followEnabled=false;try{followEnabled=localStorage.getItem(key)==='1';}catch{}
      locationTracker=new PaperLocationTracker.Tracker({geolocation:navigator.geolocation,onState:state=>{followState=state;if(state==='denied')rememberFollowing(false);renderLocationStatus();},onPosition:(fix,current)=>queueLocation(async()=>{
        const valid=()=>current()&&connected&&!demo&&owner===runtimeToken;
        if(!valid())return false;
        const name=await positionName(fix);if(!valid())return false;
        const value={name,latitude:Math.round(fix.latitude*1000)/1000,longitude:Math.round(fix.longitude*1000)/1000,timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone||data.location.timeZone,locationMode:'device',locationUpdatedAt:new Date(fix.timestamp).toISOString(),locationConfirmed:true};
        await api('/api/config',{method:'PATCH',body:JSON.stringify(value)});
        if(valid()){locationDirty=false;await reload();}
        return true;
      })});
    })().finally(()=>{followLoading=null;});
    try{await followLoading;}catch{followState='unavailable';renderLocationStatus();return;}
  }
  if(followBoard!==runtimeToken)return;
  locationTracker?.setVisible(!document.hidden);
  if(followEnabled)locationTracker?.start();else locationTracker?.stop();
  renderLocationStatus();
}
async function saveLocation(value){
  locationTracker?.stop();rememberFollowing(false);
  await queueLocation(()=>api('/api/config',{method:'PATCH',body:JSON.stringify({...value,locationConfirmed:true})}));
  locationDirty=false;await reload();notice('固定地区已保存，天气正在更新');setTimeout(()=>reload().catch(e=>notice(e.message)),2000);
}
$('location-form').oninput=()=>locationDirty=true;
$('location-form').onsubmit=async event=>{event.preventDefault();const value={name:$('location-name').value,latitude:Number($('latitude').value),longitude:Number($('longitude').value),timeZone:$('time-zone').value,locationMode:'fixed',locationUpdatedAt:null};try{await saveLocation(value);}catch(e){notice(e.message);}};
$('geo-note').textContent=geoAvailable?'开启后会请求位置权限。仅在网页打开且位于前台时自动跟随；锁屏或切到后台后保留最后位置。坐标保留约百米精度，用于天气及 BigDataCloud 地名查询，后者使用匿名坐标与网络信号改进定位数据。':'定位需要支持定位的 HTTPS 浏览器；你仍可手动保存固定地区。';
$('use-location').onclick=async()=>{
  await reconcileLocationFollowing();if(!locationTracker)return notice('当前无法开启定位，请刷新页面重试');
  rememberFollowing(!followEnabled);if(followEnabled){locationTracker.start();notice('位置跟随已开启；请允许浏览器定位');}else locationTracker.stop();
};
runtimeToken=rememberedToken();
if(new URLSearchParams(location.hash.slice(1)).has('board')&&!runtimeToken)showRecovery('专属链接缺少清单信息。请使用之前保存的完整链接。');else bootstrap();
setInterval(()=>{if(connected&&!document.hidden)reload().catch(e=>{if(connected)$('connection').textContent='连接中断 · 保留上次画面 · '+e.message;});},30000);
setInterval(tick,1000);
document.addEventListener('visibilitychange',()=>{locationTracker?.setVisible(!document.hidden&&connected&&!demo);if(!document.hidden&&connected)reload().catch(e=>{if(connected)$('connection').textContent='连接中断 · '+e.message;});});
window.addEventListener('online',()=>{void reconcileLocationFollowing();if(connected)reload().catch(e=>notice(e.message));});
if('serviceWorker'in navigator&&window.isSecureContext)navigator.serviceWorker.register('/sw.js').catch(()=>{});
