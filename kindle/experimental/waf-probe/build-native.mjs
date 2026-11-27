import {mkdir,readFile} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {resolve,join} from 'node:path';
import {verifyNativeLayout} from './verify-native.mjs';
const here=fileURLToPath(new URL('.',import.meta.url));
const project=resolve(here,'../../..');
const compiler=process.env.PAPERCAL_ZIG||join(project,'work/toolchains/zig-aarch64-macos-0.14.1/zig');
const stubs=join(project,'work/native-link-stubs');await mkdir(stubs,{recursive:true});
const target=['-target','arm-linux-gnueabihf.2.17','-mcpu=cortex_a9'];
function run(args){const r=spawnSync(compiler,['cc',...target,...args],{stdio:'inherit'});if(r.status!==0)throw r.error||Error('Cross compile failed');}
// Stub library supplies symbols to the linker only; DT_NEEDED names the actual
// vendor libX11.so.6 already observed on this Kindle. No stub is installed.
run(['-shared','-Wl,-soname,libX11.so.6','-O2',join(here,'native/x11-link-stub.c'),'-o',join(stubs,'libX11.so')]);
run(['-std=c99','-O2','-Wl,-s','-Wall','-Wextra',join(here,'native/window-tool.c'),'-L'+stubs,'-lX11','-Wl,-T,'+join(here,'native/relocations.ld'),'-o',join(here,'window-tool')]);

verifyNativeLayout(await readFile(join(here,'window-tool')));
