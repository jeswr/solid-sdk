// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Fable 5.2
import { authenticatedFetch, type FetchSession } from './core/authenticated-fetch';
import { safePathUrl } from './core/class-path';
import { fetchWithRedirects } from './core/manual-redirect';
import { isTokenEndpoint } from './core/origin-policy';
import type { FormFillFetch } from './formfill-data-loader';

/** Settle with the task, or reject as soon as the signal aborts, even if the task ignores it. */
async function untilAborted<T>(signal: AbortSignal, task: () => Promise<T>): Promise<T> {
  signal.throwIfAborted();
  let onAbort = () => {};
  const aborted = new Promise<never>((_resolve, reject) => {
    onAbort = () => reject(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
  });
  try {
    const result = await Promise.race([aborted, task()]);
    signal.throwIfAborted();
    return result;
  } finally {
    signal.removeEventListener('abort', onAbort);
  }
}

/** Decode a body, stopping (and cancelling the stream) once it exceeds `maxBytes`. */
async function readText(
  response: Response,
  maxBytes: number,
  signal: AbortSignal,
): Promise<string | null> {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = '';
  try {
    for (;;) {
      const chunk = await untilAborted(signal, () => reader.read());
      if (chunk.done) return text + decoder.decode();
      bytes += chunk.value.byteLength;
      if (bytes > maxBytes) return null;
      text += decoder.decode(chunk.value, { stream: true });
    }
  } finally {
    // A no-op after a complete read; otherwise stops the download.
    void reader.cancel().catch(() => {});
  }
}

/**
 * Form-fill discovery has its own lifecycle and redirect policy. The public profile is
 * fetched without credentials; everything else goes through `authenticatedFetch`, which
 * attaches the token only on the session's allowed (pod) origins. Any failure answers
 * `{ ok: false }` with no status, so callers that need to tell "absent" from "failed" can.
 */
export function makeFormFillFetch(
  session: FetchSession,
  webId: string,
  operation: AbortSignal = new AbortController().signal,
  beforeRequest: (url: string, authenticated: boolean) => Promise<void> = async () => {},
  transport: typeof fetch = (input, init) => fetch(input, init),
): FormFillFetch {
  return async (url, useCredentials, options = {}) => {
    const accept = options.accept ?? 'text/turtle';
    const signal = options.signal ? AbortSignal.any([operation, options.signal]) : operation;
    try {
      const authenticated = useCredentials && url !== webId;
      const fetchImpl: typeof fetch = (input, init) =>
        untilAborted(signal, async () => {
          // Validate every direct send, including the destination exposed by a redirect probe.
          if (!safePathUrl(input.toString())) throw new Error('Ambiguous discovery path denied');
          await beforeRequest(input.toString(), authenticated);
          signal.throwIfAborted();
          if (isTokenEndpoint(input.toString(), session.tokenEndpoint))
            throw new Error('Token endpoint fetch denied');
          return transport(input, { ...init, credentials: 'omit', signal });
        });
      const result = authenticated
        ? await authenticatedFetch(session, {
            url,
            method: 'GET',
            headers: { Accept: accept },
            body: null,
            nonce: undefined,
            fetchImpl,
            signal,
          })
        : await fetchWithRedirects(
            { url, method: 'GET', headers: { Accept: accept } },
            async ({ url, ...init }) => ({
              response: await fetchImpl(url, { ...init, redirect: 'manual' }),
            }),
            fetchImpl,
            signal,
          );
      const { response } = result;
      await beforeRequest(result.url, authenticated);
      // PKG reads tell an absent container from a failed read, and check the media type.
      const answer = {
        ok: response.ok,
        text: '',
        url: result.url,
        status: response.status,
        contentType: response.headers.get('content-type') ?? undefined,
      };
      let text: string | null = '';
      if (!response.ok) void response.body?.cancel().catch(() => {});
      else if (options.maxBytes === undefined)
        text = await untilAborted(signal, () => response.text());
      else text = await readText(response, options.maxBytes, signal);
      await beforeRequest(result.url, authenticated);
      signal.throwIfAborted();
      return text === null ? { ...answer, ok: false, limited: true } : { ...answer, text };
    } catch {
      return { ok: false, text: '', url };
    }
  };
}
