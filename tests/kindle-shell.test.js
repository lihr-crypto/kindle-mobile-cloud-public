import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, cpSync, writeFileSync, readFileSync, existsSync, chmodSync, statSync, rmSync, readdirSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync, spawn } from 'node:child_process';

const source = resolve('kindle/extensions/papercal-dashboard');
const trustedOrigin = 'https://dashboard.example.com';
const fakeToken = 'a'.repeat(64);
// A complete, valid 1x1 PNG. FBInk itself is mocked; no physical display is tested.
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=', 'base64');

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'papercal-kindle-test-'));
  const app = join(root, 'extension');
  const tools = join(root, 'tools');
  cpSync(source, app, { recursive: true });
  cpSync(source, tools, { recursive: true });
  const payload = join(root, 'payload.png');
  const trace = join(root, 'curl-trace.jsonl');
  const paintTrace = join(root, 'paint-trace.jsonl');
  const fbink = join(tools, 'fbink');
  writeFileSync(payload, png);
  writeFileSync(join(tools, 'curl'), `#!/usr/bin/env node
const fs = require('node:fs');
const args=process.argv.slice(2);
if(args.includes('--get')){fs.appendFileSync(process.env.MOCK_TRACE,JSON.stringify({diagnostic:true,args})+'\\n');process.exit(0);}
if(args.includes('--version')){console.log('curl mock HTTPS');process.exit(0);}
if(args.includes('--write-out')&&!args.includes('--config')){fs.writeFileSync(args[args.indexOf('--output')+1],'{"ok":true}');console.log('200');process.exit(0);}
const config=fs.readFileSync(0,'utf8');
const url=config.match(/^url = "([^"]+)"/m)?.[1];
const auth=config.match(/^header = "Authorization: Bearer ([^"]+)"/m)?.[1];
fs.appendFileSync(process.env.MOCK_TRACE, JSON.stringify({args,url,pid:process.pid,authOK:auth==='${fakeToken}'})+'\\n');
if(process.env.MOCK_CURL_MODE==='hang'){setTimeout(()=>{},60000);return;}
if(process.env.MOCK_CURL_MODE==='fail'){process.stdout.write('503');process.exit(22);}
const destination=args[args.indexOf('--output')+1];
if(url&&url.endsWith('/api/device/browser-link')){fs.writeFileSync(destination,JSON.stringify({url:'https://dashboard.example.com/kindle.html#pair='+'b'.repeat(64),expiresAt:'soon'}));process.exit(0);}
fs.writeFileSync(destination,process.env.MOCK_CURL_MODE==='invalid'?'<!DOCTYPE html>error':fs.readFileSync(process.env.MOCK_PAYLOAD));if(args.includes('--write-out'))process.stdout.write('200');
`);
  writeFileSync(fbink, `#!/usr/bin/env node
const fs = require('node:fs');
const args=process.argv.slice(2);
if(args.includes('--eval')) { console.log('screen_width=1072;screen_height=1448;view_width=1072;view_height=1448;'); process.exit(0); }
fs.appendFileSync(process.env.MOCK_PAINT_TRACE,JSON.stringify({args,imageExists:fs.existsSync(args[args.indexOf('--img')+1])})+'\\n');
if(process.env.MOCK_FBINK_FAIL==='1') process.exit(1);
`);
  for (const file of ['curl', 'fbink']) chmodSync(join(tools, file), 0o755);
  const script = join(app, 'bin/dashboard.sh');
  chmodSync(script, 0o755);
  const config = join(app, 'dashboard.conf');
  const configText = `DASHBOARD_URL=${trustedOrigin}\nDEVICE_TOKEN=${fakeToken}\nFBINK_PATH=${fbink}\nPOLL_SECONDS=60\n`;
  writeFileSync(config, configText, { mode: 0o644 });
  const env = { ...process.env, PATH: `${tools}:${process.env.PATH}`, MOCK_PAYLOAD: payload, MOCK_TRACE: trace, MOCK_PAINT_TRACE: paintTrace, PAPERCAL_VIEWER_RAM: join(root,'native-ram') };
  const run = (args, additions = {}) => spawnSync('/bin/sh', [script, ...args], { env: { ...env, ...additions }, encoding: 'utf8', timeout: 5000 });
  const lines = file => existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse) : [];
  t.after(() => { run(['stop']); rmSync(root, { recursive: true, force: true }); });
  return { root, app, script, config, configText, trace, paintTrace, run, lines, payload };
}

