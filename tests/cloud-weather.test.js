import test from 'node:test';
import assert from 'node:assert/strict';
import { createWeatherReader, parseMetWeather } from '../lib/cloud-weather.js';
const config={latitude:35.68,longitude:139.69,timeZone:'Asia/Tokyo'};
const payload={properties:{timeseries:Array.from({length:32},(_,i)=>({time:new Date(Date.parse('2026-10-13T09:00:00Z')+i*3600000).toISOString(),data:{instant:{details:{air_temperature:20+i/10,apparent_air_temperature:21,relative_humidity:80,wind_speed:2,wind_from_direction:90}},next_1_hours:{summary:{symbol_code:'fair_day'},details:{precipitation_amount:i===2?0.4:0}}}}))}};
test('MET forecast preserves unknown probability, reports mm/period, units and forecast provenance',()=>{
 const value=parseMetWeather(payload,config,new Date('2026-10-13T09:30:00Z'));
 assert.equal(value.provider,'MET Norway');assert.equal(value.forecastOnly,true);assert.equal(value.feelsLikeC,21);assert.equal(value.windKph,7.2);assert.equal(value.windDirection,'东');assert.equal(value.forecast.length,8);assert.equal(value.forecast[0].rainPct,null);assert.equal(value.forecast[1].rainMm,0.4);assert.equal(value.forecast[1].rainHours,1);
 assert.throws(()=>parseMetWeather(payload,config,new Date('2026-10-16T09:00:00Z')));
});
test('upstream cache respects Expires, backs off failures and sends conditional MET request',async()=>{
 const values=new Map(),calls=[];const db={prepare(){return {bind(key,value){return {async first(){return values.has(key)?{value:values.get(key)}:null;},async run(){values.set(key,value);}};}};}};
 let metCount=0;
 const reader=createWeatherReader({db,fetcher:async(url,options)=>{calls.push({url,options});if(url.includes('open-meteo'))return new Response('',{status:429});metCount++;return metCount===1?new Response(JSON.stringify(payload),{headers:{Expires:'Tue, 13 Oct 2026 10:10:00 GMT','Last-Modified':'Tue, 13 Oct 2026 09:00:00 GMT'}}):new Response(null,{status:304,headers:{Expires:'Tue, 13 Oct 2026 11:10:00 GMT'}});}});
 await reader(config,new Date('2026-10-13T09:09:00Z'));await reader(config,new Date('2026-10-13T09:20:00Z'));assert.equal(calls.length,2);
 await reader(config,new Date('2026-10-13T10:11:00Z'));assert.equal(calls.length,4);
 assert.equal(calls[3].options.headers['If-Modified-Since'],'Tue, 13 Oct 2026 09:00:00 GMT');assert.match(calls[1].url,/lat=35\.6800&lon=139\.6900/);assert.match(calls[1].options.headers['User-Agent'],/PaperDashboard/);
});

test('an upstream that ignores abort or never finishes its body is bounded and backed off', {timeout:1500},async()=>{
 const values=new Map(),calls=[];const db={prepare(){return{bind(key,value){return{async first(){return values.has(key)?{value:values.get(key)}:null;},async run(){values.set(key,value);}};}};}};
 const reader=createWeatherReader({db,upstreamTimeoutMs:15,fetcher:async(url,{signal})=>{calls.push({url,signal});if(url.includes('open-meteo'))return new Promise(()=>{});return {status:200,ok:true,headers:new Headers(),json:()=>new Promise(()=>{})};}});
 const now=new Date('2026-10-13T09:09:00Z');await assert.rejects(reader(config,now),/天气服务/);assert.equal(calls.length,2);assert.ok(calls.every(c=>c.signal.aborted));assert.equal(values.size,2);
 await assert.rejects(reader(config,new Date(now.getTime()+1000)),/退避/);assert.equal(calls.length,2);
});
