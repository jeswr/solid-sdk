// AUTHORED-BY Claude Opus 5.6
/**
 * What an app reads to open, kept so that it can open without a network.
 *
 * The shared cache answers ordinary reads. Apps also ask for things it never keeps: HEADs and
 * OPTIONS, reads that insist on a fresh answer (who can open this folder?), and the storage's own
 * description. Without those an app cannot open at all. This keeps the last answer to each of
 * them, and hands them out only while `savedOnly()` holds: then every read is answered from the
 * device and no change is sent. The session ends with it, because apps remember what they learnt
 * from an answer. While the network is there, a read that insists on a fresh answer always gets one.
 */
import { IGNORE_VARY, resLike, storedHeaders } from './cache-coherence.js';
import {
  canonicalAccept,
  classifyResponse,
  keyRequest,
  requestCacheDirective,
  withCacheProvenance,
} from './cache-policy.js';
import { purge } from './invalidation.js';
import { type MetadataStore, responseBytes, type SavedRead } from './metadata-store.js';
import { lookupRecord, withOfflineStale } from './swr.js';

export interface SavedReadsOptions {
  storageRoot: string;
  isWithinStorage(url: string): boolean;
  /** The account's store, already fenced to the live session. */
  open(): Promise<MetadataStore>;
  /** Reads of this address that are under way may bring something older: they start again. */
  overtake(url: string): void;
  /** Ask the server about the shared cache's own copy of this address. */
  refresh(url: string): Promise<void>;
  transport: typeof fetch;
  isOnline(): boolean;
  now(): number;
}

/** A burst of changes to one resource is read back once, after it ends. */
export const READ_BACK_MS = 2_000;

/** What an app has not read for this long is not kept any more, nor the oldest beyond the size. */
const KEPT_MS = 90 * 24 * 60 * 60_000;
const KEPT_BYTES = 100 * 1024 * 1024;

const keyOf = (method: string, url: string, accept: string) => `${method} ${url} ${accept}`;
const sameBytes = (one: ArrayBuffer, other: ArrayBuffer) => {
  const [a, b] = [new Uint8Array(one), new Uint8Array(other)];
  return a.length === b.length && a.every((byte, index) => byte === b[index]);
};
const parentOf = (url: string) => new URL(url.endsWith('/') ? '..' : '.', url).href;
/** What a storage at the root of its server shares that root with. */
const ENDPOINT =
  /^(?:\.|(?:oidc|token|authorize|auth|login|logout|register|credentials|subscription|notifications)(?:\/|$)|(?:idp|oauth2?|connect|api|realms)\/(?:.*\/)?(?:token|introspect|authorize|auth|login|logout|register|session|userinfo)(?:\/|$))/i;
/** Statuses that say something lasting about a resource. Others are failures of the moment. */
const lasting = (status: number) =>
  (status >= 200 && status < 300 && status !== 206) || [403, 404, 410].includes(status);

/** Documents that say who can read something, by address or by what is in them. */
const ACCESS_ADDRESS = /(?:\.(?:acl|acr)|\?ext=acr)$/;
const ACCESS_TERMS = /http:\/\/www\.w3\.org\/ns\/(?:auth\/acl|solid\/acp)#/;

interface HandedOut {
  request: Request;
  status: number;
  etag: string | null;
  /** What the server said this account and everyone else may do there, where it says so. */
  allowed: string | null;
  body: ArrayBuffer;
  /** An access document, which must be the same altogether. */
  rules: boolean;
}

