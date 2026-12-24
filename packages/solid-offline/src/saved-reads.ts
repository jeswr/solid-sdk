// AUTHORED-BY Claude Opus 5.6
/**
 * What an app reads to open, kept so that it can open without a network.
 *
 * The shared cache answers ordinary reads. Apps also ask for things it never keeps: HEADs and
 * OPTIONS, reads that insist on a fresh answer (who can open this folder?), and the storage's own
 * description. Without those an app cannot open at all. This keeps the last answer to each of
 * them, and hands them out only while `savedOnly()` holds: then every read is answered from the
 * device and nothing is sent, so no change can be decided on an old answer. While the network is
 * there, a read that insists on a fresh answer always gets one.
 */
import { IGNORE_VARY, resLike, storedHeaders } from './cache-coherence.js';
import {
  canonicalAccept,
  classifyResponse,
  keyRequest,
  requestCacheDirective,
  withCacheProvenance,
} from './cache-policy.js';
import { type MetadataStore, responseBytes, type SavedRead } from './metadata-store.js';
import { lookupRecord, withOfflineStale } from './swr.js';

export interface SavedReadsOptions {
  storageRoot: string;
  isWithinStorage(url: string): boolean;
  /** The account's store, already fenced to the live session. */
  open(): Promise<MetadataStore>;
  transport: typeof fetch;
  isOnline(): boolean;
  now(): number;
}

/** A burst of changes to one resource is read back once, after it ends. */
export const READ_BACK_MS = 2_000;

const keyOf = (method: string, url: string, accept: string) => `${method} ${url} ${accept}`;
const parentOf = (url: string) => new URL(url.endsWith('/') ? '..' : '.', url).href;
/** What a storage at the root of its server shares that root with. */
const ENDPOINT =
  /^(?:\.|(?:oidc|token|authorize|auth|login|logout|register|credentials|subscription|notifications)(?:\/|$))/i;
/** Statuses that say something lasting about a resource. Others are failures of the moment. */
const lasting = (status: number) =>
  (status >= 200 && status < 300 && status !== 206) || [403, 404, 410].includes(status);

