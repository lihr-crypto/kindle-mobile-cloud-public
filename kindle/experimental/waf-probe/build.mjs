import {readFile,writeFile} from 'node:fs/promises';
const base=new URL('./web/',import.meta.url);
const html=(await readFile(new URL('template.html',base),'utf8'))
 .replace('__PREVIEW__','data:image/png;base64,'+(await readFile(new URL('preview.png',base))).toString('base64'))
 .replace('__SCRIPT__',await readFile(new URL('probe.js',base),'utf8'));
await writeFile(new URL('index.html',base),html);
console.log('Self-contained WAF probe built.');
