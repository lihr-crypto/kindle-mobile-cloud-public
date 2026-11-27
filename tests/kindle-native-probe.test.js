import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,cpSync,writeFileSync,readFileSync,chmodSync,existsSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {spawnSync} from 'node:child_process';
import vm from 'node:vm';
const app='com.papercal.dashboard.fullscreen.probe';
function fixture(t){
 const root=mkdtempSync(join(tmpdir(),'papercal-waf-'));
 const here=join(root,'kindle/experimental/waf-probe');cpSync(resolve('kindle/experimental/waf-probe'),here,{recursive:true});
 const db=join(root,'appreg.db'),target=join(root,'mesquite/probe'),engine=join(root,'mesquite-engine');
 writeFileSync(engine,'#!/bin/sh\nexit 0\n');chmodSync(engine,0o755);
 const bin=join(root,'bin');mkdirSync(bin);for(const tool of ['lipc-set-prop','lipc-get-prop']){writeFileSync(join(bin,tool),'#!/bin/sh\nexit 0\n');chmodSync(join(bin,tool),0o755);}
 const script=join(here,'probe.sh');let content=readFileSync(script,'utf8').replace("DB='/var/local/appreg.db'",`DB='${db}'`).replace("TARGET='/var/local/mesquite/papercal-dashboard-probe'",`TARGET='${target}'`).replace("ENGINE='/usr/bin/mesquite'",`ENGINE='${engine}'`);content=content.replace("SYSLOG='/var/log/messages'",`SYSLOG='${join(root,'test-system.log')}'`);writeFileSync(script,content);
 const sql=q=>{const r=spawnSync('sqlite3',[db,q],{encoding:'utf8'});assert.equal(r.status,0,r.stderr);return r.stdout.trim();};
 sql("CREATE TABLE handlerIds(handlerId TEXT PRIMARY KEY);CREATE TABLE properties(handlerId TEXT,name TEXT,value TEXT,PRIMARY KEY(handlerId,name));INSERT INTO handlerIds VALUES('com.lab126.browser');INSERT INTO properties VALUES('com.lab126.browser','command','stock-browser');");
 const run=args=>spawnSync('sh',[script,...args],{env:{...process.env,PATH:bin+':'+process.env.PATH,PAPERCAL_PROBE_RAM_DIR:join(root,'ram')},encoding:'utf8',timeout:5000});
 t.after(()=>rmSync(root,{recursive:true,force:true}));return{root,here,db,target,engine,sql,run};
}
test('native probe registers and removes only its own application without changing stock browser',t=>{
 const f=fixture(t);const before=f.sql("SELECT * FROM properties WHERE handlerId='com.lab126.browser';");
 assert.equal(f.run(['install']).status,0);
 assert.equal(f.sql(`SELECT COUNT(*) FROM handlerIds WHERE handlerId='${app}';`),'1');
 assert.equal(f.sql(`SELECT value FROM properties WHERE handlerId='${app}' AND name='unloadPolicy';`),'unloadOnPause');
 assert.equal(f.sql("SELECT * FROM properties WHERE handlerId='com.lab126.browser';"),before);
 assert.equal(f.run(['install']).status,0,'repeat installation must be idempotent');
 assert.equal(f.run(['unregister']).status,0);
 assert.equal(f.sql(`SELECT COUNT(*) FROM handlerIds WHERE handlerId='${app}';`),'0');
 assert.equal(f.sql("SELECT * FROM properties WHERE handlerId='com.lab126.browser';"),before);
});
test('native probe refuses an existing foreign application or asset target and rolls back failed registration',t=>{
 const f=fixture(t);f.sql(`INSERT INTO handlerIds VALUES('${app}');INSERT INTO properties VALUES('${app}','command','another-command');`);
 assert.equal(f.run(['install']).status,1);assert.equal(existsSync(f.target),false);
 assert.equal(f.run(['unregister']).status,0);assert.equal(f.sql(`SELECT value FROM properties WHERE handlerId='${app}';`),'another-command');
 f.sql(`DELETE FROM properties WHERE handlerId='${app}';DELETE FROM handlerIds WHERE handlerId='${app}';`);
 mkdirSync(f.target,{recursive:true});writeFileSync(join(f.target,'user-file'),'keep');assert.equal(f.run(['install']).status,1);assert.equal(readFileSync(join(f.target,'user-file'),'utf8'),'keep');
 rmSync(f.target,{recursive:true});
 f.sql(`CREATE TRIGGER reject_probe BEFORE INSERT ON properties WHEN NEW.handlerId='${app}' BEGIN SELECT RAISE(ABORT,'blocked');END;`);
 assert.equal(f.run(['install']).status,1);assert.equal(f.sql(`SELECT COUNT(*) FROM handlerIds WHERE handlerId='${app}';`),'0','transaction must roll back its handler row');
});
test('native page embeds its image and script and never calls the crashing native message bridge',()=>{
 const html=readFileSync('kindle/experimental/waf-probe/web/index.html','utf8');
 assert.doesNotMatch(html,/<script[^>]+src=/);assert.doesNotMatch(html,/sendStringMessage/);
 const png=Buffer.from(html.match(/src="data:image\/png;base64,([^"]+)"/)[1],'base64');
 assert.deepEqual(png,readFileSync('kindle/experimental/waf-probe/web/preview.png'));
 const ids=['panel','metrics','image-state','countdown','preview','bounds'];const nodes=Object.fromEntries(ids.map(id=>[id,{style:{},textContent:''}]));
 nodes.preview.complete=true;nodes.preview.naturalWidth=1072;nodes.preview.naturalHeight=1448;let tick;
 const window={innerWidth:1072,innerHeight:1234,kindle:{appmgr:{},gestures:{},messaging:{sendStringMessage(){throw Error('must not call native messaging');}}},addEventListener(){},setInterval(f){tick=f;}};
 const document={documentElement:{style:{}},body:{style:{}},getElementById:id=>nodes[id]};
 vm.runInNewContext(readFileSync('kindle/experimental/waf-probe/web/probe.js','utf8'),{window,document,screen:{width:1072,height:1448},Math,Date});
 assert.match(nodes.metrics.textContent,/V5.*1072 × 1234/);assert.match(nodes['image-state'].textContent,/图片已解码/);
 assert.equal(typeof window.kindle.gestures.ontap,'function');assert.equal(typeof window.kindle.appmgr.ongo,'function');
 for(let i=0;i<125;i++)tick();assert.match(nodes.countdown.textContent,/外部脚本负责返回主页/);
 assert.ok(parseInt(nodes.preview.style.height,10)<=1234);
});

