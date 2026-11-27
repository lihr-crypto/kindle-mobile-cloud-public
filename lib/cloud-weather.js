import { parseWeather, windDirection } from './weather.js';
import { withDeadline } from './deadline.js';
const number = value => typeof value === 'number' && Number.isFinite(value) ? value : null;
const SITE = 'https://dashboard.example.com';
export function parseMetWeather(payload, config, now = new Date()) {
  const points = payload?.properties?.timeseries || [];
  let index = points.findLastIndex(p => Date.parse(p.time) <= now.getTime());
  if (index < 0) index = 0;
  const current = points[index], details = current?.data?.instant?.details;
  if (!details || number(details.air_temperature) === null || Math.abs(now - new Date(current.time)) > 2 * 3600000) throw new Error('天气响应缺少温度');
  const period = p => p.data.next_1_hours || p.data.next_6_hours || {};
  const symbol = period(current).summary?.symbol_code || '';
  const description = /thunder/.test(symbol) ? '雷雨' : /snow|sleet/.test(symbol) ? '有雪' : /rain/.test(symbol) ? '有雨' : /fog/.test(symbol) ? '雾' : /clearsky/.test(symbol) ? '晴' : /fair|partlycloudy/.test(symbol) ? '晴间多云' : '多云';
  const forecast = [];
  for (let i=index; i<points.length && forecast.length<8; i+=2) {
    const p=points[i], periodData=period(p), d=p.data.instant.details;
    forecast.push({at:p.time,temperatureC:number(d.air_temperature),rainPct:number(periodData.details?.probability_of_precipitation),rainMm:number(periodData.details?.precipitation_amount),rainHours:p.data.next_1_hours?1:6});
  }
  const upcoming=points.filter(p=>Date.parse(p.time)>=now.getTime() && Date.parse(p.time)<now.getTime()+24*3600000).map(p=>number(p.data.instant.details.air_temperature)).filter(v=>v!==null);
  return {provider:'MET Norway',forecastOnly:true,rangeLabel:'未来24时',temperatureC:details.air_temperature,feelsLikeC:number(details.apparent_air_temperature),humidityPct:number(details.relative_humidity),windKph:number(details.wind_speed)===null?null:details.wind_speed*3.6,windDirection:windDirection(details.wind_from_direction),description,weatherCode:description==='晴'?0:3,observedAt:current.time,maxTempC:upcoming.length?Math.max(...upcoming):null,minTempC:upcoming.length?Math.min(...upcoming):null,sunset:null,forecast};
}

/** Shared D1 upstream cache; honors MET Expires, conditional requests and rate-limit backoff. */
export function createWeatherReader({db,fetcher=fetch,upstreamTimeoutMs=8000}={}) {
  const pending=new Map();
  async function cached(key,url,headers,now) {
    if(pending.has(key))return pending.get(key);
    const job=(async()=>{
      const row=await db.prepare('SELECT value FROM weather_cache WHERE key=?').bind(key).first(),old=row?JSON.parse(row.value):null;
      if(old?.retryAt && now<new Date(old.retryAt)){if(old.payload)return old;throw new Error('天气服务正在退避');}
      if(old?.payload && now<new Date(old.expiresAt))return old;
      let value;
      try {
        value=await withDeadline(async signal=>{
          const response=await fetcher(url,{headers:{...headers,...(old?.modified?{'If-Modified-Since':old.modified}:{})},signal});
          if(response.status!==304 && !response.ok)throw new Error('upstream '+response.status);
          const expires=Date.parse(response.headers.get('expires'));
          const result={payload:response.status===304?old?.payload:await response.json(),fetchedAt:now.toISOString(),modified:response.headers.get('last-modified')||old?.modified||null,expiresAt:new Date(Math.max(now.getTime()+15*60000,Number.isFinite(expires)?expires:0)).toISOString(),retryAt:null};
          if(!result.payload)throw new Error('empty');
          return result;
        },upstreamTimeoutMs,'天气来源超时');
      } catch {
        value={...old,retryAt:new Date(now.getTime()+15*60000).toISOString()};
        await db.prepare('INSERT INTO weather_cache(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').bind(key,JSON.stringify(value)).run();
        throw new Error('天气服务暂时不可用');
      }
      await db.prepare('INSERT INTO weather_cache(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').bind(key,JSON.stringify(value)).run();return value;
    })().finally(()=>pending.delete(key));pending.set(key,job);return job;
  }
  return async function weather(config,now=new Date()) {
    const params=new URLSearchParams({latitude:String(config.latitude),longitude:String(config.longitude),timezone:config.timeZone,timeformat:'unixtime',forecast_days:'2',current:'temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m,wind_direction_10m',hourly:'temperature_2m,precipitation_probability',daily:'temperature_2m_max,temperature_2m_min,sunset'});
    try {
      const saved=await cached('om:'+params,`https://api.open-meteo.com/v1/forecast?${params}`,{},now);
      const value=parseWeather(saved.payload,config,now);
      if(!value.observedAt||Math.abs(now-new Date(value.observedAt))>2*3600000)throw new Error('天气过期');
      return {...value,provider:'Open-Meteo',_fetchedAt:saved.fetchedAt};
    } catch {
      const lat=(Math.trunc(config.latitude*10000)/10000).toFixed(4),lon=(Math.trunc(config.longitude*10000)/10000).toFixed(4);
      const saved=await cached(`met:${lat},${lon}`,`https://api.met.no/weatherapi/locationforecast/2.0/complete?lat=${lat}&lon=${lon}`,{'User-Agent':`PaperDashboard/0.3 ${SITE}`},now);
      return {...parseMetWeather(saved.payload,config,now),_fetchedAt:saved.fetchedAt};
    }
  };
}
