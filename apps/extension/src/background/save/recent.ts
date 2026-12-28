// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
/**
 * What one account's saves have just read from its pod. The form opening asks for the documents
 * a save needs, so that pressing Save does not wait for them. An answer is used again for
 * {@link MAX_AGE_MS} at most, and a write forgets what it may have changed. The last check of who
 * can see a save, before anything the person wrote is sent, rests on what was read after they
 * pressed Save: an older answer only decides whether the empty file for a bookmark may be made.
 */

import { safeTargetUrl } from '../core/class-path';

/** How old an answer may be, counted from when it was asked for. */
export const MAX_AGE_MS = 60_000;
const MAX_BYTES = 1_000_000;
const MAX_FOLDERS = 10;
const MAX_ANSWERS = 96;
const MAX_TOTAL_BYTES = 4_000_000;
/** Refusals and failures are asked again; a missing document is an answer. */
const KEPT = new Set([200, 404, 410]);
const ACCESS_ACCEPT = 'text/turtle, application/ld+json;q=0.9';

interface Answer {
  readonly status: number;
  readonly statusText: string;
  readonly headers: Headers;
  readonly url: string;
  readonly redirected: boolean;
  readonly body: Uint8Array<ArrayBuffer> | null;
}
interface Held {
  readonly url: string;
  readonly at: number;
  readonly order: number;
  bytes: number;
  readonly accept: string;
  /** Undefined when the body was too large to keep: ask again. */
  readonly answer: Promise<Answer | undefined>;
}

/** One operation's way into the pod through what was read before. */
export interface PodView {
  readonly fetch: typeof fetch;
  /**
   * Ask, all at once, for what says who can see `url`: it and each folder above it, with their
   * access documents. Anything asked for before this view began is asked for again, unless
   * `older` answers that are still recent will do.
   */
  ahead(url: string, older?: boolean): void;
}

export const methodOf = (input: RequestInfo | URL, init?: RequestInit): string =>
  (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
export const addressOf = (input: RequestInfo | URL): string =>
  (input instanceof Request ? input.url : String(input)).split('#')[0];

async function take(response: Response): Promise<Answer | undefined> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = response.body?.getReader();
  for (let part = await reader?.read(); part && !part.done; part = await reader?.read()) {
    chunks.push(part.value);
    size += part.value.byteLength;
    if (size > MAX_BYTES) {
      void reader?.cancel().catch(() => {});
      return undefined;
    }
  }
  const body = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    body.set(chunk, at);
    at += chunk.byteLength;
  }
  const { status, statusText, headers, url, redirected } = response;
  return { status, statusText, headers, url, redirected, body: response.body && body };
}

/** A fresh response for each reader. The address it came from is kept, as RDF is read against it. */
function give({ body, url, redirected, ...init }: Answer): Response {
  return Object.defineProperties(new Response(body?.slice(), init), {
    url: { value: url },
    redirected: { value: redirected },
  });
}

/** Whether an answer to one Accept header also answers another. */
function suits(answer: Answer, held: string, wanted: string): boolean {
  return (
    held === wanted ||
    answer.status !== 200 ||
    (/^text\/turtle\b/i.test(answer.headers.get('content-type') ?? '') &&
      (!wanted || /text\/turtle|\*\/\*/i.test(wanted)))
  );
}

function untilAborted<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    if (signal.aborted) return abort();
    signal.addEventListener('abort', abort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}

export class RecentReads {
  private readonly held = new Map<string, Held>();
  // Two different checks can start in the same millisecond. Only the order proves freshness.
  private order = 0;
  private bytes = 0;
  private drop(key: string): void {
    this.bytes -= this.held.get(key)?.bytes ?? 0;
    this.held.delete(key);
  }

  private trim(): void {
    for (const key of this.held.keys()) {
      if (this.held.size <= MAX_ANSWERS && this.bytes <= MAX_TOTAL_BYTES && this.recent(key)) break;
      this.drop(key);
    }
  }

  /** What this server adds to an address to name its access document. Only ever a guess. */
  private suffix: string | undefined;

  private ask(send: typeof fetch, method: string, url: string, headers: Headers): Held {
    const key = `${method} ${url}`;
    // No reader's own time limit applies, because others may be waiting for the same answer.
    const answer = send(url, { method, headers, redirect: 'error' }).then(take);
    const held = {
      url,
      at: Date.now(),
      order: ++this.order,
      bytes: 0,
      accept: headers.get('accept') ?? '',
      answer,
    };
    this.drop(key);
    this.held.set(key, held);
    this.trim();
    const drop = () => this.held.get(key) === held && this.drop(key);
    answer.then((got) => {
      if (this.held.get(key) !== held) return;
      if (!got || !KEPT.has(got.status) || got.redirected) return drop();
      held.bytes = got.body?.byteLength ?? 0;
      this.bytes += held.bytes;
      this.trim();
      this.learn(url, got.headers);
    }, drop);
    return held;
  }

  private learn(url: string, headers: Headers): void {
    const target = /<([^<>]*)>\s*;\s*rel="?acl"?/i.exec(headers.get('link') ?? '')?.[1];
    if (!url.endsWith('/') || !target || !URL.canParse(target, url)) return;
    const { href } = new URL(target, url);
    if (href.startsWith(url) && /^\.[a-z]{1,16}$/i.test(href.slice(url.length)))
      this.suffix = href.slice(url.length);
  }