test('independent watchdog returns only its own foreground app, and ignores a replaced session',t=>{
 const f=fixture(t),bin=join(f.root,'bin'),state=join(f.root,'ram');
 mkdirSync(state,{recursive:true});const active=join(f.root,'active'),trace=join(f.root,'trace');
 writeFileSync(join(bin,'sleep'),'#!/bin/sh\nexit 0\n');chmodSync(join(bin,'sleep'),0o755);
 writeFileSync(join(bin,'lipc-get-prop'),'#!/bin/sh\n[ "$1" = "-s" ] || exit 1\ncat '+active+'\n');
 writeFileSync(join(bin,'lipc-set-prop'),'#!/bin/sh\nprintf "%s\\n" "$*" >> '+trace+'\nprintf home > '+active+'\n');
 for(const tool of ['lipc-get-prop','lipc-set-prop'])chmodSync(join(bin,tool),0o755);
 writeFileSync(join(state,'session.id'),'new-session');writeFileSync(active,app);
 assert.equal(f.run(['watchdog','old-session']).status,0);assert.equal(existsSync(trace),false);
 assert.equal(f.run(['watchdog','new-session']).status,0);assert.match(readFileSync(trace,'utf8'),/com.lab126.appmgrd start app:\/\/com.lab126.booklet.home/);
 rmSync(trace);writeFileSync(active,'another-app');
 assert.equal(f.run(['watchdog','new-session']).status,0);assert.equal(existsSync(trace),false);
});

