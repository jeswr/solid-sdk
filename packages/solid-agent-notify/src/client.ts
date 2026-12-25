// AUTHORED-BY Codex GPT-6.1-Sol

import { serialize } from "@jeswr/rdf-serialize";
import { DataFactory } from "n3";
import { buildActivity, serializeTurtle } from "./activity.js";
import { httpsIri, inboxDiscovery } from "./client-discovery.js";

export type { InboxDiscovery, InboxDiscoveryOptions } from "./client-discovery.js";
export {
  inboxDiscovery as createInboxDiscovery,
  MAX_PROFILE_REDIRECTS,
} from "./client-discovery.js";

export type { InboxNotification } from "./inbox.js";
export {
  inboxNotificationDate,
  isDirectChild as isInboxChild,
  isReadMarker,
  parseInboxNotification,
  READ_SUFFIX,
} from "./inbox.js";
export type { InboxPage, InboxReader, InboxReaderOptions } from "./inbox-client.js";
export { createInboxReader, MAX_CHILD_FAILURES, MAX_INBOX_ITEMS } from "./inbox-client.js";
export type { ClientTransportOptions } from "./security/clientFetch.js";
export { clientFetch as createNotifyFetch, isLoopbackHostname } from "./security/clientFetch.js";

import {
  type ClientTransportOptions,
  clientFetch,
  NotifyTargetError,
} from "./security/clientFetch.js";

/** Activities supported by the suite's notification API. */
export interface NotifyActivity {
  type: "Announce" | "Offer" | "Accept" | "Reject" | "Create" | "Invite" | "Update";
  object?: string;
  target?: string;
  summary?: string;
  content?: string;
  actor: string;
  provenance?: boolean;
}

/** Delivery failures are values, including unreadable profiles and refused destinations. */
export interface NotifyResult {
  delivered: boolean;
  inbox: string | null;
  status?: number;
  reason?:
    | "unauthenticated"
    | "no-inbox"
    | "forbidden"
    | "lws-no-ldn"
    | "network"
    | "invalid-target"
    | "invalid-actor"
    | "profile-unreadable";
}

/** A notifier belongs to one caller/session; do not share its private profile cache across accounts. */
export interface NotifyOptions extends ClientTransportOptions {
  /** Authenticated session identity; activities cannot assert a different actor. */
  webId: string;
  clock?: () => number;
  /**
   * The sender's trusted storage roots (inherited from the transport options). Besides the
   * own-storage port exception, a recipient inbox inside them is refused as `invalid-target`.
   */
  ownStorageRoots?: readonly string[];
  /** The RECIPIENT's known protocol, independent of the sender's storage protocol. */
  recipientProtocol?: (agentWebId: string) => "solid" | "lws" | Promise<"solid" | "lws">;
}

/** Deliver an activity using a caller-owned authenticated transport. */
export type Notify = (agentWebId: string, activity: NotifyActivity) => Promise<NotifyResult>;

const VERBS = new Set(["Announce", "Offer", "Accept", "Reject", "Create", "Invite", "Update"]);

const UNRESERVED_ESCAPE = /%(2[DdEe]|3\d|[46][1-9A-Fa-f]|[57][0-9Aa]|5[Ff]|7[Ee])/g;
const ENCODED_DELIMITER = /%(2[Ff]|5[Cc])/;

/** Path with unreserved escapes decoded, other escapes upper-cased, dot segments removed. */
function canonicalPath(url: URL): string {
  const decoded = url.pathname
    .replace(UNRESERVED_ESCAPE, (code) => String.fromCharCode(Number.parseInt(code.slice(1), 16)))
    .replace(/%[0-9a-f]{2}/gi, (code) => code.toUpperCase());
  // Re-parse so that any dot segment produced by decoding is removed as well, then collapse
  // repeated slashes, which some servers merge (`//alice/` would otherwise sort outside `/alice/`).
  return new URL(`${url.origin}${decoded}`).pathname.replace(/\/{2,}/g, "/");
}

/** Origin with a trailing dot on the host removed (`example.org.` names `example.org`). */
function canonicalOrigin(url: URL): string {
  const host = url.hostname.endsWith(".") ? url.hostname.slice(0, -1) : url.hostname;
  return `${url.protocol}//${host}${url.port === "" ? "" : `:${url.port}`}`;
}

