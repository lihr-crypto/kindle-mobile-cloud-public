import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,cpSync,writeFileSync,readFileSync,chmodSync,existsSync,rmSync,renameSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {spawn,spawnSync} from 'node:child_process';
import {verifyNativeLayout} from '../kindle/native-viewer/verify-elf.mjs';
async function until(check,ms=3500){const end=Date.now()+ms;while(!check()&&Date.now()<end)await new Promise(r=>setTimeout(r,25));assert.ok(check(),'timed out');}
function alive(pid){try{process.kill(pid,0);return true;}catch{return false;}}
function fixture(t){
 const root=mkdtempSync(join(tmpdir(),'papercal-native-')),app=join(root,'kindle/extensions/papercal-dashboard'),here=join(app,'bin'),ram=join(root,'ram'),tools=join(root,'tools');
 cpSync(resolve('kindle/extensions/papercal-dashboard'),app,{recursive:true});
 mkdirSync(join(app,'cache'),{recursive:true});mkdirSync(tools);
 for(const page of ['current','weather','work'])cpSync(resolve('kindle/experimental/waf-probe/web/preview.png'),join(app,'cache/'+page+'.png'));
 const script=join(here,'native.sh'),cachePid=join(root,'cache.pid'),cacheSleep=join(root,'cache-sleep.pid'),trace=join(root,'home.log'),sleeps=join(root,'sleeps.log');
 writeFileSync(join(here,'native-viewer'),`#!/usr/bin/env node
const fs=require('node:fs');if(process.argv[2]==='--check'){if(process.env.MOCK_RAM_NOEXEC==='1'&&process.argv[1]===process.env.PAPERCAL_VIEWER_RAM+'/viewer')process.exit(126);process.exit(fs.existsSync(process.argv[3])?0:69);}
if(process.env.PAPERDESK_VISIBILITY_FILE)fs.writeFileSync(process.env.PAPERDESK_VISIBILITY_FILE,process.env.MOCK_VIEWER_VISIBILITY||'visible');
fs.writeFileSync(process.env.MOCK_VIEWER_PID,String(process.pid));fs.writeFileSync(process.env.MOCK_VIEWER_PID+'.args',JSON.stringify(process.argv.slice(2)));
if(process.env.MOCK_VIEWER_HOLD==='1')setInterval(()=>{},60000);else setTimeout(()=>process.exit(Number(process.env.MOCK_VIEWER_RESULT||0)),750);
`);chmodSync(join(here,'native-viewer'),0o755);
 writeFileSync(join(app,'bin/dashboard.sh'),`#!/bin/sh
[ "$1" != stop-fbink ] || exit 0
[ "$1" = cache ] || exit 2
printf '%s' "$2" > '${join(root,'cache.page')}'
if [ -n "${'$'}{MOCK_CACHE_SEED_SOURCE:-}" ]; then cp "$MOCK_CACHE_SEED_SOURCE" '${app}/cache/'"$2"'.png'; exit 0; fi
printf '%s' "$$" > '${cachePid}'
/bin/sleep 60 & sleeper=$!
printf '%s' "$sleeper" > '${cacheSleep}'
trap 'kill "$sleeper" 2>/dev/null || :; wait "$sleeper" 2>/dev/null || :; exit 0' TERM HUP INT
wait "$sleeper"
`);chmodSync(join(app,'bin/dashboard.sh'),0o755);
 writeFileSync(join(tools,'sleep'),`#!/bin/sh
printf '%s\\n' "$$" >> '${sleeps}'
[ "$1" != 3 ] || exit 0
exec /bin/sleep "$@"
`);
 writeFileSync(join(tools,'lipc-get-prop'),`#!/bin/sh
if [ "$2" = com.lab126.powerd ]; then
 if [ "${'$'}{MOCK_POWER_HANG:-0}" = 1 ]; then
  printf '%s' "$$" > "$MOCK_POWER_PID"
  /bin/sleep 60 & child=$!
  printf '%s' "$child" > "$MOCK_POWER_PID.sleep"
  trap 'kill "$child" 2>/dev/null || :; wait "$child" 2>/dev/null || :; exit 0' HUP INT TERM
  wait "$child"; exit 0
 fi
 cat "$MOCK_POWER_STATE"; exit 0
fi
printf '%s\\n' tech.hackerdude.shell_integration.launcher
`);
 writeFileSync(join(tools,'lipc-set-prop'),`#!/bin/sh
if [ "$2" = com.lab126.powerd ]; then
 [ "${'$'}{MOCK_POWER_FAIL:-0}" != 1 ] || exit 1
 [ "$(cat "$MOCK_POWER_STATE")" = active ] || exit 1
 printf '%s\\n' "$*" >> "$MOCK_POWER_TRACE"; exit 0
fi
printf '%s\\n' "$*" >> '${trace}'
`);
 for(const n of ['sleep','lipc-get-prop','lipc-set-prop'])chmodSync(join(tools,n),0o755);
 const env={...process.env,PATH:tools+':'+process.env.PATH,PAPERCAL_VIEWER_RAM:ram,PAPERCAL_AWAKE_SECONDS:'2',MOCK_VIEWER_PID:join(root,'viewer.pid'),MOCK_POWER_STATE:join(root,'power-state'),MOCK_POWER_TRACE:join(root,'power-trace'),MOCK_POWER_PID:join(root,'power.pid')};
 writeFileSync(env.MOCK_POWER_STATE,'active');
 t.after(()=>rmSync(root,{recursive:true,force:true}));
 return{root,here,app,ram,script,env,trace,cachePid,cacheSleep,sleeps};
}
function launch(t,f,extra={},mode='trial',page='current'){const child=spawn('sh',[f.script,mode,page],{detached:true,env:{...f.env,...extra},stdio:'ignore'});t.after(()=>{try{process.kill(-child.pid,'SIGKILL');}catch{}});return child;}
test('native viewer ELF satisfies the actual Kindle loader layout constraint',()=>{
 const layout=verifyNativeLayout(readFileSync('kindle/extensions/papercal-dashboard/bin/native-viewer'));assert.equal(layout.rel+layout.relBytes,layout.plt);
});
test('native launcher cleans up fetch, sleep and watchdog children before returning Home',async t=>{
 const f=fixture(t),child=launch(t,f);
 await until(()=>existsSync(f.cacheSleep));
 const children=[Number(readFileSync(f.cachePid)),Number(readFileSync(f.cacheSleep))];
 await until(()=>child.exitCode!==null);
 assert.equal(child.exitCode,0);
 await until(()=>existsSync(f.trace));
 children.push(...readFileSync(f.sleeps,'utf8').trim().split('\n').map(Number));
 await until(()=>children.every(pid=>!alive(pid)));
 assert.equal(existsSync(join(f.ram,'lock')),false);
 assert.match(readFileSync(f.trace,'utf8'),/com.lab126.appmgrd start app:\/\/com.lab126.booklet.home/);
});
test('terminating the native launcher closes only its viewer and cancels the in-flight fetch',async t=>{
 const f=fixture(t),child=launch(t,f,{MOCK_VIEWER_HOLD:'1'});
 await until(()=>existsSync(f.cacheSleep)&&existsSync(f.env.MOCK_VIEWER_PID));
 const pids=[Number(readFileSync(f.cachePid)),Number(readFileSync(f.cacheSleep)),Number(readFileSync(f.env.MOCK_VIEWER_PID))];
 child.kill('SIGTERM');await until(()=>child.exitCode!==null);
 await until(()=>pids.every(pid=>!alive(pid)));
 assert.equal(existsSync(join(f.ram,'lock')),false);
 assert.ok(alive(process.pid));
});
test('an already active owned native session is preserved without launching another viewer',async t=>{
 const f=fixture(t),child=launch(t,f,{MOCK_VIEWER_HOLD:'1'});await until(()=>existsSync(f.env.MOCK_VIEWER_PID));
 const before=readFileSync(f.env.MOCK_VIEWER_PID,'utf8');
 const r=spawnSync('sh',[f.script,'run','work'],{env:f.env,encoding:'utf8',timeout:2000});
 assert.equal(r.status,0,r.stderr);assert.match(r.stdout,/already active/);assert.equal(readFileSync(f.env.MOCK_VIEWER_PID,'utf8'),before);
 child.kill('SIGTERM');await until(()=>child.exitCode!==null);assert.ok(alive(process.pid));
});
test('a RAM noexec failure falls back to the owned installed viewer without changing mounts',async t=>{
 const f=fixture(t),child=launch(t,f,{MOCK_RAM_NOEXEC:'1'});
 await until(()=>child.exitCode!==null);assert.equal(child.exitCode,0);
 await until(()=>existsSync(f.trace));
 assert.match(readFileSync(join(f.app,'state/native-viewer/preflight.log'),'utf8'),/RAM execution unavailable/);
 assert.equal(existsSync(join(f.ram,'lock')),false);
});


