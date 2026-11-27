import { readFileSync, statSync } from 'node:fs';
import { isCollectorEndpoint } from './collector-endpoint.js';

// The collector credential may only be sent to this dashboard's quota endpoint (allowed origins: collector-endpoint.js).
export function readCollectorConfig(path) {
  if (process.platform !== 'win32' && (statSync(path).mode & 0o077)) throw new Error('采集配置权限过宽，请先 chmod 600 配置文件');
  const config = JSON.parse(readFileSync(path, 'utf8'));
  let endpoint;
  try { endpoint = new URL(config.endpoint); } catch { /* rejected below */ }
  if (!isCollectorEndpoint(endpoint) || !/^[a-f0-9]{64}$/.test(config.token)) throw new Error('采集配置无效');
  return { endpoint, token: config.token };
}
