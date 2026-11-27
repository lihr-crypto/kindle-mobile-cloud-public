import { readFileSync, writeFileSync, mkdirSync, chmodSync } from 'node:fs';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { isCollectorEndpoint } from '../lib/collector-endpoint.js';

if(process.platform!=='darwin')throw new Error('此安装器用于 macOS；其他主机可直接运行 push-quota.mjs');
const source=process.argv[2];if(!source)throw new Error('Usage: node scripts/install-quota-service.mjs /path/to/collector-config.json [--start]');
const config=JSON.parse(readFileSync(resolve(source),'utf8')),url=new URL(config.endpoint);
if(!isCollectorEndpoint(url)||!/^[a-f0-9]{64}$/.test(config.token))throw new Error('采集配置无效');
const dir=resolve(homedir(),'Library/Application Support/PapercalDashboard');mkdirSync(dir,{recursive:true,mode:0o700});chmodSync(dir,0o700);
const destination=resolve(dir,'collector-config.json');writeFileSync(destination,JSON.stringify(config)+'\n',{mode:0o600});chmodSync(destination,0o600);
const xml=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
const script=fileURLToPath(new URL('./push-quota.mjs',import.meta.url));
const args=[process.execPath,script,destination,'--once'];
const plist=resolve(homedir(),'Library/LaunchAgents/com.papercal.dashboard.quota.plist');mkdirSync(resolve(homedir(),'Library/LaunchAgents'),{recursive:true});
const envPath=process.env.PATH||'/usr/local/bin:/usr/bin:/bin';
writeFileSync(plist,`<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><dict><key>Label</key><string>com.papercal.dashboard.quota</string><key>ProgramArguments</key><array>${args.map(a=>'<string>'+xml(a)+'</string>').join('')}</array><key>EnvironmentVariables</key><dict><key>PATH</key><string>${xml(envPath)}</string></dict><key>StartInterval</key><integer>300</integer><key>RunAtLoad</key><true/><key>StandardOutPath</key><string>${xml(resolve(dir,'quota.log'))}</string><key>StandardErrorPath</key><string>${xml(resolve(dir,'quota-error.log'))}</string></dict></plist>\n`,{mode:0o600});
console.log('采集服务文件已准备：'+plist);
if(process.argv.includes('--start')){
 const domain='gui/'+process.getuid();try{execFileSync('launchctl',['bootout',domain,plist],{stdio:'ignore'});}catch{}
 execFileSync('launchctl',['bootstrap',domain,plist],{stdio:'inherit'});console.log('采集服务已启动，每五分钟读取一次额度。');
}else console.log('尚未启动；加 --start 可安装并启动。Mac 休眠或关机期间额度停止更新。');
