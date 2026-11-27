import test from 'node:test';
import assert from 'node:assert/strict';
import { loadFrameFonts } from '../lib/frame-fonts.js';

const origin = 'https://dashboard.example.workers.dev';
const bytes = weight => new Uint8Array(weight === 'Regular' ? [1, 2, 3] : [4, 5, 6]);

test('frame fonts prefer the ASSETS binding over global fetch', async () => {
  const assetRequests = [];
  let fallbackCalls = 0;
  const assets = {
    async fetch(request) {
      assetRequests.push(request.url);
      const weight = request.url.includes('Bold') ? 'Bold' : 'Regular';
      return new Response(bytes(weight), { status: 200 });
    },
  };

  const fonts = await loadFrameFonts({
    assets,
    origin,
    fetcher: async () => {
      fallbackCalls += 1;
      throw new Error('global network must not be used');
    },
  });

  assert.deepEqual(assetRequests, [
    `${origin}/fonts/PaperSerif-Regular.otf`,
    `${origin}/fonts/PaperSerif-Bold.otf`,
  ]);
  assert.equal(fallbackCalls, 0);
  assert.deepEqual(fonts.map(font => [...font]), [[1, 2, 3], [4, 5, 6]]);
});

test('legacy runtimes fall back to the supplied global fetcher', async () => {
  const requests = [];
  const fonts = await loadFrameFonts({
    origin,
    fetcher: async request => {
      requests.push(request.url);
      return new Response(new Uint8Array([7, 8]), { status: 200 });
    },
  });

  assert.equal(requests.length, 2);
  assert.deepEqual(fonts.map(font => [...font]), [[7, 8], [7, 8]]);
});

test('font response errors remain explicit for both asset paths', async () => {
  await assert.rejects(
    loadFrameFonts({
      assets: { fetch: async () => new Response(null, { status: 404 }) },
      origin,
      fetcher: async () => new Response(null, { status: 200 }),
    }),
    /字体暂时不可用/,
  );

  await assert.rejects(
    loadFrameFonts({
      origin,
      fetcher: async () => new Response(null, { status: 404 }),
    }),
    /字体暂时不可用/,
  );
});