test('production mode has no duration limit, uses the requested page, and stops through its owned controller',async t=>{
 const f=fixture(t),child=launch(t,f,{MOCK_VIEWER_HOLD:'1'},'run','work');
 await until(()=>existsSync(f.cachePid)&&existsSync(f.env.MOCK_VIEWER_PID));
 assert.equal(readFileSync(join(f.root,'cache.page'),'utf8'),'work');
 assert.equal(JSON.parse(readFileSync(f.env.MOCK_VIEWER_PID+'.args','utf8'))[1],'0');
 assert.equal(existsSync(join(f.ram,'guard.sh')),false);
 const status=spawnSync('sh',[f.script,'status'],{env:f.env,encoding:'utf8',timeout:2000});assert.match(status.stdout,/running/);
 const stopped=spawnSync('sh',[f.script,'stop'],{env:f.env,encoding:'utf8',timeout:5000});assert.equal(stopped.status,0,stopped.stderr);
 await until(()=>child.exitCode!==null);assert.equal(existsSync(join(f.ram,'lock')),false);
});

test('a reused foreign PID is never stopped and does not block a new native session',async t=>{
 const f=fixture(t);mkdirSync(join(f.ram,'lock'),{recursive:true});writeFileSync(join(f.ram,'lock/pid'),String(process.pid));
 const stopped=spawnSync('sh',[f.script,'stop'],{env:f.env,encoding:'utf8',timeout:2000});assert.equal(stopped.status,0);assert.ok(alive(process.pid));
 const child=launch(t,f);await until(()=>child.exitCode!==null);assert.equal(child.exitCode,0);await until(()=>existsSync(f.trace));assert.ok(alive(process.pid));
});


