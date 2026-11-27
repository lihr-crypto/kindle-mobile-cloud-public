import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readCollectorConfig } from '../lib/collector-config.js';

// Pushes the account's Claude plan usage (the Claude desktop app's usage card, read through get_usage)
// to the dashboard as the "claude" quota source. Usage: node scripts/push-claude-usage.mjs [collector-config.json] < usage.json
const WINDOWS = [
  { key: 'primary', durationMinutes: 300, name: '5 小时', match: label => /5.?hour/i.test(label) },
  { key: 'secondary', durationMinutes: 10080, name: '每周（所有模型）', match: label => /weekly/i.test(label) && /all models/i.test(label) },
];

// Accepts the whole get_usage result or just its plan (which itself has a string field "plan": "Pro").
// Both windows are required: a partial reading is never pushed.
export function claudeWindows(usage) {
  const plan = usage?.plan !== null && typeof usage?.plan === 'object' ? usage.plan : usage;
  if (plan?.status && plan.status !== 'ok') throw new Error(`Claude 用量暂时读不到（${plan.status}），未推送`);
  const list = Array.isArray(plan?.windows) ? plan.windows : [];
  return WINDOWS.map(({ key, durationMinutes, name, match }) => {
    const found = list.find(item => typeof item?.label === 'string' && match(item.label));
    if (!found) throw new Error(`用量里缺少${name}窗口，未推送`);
    const usedPct = found.percentUsed, resetAt = found.resetsAt ?? null;
    if (typeof usedPct !== 'number' || !Number.isFinite(usedPct) || usedPct < 0 || usedPct > 100) throw new Error(`${name}窗口的百分比无效，未推送`);
    if (resetAt !== null && (typeof resetAt !== 'string' || !Number.isFinite(Date.parse(resetAt)))) throw new Error(`${name}窗口的重置时间无效，未推送`);
    return { key, durationMinutes, usedPct, resetAt: resetAt === null ? null : new Date(resetAt).toISOString() };
  });
}

async function main() {
  const path = process.argv[2] || join(homedir(), 'Library/Application Support/PapercalDashboard/collector-config.json');
  let usage;
  try { usage = JSON.parse(readFileSync(0, 'utf8')); } catch { throw new Error('标准输入不是有效的 JSON'); }
  const windows = claudeWindows(usage), { endpoint, token } = readCollectorConfig(path), fetchedAt = new Date().toISOString();
  const response = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Collector-Token': token }, body: JSON.stringify({ provider: 'claude', windows, fetchedAt }), redirect: 'error', signal: AbortSignal.timeout(20000) });
  if (!response.ok) throw new Error('Cloud update failed: HTTP ' + response.status);
  console.log(`Claude quota updated at ${fetchedAt}: 5 小时窗口已用 ${windows[0].usedPct}%，每周窗口已用 ${windows[1].usedPct}%`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main().catch(error => { console.error(error.message); process.exit(1); });
