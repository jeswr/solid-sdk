// AUTHORED-BY Claude Opus 5.6
import { ResponseBodyTooLargeError } from "@jeswr/guarded-fetch";
import { createNodeGuardedFetch } from "@jeswr/guarded-fetch/node";

/** One answer, ready for `route.fulfill`. Its cookies are stored by the driver, not by the page. */
export interface SiteAnswer {
  status: number;
  headers: Record<string, string>;
  setCookies: string[];
  body: Buffer;
}
export type Send = (request: {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string;
  signal: AbortSignal;
}) => Promise<SiteAnswer | "too-large">;

/** Headers of one connection, or of the bytes as they were sent. */
const TRANSPORT =
  /^(?::.*|host|connection|keep-alive|proxy-.*|te|trailer|transfer-encoding|upgrade|expect|content-length|content-encoding|accept-encoding|set-cookie)$/i;
const without = (headers: Iterable<[string, string]>) =>
  Object.fromEntries([...headers].filter(([name]) => !TRANSPORT.test(name)));

/**
 * Send single requests of one site without following a redirect, and stop reading at the limit.
 * Connects to public addresses only, or to this machine if the site itself is on it.
 */
export function siteSender(site: { loopback: boolean; timeoutMs: number; maxBytes: number }): Send {
  const guarded = createNodeGuardedFetch({
    allowLoopback: site.loopback,
    // The driver checks each address against the site's origin, port included.
    enforcePortGate: false,
    timeoutMs: site.timeoutMs,
    maxBytes: site.maxBytes,
  });
  return async ({ url, method, headers, body, signal }) => {
    try {
      const response = await guarded(url, {
        method,
        headers: without(Object.entries(headers)),
        redirect: "manual",
        signal,
        ...(method === "GET" || method === "HEAD" ? {} : { body }),
      });
      return {
        status: response.status,
        headers: without(response.headers),
        setCookies: response.headers.getSetCookie(),
        body: Buffer.from(await response.arrayBuffer()),
      };
    } catch (error) {
      if (error instanceof ResponseBodyTooLargeError) return "too-large";
      throw error;
    }
  };
}
