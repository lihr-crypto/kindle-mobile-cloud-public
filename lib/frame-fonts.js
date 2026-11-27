const FONT_WEIGHTS = ['Regular', 'Bold'];

/**
 * Load the fonts used by the Kindle frame renderer.
 *
 * Cloudflare Workers assets are request-scoped through the ASSETS binding. The
 * binding is preferred when present; the global fetch fallback keeps the
 * existing Sites/runtime preview path working.
 *
 * @param {{assets?: {fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>}, origin: string, fetcher?: typeof fetch}} options
 * @returns {Promise<Uint8Array[]>}
 */
export async function loadFrameFonts({ assets, origin, fetcher } = {}) {
  const fallback = fetcher ?? globalThis.fetch;
  if (typeof fallback !== 'function' && typeof assets?.fetch !== 'function') {
    throw new Error('字体加载器不可用');
  }

  return Promise.all(
    FONT_WEIGHTS.map(async (weight) => {
      const request = new Request(
        new URL(`/fonts/PaperSerif-${weight}.otf`, origin),
      );
      const response =
        typeof assets?.fetch === 'function'
          ? await assets.fetch(request)
          : await fallback(request);
      if (!response.ok) throw new Error('字体暂时不可用');
      return new Uint8Array(await response.arrayBuffer());
    }),
  );
}