export function createSavedReads(options: SavedReadsOptions) {
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  let closed = false;
  /** Found from the storage by clients, and public by design: no credentials pass through it. */
  const isDescription = (url: string) => {
    const { origin, pathname } = new URL(url);
    return (
      origin === new URL(options.storageRoot).origin && pathname.endsWith('/.well-known/solid')
    );
  };
  const eligible = (request: Request) =>
    !request.headers.get('range') &&
    !request.headers.get('upgrade') &&
    (options.isWithinStorage(request.url) || isDescription(request.url));
  /** The shared rules refuse sign-in endpoints by any part of their address. Within the storage
   * that would refuse a note about authors, or the wallet's `credentials/`: only the first part
   * can be an endpoint there. */
  const judged = (request: Request) => {
    const { origin, pathname, search } = new URL(request.url);
    let own = isDescription(request.url);
    try {
      const within = pathname.slice(new URL(options.storageRoot).pathname.length);
      own ||= !ENDPOINT.test(decodeURIComponent(within));
    } catch {
      // Not readable as an address: the shared rules refuse it.
    }
    return {
      url: own ? `${origin}/${search}` : request.url,
      // The rules know GET and HEAD. What a server allows is as harmless to keep as a HEAD.
      method: request.method === 'OPTIONS' ? 'HEAD' : request.method,
      headers: request.headers,
    };
  };
  /** Whether this answer may stay on the device. The shared rules decide, except that `private`
   * allows a person's own device. */
  const keepable = (request: Request, response: Response) => {
    const { reason } = classifyResponse(judged(request), resLike(response));
    return (
      ['cacheable', 'cacheable-negative', 'private'].includes(reason) ||
      (reason === 'error-status' && response.status === 410)
    );
  };
  const save = async (request: Request, response: Response) => {
    const method = request.method as SavedRead['method'];
    const accept = canonicalAccept(request.headers.get('accept'));
    const key = keyOf(method, request.url, accept);
    const store = await options.open();
    if (!keepable(request, response)) {
      // The server withdrew its permission to keep it.
      await store.updateReads(request.url, (row) => (row.key === key ? undefined : row));
      return;
    }
    const savedAt = options.now();
    const body = await responseBytes(response);
    await store.putRead({
      key,
      method,
      url: request.url,
      accept,
      status: response.status,
      headers: [...storedHeaders(response.headers)],
      body,
      savedAt,
    });
  };
  const readBack = async (url: string) => {
    timers.delete(url);
    if (closed || !options.isOnline()) return;
    for (const { method, accept } of await (await options.open()).getReads(url)) {
      const request = new Request(url, { method, headers: { accept }, cache: 'no-store' });
      const response = await options.transport(request);
      if (lasting(response.status)) await save(request, response);
      else void response.body?.cancel().catch(() => {});
    }
  };
  const schedule = (url: string) => {
    clearTimeout(timers.get(url));
    timers.set(
      url,
      setTimeout(() => void readBack(url).catch(() => {}), READ_BACK_MS),
    );
  };
  const markDue = async (url: string) => {
    const store = await options.open();
    if ((await store.updateReads(url, (row) => ({ ...row, due: true }))) && !closed) schedule(url);
  };
  /** Refused or gone: nothing read before may be shown again. */
  const forget = async (url: string) => {
    const store = await options.open();
    await store.updateReads(url, (row) => (row.status < 400 ? undefined : row));
  };
  return {
    /** Keep a live answer that the shared cache does not. Never delays or fails the read. */
    remember(request: Request, response: Response): void {
      if (!eligible(request) || response.redirected || !lasting(response.status)) return;
      if (response.status >= 400 && request.method !== 'OPTIONS')
        void forget(request.url).catch(() => {});
      const fresh = request.cache === 'no-store' || requestCacheDirective(request) === 'no-store';
      if (
        request.method === 'GET' &&
        !fresh &&
        !isDescription(request.url) &&
        !['private', 'never-cache-endpoint'].includes(
          classifyResponse(request, resLike(response)).reason,
        )
      )
        return;
      void save(request, response.clone()).catch(() => {});
    },
    /** `url` changed: read back what is kept about it. */
    changed(url: string): void {
      if (!closed) void markDue(url).catch(() => {});
    },
    /** This account changed `url` itself, which its folder shows too. */
    wrote(url: string): void {
      this.changed(url);
      if (url !== options.storageRoot) this.changed(parentOf(url));
    },
    /** Read back what an earlier page left unfinished. */
    async start(): Promise<void> {
      for (const row of await (await options.open()).getReads())
        if (row.due && !closed) schedule(row.url);
    },
    /** The newest thing known about this read, or undefined when it was never read here. */
    async answer(request: Request): Promise<Response | undefined> {
      if (!eligible(request)) return undefined;
      const store = await options.open();
      const accept = canonicalAccept(request.headers.get('accept'));
      const head = request.method === 'HEAD';
      /** What the server allows there, which no other answer says. */
      const asked = request.method === 'OPTIONS';
      // What a GET would answer describes the resource as well as its last HEAD did, and an app
      // that compares the two must see them agree.
      let found = (await store.getReads(request.url))
        .filter((row) =>
          head
            ? row.method === 'HEAD' || (row.method === 'GET' && row.accept === accept)
            : row.method === request.method && row.accept === accept,
        )
        .reduce<SavedRead | undefined>(
          (best, row) => (best && best.savedAt >= row.savedAt ? best : row),
          undefined,
        );
      const record = asked
        ? undefined
        : await lookupRecord(
            { url: request.url, method: 'GET', headers: request.headers },
            { meta: store },
          );
      let response: Response | undefined;
      if (record && record.fetchedAt >= (found?.savedAt ?? 0)) {
        response = await store.bytes.match(keyRequest(record.url, record.varyKey), IGNORE_VARY);
        if (response) found = undefined;
      }
      if (found) {
        const empty = [204, 205].includes(found.status);
        response = new Response(empty ? null : found.body, found);
      }
      if (!response) return undefined;
      const etag = response.headers.get('etag');
      if (head) return new Response(null, response);
      if (etag && request.headers.get('if-none-match') === etag)
        return new Response(null, { status: 304, headers: response.headers });
      return withOfflineStale(withCacheProvenance(response, 'stale'));
    },
    close(): void {
      closed = true;
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
    },
  };
}
