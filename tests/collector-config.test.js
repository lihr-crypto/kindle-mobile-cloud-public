import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, chmodSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isCollectorEndpoint } from '../lib/collector-endpoint.js';
import { readCollectorConfig } from '../lib/collector-config.js';

const token = 'a'.repeat(64);
const sites = 'https://dashboard.example.com';
const worker = 'https://dashboard.example.invalid';

function config(content, mode = 0o600) {
  const dir = mkdtempSync(join(tmpdir(), 'collector-'));
  const path = join(dir, 'collector-config.json');
  writeFileSync(path, JSON.stringify(content));
  chmodSync(path, mode);
  return { dir, path };
}

test('only this dashboard\'s two origins and the quota path are accepted', () => {
  for (const origin of [sites, worker]) assert.equal(isCollectorEndpoint(`${origin}/api/collector/quota`), true);
  const bad = [
    `${sites}/api/collector/other`,
    `${sites}/api/collector/quota?x=1`,
    `${sites}/api/collector/quota#x`,
    'https://user:pw@dashboard.example.com/api/collector/quota',
    'https://evil.example/api/collector/quota',
    'http://dashboard.example.com/api/collector/quota',
    'https://dashboard.example.com.evil.example/api/collector/quota',
    'not a url', undefined, null,
  ];
  for (const value of bad) assert.equal(isCollectorEndpoint(value), false, String(value));
});

test('a collector config is read only when private, well-formed and pointed at an allowed endpoint', () => {
  for (const origin of [sites, worker]) {
    const f = config({ endpoint: `${origin}/api/collector/quota`, token });
    try {
      const read = readCollectorConfig(f.path);
      assert.equal(read.endpoint.origin, origin);
      assert.equal(read.token, token);
    } finally { rmSync(f.dir, { recursive: true }); }
  }
  const cases = [
    [{ endpoint: 'https://evil.example/api/collector/quota', token }, 0o600, /采集配置无效/],
    [{ endpoint: `${worker}/api/collector/quota`, token: 'short' }, 0o600, /采集配置无效/],
    [{ token }, 0o600, /采集配置无效/],
    [{ endpoint: `${worker}/api/collector/quota`, token }, 0o644, /权限过宽/],
  ];
  for (const [content, mode, message] of cases) {
    const f = config(content, mode);
    try { assert.throws(() => readCollectorConfig(f.path), message); } finally { rmSync(f.dir, { recursive: true }); }
  }
});