test('weather, work and current use private HTTPS endpoints, tokens only on stdin, private atomic cache', t => {
  const f = fixture(t);
  for (const page of ['weather', 'work', 'current']) {
    const result = f.run(['show', page]);
    assert.equal(result.status, 0, result.stderr);
    assert.doesNotMatch(result.stdout + result.stderr, new RegExp(fakeToken));
    assert.deepEqual(readFileSync(join(f.app, 'cache', `${page}.png`)), png);
    assert.equal(statSync(join(f.app, 'cache', `${page}.png`)).mode & 0o777, 0o600);
  }
  assert.equal(statSync(f.config).mode & 0o777, 0o600);
  assert.deepEqual(f.lines(f.trace).map(entry => entry.url), ['weather', 'work', 'current'].map(page => `${trustedOrigin}/api/device/frame/${page}.png`));
  for (const entry of f.lines(f.trace)) {
    assert.equal(entry.authOK, true);
    assert.equal(entry.args.includes('--config'), true);
    assert.equal(entry.args.includes('--location'), false);
    assert.equal(entry.args.includes('-k'), false);
    assert.doesNotMatch(JSON.stringify(entry.args), new RegExp(fakeToken));
  }
  assert.equal(f.lines(f.paintTrace).length, 3);
  assert.equal(f.lines(f.paintTrace).every(entry => entry.imageExists && entry.args.includes('--wait')), true);
  assert.equal(readdirSync(join(f.app, 'cache')).some(file => file.startsWith('.download')), false);
  assert.doesNotMatch(readFileSync(join(f.app, 'state/last-status.txt'), 'utf8'), new RegExp(fakeToken));
});

test('network error or HTML response retains the last good frame and records stale-clock state', t => {
  const f = fixture(t);
  assert.equal(f.run(['show', 'weather']).status, 0);
  const before = readFileSync(join(f.app, 'cache/weather.updated-at.txt'), 'utf8');
  for (const mode of ['fail', 'invalid']) {
    const result = f.run(['show', 'weather'], { MOCK_CURL_MODE: mode });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Last successful frame retained; its clock may be old/);
    assert.deepEqual(readFileSync(join(f.app, 'cache/weather.png')), png);
    assert.equal(readFileSync(join(f.app, 'cache/weather.updated-at.txt'), 'utf8'), before);
    assert.doesNotMatch(result.stdout + result.stderr, new RegExp(fakeToken));
  }
  assert.equal(readdirSync(join(f.app, 'cache')).some(file => file.startsWith('.download')), false);
});

