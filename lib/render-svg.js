import { clockText, dateKey, dateParts, resetLabel } from './time.js';

export const WIDTH = 1072, HEIGHT = 1448;
const FONT = 'Noto Serif CJK SC';

// Type scale. Six steps only; 26px is the floor (about 6pt on a 300ppi 6" panel).
const T = { s: 26, m: 30, l: 36, xl: 52, xxl: 100, clock: 190 };
// Ink palette: black, graphite (secondary text), ash (rules, bars, finished items), paper.
const INK = '#000', GRAPHITE = '#333', ASH = '#8C8C8C', PAPER = '#fff';

export const escapeXml = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&apos;' })[c]);
const text = (value,x,y,size=T.m,weight=400,fill=INK,anchor='start') => `<text x="${x}" y="${y}" font-size="${size}" font-weight="${weight}" fill="${fill}" text-anchor="${anchor}">${escapeXml(value)}</text>`;
// One <text> with several sizes on a shared baseline, so a number and its unit never drift apart.
const runs = (x,y,parts,anchor='start') => `<text x="${x}" y="${y}" font-size="${T.m}" text-anchor="${anchor}">${parts.map(p => `<tspan${p.dx ? ` dx="${p.dx}"` : ''} font-size="${p.size ?? T.m}" font-weight="${p.weight ?? 400}" fill="${p.fill ?? INK}">${escapeXml(p.t)}</tspan>`).join('')}</text>`;
const line = (x1,y1,x2,y2,width=2,color=INK) => `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${color}" stroke-width="${width}"/>`;
const rect = (x,y,w,h,fill=PAPER,stroke='none',sw=0) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>`;
const num = (value,suffix='',digits=0) => typeof value === 'number' && Number.isFinite(value) ? `${value.toFixed(digits)}${suffix}` : `—${suffix}`;

// Width estimate in em: CJK, full-width forms and the ellipsis are 1em; wide Latin glyphs (m w % ...) are 0.9em.
const glyphEm = ch => ch.charCodeAt(0) > 0x2e7f || ch === '…' ? 1 : ch === ' ' ? 0.3 : /[mwMW%]/.test(ch) ? 0.9 : /[0-9]/.test(ch) ? 0.58 : /[A-Z]/.test(ch) ? 0.68 : /[a-z]/.test(ch) ? 0.55 : 0.4;
const approxWidth = (value,size) => [...String(value)].reduce((w,ch) => w + size * glyphEm(ch), 0);
function clip(value,maxWidth,size) {
  const chars = [...String(value)];
  if (approxWidth(chars.join(''),size) <= maxWidth) return chars.join('');
  while (chars.length && approxWidth(chars.join('') + '…',size) > maxWidth) chars.pop();
  return chars.join('') + '…';
}
function section(title,y,endX=1008,weight=400) { return text(title,64,y,T.l,weight) + line(64 + approxWidth(title,T.l) + 24,y-10,endX,y-10); }
function banner(value,y) { return rect(64,y,944,66,INK) + text(clip(value,904,T.m),84,y+45,T.m,400,PAPER); }
function truncate(value,max) { const chars = [...value]; return chars.length > max ? chars.slice(0,max-1).join('')+'…' : value; }
function dateTime(iso,zone) { if (!iso) return '今日无事件'; const p=dateParts(new Date(iso),zone); return `${p.month}月${p.day}日 ${clockText(new Date(iso),zone)}`; }
function stamp(source,zone) { if (!source.fetchedAt) return '等待更新'; return `${source.status === 'fresh' ? '' : source.status === 'expired' ? '已过期 ' : '旧值 '}${clockText(new Date(source.fetchedAt),zone)}`; }
// "As of" time in the board's time zone; a reading from an earlier day carries its date.
function asOf(iso,zone,now) { const d=new Date(iso); return dateKey(d,zone)===dateKey(now,zone)?clockText(d,zone):dateTime(iso,zone); }
function header(data,page) {
  const c=data.calendar;
  const right=page==='weather'?`${c.weekday} · ${truncate(data.location.name,15)}${data.location.locationConfirmed?'':'（待确认）'}`:`${c.weekday} · 工作`;
  const located=page==='weather'&&data.location.locationMode==='device'&&data.location.locationUpdatedAt?text('手机位置 '+dateTime(data.location.locationUpdatedAt,data.location.timeZone),64,148,T.s,400,GRAPHITE):'';
  return located+text(`${c.year}年${c.month}月${c.day}日`,64,73,T.l,700)+text(right,1008,73,T.m,400,INK,'end')+line(64,98,1008,98,6)+line(64,110,1008,110,2);
}
export function moonPolygon(illuminationPct,waxing,cx=770,cy=224,r=65) {
  const fraction=Math.max(0,Math.min(1,illuminationPct/100)); const k=1-2*fraction; const side=waxing?1:-1;
  const edge=[],terminator=[];
  for(let i=0;i<=80;i++){const y=-r+2*r*i/80;const half=Math.sqrt(Math.max(0,r*r-y*y));edge.push([cx+side*half,cy+y]);terminator.unshift([cx+side*k*half,cy+y]);}
  return [...edge,...terminator].map(p=>p.map(v=>v.toFixed(2)).join(',')).join(' ');
}
function moon(a) {
  return `<circle cx="770" cy="224" r="65" fill="${INK}"/><polygon points="${moonPolygon(a.illuminatedPct,a.waxing)}" fill="${PAPER}"/><circle cx="770" cy="224" r="65" fill="none" stroke="${INK}" stroke-width="3"/>`+text(a.phaseName,770,326,T.m,400,INK,'middle')+text(`照亮 ${a.illuminatedPct}%`,770,360,T.s,400,INK,'middle');
}
function weatherIcon(code,x=72,y=436) {
  if(code===0) {
    let rays=''; for(let i=0;i<8;i++){const a=i*Math.PI/4;rays+=line(x+40+Math.cos(a)*34,y+40+Math.sin(a)*34,x+40+Math.cos(a)*48,y+40+Math.sin(a)*48,4);}
    return `<circle cx="${x+40}" cy="${y+40}" r="23" fill="none" stroke="${INK}" stroke-width="4"/>`+rays;
  }
  return `<path d="M ${x+8} ${y+64} C ${x-6} ${y+46},${x+6} ${y+30},${x+22} ${y+30} C ${x+25} ${y+4},${x+63} ${y+3},${x+70} ${y+28} C ${x+97} ${y+30},${x+102} ${y+61},${x+80} ${y+67} L ${x+15} ${y+67} Z" fill="none" stroke="${INK}" stroke-width="5"/>`;
}
// Two lanes so larger labels never collide: temperature line in y+36..y+76, rain bars rise from the axis at y+180 (64px at most).
export function graph(data,y=544) {
  const forecast=data.weather.value?.forecast || [];
  const axis=y+180;
  if(!forecast.length) return line(64,axis,1008,axis)+text('天气预报待更新',536,y+100,T.l,400,GRAPHITE,'middle');
  const values=forecast.map(p=>p.temperatureC).filter(v=>typeof v==='number');
  const min=values.length?Math.min(...values):0,max=values.length?Math.max(...values):1;
  const scale=Math.max(1,max-min), pos=i=>90+i*(892/7), tempY=v=>y+36+(max-v)/scale*40;
  const amountMode=data.weather.value?.provider==='MET Norway'&&!forecast.some(p=>typeof p.rainPct==='number');
  const maxRain=Math.max(1,...forecast.map(p=>p.rainMm||0));
  let out=''; let previous=null;
  forecast.forEach((p,i)=>{
    const x=pos(i);
    if(typeof p.temperatureC==='number'){
      const py=tempY(p.temperatureC);
      if(previous) out+=line(previous.x,previous.y,x,py,4);
      out+=rect(x-5,py-5,10,10,PAPER,INK,3)+text(num(p.temperatureC,'°'),x,py-16,T.s,700,INK,'middle');previous={x,y:py};
    }else previous=null;
    const rain=amountMode?p.rainMm:p.rainPct;
    if(typeof rain==='number') { const h=amountMode?Math.max(0,rain)/maxRain*64:Math.max(0,Math.min(100,rain))*0.64; out+=rect(x-20,axis-h,40,h,i===0?INK:ASH)+text(num(rain,amountMode?'mm':'%',amountMode?1:0),x,axis-h-8,T.s,400,INK,'middle'); }
    const d=new Date(p.at);out+=text(`${dateParts(d,data.location.timeZone).hour}时`,x,y+212,T.s,400,INK,'middle');
    if(i>0 && dateKey(d,data.location.timeZone)!==dateKey(new Date(forecast[i-1].at),data.location.timeZone)) out+=text('次日',x,y+240,T.s,400,INK,'middle');
  });
  return out+line(64,axis,1008,axis);
}
function weatherAdvice(data) {
  if(data.weather.status!=='fresh') return data.weather.value?'预报为旧值，请留意实际天气':'天气正在等待更新';
  const points=(data.weather.value?.forecast||[]).slice(0,4).filter(p=>typeof p.rainPct==='number');
  const wet=points.filter(p=>p.rainPct>=50); if(wet.length) return `${dateParts(new Date(wet[0].at),data.location.timeZone).hour}时有雨风险，最高${Math.round(Math.max(...wet.map(p=>p.rainPct)))}% · 出门带伞`;
  if(!points.length)return (data.weather.value?.forecast||[]).some(p=>p.rainMm>0)?'预报时段有降雨 · 出门带伞':'降雨概率未提供 · 柱为未来 '+[...new Set((data.weather.value?.forecast||[]).map(p=>p.rainHours))].join('/')+' 时雨量 mm';
  return '近期降雨风险较低，按计划出行';
}
function calendar(data,x=705,y=998,w=303,h=210) {
  const c=data.calendar,rows=c.weeks.length; const col=w/7,row=(h-44)/rows;
  let out=text(`${c.year}年${c.month}月`,x+w/2,y,T.m,700,INK,'middle');
  ['一','二','三','四','五','六','日'].forEach((v,i)=>{out+=text(v,x+(i+.5)*col,y+35,T.s,400,INK,'middle');});
  c.weeks.forEach((week,r)=>week.forEach((day,i)=>{if(!day)return;const cx=x+(i+.5)*col,cy=y+59+r*row;if(day===c.day)out+=`<circle cx="${cx}" cy="${cy-9}" r="16" fill="${INK}"/>`;out+=text(day,cx,cy,T.s,day===c.day?700:400,day===c.day?PAPER:INK,'middle');}));
  return out;
}
// A long direction is shortened; the speed is never cut.
function windText(w) { const speed=` ${num(w?.windKph,' km/h')}`; return clip(w?.windDirection||'—',228-approxWidth('风'+speed,T.m),T.m)+'风'+speed; }
function weatherPage(data) {
  const c=data.calendar,a=data.astronomy,w=data.weather.value,zone=data.location.timeZone;
  let out=header(data,'weather')+text(c.time,64,318,T.clock,700)+moon(a);
  [...c.lunarDate].slice(0,5).forEach((v,i)=>{out+=text(v,942,166+i*52,T.xl,700,INK,'middle');});
  [...`${c.lunarYear}年`].slice(0,4).forEach((v,i)=>{out+=text(v,994,154+i*30,T.s,400,INK,'middle');});
  const range=`${w?.rangeLabel?w.rangeLabel+' ':''}${num(w?.maxTempC,'°')} / ${num(w?.minTempC,'°')}`;
  // The description column starts after the temperature (wider for e.g. "-12°") and stops before the details column at x=620.
  const temp=num(w?.temperatureC,'°'),descX=Math.max(392,Math.round(196+approxWidth(temp,T.xxl)+20)),descW=620-descX-16;
  out+=section('天气',402)+weatherIcon(w?.weatherCode)+text(temp,196,512,T.xxl,700)+text(clip(w?.description||'待更新',descW,T.xl),descX,468,T.xl)+text(clip(range,descW+16,T.m),descX,512,T.m);
  const sunset=w?.sunset||a.sunset;
  out+=text(`湿度 ${num(w?.humidityPct,'%')}`,620,466,T.m)+text(windText(w),780,466,T.m)+text(`体感 ${num(w?.feelsLikeC,'°')}`,620,512,T.m)+text(`日落 ${sunset?clockText(new Date(sunset),zone):'无事件'}`,780,512,T.m);
  out+=graph(data)+banner(weatherAdvice(data),812)+section('今日',946);
  out+=text(c.lunarDate,64,1014,T.xl,700)+text(`月出 ${a.moonrise?clockText(new Date(a.moonrise),zone):'今日无事件'}`,64,1068,T.m)+text(`月落 ${a.moonset?clockText(new Date(a.moonset),zone):'今日无事件'}`,64,1112,T.m);
  const term=a.nextSolarTerm;out+=text(term?`${term.name} ${dateParts(new Date(term.at),zone).month}月${dateParts(new Date(term.at),zone).day}日`:'节气待更新',64,1160,T.m);
  out+=line(363,972,363,1190)+text('距满月',394,1012,T.m)+runs(394,1118,[{t:String(a.daysToFullMoon??'—'),size:T.xxl,weight:700},{t:'天',size:T.m,dx:10}])+text(dateTime(a.nextFullMoon,zone),394,1168,T.s)+line(670,972,670,1190)+calendar(data);
  out+=section('今年',1260)+runs(64,1338,[{t:'还剩'},{t:String(c.remainingDays),size:T.xl,weight:700,dx:10},{t:'天',dx:8},{t:`${c.remainingHours}时${c.remainingMinutes}分`,size:T.s,fill:GRAPHITE,dx:18}])+text(`已过 ${c.yearProgressPct.toFixed(1)}%`,1008,1302,T.s,400,INK,'end');
  for(let i=0;i<12;i++){const x=481+i*43.2;out+=rect(x,1312,39,26,PAPER,INK,2);const fill=Math.max(0,Math.min(1,c.yearProgressPct/100*12-i));if(fill)out+=rect(x,1312,Number((39*fill).toFixed(2)),26,INK);out+=text(i+1,x+19.5,1372,T.s,400,INK,'middle');}
  return out+footer(data,'weather');
}
function titleLines(value,width=22) { let weighted=0,line='',out=[]; for(const ch of [...value]){const weight=/[MW@]/.test(ch)?1:/[\u0000-\u007f]/.test(ch)?0.72:1;if(weighted+weight>width){out.push(line);line='';weighted=0;}line+=ch;weighted+=weight;}if(line)out.push(line);return out.slice(0,2).map((s,i)=>i===1&&out.length>2?[...s].slice(0,-1).join('')+'…':s); }

// Work page: the list flows from y=312 and the quota block stays pinned to the bottom,
// so the page does not jump between refreshes. Spare room is ruled like a notebook.
const LIST_TOP = 312, LIST_BOTTOM = 930, ROW = 104, LINE_STEP = 44;
function workPage(data) {
  const now=new Date(data.generatedAt),zone=data.location.timeZone,t=data.todos;
  const items=t.items||[],rows=[]; let used=0;
  for(const item of items.slice(0,5)){
    const high=item.priority==='high'&&!item.completed,lines=titleLines(item.title,high?20:22),height=ROW+(lines.length-1)*LINE_STEP;
    if(used+height>LIST_BOTTOM-LIST_TOP)break;
    const due=item.completed?'已完成':item.dueAt?resetLabel(item.dueAt,new Date(now.getTime()-1),zone).replace('已到重置时间，等待更新',`逾期 · ${dateTime(item.dueAt,zone)}`):'无截止时间';
    rows.push({item,high,lines,due,top:LIST_TOP+used,height});used+=height;
  }
  const hidden=(t.hiddenCount||0)+(Math.min(5,items.length)-rows.length);
  let out=header(data,'work')+text('今日待办',64,227,T.xxl,700)+text(data.calendar.time,1008,227,T.xl,700,INK,'end')+text(`${t.pendingCount} 项待处理 · ${t.completedCount} 项已完成${hidden?` · 另有 ${hidden} 项`:''}`,64,284,T.m)+line(64,LIST_TOP,1008,LIST_TOP);
  let cursor=LIST_TOP;
  if(!items.length){
    out+=text('今天还没有待办',64,LIST_TOP+72,T.xl,700)+text('在手机的「事项」页点「＋ 待办」，这里会自动更新',64,LIST_TOP+124,T.m,400,GRAPHITE);
    cursor=LIST_TOP+156;out+=line(64,cursor,1008,cursor,1,ASH);
  }
  for(const {item,high,lines,due,top,height} of rows){
    const overdue=due.startsWith('逾期'),fill=item.completed?ASH:INK;
    out+=rect(72,top+14,40,40,item.completed?INK:PAPER,INK,3);
    if(item.completed)out+=`<path d="M 80 ${top+36} l 9 10 l 20 -23" fill="none" stroke="${PAPER}" stroke-width="5"/>`;
    lines.forEach((value,j)=>{out+=text(value,172,top+48+j*LINE_STEP,T.l,700,fill);});
    out+=text(due,172,top+48+(lines.length-1)*LINE_STEP+38,T.s,overdue?700:400,item.completed?ASH:overdue?INK:GRAPHITE);
    if(high)out+=rect(940,top+14,68,38,INK)+text('优先',974,top+41,T.s,400,PAPER,'middle');
    cursor=top+height;out+=line(64,cursor,1008,cursor,1.5,ASH);
  }
  for(cursor+=ROW;cursor<=LIST_BOTTOM;cursor+=ROW)out+=line(64,cursor,1008,cursor,1,ASH);
  const label='剩余比例',source=data.quotaProvider==='claude'?'Claude':'Codex',heading=`AI 额度 · ${source}`;
  out+=text(heading,64,994,T.l,700)+line(64+approxWidth(heading,T.l)+24,984,1008-approxWidth(label,T.s)-24,984)+text(label,1008,994,T.s,400,GRAPHITE,'end');
  const windows=data.quota.value?.windows||[];
  for(const [i,key] of ['primary','secondary'].entries()){
    const q=windows.find(v=>v.key===key),x=i?560:64;
    const pending=q?.resetAt&&new Date(q.resetAt)<=now;
    out+=text(q?.label||(i?'周额度窗口':'短周期窗口'),x,1055,T.m)+text(q&&!pending?`${Math.round(q.remainingPct)}%`:'—',x,1165,T.xxl,700);
    out+=rect(x,1190,448,24,PAPER,INK,2);if(q&&!pending)out+=rect(x,1190,448*q.remainingPct/100,24,INK);
    out+=text(q?`重置：${resetLabel(q.resetAt,now,zone)}`:'等待读取额度',x,1260,T.s,400,GRAPHITE);
  }
  out+=line(536,1032,536,1272);
  const active=windows.filter(q=>!q.resetAt||new Date(q.resetAt)>now);
  let notice=`正在等待 ${source} 额度`;
  if(data.quota.value){
    const lowest=Math.min(...active.map(q=>q.remainingPct));
    if(source==='Claude'&&data.quota.status==='stale'){const at=asOf(data.quota.fetchedAt,zone,now);notice=!active.length?'已到重置时间，等待更新':lowest<20?`剩余额度较低 · 读数截至 ${at}`:`读数截至 ${at}，仅供参考`;}
    else notice=data.quota.status!=='fresh'?'额度为旧值，等待连接恢复':!active.length?'已到重置时间，等待更新':lowest<20?'剩余额度较低，留意重置时间':'额度正常，可继续工作';
  }
  out+=banner(notice,1302);
  return out+footer(data,'work');
}
function footer(data,page) {
  const source=page==='weather'?data.weather:data.quota;
  const snapshotOnly=page==='work'&&data.quotaProvider==='claude'&&source.status==='stale';
  const updated=snapshotOnly?`额度读数截至 ${asOf(source.fetchedAt,data.location.timeZone,new Date(data.generatedAt))}`:`${page==='weather'?'天气':'额度'}更新 ${stamp(source,data.location.timeZone)}`;
  const note=`${data.mode==='demo'?'示例界面 · ':''}${updated}${page==='weather'?' · '+(data.weather.value?.provider||'Open-Meteo')+(data.weather.value?.forecastOnly?' 预报':''):''}`;
  const battery=data.device.connected&&typeof data.device.batteryPct==='number'?`电量 ${Math.round(data.device.batteryPct)}%`:'设备待接入';
  const right=`${battery} · ${page==='weather'?'1':'2'}/2`;
  return line(64,1391,1008,1391)+text(clip(note,944-approxWidth(right,T.s)-24,T.s),64,1428,T.s,400,GRAPHITE)+text(right,1008,1428,T.s,400,GRAPHITE,'end');
}
export function renderSvg(page,data) {
  if(!['weather','work'].includes(page))throw new Error('页面无效');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}" role="img" aria-label="${page==='weather'?'天气日历与月亮':'待办与 AI 额度'}"><rect width="${WIDTH}" height="${HEIGHT}" fill="${PAPER}"/><g font-family="${FONT}">${page==='weather'?weatherPage(data):workPage(data)}</g></svg>`;
}