  private recent(key: string, since = 0): Held | undefined {
    const held = this.held.get(key);
    const age = held ? Date.now() - held.at : -1;
    return held && age >= 0 && age <= MAX_AGE_MS && held.order >= since ? held : undefined;
  }

  /** A write changes the resource, what is in it and the folders above; a rule can change all. */
  private forget(url: string): void {
    const rule = this.suffix !== undefined && url.endsWith(this.suffix);
    for (const [key, held] of this.held)
      if (rule || held.url.startsWith(url) || url.startsWith(held.url)) this.drop(key);
  }

  /**
   * `send` is one operation's own fetch, with its token, its checks and its limits. A `fresh`
   * view uses only what was asked for since it began.
   */
  view(root: string, send: typeof fetch, fresh = false): PodView {
    const began = this.order + 1;
    let reservedAt = 0;
    let reservation: string | undefined;
    let readBack: string | undefined;
    const created = new Set<string>();
    const inside = (url: string) => url.startsWith(root) && safeTargetUrl(url)?.href === url;
    const ahead = (from: string, older = false) => {
      if (!inside(from)) return;
      // The actual policy link may differ from the guess. Apply the same boundary to
      // every subsequent read, including access documents at unexpected addresses.
      if (!older) fresh = true;
      const since = reservedAt || (fresh ? began : 0);
      let url = from;
      for (let level = 0; level < MAX_FOLDERS; level++) {
        const at = url;
        const access = (suffix: string | undefined) => {
          const wanted = suffix && `GET ${at}${suffix}`;
          if (wanted && !this.recent(wanted, since))
            this.ask(send, 'GET', at + suffix, new Headers({ accept: ACCESS_ACCEPT }));
        };
        const head = this.recent(`HEAD ${at}`, since) ?? this.ask(send, 'HEAD', at, new Headers());
        if (this.suffix) access(this.suffix);
        else head.answer.then(() => access(this.suffix)).catch(() => {});
        if (at === root) return;
        url = new URL(at.endsWith('/') ? '../' : './', at).href;
      }
    };
    const fetch: typeof globalThis.fetch = async (input, init) => {
      const method = methodOf(input, init);
      const url = addressOf(input);
      if (method === 'OPTIONS') return send(input, init);
      if (method !== 'GET' && method !== 'HEAD') {
        let response: Response;
        try {
          response = await send(input, init);
        } finally {
          // Whatever was read before this answer came may be from before the write.
          this.forget(url);
          fresh = true;
        }
        // A bookmark or recipe fills its own empty reservation. Without a PUT
        // ETag the storage client wants a version, and Undo needs the contents.
        readBack =
          method === 'PUT' && url === reservation && response.ok && !response.headers.has('etag')
            ? url
            : undefined;
        const place = response.headers.get('location');
        const made =
          response.status !== 201
            ? undefined
            : method === 'PUT'
              ? url
              : place && URL.canParse(place, url) && new URL(place, url).href;
        // An empty file or folder is checked next. For a populated document, wait
        // for a confirmation read. Most are the final write of a save.
        if (made && inside(made) && (method === 'PUT' || made.startsWith(url))) {
          // The new resource may inherit from any ancestor. Even the root's policy
          // or an unrelated-looking ACL link can have changed during creation.
          if (method === 'POST') {
            reservedAt = this.order + 1;
            reservation = made;
            ahead(made);
            this.ask(send, 'GET', made, new Headers({ accept: 'text/turtle' }));
          } else if (made.endsWith('/')) ahead(made);
          else created.add(made);
        }
        return response;
      }
      const request = new Request(input, init);
      request.signal.throwIfAborted();
      const plain = ['range', 'if-match', 'if-none-match', 'if-modified-since'].every(
        (name) => !request.headers.has(name),
      );
      if (!plain) return send(input, init);
      if (method === 'HEAD' && readBack === url) {
        // Use one fresh GET for both. Only the full comparison can authorize Undo.
        readBack = undefined;
        const read = this.ask(send, 'GET', url, new Headers({ accept: 'text/turtle' }));
        const answer = await untilAborted(read.answer, request.signal);
        if (answer) return give({ ...answer, body: null });
      }
      // A destination check starts with HEAD and can revisit a document
      // (e.g. a new Type Index). A GET alone for Undo needs no parent rules.
      if (
        created.size &&
        (method === 'HEAD' || (created.has(url) && this.recent(`HEAD ${url}`, began)))
      )
        ahead(url);
      const accept = request.headers.get('accept') ?? '';
      const known = this.recent(`${method} ${url}`, fresh ? began : 0);
      const held = known ?? this.ask(send, method, url, request.headers);
      const answer = await untilAborted(held.answer, request.signal);
      if (reservedAt && method === 'HEAD' && held.order >= reservedAt && answer) {
        // A policy need not follow the guessed suffix. Invalidate old linked
        // answers only, leaving unrelated reads (e.g. other collections) alone.
        for (const [, target] of (answer.headers.get('link') ?? '').matchAll(/<([^<>]*)>/g)) {
          if (!URL.canParse(target, url)) continue;
          const key = `GET ${addressOf(new URL(target, url))}`;
          const linked = this.held.get(key);
          if (linked && linked.order < reservedAt) this.drop(key);
        }
      }
      return answer && suits(answer, held.accept, accept) ? give(answer) : send(input, init);
    };
    return { fetch, ahead };
  }
}