test('a first launch with no cached image downloads its requested page before opening the viewer',async t=>{
 const f=fixture(t);rmSync(join(f.app,'cache'),{recursive:true});mkdirSync(join(f.app,'cache'));
 const seed=resolve('kindle/experimental/waf-probe/web/preview.png');
 const child=launch(t,f,{MOCK_CACHE_SEED_SOURCE:seed},'trial','work');
 await until(()=>child.exitCode!==null);assert.equal(child.exitCode,0);await until(()=>existsSync(f.trace));
 assert.equal(readFileSync(join(f.root,'cache.page'),'utf8'),'work');assert.ok(existsSync(join(f.app,'cache/work.png')));
});

test('stopping a first launch cancels its bootstrap HTTP process before a viewer exists',async t=>{
 const f=fixture(t);rmSync(join(f.app,'cache'),{recursive:true});mkdirSync(join(f.app,'cache'));
 const child=launch(t,f,{},'run','current');await until(()=>existsSync(f.cacheSleep));
 const fetch=Number(readFileSync(f.cachePid)),sleep=Number(readFileSync(f.cacheSleep));
 const r=spawnSync('sh',[f.script,'stop'],{env:f.env,encoding:'utf8',timeout:5000});assert.equal(r.status,0,r.stderr);
 await until(()=>child.exitCode!==null);await until(()=>!alive(fetch)&&!alive(sleep));assert.equal(existsSync(f.env.MOCK_VIEWER_PID),false);
});

