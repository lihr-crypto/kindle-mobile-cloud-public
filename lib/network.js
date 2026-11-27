export async function fetchJson(url,timeoutMs=10000){
  const parsed=new URL(url);
  if(parsed.protocol!=='https:'||!['api.open-meteo.com','geocoding-api.open-meteo.com'].includes(parsed.hostname))throw new Error('不支持的数据源');
  const response=await fetch(url,{signal:AbortSignal.timeout(timeoutMs)});
  if(!response.ok){const error=new Error('天气服务暂时不可用');error.upstreamStatus=response.status;throw error;}return response.json();
}
