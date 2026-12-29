// AUTHORED-BY Codex GPT-6.1-Sol
import { fetchRdf, RdfFetchError } from "@jeswr/fetch-rdf";
import { RedirectRefusedError } from "@jeswr/guarded-fetch";
import { DataFactory } from "n3";
import type { NotifyResult } from "./client.js";
import {
  type ClientTransportOptions,
  clientFetch,
  isLoopbackHostname,
  NotifyTargetError,
} from "./security/clientFetch.js";

/** One discovery outcome: an inbox, or `inbox: null` with the reason it could not be used. */
export type InboxDiscovery = Pick<NotifyResult, "inbox" | "reason" | "status">;
type Discovery = InboxDiscovery;
const INBOX_TTL_MS = 10 * 60 * 1_000;
/** Same-origin profile redirects followed, each hop through the full guarded transport. */
export const MAX_PROFILE_REDIRECTS = 3;
const LDP_INBOX = DataFactory.namedNode("http://www.w3.org/ns/ldp#inbox");

/** Require an absolute HTTPS destination without credentials; preserve RDF identity lexically. */
export function httpsIri(value: string, devLoopback = false): string {
  const url = new URL(value);
  const localHttp = devLoopback && url.protocol === "http:" && isLoopbackHostname(url.hostname);
  if (
    (!localHttp && url.protocol !== "https:") ||
    url.username ||
    url.password ||
    value.trim() !== value
  ) {
    throw new TypeError("Expected an HTTPS IRI without credentials");
  }
  return value;
}

/**
 * A refused redirect that may be followed: it names a `Location` on the same origin as the
 * request (so the hop cannot reach a host the request could not) and passes the same scheme
 * rules. Browser opaque redirects carry no Location and are never followed. The Location is the
 * guard's sanitised copy: its query and fragment are dropped, so a redirect to `/card?v=2` is
 * followed to `/card`.
 */
function sameOriginRedirect(error: unknown, from: string, devLoopback?: boolean): string | null {
  // fetch-rdf wraps every transport failure, keeping the refusal as its cause.
  const refused =
    error instanceof RdfFetchError && error.cause instanceof RedirectRefusedError
      ? error.cause
      : null;
  // The guard replaces a malformed or non-HTTP(S) Location with a placeholder such as
  // `(invalid URL)`; resolving that would request a literal path, so it is never followed.
  if (!refused?.location || refused.location.startsWith("(")) return null;
  let target: URL;
  try {
    target = new URL(refused.location, from);
    httpsIri(target.href, devLoopback);
  } catch {
    return null;
  }
  if (target.origin !== new URL(from).origin) return null;
  target.hash = "";
  return target.href === from ? null : target.href;
}

/** Options that partition the discovery cache. `webId` is the caller's session identity. */
export type InboxDiscoveryOptions = ClientTransportOptions & {
  clock?: () => number;
  webId?: string;
};

type Discover = (webId: string) => Promise<Discovery>;
// Transport identity is the session boundary. Clock and pinning assertions are also isolated.
const sessions = new WeakMap<
  typeof fetch,
  Map<typeof fetch | undefined, WeakMap<() => number, Map<string, Discover>>>
>();

/**
 * Discover recipients' inboxes, sharing a ten-minute cache with other readers and senders over
 * the same transport, clock, session WebID and policy. The bare global fetch identifies no
 * session (an auth library may patch it for whoever is signed in), so without a session
 * `webId` it gets a cache private to this call (int10 615-F4).
 */
export function inboxDiscovery(options: InboxDiscoveryOptions): Discover {
  const clock = options.clock ?? Date.now;
  const shared = options.webId !== undefined || options.fetch !== globalThis.fetch;
  let transports = sessions.get(options.fetch);
  if (!transports) {
    transports = new Map();
    sessions.set(options.fetch, transports);
  }
  let clocks = transports.get(options.pinningFetch);
  if (!clocks) {
    clocks = new WeakMap();
    transports.set(options.pinningFetch, clocks);
  }
  let policies = clocks.get(clock);
  if (!policies) {
    policies = new Map();
    clocks.set(clock, policies);
  }
  // DNS seam calls do not share discovery with other resolver functions.
  const policyKey = JSON.stringify([
    options.devLoopback,
    options.ownStorageRoots ?? [],
    options.webId,
  ]);
  const cacheable = shared && options.dnsLookup === undefined;
  const existing = cacheable ? policies.get(policyKey) : undefined;
  if (existing) return existing;
  const fetcher = clientFetch(options);
  const cache = new Map<string, { expires: number; result: Promise<Discovery> }>();
  async function discover(webId: string): Promise<Discovery> {
    let lws = false;
    try {
      let profile: URL;
      try {
        profile = new URL(httpsIri(webId, options.devLoopback));
      } catch {
        return { inbox: null, reason: "invalid-target" };
      }
      profile.hash = "";
      const read = (url: string) =>
        fetchRdf(url, {
          fetch: async (input, init) => {
            const response = await fetcher(input, init);
            lws =
              response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() ===
              "application/lws+json";
            return response;
          },
        });
      // The transport refuses every redirect. A WebID document that moves within its own
      // origin (`/alice` to `/alice/profile/card`) is re-requested through the same guarded
      // transport, so each hop is validated afresh; cross-origin hops stay refused (615-F5).
      let target = profile.href;
      let fetched: Awaited<ReturnType<typeof read>>;
      for (let hop = 0; ; hop++) {
        try {
          fetched = await read(target);
          break;
        } catch (error) {
          const next =
            hop < MAX_PROFILE_REDIRECTS
              ? sameOriginRedirect(error, target, options.devLoopback)
              : null;
          if (next === null) throw error;
          target = next;
        }
      }
      const { dataset } = fetched;
      const inboxes = [...dataset.match(DataFactory.namedNode(webId), LDP_INBOX, null)];
      if (inboxes.length !== 1 || inboxes[0]?.object.termType !== "NamedNode") {
        return { inbox: null, reason: "no-inbox" };
      }
      let inbox: string;
      try {
        inbox = httpsIri(inboxes[0].object.value, options.devLoopback);
      } catch {
        return { inbox: null, reason: "invalid-target" };
      }
      if (new URL(inbox).hash) return { inbox: null, reason: "no-inbox" };
      return { inbox };
    } catch (error) {
      return {
        inbox: null,
        reason: lws
          ? "lws-no-ldn"
          : error instanceof NotifyTargetError ||
              (error instanceof RdfFetchError && error.cause instanceof NotifyTargetError)
            ? "invalid-target"
            : error instanceof RdfFetchError &&
                (error.status !== undefined || error.contentType !== undefined)
              ? "profile-unreadable"
              : "network",
        ...(error instanceof RdfFetchError && error.status !== undefined
          ? { status: error.status }
          : {}),
      };
    }
  }

  const cached: Discover = async (webId) => {
    let entry = cache.get(webId);
    if (!entry || entry.expires <= clock()) {
      // Bound session memory even when sending to many different recipients.
      if (cache.size >= 256) cache.delete(cache.keys().next().value as string);
      entry = { expires: clock() + INBOX_TTL_MS, result: discover(webId) };
      cache.set(webId, entry);
    }
    const discovery = await entry.result;
    if (discovery.reason === "network" || discovery.reason === "profile-unreadable") {
      if (cache.get(webId) === entry) cache.delete(webId);
    }
    return discovery;
  };
  if (cacheable) policies.set(policyKey, cached);
  return cached;
}