test('window title helper permits only the exact probe application and handles missing or duplicate chrome tags', t => {
 const f=fixture(t),source=resolve('kindle/experimental/waf-probe/native/window-tool.c');
 const c=join(f.root,'title-test.c'),binary=join(f.root,'title-test');
 writeFileSync(c,'#define WINDOW_TOOL_UNIT_TEST 1\n#include '+JSON.stringify(source)+'\n#include <assert.h>\nint main(void){char out[2048];\n'+
 'assert(own_title("L:A_N:application_ID:com.papercal.dashboard.fullscreen.probe_PC:TS_O:U",out,sizeof(out)));\n'+
 'assert(!strcmp(out,"L:A_N:application_ID:com.papercal.dashboard.fullscreen.probe_PC:N_O:U"));\n'+
 'assert(own_title("L:A_N:application_ID:com.papercal.dashboard.fullscreen.probe",out,sizeof(out)));\n'+
 'assert(strstr(out,"_PC:N"));\n'+
 'assert(!own_title("L:A_N:application_ID:com.lab126.browser_PC:TS",out,sizeof(out)));\n'+
 'assert(!own_title("L:C_N:application_ID:com.papercal.dashboard.fullscreen.probe",out,sizeof(out)));\n'+
 'assert(!own_title("L:A_N:dialog_ID:com.papercal.dashboard.fullscreen.probe",out,sizeof(out)));\n'+
 'assert(!own_title("L:A_N:application_ID:com.papercal.dashboard.fullscreen.probe_PC:T_PC:N",out,sizeof(out)));\n'+
 'assert(!own_title("L:A_N:application_ID:com.papercal.dashboard.fullscreen.probe_ID:com.papercal.dashboard.fullscreen.probe",out,sizeof(out)));\n'+
 'assert(!own_title("L:A_N:application_PC:TS",out,sizeof(out)));assert(title_for_process("L:A_N:application_PC:TS",out,sizeof(out),1));assert(!strcmp(out,"L:A_N:application_PC:N_ID:com.papercal.dashboard.fullscreen.probe"));\n'+
 'assert(!title_for_process("L:A_N:application_ID:com.lab126.store_PC:TS",out,sizeof(out),1));\n'+
 'const unsigned char args[]="/usr/bin/mesquite\\0-l\\0com.papercal.dashboard.fullscreen.probe\\0";assert(own_cmdline(args,sizeof(args)-1));const unsigned char other[]="/usr/bin/mesquite\\0-l\\0com.lab126.store\\0";assert(!own_cmdline(other,sizeof(other)-1));\n'+
 'char large[2048];strcpy(large,"L:A_N:application_ID:com.papercal.dashboard.fullscreen.probe_X:");memset(large+strlen(large),\'a\',2046-strlen(large));large[2046]=0;assert(!own_title(large,out,sizeof(out)));return 0;}\n');
 const compiled=spawnSync('cc',['-std=c99','-Wall','-Wextra',c,'-o',binary],{encoding:'utf8'});assert.equal(compiled.status,0,compiled.stderr);
 const checked=spawnSync(binary,[],{encoding:'utf8'});assert.equal(checked.status,0,checked.stderr);
});

test('recovery removes only the matching probe registration and invokes the established browser entry', t => {
 for(const owned of [true,false]) {
  const f=fixture(t),state=join(f.root,'kindle/extensions/papercal-dashboard/state/waf-probe');mkdirSync(state,{recursive:true});
  const expected='/usr/bin/mesquite -l '+app+' -c file:///var/local/mesquite/papercal-dashboard-probe/';
  f.sql(`INSERT INTO handlerIds VALUES('${app}');INSERT INTO properties VALUES('${app}','command','${owned?expected:'foreign-command'}');`);
  const recovery=join(f.here,'recover.sh');writeFileSync(recovery,readFileSync(recovery,'utf8').replace("DB='/var/local/appreg.db'",`DB='${f.db}'`));
  const browser=join(f.root,'kindle/extensions/papercal-dashboard/bin/dashboard.sh'),trace=join(f.root,'browser-called');mkdirSync(join(browser,'..'),{recursive:true});
  writeFileSync(browser,'#!/bin/sh\nprintf "%s\\n" "$*" > '+trace+'\n');chmodSync(browser,0o755);
  const r=spawnSync('sh',[recovery,'repair'],{env:{...process.env,PATH:join(f.root,'bin')+':'+process.env.PATH},encoding:'utf8',timeout:3000});assert.equal(r.status,0,r.stderr);
  assert.equal(readFileSync(trace,'utf8').trim(),'browser current');
  assert.equal(readFileSync(join(state,'session.id'),'utf8').trim(),'recovered');
  assert.equal(f.sql(`SELECT COUNT(*) FROM handlerIds WHERE handlerId='${app}';`),owned?'0':'1');
  assert.equal(f.sql("SELECT value FROM properties WHERE handlerId='com.lab126.browser' AND name='command';"),'stock-browser');
 }
});


