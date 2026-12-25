// AUTHORED-BY Claude Opus 5.6
/**
 * Asks once how a storage works, not once per resource.
 *
 * Every change subscription and every check of a kept resource finds the storage's services
 * first, with four requests that all get the same answers. A phone watching fifty resources sent
 * hundreds of them each time the app opened, ahead of what the app itself wanted to read.
 */

/** Long enough for one burst; a service that moved is found by the next reconnect. */
export const DISCOVERY_MS = 30_000;

export function createDiscoveryMemo(
  transport: typeof fetch,
  now: () => number,
  signal: AbortSignal,
): typeof fetch {
  const answers = new Map<string, { at: number; response: Promise<Response> }>();
  return async (input, init) => {
    const request = new Request(input, init);
    request.signal.throwIfAborted();
    const shared =
      ['HEAD', 'OPTIONS'].includes(request.method) ||
      (request.method === 'GET' && new URL(request.url).pathname.includes('/.well-known/'));
    if (!shared) return transport(request);
    const key = [request.method, request.url, request.headers.get('accept')].join(' ');
    let answer = answers.get(key);
    if (!answer || now() - answer.at >= DISCOVERY_MS) {
      // Not this caller's signal: others wait for the same answer.
      const response = transport(new Request(request, { signal }));
      const asked = { at: now(), response };
      answers.set(key, asked);
      const forget = () => {
        if (answers.get(key) === asked) answers.delete(key);
      };
      void response.then((settled) => {
        if (!settled.ok && settled.status !== 404) forget();
      }, forget);
      answer = asked;
    }
    const response = (await answer.response).clone();
    request.signal.throwIfAborted();
    return response;
  };
}