export function createSavedReads(options: SavedReadsOptions) {
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  let closed = false;
  // Answers are applied in the order their requests were sent, whenever their bodies arrive: a
  // slow answer from before a refusal must not bring back what the refusal removed.
  let sent = 0;
  const applied = new Map<string, number>();
  const refused = new Map<string, number>();
  /** The newest read of each address that says whether it may be read. */
  const answered = new Map<string, number>();
  /** The last change known of, by address. An answer asked for before it is still to be read back. */
  const changedAt = new Map<string, number>();
  const overtaken = (key: string, url: string, ticket: number) =>
    ticket < (applied.get(key) ?? 0) || ticket < (refused.get(url) ?? 0);
  /** The access documents answered from the device, which an app may still go by. */
  const handedOut = new Map<string, HandedOut>();
  /** Where answers said their access document is, which servers name as they like. */
  const accessDocuments = new Set<string>();
  const noteHandedOut = async (request: Request, response: Response) => {
    for (const [, target, parameters] of (response.headers.get('link') ?? '').matchAll(
      /<([^>]*)>([^<]*)/g,
    ))
      if (/;\s*rel="?[^"]*(?:\bacl\b|acp#accessControl)/.test(parameters as string))
        accessDocuments.add(new URL(target as string, request.url).href);
    const body = await response.clone().arrayBuffer();
    const allowed = response.headers.get('wac-allow');
    const rules =
      accessDocuments.has(request.url) ||
      ACCESS_ADDRESS.test(request.url) ||
      ACCESS_TERMS.test(new TextDecoder().decode(body));
    // Apps also ask with a HEAD who may do what, without reading the rules.
    if (rules || (allowed !== null && request.method === 'HEAD'))
      handedOut.set(`${request.method} ${request.url} ${request.headers.get('accept')}`, {
        request: new Request(request.url, {
          method: request.method,
          headers: { accept: request.headers.get('accept') ?? '*/*' },
          cache: 'no-store',
        }),
        status: response.status,
        etag: response.headers.get('etag'),
        allowed,
        body,
        rules,
      });
  };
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
  const save = async (request: Request, response: Response, ticket: number) => {
    const method = request.method as SavedRead['method'];
    const accept = canonicalAccept(request.headers.get('accept'));
    const { url } = request;
    const key = keyOf(method, url, accept);
    if (overtaken(key, url, ticket)) return;
    applied.set(key, ticket);
    // What a server allows on an address says nothing about reading it.
    if (method !== 'OPTIONS') answered.set(url, Math.max(ticket, answered.get(url) ?? 0));
    const store = await options.open();
    if (!keepable(request, response)) {
      // The server withdrew its permission to keep it.
      await store.updateReads(url, (row) => (row.key === key ? undefined : row));
      return;
    }
    const savedAt = options.now();
    const body = await responseBytes(response);
    if (overtaken(key, url, ticket)) return;
    const due = ticket < (changedAt.get(url) ?? 0);
    await store.putRead({
      key,
      method,
      url,
      accept,
      status: response.status,
      headers: [...storedHeaders(response.headers)],
      body,
      savedAt,
      ...(due && { due }),
    });
    if (due) schedule(url);
  };
  /** Refused or gone: nothing read before may be shown again, whoever kept it. */
  const forget = async (url: string, ticket: number) => {
    // A newer answer already says otherwise.
    if (ticket < (answered.get(url) ?? 0)) return;
    refused.set(url, Math.max(ticket, refused.get(url) ?? 0));
    options.overtake(url);
    const store = await options.open();
    await store.updateReads(url, (row) => (row.status < 400 ? undefined : row));
    const read = ({ status }: { status: number }) => status < 400;
    if ((await store.getByUrl(url)).some(read))
      await purge(url, { cache: store.bytes, meta: store, storage: options }, read);
  };
  const readBack = async (url: string) => {
    timers.delete(url);
    if (closed || !options.isOnline()) return;
    const store = await options.open();
    for (const { method, accept } of await store.getReads(url)) {
      const request = new Request(url, { method, headers: { accept }, cache: 'no-store' });
      const ticket = ++sent;
      const response = await options.transport(request);
      if (lasting(response.status)) {
        if (response.status >= 400 && method !== 'OPTIONS') await forget(url, ticket);
        await save(request, response, ticket);
      } else void response.body?.cancel().catch(() => {});
    }
    // A change notice usually brought the shared copy up to date already.
    if ((await store.getByUrl(url)).some(({ fetchedAt }) => fetchedAt === 0))
      await options.refresh(url);
  };
  const schedule = (url: string) => {
    clearTimeout(timers.get(url));
    timers.set(
      url,
      setTimeout(() => void readBack(url).catch(() => {}), READ_BACK_MS),
    );
  };
  /** `own`: this account made the change, so the shared copy is known to be old as well. */
  const markDue = async (url: string, own: boolean) => {
    changedAt.set(url, ++sent);
    if (own) options.overtake(url);
    const store = await options.open();
    let kept = await store.updateReads(url, (row) => ({ ...row, due: true }));
    if (own)
      for (const record of await store.getByUrl(url))
        if (record.status < 400) {
          kept++;
          await store.put({ ...record, fetchedAt: 0 });
        }
    if (kept) schedule(url);
  };
  return {
    /** Call when a read is sent, for `remember`. */
    sending: () => ++sent,
    /** Keep a live answer that the shared cache does not. Never delays or fails the read. */
    remember(request: Request, response: Response, ticket: number): void {
      if (!eligible(request) || response.redirected || !lasting(response.status)) return;
      if (response.status >= 400 && request.method !== 'OPTIONS')
        void forget(request.url, ticket).catch(() => {});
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
      void save(request, response.clone(), ticket).catch(() => {});
    },
    /** `url` changed: read back what is kept about it. */
    changed(url: string): void {
      if (!closed) void markDue(url, false).catch(() => {});
    },
    /** `url` was deleted: drop what is kept about it. */
    deleted(url: string): void {
      if (!closed) void forget(url, ++sent).catch(() => {});
    },
    /** This account changed `url` itself, or may have, which its folder shows too. */
    wrote(url: string, deleted = false): void {
      if (closed) return;
      if (deleted) this.deleted(url);
      else void markDue(url, true).catch(() => {});
      if (url !== options.storageRoot) void markDue(parentOf(url), true).catch(() => {});
    },
    /** Read back what an earlier page, or one without a network, left unfinished. */
    async start(): Promise<void> {
      const store = await options.open();
      for (const url of await store.pruneReads(options.now() - KEPT_MS, KEPT_BYTES)) schedule(url);
    },
    /**
     * Whether who can read what is still as the device said while it had only saved answers. Apps
     * remember those answers. Rejects when the server cannot be asked now.
     */
    async stillTrue(): Promise<boolean> {
      const all = [...handedOut];
      // A few at a time, as the app is reading as well.
      const next = async (): Promise<boolean> => {
        const entry = all.shift();
        if (!entry) return true;
        const [key, { request, status, etag, allowed, body, rules }] = entry;
        const now = await options.transport(request.clone());
        // A failure of the moment says nothing about access: ask again later.
        if (!lasting(now.status)) throw new TypeError('Failed to fetch');
        const same =
          now.status === status &&
          (allowed === null || now.headers.get('wac-allow') === allowed) &&
          (!rules ||
            (etag !== null && now.headers.get('etag') === etag) ||
            (request.method === 'GET' && sameBytes(await now.arrayBuffer(), body)) ||
            status >= 400);
        if (same) handedOut.delete(key);
        return same && next();
      };
      return (await Promise.all(Array.from({ length: 6 }, next))).every(Boolean);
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
      if (!asked) await noteHandedOut(request, response);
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