test('disabled probe refuses both direct launch and an already queued handoff', t => {
 const f=fixture(t);
 for(const args of [['start'],['run','2']]) {
  const r=f.run(args);assert.equal(r.status,1,r.stderr);
  assert.equal(f.sql(`SELECT COUNT(*) FROM handlerIds WHERE handlerId='${app}';`),'0');
  assert.equal(existsSync(f.target),false);
 }
 const log=readFileSync(join(f.root,'kindle/extensions/papercal-dashboard/state/waf-probe/run.log'),'utf8');
 assert.equal((log.match(/Probe disabled/g)||[]).length,2);
});


test('linked ARM executable keeps dynamic relocations contiguous for Kindle glibc 2.20', async () => {
 const {verifyNativeLayout}=await import('../kindle/experimental/waf-probe/verify-native.mjs');
 const layout=verifyNativeLayout(readFileSync('kindle/experimental/waf-probe/window-tool'));
 assert.equal(layout.rel+layout.relBytes,layout.plt);
});


test('native preflight blocks startup crashes and validates the ownership rejection before a window is launched', t => {
 const f=fixture(t),tool=join(f.here,'window-tool');
 writeFileSync(tool,'#!/bin/sh\nexit 139\n');chmodSync(tool,0o755);
 assert.equal(f.run(['native-check']).status,1);
 assert.equal(f.sql(`SELECT COUNT(*) FROM handlerIds WHERE handlerId='${app}';`),'0');
 writeFileSync(tool,'#!/bin/sh\n[ "$#" -ne 0 ] || exit 64\n[ "$*" = "identify 0x1 1" ] && exit 68\nexit 1\n');
 assert.equal(f.run(['native-check']).status,0);
 const log=readFileSync(join(f.root,'kindle/extensions/papercal-dashboard/state/waf-probe/native-preflight.log'),'utf8');
 assert.match(log,/startup=64 expected=64/);assert.match(log,/ownership-rejection=68 expected=68/);
});

test('RAM watchdog still returns Home when all USB probe files are unavailable', async t => {
 const f=fixture(t),bin=join(f.root,'bin'),ram=join(f.root,'ram'),trace=join(f.root,'home-request');
 mkdirSync(ram,{recursive:true});
 writeFileSync(join(bin,'sleep'),'#!/bin/sh\nfor i in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do [ ! -f '+join(f.root,'release-watchdog')+' ] || exit 0; /bin/sleep .05; done\nexit 1\n');
 writeFileSync(join(bin,'lipc-get-prop'),'#!/bin/sh\nprintf "%s\\n" '+app+'\n');
 writeFileSync(join(bin,'lipc-set-prop'),'#!/bin/sh\nprintf "%s\\n" "$*" > '+trace+'\n');
 for(const n of ['sleep','lipc-get-prop','lipc-set-prop'])chmodSync(join(bin,n),0o755);
 assert.equal(f.run(['arm-watchdog','ram-session']).status,0);
 rmSync(join(f.root,'kindle'),{recursive:true});
 writeFileSync(join(f.root,'release-watchdog'),'go');
 for(let i=0;i<30 && !existsSync(trace);i++)await new Promise(r=>setTimeout(r,50));
 assert.match(readFileSync(trace,'utf8'),/com.lab126.appmgrd start app:\/\/com.lab126.booklet.home/);
});


test('a failed native preflight restores the browser before any app registration', t => {
 const f=fixture(t),tool=join(f.here,'window-tool'),recovery=join(f.here,'recover.sh'),trace=join(f.root,'recovered');
 rmSync(join(f.here,'DISABLED'));
 writeFileSync(tool,'#!/bin/sh\nexit 139\n');chmodSync(tool,0o755);
 writeFileSync(recovery,'#!/bin/sh\nprintf "%s\\n" "$*" > '+trace+'\n');chmodSync(recovery,0o755);
 assert.equal(f.run(['run','999999']).status,0);
 assert.equal(readFileSync(trace,'utf8').trim(),'repair');
 assert.equal(existsSync(join(f.here,'DISABLED')),true);
 assert.equal(f.sql(`SELECT COUNT(*) FROM handlerIds WHERE handlerId='${app}';`),'0');
 assert.equal(existsSync(f.target),false);
});
