import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {webcrypto} from 'node:crypto';
const flush=()=>new Promise(r=>setImmediate(r));
async function until(check){for(let i=0;i<100&&!check();i++)await flush();assert.ok(check(),'app did not settle');}
async function fixture(){
 const elements=new Map(),events={},stored=new Map(),writes=[],watchers=[],cleared=[],timers=[];
 let token='a'.repeat(64),placeResolve,lookupHeld=false;
 const loc={name:'东京（示例）',latitude:35.68,longitude:139.69,timeZone:'Asia/Tokyo',locationMode:'fixed',locationUpdatedAt:null};
 function element(){return {textContent:'',hidden:false,disabled:false,value:'',dataset:{},style:{},firstElementChild:{style:{}},append(){},replaceChildren(){},setAttribute(){},focus(){},select(){},reset(){},showModal(){},close(){},remove(){},click(){}};}
 const get=id=>{if(!elements.has(id))elements.set(id,element());return elements.get(id);};
 const document={hidden:false,body:element(),getElementById:get,createElement:element,createElementNS:element,querySelectorAll:()=>[],addEventListener:(name,fn)=>events[name]=fn};
 const snapshot=()=>({generatedAt:new Date().toISOString(),location:{...loc},calendar:{month:10,day:16,weekday:'星期五',year:2026,weeks:[],remainingDays:76,yearProgressPct:79,lunarDate:'九月初七'},astronomy:{phaseName:'峨眉月',waxing:true,illuminatedPct:20,daysToFullMoon:10},weather:{status:'fresh',value:{description:'测试天气',forecast:[]},fetchedAt:new Date().toISOString()},quota:{status:'unavailable',value:null},selectedPage:'weather'});
 const response=value=>({ok:true,status:200,json:async()=>value});
 const fetch=async(path,options={})=>{
  if(path.startsWith('https://api.bigdatacloud.net/')){if(lookupHeld)return new Promise(r=>placeResolve=()=>r(response({city:'横滨市',locality:'港北区'})));return response({city:'横滨市',locality:'港北区'});}
  if(path==='/api/bootstrap')return response({token});
  if(path.startsWith('/api/mobile'))return response({snapshot:snapshot(),items:[]});
  if(path==='/api/config'&&options.method==='PATCH'){const value=JSON.parse(options.body);writes.push(value);Object.assign(loc,value);return response(value);}
  throw Error('Unexpected test request '+path);
 };
 const geolocation={watchPosition(success,error){watchers.push({success,error});return watchers.length;},clearWatch:id=>cleared.push(id),getCurrentPosition(){}};
 const context={document,fetch,navigator:{geolocation,onLine:true},crypto:webcrypto,TextEncoder,AbortController,URL,URLSearchParams,Intl,Date,console,location:{hash:'',search:'',pathname:'/mobile',origin:'https://paper.test'},history:{replaceState(){}},localStorage:{getItem:k=>stored.get(k)||null,setItem:(k,v)=>stored.set(k,v),removeItem:k=>stored.delete(k)},setInterval(){},setTimeout:(fn,ms)=>{timers.push({fn,ms});return timers.length;},clearTimeout(){},confirm:()=>true};
 context.window=context;context.window.isSecureContext=true;context.window.addEventListener=()=>{};context.window.scrollTo=()=>{};
 vm.createContext(context);vm.runInContext(readFileSync('public/location-tracker.js','utf8'),context);vm.runInContext(readFileSync('public/mobile.js','utf8'),context);
 await until(()=>get('connection').textContent.startsWith('云端已连接'));await until(()=>vm.runInContext("followBoard===runtimeToken",context));
 return{context,get,events,stored,writes,watchers,cleared,document,loc,setToken:v=>token=v,holdLookup(){lookupHeld=true;},releaseLookup(){placeResolve();},async emit(lat=35.5,lon=139.6){watchers.at(-1).success({coords:{latitude:lat,longitude:lon,accuracy:20},timestamp:Date.now()});await flush();},async enable(){await get('use-location').onclick();await flush();}};
}
test('mobile opt-in resolves the live place, saves rounded coordinates, and displays its last update',async()=>{
 const f=await fixture();assert.equal(f.watchers.length,0);await f.enable();assert.equal(f.watchers.length,1);await f.emit(35.50123,139.60123);await until(()=>f.writes.length===1);await flush();
 assert.equal(f.writes[0].name,'横滨市 港北区');assert.equal(f.writes[0].latitude,35.501);assert.equal(f.writes[0].longitude,139.601);assert.equal(f.writes[0].locationMode,'device');assert.ok(f.writes[0].locationUpdatedAt);
 assert.match(f.get('location-status').textContent,/最后定位/);f.document.hidden=true;f.events.visibilitychange();assert.equal(f.cleared.length,1);assert.match(f.get('location-status').textContent,/已暂停/);f.document.hidden=false;f.events.visibilitychange();assert.equal(f.watchers.length,2);
});
test('saving a fixed place cancels a slow live lookup so it cannot overwrite the manual choice',async()=>{
 const f=await fixture();f.holdLookup();await f.enable();await f.emit();await until(()=>vm.runInContext('locationTracker.busy',f.context));
 f.get('location-name').value='札幌';f.get('latitude').value='43.06';f.get('longitude').value='141.35';f.get('time-zone').value='Asia/Tokyo';
 const saving=f.get('location-form').onsubmit({preventDefault(){}});f.releaseLookup();await saving;
 assert.equal(f.writes.length,1);assert.equal(f.writes[0].name,'札幌');assert.equal(f.writes[0].locationMode,'fixed');assert.equal(f.writes[0].locationUpdatedAt,null);assert.equal(f.get('use-location').textContent,'开启位置跟随');
});
test('a different private board never inherits another board’s foreground-location opt-in',async()=>{
 const f=await fixture();await f.enable();assert.equal(f.watchers.length,1);f.setToken('b'.repeat(64));await vm.runInContext("bootstrap('b'.repeat(64))",f.context);await until(()=>vm.runInContext("followBoard===runtimeToken",f.context));
 assert.equal(f.get('use-location').textContent,'开启位置跟随');assert.equal(f.watchers.length,1);assert.ok(f.cleared.includes(1));
});
