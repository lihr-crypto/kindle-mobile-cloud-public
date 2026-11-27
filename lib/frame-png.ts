import wasmModule from '@resvg/resvg-wasm/index_bg.wasm';
import { initWasm, Resvg } from '@resvg/resvg-wasm';
import { loadFrameFonts } from './frame-fonts.js';
import { renderSvg } from './render-svg.js';

let ready: Promise<void> | undefined;
let fonts: Promise<Uint8Array[]> | undefined;
export async function framePng(
  page: string,
  snapshot: any,
  origin: string,
  assets?: { fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> },
) {
  ready ??= initWasm(wasmModule);
  fonts ??= loadFrameFonts({ assets, origin }).catch(error => {
    fonts = undefined;
    throw error;
  });
  await ready;
  const renderer = new Resvg(renderSvg(page, snapshot), {
    font: { fontBuffers: await fonts, defaultFontFamily: 'Noto Serif CJK SC' },
  });
  try {
    const image = renderer.render();
    try { return image.asPng(); } finally { image.free(); }
  } finally { renderer.free(); }
}