test('FBInk failure does not replace a successful cached PNG', t => {
  const f = fixture(t);
  assert.equal(f.run(['show', 'work']).status, 0);
  const newer = Buffer.from(png);
  newer[45] ^= 1; // Header and IEND remain valid; decoder behavior is delegated to mocked FBInk.
  writeFileSync(f.payload, newer);
  const result = f.run(['show', 'work'], { MOCK_FBINK_FAIL: '1' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /FBInk could not display/);
  assert.deepEqual(readFileSync(join(f.app, 'cache/work.png')), png);
});

test('rejects unexpected origin, duplicate keys, symlink and shell syntax without executing config', t => {
  const f = fixture(t);
  writeFileSync(f.config, f.configText.replace(trustedOrigin, 'https://evil.example'));
  assert.equal(f.run(['show']).status, 1);
  assert.equal(existsSync(f.trace), false);
  writeFileSync(f.config, `${f.configText}DEVICE_TOKEN=${fakeToken}\n`);
  assert.equal(f.run(['show']).status, 1);
  const marker = join(f.root, 'must-not-exist');
  writeFileSync(f.config, f.configText.replace('FBINK_PATH=', `FBINK_PATH=$(touch ${marker})`));
  assert.equal(f.run(['show']).status, 1);
  assert.equal(existsSync(marker), false);
  rmSync(f.config);
  const otherConfig = join(f.root, 'other-config');
  writeFileSync(otherConfig, f.configText);
  symlinkSync(otherConfig, f.config);
  assert.equal(f.run(['show']).status, 1);
});

test('loop starts once, follows current page, stops only its own process; probe reports dimensions without tokens', async t => {
  const f = fixture(t);
  const started = f.run(['start-fbink']);
  assert.equal(started.status, 0, started.stderr);
  assert.match(f.run(['status']).stdout, /Auto refresh: running/);
  assert.equal(f.run(['start-fbink']).status, 0);
  assert.equal(f.lines(f.trace).length, 1);
  assert.match(f.lines(f.trace)[0].url, /\/current\.png$/);
  const probe = f.run(['probe']);
  assert.equal(probe.status, 0, probe.stderr);
  assert.match(probe.stdout, /device report/);
  assert.doesNotMatch(probe.stdout, new RegExp(fakeToken));
  assert.equal(f.run(['stop']).status, 0);
  await new Promise(resolve => setTimeout(resolve, 150));
  assert.match(f.run(['status']).stdout, /Auto refresh: stopped/);
  assert.equal(existsSync(join(f.app, 'state/loop.lock')), false);
  // A stale/reused PID must never result in killing another process.
  mkdirSync(join(f.app, 'state/loop.lock'));
  writeFileSync(join(f.app, 'state/loop.lock/pid'), String(process.pid));
  assert.equal(f.run(['stop']).status, 0);
  assert.equal(process.kill(process.pid, 0), true);
});

test('initial bootstrap report does not require or execute personal configuration',t=>{
 const f=fixture(t);rmSync(f.config);const r=f.run(['bootstrap']);assert.equal(r.status,0,r.stderr);assert.match(r.stdout,/initial device report/);assert.match(r.stdout,/HTTPS health: 200/);assert.doesNotMatch(r.stdout+ r.stderr,new RegExp(fakeToken));assert.equal(existsSync(join(f.app,'state/device-report.txt')),true);assert.equal(existsSync(f.trace),false);
});

test('legacy foreground renderer remains controlled while the default entry uses native viewer',async t=>{
 const f=fixture(t);const entry=readFileSync('kindle/documents/Dashboard.sh','utf8');assert.match(entry.split('\n').slice(0,6).join('\n'),/^# DontUseFBInk$/m);assert.match(entry,/dashboard.sh start/);
 const child=spawn('/bin/sh',[f.script,'foreground'],{env:{...process.env,PATH:join(f.root,'tools')+':'+process.env.PATH,MOCK_PAYLOAD:f.payload,MOCK_TRACE:f.trace,MOCK_PAINT_TRACE:f.paintTrace},stdio:['ignore','pipe','pipe']});
 let output='';child.stdout.on('data',d=>output+=d);child.stderr.on('data',d=>output+=d);
 const done=new Promise(resolve=>child.once('exit',resolve));t.after(()=>{if(child.exitCode===null)child.kill('SIGTERM');});
 const deadline=Date.now()+2000;while(!existsSync(f.trace)&&Date.now()<deadline)await new Promise(r=>setTimeout(r,25));
 assert.equal(child.exitCode,null);assert.equal(f.lines(f.trace).length,1);assert.equal(output,'');assert.ok(existsSync(join(f.app,'state/run.log')));assert.match(f.run(['status']).stdout,/running/);f.run(['stop']);await done;assert.match(f.run(['status']).stdout,/stopped/);
});

test('wake event repaints cached frame before the minute timer and cleans up the owned listener',async t=>{
 const f=fixture(t);assert.equal(f.run(['show','current']).status,0);
 const marker=join(f.root,'wake-sent'),lipc=join(f.root,'tools/lipc-wait-event');
 writeFileSync(lipc,`#!/usr/bin/env node
const fs=require('node:fs');if(!fs.existsSync(process.env.MOCK_WAKE_MARKER)){fs.writeFileSync(process.env.MOCK_WAKE_MARKER,'sent');setTimeout(()=>console.log('outOfScreenSaver 1'),250);}else{setTimeout(()=>process.exit(0),60000);}
`);chmodSync(lipc,0o755);
 const child=spawn('/bin/sh',[f.script,'foreground'],{env:{...process.env,PATH:join(f.root,'tools')+':'+process.env.PATH,MOCK_PAYLOAD:f.payload,MOCK_TRACE:f.trace,MOCK_PAINT_TRACE:f.paintTrace,MOCK_WAKE_MARKER:marker,MOCK_CURL_MODE:'fail'},stdio:'ignore'});
 const done=new Promise(resolve=>child.once('exit',resolve));t.after(()=>{if(child.exitCode===null)child.kill('SIGTERM');});
 const deadline=Date.now()+5000;while(!existsSync(join(f.app,'state/last-wake-event.txt'))&&Date.now()<deadline)await new Promise(r=>setTimeout(r,30));
 assert.ok(existsSync(join(f.app,'state/last-wake-event.txt')));
 while(!readFileSync(join(f.app,'state/run.log'),'utf8').includes('Wake: restored')&&Date.now()<deadline)await new Promise(r=>setTimeout(r,30));
 assert.match(readFileSync(join(f.app,'state/run.log'),'utf8'),/Wake: restored/);assert.ok(f.lines(f.paintTrace).length>=3);assert.equal(child.exitCode,null);
 f.run(['stop']);await done;assert.equal(readdirSync(join(f.app,'state')).some(n=>n.startsWith('.power-event.')),false);
});

async function until(check,ms=2500){const end=Date.now()+ms;while(!check()&&Date.now()<end)await new Promise(r=>setTimeout(r,25));assert.ok(check(),'timed out');}
function launchCase(t,f,additions={}){const child=spawn('/bin/sh',[f.script,'foreground'],{detached:true,env:{...process.env,PATH:join(f.root,'tools')+':'+process.env.PATH,MOCK_PAYLOAD:f.payload,MOCK_TRACE:f.trace,MOCK_PAINT_TRACE:f.paintTrace,...additions},stdio:'ignore'});t.after(()=>{try{process.kill(-child.pid,'SIGKILL');}catch{}});return child;}
function installBurst(f){const lipc=join(f.root,'tools/lipc-wait-event');writeFileSync(lipc,`#!/usr/bin/env node
const fs=require('node:fs');const mark=process.env.MOCK_BURST_MARK;if(fs.existsSync(mark)){setTimeout(()=>{},60000);}else{fs.writeFileSync(mark,'yes');setTimeout(()=>console.log('wakeupFromSuspend 1'),200);if(process.argv.includes('-m')){setTimeout(()=>console.log('exitingScreenSaver 1'),400);setTimeout(()=>{},60000);}else setTimeout(()=>process.exit(0),250);}
`);chmodSync(lipc,0o755);}

test('continuous power subscription keeps the final event in a wake burst',async t=>{const f=fixture(t);installBurst(f);const child=launchCase(t,f,{MOCK_BURST_MARK:join(f.root,'burst')});const file=join(f.app,'state/last-wake-event.txt');await until(()=>existsSync(file)&&readFileSync(file,'utf8').includes('exitingScreenSaver'),2200);f.run(['stop']);await until(()=>child.exitCode!==null);});

test('stop interrupts an in-flight download instead of waiting for its network timeout',async t=>{const f=fixture(t);const child=launchCase(t,f,{MOCK_CURL_MODE:'hang'});await until(()=>f.lines(f.trace).length>0);const curlPid=f.lines(f.trace)[0].pid;f.run(['stop']);await until(()=>child.exitCode!==null,1200);await until(()=>{try{process.kill(curlPid,0);return false;}catch{return true;}},1200);assert.equal(readdirSync(join(f.app,'cache')).some(n=>n.startsWith('.download')),false);});

test('failed wake repaint never claims that the cached frame was restored',async t=>{const f=fixture(t);assert.equal(f.run(['show','current']).status,0);installBurst(f);const child=launchCase(t,f,{MOCK_BURST_MARK:join(f.root,'burst'),MOCK_FBINK_FAIL:'1'});const file=join(f.app,'state/run.log');await until(()=>existsSync(file)&&readFileSync(file,'utf8').includes('Wake:'),2400);const log=readFileSync(file,'utf8');assert.match(log,/Wake: cache repaint failed/);assert.doesNotMatch(log,/Wake: restored/);f.run(['stop']);await until(()=>child.exitCode!==null,2500);});

test('temporary diagnostic reports contain no credentials and stop after expiry',async t=>{const f=fixture(t);const file=join(f.app,'state/diagnostic-session');mkdirSync(join(f.app,'state'),{recursive:true});writeFileSync(file,'0123456789abcdef '+(Math.floor(Date.now()/1000)+60)+'\n');assert.equal(f.run(['show','current']).status,0);await until(()=>f.lines(f.trace).some(x=>x.diagnostic));const entries=f.lines(f.trace).filter(x=>x.diagnostic);assert.doesNotMatch(JSON.stringify(entries),new RegExp(fakeToken));assert.equal(entries[0].args.includes('--config'),false);const before=entries.length;writeFileSync(file,'0123456789abcdef 1\n');assert.equal(f.run(['show','current']).status,0);await new Promise(r=>setTimeout(r,100));assert.equal(f.lines(f.trace).filter(x=>x.diagnostic).length,before);});

function mockNativeLauncher(f){const file=join(f.root,'lipc.jsonl'),tool=join(f.root,'tools/lipc-set-prop');writeFileSync(tool,'#!/usr/bin/env node\nrequire("node:fs").appendFileSync('+JSON.stringify(file)+',JSON.stringify(process.argv.slice(2))+"\\n");\n');chmodSync(tool,0o755);return file;}

test('browser handoff uses the stock app and exposes only a one-time code, never the device token',async t=>{const f=fixture(t),trace=mockNativeLauncher(f);writeFileSync(f.config,f.configText.replace(/FBINK_PATH=.*\n/,'FBINK_PATH=/not-installed/fbink\n'));const r=f.run(['browser','work']);assert.equal(r.status,0,r.stderr);assert.doesNotMatch(r.stdout+r.stderr,new RegExp(fakeToken));await until(()=>existsSync(trace),5000);const call=JSON.parse(readFileSync(trace,'utf8').trim());assert.deepEqual(call.slice(0,2),['com.lab126.appmgrd','start']);assert.match(call[2],/^app:\/\/com.lab126.browser\?url=/);assert.match(call[2],/%3Fpage%3Dwork%23pair%3D/);assert.doesNotMatch(JSON.stringify(call),new RegExp(fakeToken));assert.equal(f.lines(f.trace)[0].authOK,true);assert.match(f.lines(f.trace)[0].url,/device\/browser-link$/);assert.match(readFileSync(join(f.app,'state/runtime-version.txt'),'utf8'),/mode=browser/);assert.equal(existsSync(join(f.app,'state/loop.lock')),false);assert.equal(readdirSync(join(f.app,'state')).some(n=>n.startsWith('.browser-pair')),false);});

test('return home delegates to Kindle appmgr without killing or disabling system services',t=>{const f=fixture(t),trace=mockNativeLauncher(f);const r=f.run(['home']);assert.equal(r.status,0,r.stderr);assert.deepEqual(JSON.parse(readFileSync(trace,'utf8').trim()),['com.lab126.appmgrd','start','app://com.lab126.booklet.home']);});


test('Scriptlet exits before browser launch so its cleanup cannot close the new app', async t => {
  const f=fixture(t), trace=mockNativeLauncher(f);
  const r=f.run(['browser','weather']);
  assert.equal(r.status,0,r.stderr);
  // SH_Integration stops its own app and refreshes Home when this child exits.
  // There must be no browser yet during that cleanup, then one launch afterward.
  assert.equal(existsSync(trace),false,'browser launched before Scriptlet cleanup');
  await until(()=>existsSync(trace),5000);
  const calls=readFileSync(trace,'utf8').trim().split('\n').map(JSON.parse);
  assert.equal(calls.length,1);
  assert.match(calls[0][2],/%3Fpage%3Dweather%23pair%3D/);
  await until(()=>readFileSync(join(f.app,'state/browser-lifecycle.log'),'utf8').includes('browser-opened'));
  assert.match(readFileSync(join(f.app,'state/browser-lifecycle.log'),'utf8'),/launcher-released[\s\S]*browser-opened/);
});


test('cache-only download works without FBInk and never paints, including network failure', t => {
 const f=fixture(t);
 writeFileSync(f.config,f.configText.replace(/^FBINK_PATH=.*$/m,'FBINK_PATH=/missing/fbink'));
 assert.equal(f.run(['cache','current']).status,0);
 assert.deepEqual(readFileSync(join(f.app,'cache/current.png')),png);
 assert.equal(f.lines(f.paintTrace).length,0);
 assert.equal(f.run(['cache','current'],{MOCK_CURL_MODE:'fail'}).status,1);
 assert.deepEqual(readFileSync(join(f.app,'cache/current.png')),png);
 assert.equal(f.lines(f.paintTrace).length,0);
});


test('canceling a cache-only fetch terminates its HTTP child and removes temporary files', async t => {
 const f=fixture(t);
 const child=spawn('/bin/sh',[f.script,'cache','current'],{detached:true,env:{...process.env,PATH:join(f.root,'tools')+':'+process.env.PATH,MOCK_PAYLOAD:f.payload,MOCK_TRACE:f.trace,MOCK_PAINT_TRACE:f.paintTrace,MOCK_CURL_MODE:'hang'},stdio:'ignore'});
 t.after(()=>{try{process.kill(-child.pid,'SIGKILL');}catch{}});
 await until(()=>f.lines(f.trace).length>0);const http=f.lines(f.trace)[0].pid;
 child.kill('SIGTERM');await until(()=>child.exitCode!==null,1500);
 await until(()=>{try{process.kill(http,0);return false;}catch{return true;}},1500);
 assert.equal(readdirSync(join(f.app,'cache')).some(n=>n.startsWith('.download')||n.startsWith('.http')),false);
 assert.equal(f.lines(f.paintTrace).length,0);
});


test('the single production entry launches native mode',t=>{
 const f=fixture(t),trace=join(f.root,'native-call'),native=join(f.app,'bin/native.sh');
 writeFileSync(native,'#!/bin/sh\nprintf "%s\\n" "$*" > '+trace+'\n');chmodSync(native,0o755);
 assert.equal(f.run(['start','work']).status,0);assert.equal(readFileSync(trace,'utf8').trim(),'run work');
 assert.match(readFileSync('kindle/documents/Dashboard.sh','utf8'),/dashboard.sh start/);

});

test('the menu browser handoff uses the selected native page after cleanup',async t=>{
 const f=fixture(t),trace=mockNativeLauncher(f),native=join(f.app,'bin/native.sh');
 writeFileSync(native,'#!/bin/sh\n[ "$1" != run ] || exit 42\nexit 0\n');chmodSync(native,0o755);
 mkdirSync(join(f.app,'state/native-viewer'),{recursive:true});writeFileSync(join(f.app,'state/native-viewer/page'),'work\n');
 const r=f.run(['start']);assert.equal(r.status,0,r.stderr);await until(()=>existsSync(trace),5000);assert.match(JSON.parse(readFileSync(trace,'utf8').trim())[2],/%3Fpage%3Dwork%23pair%3D/);
});
