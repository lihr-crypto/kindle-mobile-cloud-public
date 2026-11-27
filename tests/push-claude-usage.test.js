import test from 'node:test';
import assert from 'node:assert/strict';
import { claudeWindows } from '../scripts/push-claude-usage.mjs';

const five = { label: '5-hour limit', percentUsed: 78, resetsAt: '2026-11-06T04:40:00.145Z', resetsIn: '3h 27m' };
const weekly = { label: 'Weekly · all models', percentUsed: 86, resetsAt: '2026-11-06T05:00:00.145Z', resetsIn: '3h 47m' };
const plan = { status: 'ok', plan: 'Pro', windows: [five, weekly], extraUsage: { enabled: false } };
const expected = [
  { key: 'primary', durationMinutes: 300, usedPct: 78, resetAt: '2026-11-06T04:40:00.145Z' },
  { key: 'secondary', durationMinutes: 10080, usedPct: 86, resetAt: '2026-11-06T05:00:00.145Z' },
];

test('get_usage windows map onto the primary and secondary quota windows', () => {
  assert.deepEqual(claudeWindows({ plan }), expected);
  assert.deepEqual(claudeWindows(plan), expected);
});

test('per-model weekly windows are ignored and window order does not matter', () => {
  const sonnet = { label: 'Weekly · Sonnet', percentUsed: 5, resetsAt: '2026-11-06T05:00:00.145Z' };
  assert.deepEqual(claudeWindows({ plan: { ...plan, windows: [sonnet, weekly, five] } }), expected);
});

test('a missing reset time is kept as null', () => {
  const bare = { ...five };
  delete bare.resetsAt;
  assert.equal(claudeWindows({ plan: { ...plan, windows: [bare, weekly] } })[0].resetAt, null);
});

test('a partial or unreadable usage is rejected instead of being pushed', () => {
  assert.throws(() => claudeWindows({ plan: { ...plan, windows: [five] } }), /每周/);
  assert.throws(() => claudeWindows({ plan: { ...plan, windows: [weekly] } }), /5 小时/);
  assert.throws(() => claudeWindows({ plan: { status: 'unavailable', windows: [] } }), /暂时读不到/);
  assert.throws(() => claudeWindows({ plan: { ...plan, windows: [{ ...five, percentUsed: 120 }, weekly] } }), /百分比无效/);
  assert.throws(() => claudeWindows({ plan: { ...plan, windows: [{ ...five, percentUsed: '78' }, weekly] } }), /百分比无效/);
  assert.throws(() => claudeWindows({ plan: { ...plan, windows: [five, { ...weekly, resetsAt: 'soon' }] } }), /重置时间无效/);
  assert.throws(() => claudeWindows({}), /缺少/);
  assert.throws(() => claudeWindows(null), /缺少/);
});