/**
 * Deny-list test for the own-storage refusal: `false` only when `inbox` is certainly outside
 * `root`. Unlike the allow-list `isWithinPodScope`, every doubt answers `true` (refuse): an
 * unparseable URL, or an encoded `/` or `\` in an inbox path on the storage's origin, which a
 * server that decodes before normalising would alias into the storage. Unreserved
 * percent-escapes (`%61` for `a`) are decoded on both sides before the paths are compared.
 */
function mayBeWithinStorage(root: string, inbox: string): boolean {
  let rootUrl: URL;
  let inboxUrl: URL;
  try {
    rootUrl = new URL(root);
    inboxUrl = new URL(inbox);
  } catch {
    return true;
  }
  if (canonicalOrigin(rootUrl) !== canonicalOrigin(inboxUrl)) return false;
  if (ENCODED_DELIMITER.test(inboxUrl.pathname)) return true;
  const rootPath = canonicalPath(rootUrl);
  const inboxPath = canonicalPath(inboxUrl);
  const base = rootPath.endsWith("/") ? rootPath : `${rootPath}/`;
  return inboxPath === base.slice(0, -1) || inboxPath.startsWith(base);
}

/**
 * Create a session-scoped LDN sender. Profile RDF is parsed by fetch-rdf over the supplied
 * fetch; exact WebID subjects select one unambiguous inbox. Positive/negative discovery is
 * cached for ten minutes, concurrent discovery is shared, and transient failures are retried.
 * The existing Node/Turtle sender remains a separate API with its DNS-pinned transport.
 */
export function createNotifyClient(options: NotifyOptions): Notify {
  const fetcher = clientFetch(options);
  const discover = inboxDiscovery(options);
  const clock = options.clock ?? Date.now;
  const webId = options.webId;

  return async (agentWebId, activity) => {
    let inbox: string | null = null;
    try {
      // Copy caller data before discovery awaits so a mutation cannot change the sent activity.
      if (!VERBS.has(activity.type)) throw new TypeError("Unsupported activity type");
      if (activity.actor !== webId) return { delivered: false, inbox, reason: "invalid-actor" };
      httpsIri(webId, options.devLoopback);
      // Both formats name the activity <#it>, relative to the receiver-assigned document.
      const dataset = buildActivity({
        ...activity,
        actor: webId,
        object: optionalHttps(activity.object, options.devLoopback),
        target: optionalHttps(activity.target, options.devLoopback),
        published: new Date(clock()),
      });
      const body = await serializeTurtle(dataset);
      if ((await options.recipientProtocol?.(agentWebId)) === "lws") {
        return { delivered: false, inbox, reason: "lws-no-ldn" };
      }
      const discovery = await discover(agentWebId);
      inbox = discovery.inbox;
      if (inbox === null) return { delivered: false, ...discovery };
      // Another agent's inbox inside the sender's own storage would make the sender write into
      // their own pod on a recipient's say-so (615-F6). Sending to oneself stays allowed.
      const target = inbox;
      if (
        agentWebId !== webId &&
        options.ownStorageRoots?.some((root) => mayBeWithinStorage(root, target))
      ) {
        return { delivered: false, inbox, reason: "invalid-target" };
      }
      let response = await fetcher(inbox, {
        method: "POST",
        headers: { "content-type": "text/turtle" },
        body,
      });
      if (response.status === 415) {
        await response.body?.cancel();
        // The shared JSON-LD serializer requires absolute or blank IDs. Serialize a
        // temporary blank root, then give that node the fixed relative activity ID.
        const jsonld = JSON.parse(
          await serialize(
            [...dataset].map((quad) =>
              DataFactory.quad(
                DataFactory.blankNode("it"),
                quad.predicate,
                quad.object,
                quad.graph,
              ),
            ),
            { format: "application/ld+json" },
          ),
        );
        jsonld[0]["@id"] = "#it";
        response = await fetcher(inbox, {
          method: "POST",
          headers: { "content-type": "application/ld+json" },
          body: JSON.stringify(jsonld),
        });
      }
      return response.ok
        ? { delivered: true, inbox }
        : {
            delivered: false,
            inbox,
            status: response.status,
            reason: response.status === 401 || response.status === 403 ? "forbidden" : "network",
          };
    } catch (error) {
      return {
        delivered: false,
        inbox,
        reason: error instanceof NotifyTargetError ? "invalid-target" : "network",
      };
    }
  };
}

/** Optional non-HTTPS links are omitted; they are never dereferenced by delivery. */
function optionalHttps(value: string | undefined, devLoopback?: boolean): string | undefined {
  if (value === undefined) return undefined;
  try {
    return httpsIri(value, devLoopback);
  } catch {
    return undefined;
  }
}
