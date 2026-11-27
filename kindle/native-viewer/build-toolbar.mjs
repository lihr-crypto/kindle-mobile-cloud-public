import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { initWasm, Resvg } from '@resvg/resvg-wasm';

const here = dirname(fileURLToPath(import.meta.url));
const project = resolve(here, '../..');
const output = resolve(project, 'kindle/extensions/papercal-dashboard/bin/toolbar.png');
const wasmPath = resolve(project, 'node_modules/@resvg/resvg-wasm/index_bg.wasm');
const fontPath = resolve(project, 'public/fonts/PaperSerif-Bold.otf');

const WIDTH = 1072;
const HEIGHT = 128;
const FONT_SIZE = 36;
const labels = ['天气', '事项', '手机选页', '刷新', '浏览器', '退出'];

function escapeXml(value) {
  return value.replace(/[&<>"']/g, character => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&apos;',
  })[character]);
}

function toolbarSvg() {
  const boundaries = labels.map((_, index) => Math.floor(index * WIDTH / labels.length));
  boundaries.push(WIDTH);

  const separators = boundaries.slice(1, -1)
    .map(x => `<line x1="${x + 0.5}" y1="0.5" x2="${x + 0.5}" y2="${HEIGHT - 0.5}"/>`)
    .join('');
  const text = labels.map((label, index) => {
    const center = (boundaries[index] + boundaries[index + 1]) / 2;
    return `<text x="${center}" y="${HEIGHT / 2}" text-anchor="middle" dominant-baseline="central">${escapeXml(label)}</text>`;
  }).join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}" shape-rendering="crispEdges">` +
    `<rect width="${WIDTH}" height="${HEIGHT}" fill="#fff"/>` +
    `<g fill="#000" font-family="Noto Serif CJK SC" font-size="${FONT_SIZE}px" font-weight="700" text-rendering="geometricPrecision">${text}</g>` +
    `<g fill="none" stroke="#000" stroke-width="1">` +
      `<line x1="0" y1="0.5" x2="${WIDTH}" y2="0.5"/>` +
      `<line x1="0" y1="${HEIGHT - 0.5}" x2="${WIDTH}" y2="${HEIGHT - 0.5}"/>` +
      separators +
    `</g>` +
  `</svg>`;
}

const [wasm, font] = await Promise.all([readFile(wasmPath), readFile(fontPath)]);
await initWasm(wasm);

const renderer = new Resvg(toolbarSvg(), {
  font: {
    fontBuffers: [font],
    defaultFontFamily: 'Noto Serif CJK SC',
  },
});
try {
  const image = renderer.render();
  try {
    if (image.width !== WIDTH || image.height !== HEIGHT) {
      throw new Error(`Unexpected toolbar dimensions: ${image.width}x${image.height}`);
    }
    await mkdir(dirname(output), { recursive: true });
    await writeFile(output, image.asPng());
  } finally {
    image.free();
  }
} finally {
  renderer.free();
}

console.log(`Wrote ${output} (${WIDTH}x${HEIGHT})`);
