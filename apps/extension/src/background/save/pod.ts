// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
/**
 * One account's pod, opened for a save the person asked for. Everything goes through
 * `authenticatedFetch`, so the token keeps the same rules as every other request: allowed
 * origins only, never the token endpoint, never cleartext, a live session check before each
 * send. The Suite's own packages do the reading and writing on top of it.
 */
import { parseRdfSync } from '@jeswr/fetch-rdf';
import { Agent } from '@solid/object';
import { DataFactory } from 'n3';
import { authenticatedFetch, type FetchSession } from '../core/authenticated-fetch';
import { safePathUrl } from '../core/class-path';
import { isLoopbackHost, isTokenEndpoint, isValidClientIdUrl } from '../core/origin-policy';
import { NoAnswerError, SaveError, saveErrorCode } from './errors';
import type { PodView, RecentReads } from './recent';

const MAX_PROFILE_BYTES = 1_000_000;
const MAX_BODY_BYTES = 1_500_000;
const PROFILE_TIMEOUT_MS = 10_000;
const REQUEST_TIMEOUT_MS = 20_000;
const MAX_ANCESTORS = 10;
const PIM_STORAGE = 'http://www.w3.org/ns/pim/space#Storage';

export interface SavePod {
  readonly webId: string;
  readonly storageUrl: string;
  readonly fetch: typeof fetch;
  readonly signal: AbortSignal;
  /** What this account's saves read a moment ago. `fetch` itself always asks the pod. */
  readonly reads?: RecentReads;
  readonly ahead?: PodView['ahead'];
}

/** The same pod, with `fetch` answering from what was just read, or read from now on. */
export function quickly(pod: SavePod, fresh = false): SavePod {
  return pod.reads ? { ...pod, ...pod.reads.view(pod.storageUrl, pod.fetch, fresh) } : pod;
}

export interface SavePodOptions {
  readonly session: FetchSession;
  readonly webId: string;
  /** The account's pod origins, without the issuer's. */
  readonly podOrigins: ReadonlySet<string>;
  readonly signal: AbortSignal;
  /** Rejects once the account's session was replaced, signed out or removed. */
  readonly current: () => Promise<void>;
  /** Pick credentials before signing. The live check belongs to that exact request. */
  readonly forRequest?: () => Promise<Pick<SavePodOptions, 'session' | 'current'>>;
  /** A storage this worker already found for the same session. */
  readonly storageUrl?: string;
  readonly transport?: typeof fetch;
}

async function boundedText(response: Response, max: number): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return '';
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = '';
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) return text + decoder.decode();
      bytes += chunk.value.byteLength;
      if (bytes > max) throw new SaveError('no-storage');
      text += decoder.decode(chunk.value, { stream: true });
    }
  } finally {
    void reader.cancel().catch(() => {});
  }
}

/** A storage address the token may be sent to: a plain folder over https, or dev loopback. */
function storageFolder(value: string): string | undefined {
  if (!isValidClientIdUrl(value) || !safePathUrl(value)) return undefined;
  const url = new URL(value);
  if (url.username || url.password || url.search || url.hash) return undefined;
  if (!url.pathname.endsWith('/')) return undefined;
  return url.href;
}

/** The storages a profile lists for exactly this WebID. */
export function listedStorages(webId: string, document: string, turtle: string): string[] {
  const dataset = parseRdfSync(turtle, { baseIRI: document });
  const agent = new Agent(DataFactory.namedNode(webId), dataset, DataFactory);
  try {
    const local = isLoopbackHost(new URL(webId).hostname);
    return [...agent.storageUrls].flatMap((value) => {
      const folder = storageFolder(value);
      // Only a development account on this computer may keep its pod on this computer.
      return folder && (local || !isLoopbackHost(new URL(folder).hostname)) ? [folder] : [];
    });
  } catch {
    // The typed accessor rejects a literal among the storages; treat that as none listed.
    return [];
  }
}

function saysStorage(response: Response): boolean {
  return (response.headers.get('link') ?? '')
    .split(',')
    .some((link) => link.includes(`<${PIM_STORAGE}>`) && /;\s*rel="?type"?/i.test(link));
}