test('menu page changes cancel a hung download, stage the selected cached page, and refresh without changing the page',async t=>{
 const f=fixture(t),child=launch(t,f,{MOCK_VIEWER_HOLD:'1'},'run','current');await until(()=>existsSync(f.cacheSleep));
 const old=[Number(readFileSync(f.cachePid)),Number(readFileSync(f.cacheSleep))];
 const send=value=>{writeFileSync(join(f.ram,'command.next'),value);renameSync(join(f.ram,'command.next'),join(f.ram,'command'));};
 send('work');await until(()=>readFileSync(join(f.root,'cache.page'),'utf8')==='work');await until(()=>old.every(pid=>!alive(pid)));
 assert.equal(readFileSync(join(f.app,'state/native-viewer/page'),'utf8').trim(),'work');
 const before=readFileSync(f.cachePid,'utf8');send('refresh');await until(()=>readFileSync(f.cachePid,'utf8')!==before);assert.equal(readFileSync(join(f.root,'cache.page'),'utf8'),'work');
 send('current');await until(()=>readFileSync(join(f.root,'cache.page'),'utf8')==='current');
 child.kill('SIGTERM');await until(()=>child.exitCode!==null);assert.equal(existsSync(join(f.ram,'lock')),false);
});
test('a menu browser handoff returns its dedicated result without a delayed Home launch',async t=>{
 const f=fixture(t),child=launch(t,f,{MOCK_VIEWER_RESULT:'42'},'run','work');await until(()=>child.exitCode!==null);assert.equal(child.exitCode,42);assert.equal(existsSync(f.trace),false);assert.equal(existsSync(join(f.ram,'lock')),false);
});

test('visible dashboard resets only idle timeout, pauses during manual sleep, and releases on exit',async t=>{
 const f=fixture(t),child=launch(t,f,{MOCK_VIEWER_HOLD:'1'},'run');
 await until(()=>existsSync(f.env.MOCK_POWER_TRACE),7000);
 const count=()=>readFileSync(f.env.MOCK_POWER_TRACE,'utf8').trim().split('\n').length;
 writeFileSync(f.env.MOCK_POWER_STATE,'screenSaver');const before=count();await new Promise(r=>setTimeout(r,3100));assert.equal(count(),before,'manual sleep must not be undone');
 writeFileSync(f.env.MOCK_POWER_STATE,'active');await until(()=>count()>before,7000);
 child.kill('SIGTERM');await until(()=>child.exitCode!==null);const after=count();await new Promise(r=>setTimeout(r,2300));assert.equal(count(),after,'no keep-alive may survive exit');
 const calls=readFileSync(f.env.MOCK_POWER_TRACE,'utf8').trim().split('\n');assert.ok(calls.every(c=>c==='-i com.lab126.powerd touchScreenSaverTimeout 1'));
});
test('a covered viewer never keeps the Kindle awake',async t=>{
 const f=fixture(t),child=launch(t,f,{MOCK_VIEWER_HOLD:'1',MOCK_VIEWER_VISIBILITY:'hidden'},'run');
 await until(()=>existsSync(f.env.MOCK_VIEWER_PID));await new Promise(r=>setTimeout(r,3100));assert.equal(existsSync(f.env.MOCK_POWER_TRACE),false);
 writeFileSync(join(f.ram,'visibility'),'visible');await until(()=>existsSync(f.env.MOCK_POWER_TRACE),7000);
 writeFileSync(join(f.ram,'visibility'),'hidden');const count=readFileSync(f.env.MOCK_POWER_TRACE,'utf8');await new Promise(r=>setTimeout(r,3100));assert.equal(readFileSync(f.env.MOCK_POWER_TRACE,'utf8'),count);
 child.kill('SIGTERM');await until(()=>child.exitCode!==null);
});
test('exit cancels an unresponsive owned power command and its child',async t=>{
 const f=fixture(t),child=launch(t,f,{MOCK_VIEWER_HOLD:'1',MOCK_POWER_HANG:'1'},'run');
 await until(()=>existsSync(f.env.MOCK_POWER_PID+'.sleep'),7000);const pids=[Number(readFileSync(f.env.MOCK_POWER_PID)),Number(readFileSync(f.env.MOCK_POWER_PID+'.sleep'))];
 child.kill('SIGTERM');await until(()=>child.exitCode!==null);await until(()=>pids.every(pid=>!alive(pid)));assert.ok(alive(process.pid));
});
