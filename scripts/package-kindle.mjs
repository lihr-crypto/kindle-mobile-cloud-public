import { readFile, readdir, stat, mkdir, mkdtemp, cp, writeFile, rm, chmod } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, relative } from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { verifyNativeLayout } from '../kindle/native-viewer/verify-elf.mjs';

const project = resolve(fileURLToPath(new URL('..', import.meta.url)));
const source = join(project, 'kindle');
const output = join(project, 'public/downloads');
const archive = join(output, 'papercal-kindle.zip');
const stage = await mkdtemp(join(tmpdir(), 'papercal-kindle-package-'));

try {
  // Only our own ARM viewer is bundled; no vendor DSO, FBInk, or private data.
  const files = [
    'extensions/papercal-dashboard/config.example',
    'extensions/papercal-dashboard/menu.json',
    'extensions/papercal-dashboard/bin/dashboard.sh',
    'extensions/papercal-dashboard/bin/native.sh',
    'extensions/papercal-dashboard/bin/native-viewer',
    'extensions/papercal-dashboard/bin/toolbar.png',
    'extensions/papercal-dashboard/LICENSE.stb_image.txt',
    'documents/Dashboard.sh',
  ].sort();
  for (const file of files) {
    const sourcePath = join(source, file);
    const info = await stat(sourcePath);
    if (!info.isFile()) throw new Error(`Expected package source file: ${file}`);
    const content = await readFile(sourcePath);
    if (file.endsWith('/native-viewer')) verifyNativeLayout(content);
    if (/DEVICE_TOKEN=[a-f0-9]{64}/.test(content.toString('utf8'))) throw new Error('A real-looking device token must not enter the installation ZIP');
    const destination = join(stage, file);
    await mkdir(join(destination, '..'), { recursive: true });
    await cp(sourcePath, destination);
    await chmod(destination, file.endsWith('.sh') || file.endsWith('/native-viewer') ? 0o755 : 0o644);
  }
  await cp(join(project, 'docs/KINDLE_SETUP.md'), join(stage, 'INSTALL.zh-CN.md'));
  await writeFile(join(stage, 'README.txt'), 'Daily Kindle Dashboard\nRead INSTALL.zh-CN.md before copying files.\nCopy extensions/papercal-dashboard/ to Kindle extensions/.\nFor Scriptlet-enabled devices only, copy documents/Dashboard.sh to Kindle documents/.\nDownload personal dashboard.conf from your phone workspace separately.\nThis archive contains no tokens, personal data, or FBInk binary.\n');
  const manifestFiles = [...files, 'INSTALL.zh-CN.md', 'README.txt'];
  const hashes = await Promise.all(manifestFiles.map(async file => `${createHash('sha256').update(await readFile(join(stage, file))).digest('hex')}  ${file}`));
  await writeFile(join(stage, 'SHA256SUMS'), `${hashes.join('\n')}\n`);
  await mkdir(output, { recursive: true });
  await rm(archive, { force: true });
  // -X excludes machine-specific extra metadata. The source allowlist never includes runtime data.
  const zipped = spawnSync('zip', ['-X', '-q', archive, ...manifestFiles, 'SHA256SUMS'], { cwd: stage, encoding: 'utf8' });
  if (zipped.status !== 0) throw new Error(`zip failed: ${zipped.stderr || zipped.error?.message || zipped.status}`);
  const digest = createHash('sha256').update(await readFile(archive)).digest('hex');
  await writeFile(`${archive}.sha256`, `${digest}  ${relative(output, archive)}\n`);
  console.log(JSON.stringify({ archive, sha256: digest, files: manifestFiles.length + 1, bytes: (await stat(archive)).size }));
} finally {
  await rm(stage, { recursive: true, force: true });
}