/** The credentialed fetch the Suite's packages use. It never answers for another origin. */
export function podFetch(
  options: Omit<SavePodOptions, 'podOrigins' | 'storageUrl'>,
  allowedOrigins: ReadonlySet<string>,
): typeof fetch {
  const { webId, signal } = options;
  const transport = options.transport ?? ((input, init) => fetch(input, init));
  const profile = webId.split('#')[0];
  const nonces = new Map<string, string>();
  return async (input, init) => {
    const request = new Request(input, init);
    const url = request.url.split('#')[0];
    const target = new URL(url);
    const read = request.method === 'GET' || request.method === 'HEAD';
    const owned = allowedOrigins.has(target.origin);
    // The public profile can live elsewhere; it is the only thing read from another origin,
    // and `authenticatedFetch` attaches no token there.
    if (!owned && !(read && url === profile)) throw new TypeError('Outside this pod');
    if (!safePathUrl(url) || isTokenEndpoint(url, options.session.tokenEndpoint))
      throw new TypeError('Address refused');
    let body: Uint8Array<ArrayBuffer> | null = null;
    if (!read && request.body !== null) {
      body = new Uint8Array(await request.arrayBuffer());
      if (body.byteLength > MAX_BODY_BYTES) throw new RangeError('Too large to save');
    }
    const bounded = AbortSignal.any([
      signal,
      request.signal,
      AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    ]);
    bounded.throwIfAborted();
    const { session, current } = options.forRequest ? await options.forRequest() : options;
    bounded.throwIfAborted();
    const result = await authenticatedFetch(
      { ...session, allowedOrigins },
      {
        url,
        method: request.method,
        headers: Object.fromEntries(request.headers.entries()),
        body,
        nonce: nonces.get(target.origin),
        signal: bounded,
        authorize: async (hop) => {
          if (!owned || !allowedOrigins.has(new URL(hop).origin)) {
            if (hop.split('#')[0] !== profile) throw new TypeError('Outside this pod');
          }
          await current();
        },
        // Access checks and conditional writes need what the pod holds now, not a cached copy.
        fetchImpl: async (hop, hopInit) => {
          const response = await transport(hop, {
            ...hopInit,
            cache: 'no-store',
            credentials: 'omit',
          }).catch((cause) => {
            signal.throwIfAborted();
            throw new NoAnswerError('No answer', { cause });
          });
          // Refuse before the redirect helper probes or signs a second address.
          // Another resource's ETag or 404 cannot stand in for this one.
          if (
            (!read || request.redirect !== 'follow') &&
            (response.type === 'opaqueredirect' ||
              response.redirected ||
              (response.url && response.url.split('#')[0] !== url))
          ) {
            void response.body?.cancel().catch(() => {});
            throw new TypeError('Redirect refused');
          }
          return response;
        },
      },
    );
    if (result.nonce) nonces.set(new URL(result.url).origin, result.nonce);
    return result.response;
  };
}

/**
 * Find the pod the way the Suite does: the storage the person's own profile lists, else the
 * nearest folder above the profile whose server says it is a storage. A listed storage may be
 * on another host than the profile (several providers do this), so its origin joins the allowed
 * ones for this save only, over https. The profile is the same document that already decides
 * which provider may sign the person in.
 */
export async function openSavePod(options: SavePodOptions): Promise<SavePod> {
  const { webId, podOrigins, signal } = options;
  const open = (storageUrl: string): SavePod => ({
    webId,
    storageUrl,
    signal,
    fetch: podFetch(options, new Set([...podOrigins, new URL(storageUrl).origin])),
  });
  if (options.storageUrl) return open(options.storageUrl);

  const transport = options.transport ?? ((input, init) => fetch(input, init));
  const document = webId.split('#')[0];
  await options.current();
  const response = await transport(document, {
    headers: { Accept: 'text/turtle' },
    credentials: 'omit',
    cache: 'no-store',
    signal: AbortSignal.any([signal, AbortSignal.timeout(PROFILE_TIMEOUT_MS)]),
  }).catch(() => {
    signal.throwIfAborted();
    throw new SaveError('unreachable');
  });
  if (!response.ok || (response.url && !isValidClientIdUrl(response.url))) {
    void response.body?.cancel().catch(() => {});
    // A profile which answered with a refusal is not a lost connection.
    const code = saveErrorCode(response);
    throw new SaveError(code === 'failed' ? 'no-storage' : code);
  }
  const profileText = await boundedText(response, MAX_PROFILE_BYTES);
  let listed: string[] = [];
  try {
    listed = listedStorages(webId, response.url || document, profileText);
  } catch {
    // An unreadable profile lists nothing; the folders above it can still answer.
  }
  const chosen = listed.find((storage) => podOrigins.has(new URL(storage).origin)) ?? listed.at(0);
  if (chosen) return open(chosen);

  const probe = podFetch(options, podOrigins);
  const base = new URL(document);
  if (!podOrigins.has(base.origin)) throw new SaveError('no-storage');
  let folder = new URL('.', base);
  for (let level = 0; level < MAX_ANCESTORS; level++) {
    const answer = await probe(folder.href, { method: 'HEAD', redirect: 'error' }).catch(() => {
      signal.throwIfAborted();
      return undefined;
    });
    if (answer?.ok && saysStorage(answer)) {
      const storage = storageFolder(folder.href);
      if (storage) return open(storage);
    }
    if (folder.pathname === '/') break;
    folder = new URL('..', folder);
  }
  throw new SaveError('no-storage');
}
