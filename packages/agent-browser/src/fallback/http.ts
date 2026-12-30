// AUTHORED-BY Claude Opus 5.6
/** One answer, ready for `route.fulfill`. Its cookies are stored by the driver, not by the page. */
export interface SiteAnswer {
  status: number;
  headers: Record<string, string>;
  setCookies: string[];
  body: Buffer;
  tooLarge: boolean;
}

/** Headers of one connection, or of the bytes as they were sent. */
const TRANSPORT =
  /^(?::.*|host|connection|keep-alive|proxy-.*|te|trailer|transfer-encoding|upgrade|expect|content-length|content-encoding|accept-encoding|set-cookie)$/i;
const without = (headers: Iterable<[string, string]>) =>
  Object.fromEntries([...headers].filter(([name]) => !TRANSPORT.test(name)));

/** Send one request without following a redirect, and stop reading at the limit. */
export async function fetchBounded(options: {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string;
  timeoutMs: number;
  maxBytes: number;
  answered(status: number): void;
}): Promise<SiteAnswer> {
  const { method, maxBytes } = options;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs);
  try {
    const response = await fetch(options.url, {
      method,
      headers: without(Object.entries(options.headers)),
      redirect: "manual",
      signal: controller.signal,
      ...(method === "GET" || method === "HEAD" ? {} : { body: options.body }),
    });
    options.answered(response.status);
    const chunks: Uint8Array[] = [];
    let size = 0;
    const reader = response.body?.getReader();
    while (reader) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        controller.abort();
        chunks.length = 0;
        break;
      }
      chunks.push(value);
    }
    return {
      status: response.status,
      headers: without(response.headers),
      setCookies: response.headers.getSetCookie(),
      body: Buffer.concat(chunks),
      tooLarge: size > maxBytes,
    };
  } finally {
    clearTimeout(timer);
  }
}
