// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
import { fetchRdf, RdfFetchError } from "@jeswr/fetch-rdf";
import { isWithinPodScope } from "@jeswr/guarded-fetch";
import { serialize } from "@jeswr/rdf-serialize";
import type { Quad } from "@rdfjs/types";
import { LiteralFrom, NamedNodeFrom, OptionalAs, TermWrapper } from "@rdfjs/wrapper";
import { DataFactory, Store } from "n3";
import {
  createInboxReader as createClientInboxReader,
  createNotifyClient,
  createNotifyFetch,
  type InboxNotification,
  type InboxReader,
  type InboxReaderOptions,
  inboxNotificationDate,
  isInboxChild,
  isReadMarker,
  MAX_INBOX_ITEMS,
  type Notify,
  type NotifyActivity,
  type NotifyOptions,
  parseInboxNotification,
  READ_SUFFIX,
} from "solid-agent-notify/client";
import { accmTerm } from "./requests-solid/canonical-vocab.js";
import { ACCM, ODRL } from "./requests-solid/vocab.js";

export type {
  ClientTransportOptions,
  InboxDiscovery,
  InboxDiscoveryOptions,
  InboxNotification,
  InboxPage,
  InboxReader,
  InboxReaderOptions,
  Notify,
  NotifyActivity,
  NotifyOptions,
  NotifyResult,
} from "solid-agent-notify/client";

export {
  createInboxDiscovery,
  createNotifyFetch,
  /** The date to order and show a notification by: the server's, never the sender's future one. */
  inboxNotificationDate,
  /** The one direct-child rule for inbox members and other LDP container children. */
  isInboxChild,
  isLoopbackHostname,
  MAX_INBOX_ITEMS,
} from "solid-agent-notify/client";

/** A reusable activity template. Supply the authenticated sender's WebID as actor at delivery. */
export type NotificationDraft = Omit<NotifyActivity, "actor">;

/** `ownStorageRoots` must be stated, so no notifier posts into its sender's own pod by omission. */
export type CreateNotifyOptions = NotifyOptions & Required<Pick<NotifyOptions, "ownStorageRoots">>;

/**
 * Create one notifier per authenticated session, with a ten-minute recipient inbox cache. A
 * recipient's inbox inside `ownStorageRoots`, the sender's own storage, is refused.
 */
export function createNotify(options: CreateNotifyOptions): Notify {
  return createNotifyClient(options);
}

/** Announce a resource share and its application role. This builder does not change grants. */
export function shareNotification(resource: string, role: string): NotificationDraft {
  return { type: "Announce", object: resource, summary: `Shared with you as ${role}` };
}

/** Tasks §5.7: announce the assigned task, tracker and exact human-readable assignment. */
export function assignmentAnnounce(
  task: string,
  tracker: string,
  assignerName: string,
  title: string,
): NotificationDraft {
  return {
    type: "Announce",
    object: task,
    target: tracker,
    summary: `${assignerName} assigned you '${title}'`,
  };
}

/** Announce a newly created mention annotation in a document. */
export function mentionNotification(annotation: string, document: string): NotificationDraft {
  return { type: "Create", object: annotation, target: document };
}

/** Announce an issue event to its recipient, preserving the app's human summary. */
export function issueAnnounce(
  issue: string,
  recipient: string,
  summary: string,
): NotificationDraft {
  return { type: "Announce", object: issue, target: recipient, summary, provenance: true };
}

/** Offer a room invitation using the suite's supported activity verbs. */
export function roomInvitation(room: string): NotificationDraft {
  return { type: "Offer", object: room };
}

/** Read an LDN inbox through the same authenticated transport as notification delivery. */
export function createInboxReader(options: InboxReaderOptions): InboxReader {
  return createClientInboxReader(options);
}

/** Preserve request deadlines while fencing a fixed or dynamically selected caller lifetime. */
export function withAbortSignal(
  fetch: typeof globalThis.fetch,
  lifetime: AbortSignal | (() => AbortSignal),
): typeof globalThis.fetch {
  return async (input, init) => {
    const signal = typeof lifetime === "function" ? lifetime() : lifetime;
    // `init.signal` replaces a Request's own signal in fetch, so honour whichever applies.
    const own = init?.signal ?? (input instanceof Request ? input.signal : undefined);
    const combined = own ? AbortSignal.any([signal, own]) : signal;
    combined.throwIfAborted();
    const response = await fetch(input, { ...init, signal: combined });
    if (combined.aborted) {
      // Release the connection of a response nobody will read.
      response.body?.cancel().catch(() => {});
      combined.throwIfAborted();
    }
    return response;
  };
}

export interface ProjectInboxOptions<T> {
  reader: InboxReader;
  webId: string;
  signal?: AbortSignal | undefined;
  /** Omit to project all notification kinds, as a mixed inbox tray does. */
  kind?: ReturnType<typeof notificationKind>;
  /** Null or a thrown validation error discards a malformed item. Keys identify the offered resource. */
  normalise(item: InboxNotification): { key: string; value: T } | null;
  /** Non-negative safe integer; defaults to 50. Zero performs no I/O. */
  limit?: number;
}

/** Discover/read once, project one kind, and retain the newest distinct, unaccepted resources. */
export async function projectInbox<T>({
  reader,
  webId,
  signal,
  kind,
  normalise,
  limit = 50,
}: ProjectInboxOptions<T>): Promise<T[]> {
  signal?.throwIfAborted();
  if (!Number.isSafeInteger(limit) || limit < 0)
    throw new TypeError("Invalid inbox projection limit");
  if (limit === 0) return [];
  const inbox = await reader.inbox(webId);
  signal?.throwIfAborted();
  if (!inbox) return [];
  const items = await reader.list(inbox, signal ? { signal } : {});
  signal?.throwIfAborted();
  const selected = new Map<string, T>();
  // InboxReader guarantees newest-first order, with deterministic ties and undated items last.
  for (const item of items) {
    signal?.throwIfAborted();
    if (kind !== undefined && notificationKind(item) !== kind) continue;
    let result: { key: string; value: T } | null;
    try {
      result = normalise(item);
    } catch {
      signal?.throwIfAborted();
      continue;
    }
    signal?.throwIfAborted();
    if (!result?.key || selected.has(result.key)) continue;
    selected.set(result.key, result.value);
    if (selected.size === limit) break;
  }
  return [...selected.values()];
}

const SHARED_AS = "Shared with you as ";
const SHARED = " shared '";
const WITH_YOU_AS = "' with you as ";

/**
 * What a share notice says was given: the role, and the item's name where the notice quotes it.
 * Reads the two forms the suite sends, "Shared with you as Editor" ({@link shareNotification}) and
 * the one Tasks gives a project, "Alex shared 'Weekend plans' with you as editor". Undefined for
 * any other notification. Both parts are the sender's words.
 */
export function shareDetails(
  notification: InboxNotification,
): { role: string; name?: string } | undefined {
  const { type, summary, target } = notification;
  if (type !== "Announce" || summary === undefined) return undefined;
  if (summary.startsWith(SHARED_AS)) return { role: summary.slice(SHARED_AS.length) };
  // An assignment has a target, and its task's title may read like a share.
  if (target) return undefined;
  const from = summary.indexOf(SHARED);
  const to = summary.lastIndexOf(WITH_YOU_AS);
  const role = summary.slice(to + WITH_YOU_AS.length);
  if (from < 0 || to < from + SHARED.length || !/^\w+$/.test(role)) return undefined;
  return { role, name: summary.slice(from + SHARED.length, to) };
}

/** Classify suite activity shapes; unfamiliar activities remain other. */
export function notificationKind(
  notification: InboxNotification,
): "share" | "assignment" | "mention" | "invitation" | "other" {
  if (notification.type === "Announce") {
    if (shareDetails(notification)) return "share";
    if (notification.target) return "assignment";
  }
  if (notification.type === "Create" && notification.target) return "mention";
  if (notification.type === "Offer") return "invitation";
  return "other";
}

/** A notification with advisory, filename-derived read state; never use it for authorization. */
export interface ReadableNotification extends InboxNotification {
  read: boolean;
}

export interface ManagedInbox {
  readonly inboxUrl: string;
  list(): Promise<ReadableNotification[]>;
  listPage(): Promise<{ notifications: ReadableNotification[]; truncated: boolean }>;
  markRead(notificationUrl: string): Promise<void>;
  dismiss(notificationUrl: string): Promise<void>;
  /** The notifications {@link clear} may delete now. Reads only the ones `isRead` accepts. */
  findOld(options: FindOldOptions): Promise<OldNotifications>;
  /**
   * Delete notifications that {@link findOld} returned. Each is read again first, and kept when it
   * has changed into something that must stay. Deleting can't be undone.
   */
  clear(urls: readonly string[], options?: { signal?: AbortSignal }): Promise<ClearedNotifications>;
}

/** Notifications younger than this are never cleared. */
export const OLD_NOTIFICATION_DAYS = 90;

export interface FindOldOptions {
  /**
   * Whether the owner has read a notification. Give the owner's own record: anyone who may add to
   * the inbox can also add a read sidecar, so sidecars are not evidence here.
   */
  isRead: (notificationUrl: string) => boolean;
  now?: number;
  signal?: AbortSignal;
}
export interface OldNotifications {
  urls: string[];
  /** More may be found once these are cleared: the inbox could not be listed or read in full. */
  truncated: boolean;
}
export interface ClearedNotifications {
  /** Deleted, or already gone. */
  cleared: string[];
  /** Still there: not deleted, or no longer something that may be. */
  kept: string[];
}

/** Trusted storage roots come from the active owner's session, never notification RDF. */
export interface InboxManagerOptions extends InboxReaderOptions {
  webId: string;
  storageRoots: readonly string[];
}

const AS = "https://www.w3.org/ns/activitystreams#";
const RDF_TYPE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";
const ASKS = [ODRL.ns, ACCM.ns, `${AS}Offer`, `${AS}Invite`];
const CLEARS_AT_ONCE = 4;

/**
 * Whether a notification is surely only news: a task assigned, or a mention, worded as this suite
 * sends them and without a message of the sender's own. Any app may announce a share, an invitation
 * or a message in its own words, and the notice can be the only record of it, so whatever is not
 * recognised here stays, whatever its type or age. {@link asks} checks the rest of the document.
 */
function isNews(notification: InboxNotification, webId: string): boolean {
  const { type, object, target, summary, content } = notification;
  if (!object || !target || content !== undefined) return false;
  if (type === "Announce") return summary !== undefined && ASSIGNED.test(summary);
  // A mention names the document it is in; something created for the owner may be a message.
  if (type !== "Create" || target === webId) return false;
  return summary === undefined || MENTIONED.test(summary);
}
/** Tasks ({@link assignmentAnnounce}) and Issues (assigned to an issue, or mentioned in one). */
const ASSIGNED =
  /^(?:.+ assigned you '.*'|You were (?:assigned to|mentioned in) (?:".*"|an? \w+))$/s;
/** A document's title in a mention, as `@jeswr/suite-sdk` adds it to {@link mentionNotification}. */
const MENTIONED = /^Mentioned you: /;

/** Whether a document also asks for something, or says anything besides its one activity. */
function asks(dataset: Iterable<Quad>): boolean {
  let activities = 0;
  for (const quad of dataset) {
    if (quad.predicate.value === RDF_TYPE && quad.object.value.startsWith(AS)) activities += 1;
    for (const { value } of [quad.predicate, quad.object])
      if (ASKS.some((term) => accmTerm(value).startsWith(term))) return true;
  }
  return activities > 1;
}

class ReadMarker extends TermWrapper {
  mark(notificationUrl: string, webId: string): void {
    OptionalAs.object(this, `${AS}actor`, webId, NamedNodeFrom.string);
    OptionalAs.object(this, `${AS}read`, true, LiteralFrom.boolean);
    OptionalAs.object(this, `${AS}object`, notificationUrl, NamedNodeFrom.string);
  }
}

function requireOk(response: Response): void {
  if (!response.ok) throw new Error(`Inbox request failed (HTTP ${response.status})`);
}

/**
 * Discover the owner's inbox and pin every mutation to its direct children within
 * the supplied active storage. The transport retains the client's public-HTTPS,
 * DNS-pinning, redirect, response-byte and deadline guards.
 */
export async function createInboxManager(
  options: InboxManagerOptions,
): Promise<ManagedInbox | null> {
  const { webId, storageRoots, ...transport } = options;
  const maxItems = options.maxItems ?? MAX_INBOX_ITEMS;
  if (!Number.isSafeInteger(maxItems) || maxItems < 0 || maxItems > MAX_INBOX_ITEMS) {
    throw new TypeError("maxItems must be an integer from 0 to 500");
  }
  const roots = [...storageRoots];
  // The session WebID partitions the reader's discovery cache by account (int10 615-F4).
  const reader = createInboxReader({
    ...transport,
    webId,
    ownStorageRoots: roots,
    maxItems: MAX_INBOX_ITEMS,
  });
  const discovered = await reader.inbox(webId);
  if (
    discovered === null ||
    new URL(discovered).search !== "" ||
    !roots.some((root) => isWithinPodScope(root, discovered, { allowRoot: false })) ||
    roots.some((root) => isWithinPodScope(discovered, root))
  ) {
    return null;
  }
  const inboxUrl = discovered;
  const fetcher = createNotifyFetch({
    ...transport,
    ownStorageRoots: roots,
    ownInboxUrl: inboxUrl,
  });
  function child(url: string): void {
    if (!isInboxChild(url, inboxUrl)) {
      throw new Error("Refusing a resource outside the owner's inbox");
    }
  }
  function notification(url: string): void {
    child(url);
    if (isReadMarker(url)) throw new Error("A read marker is not a notification");
  }
  async function remove(url: string): Promise<void> {
    child(url);
    const response = await fetcher(url, { method: "DELETE" });
    if (response.status !== 404) requireOk(response);
  }
  async function listPage() {
    const page = await reader.listPage(inboxUrl);
    const members = new Set(page.members);
    return {
      // Append-only senders can create these names too: read state is advisory.
      notifications: page.notifications
        .slice(0, maxItems)
        .map((item) => ({ ...item, read: members.has(`${item.url}${READ_SUFFIX}`) })),
      truncated: page.truncated || page.notifications.length > maxItems,
    };
  }
  /** The version of a notification that may be deleted, or undefined when it has to stay. */
  async function clearable(url: string, signal: AbortSignal) {
    const { dataset, etag } = await fetchRdf(url, {
      fetch: fetcher,
      signal,
    });
    const parsed = parseInboxNotification(url, dataset);
    return parsed && isNews(parsed, webId) && !asks(dataset) ? { etag } : undefined;
  }
  return {
    inboxUrl,
    async findOld({ isRead, now = Date.now(), signal }) {
      const before = now - OLD_NOTIFICATION_DAYS * 86_400_000;
      const page = await createInboxReader({
        ...transport,
        webId,
        ownStorageRoots: roots,
        maxItems: MAX_INBOX_ITEMS,
        select: isRead,
      }).listPage(inboxUrl, signal ? { signal } : {});
      return {
        urls: page.notifications
          .filter((item) => {
            const date = inboxNotificationDate(item, now);
            return date !== undefined && Date.parse(date) < before && isNews(item, webId);
          })
          .map((item) => item.url),
        truncated: page.truncated,
      };
    },
    async clear(urls, { signal = new AbortController().signal } = {}) {
      for (const url of urls) notification(url);
      const waiting = [...new Set(urls)];
      const cleared: string[] = [];
      const kept: string[] = [];
      const work = async () => {
        for (let url = waiting.shift(); url !== undefined; url = waiting.shift()) {
          signal.throwIfAborted();
          try {
            const version = await clearable(url, signal);
            if (!version) {
              kept.push(url);
              continue;
            }
            const response = await fetcher(url, {
              method: "DELETE",
              ...(version.etag ? { headers: { "if-match": version.etag } } : {}),
              signal,
            });
            if (response.status !== 404) requireOk(response);
            cleared.push(url);
          } catch (error) {
            signal.throwIfAborted();
            const gone =
              error instanceof RdfFetchError && (error.status === 404 || error.status === 410);
            (gone ? cleared : kept).push(url);
          }
        }
      };
      await Promise.all(Array.from({ length: CLEARS_AT_ONCE }, work));
      return { cleared, kept };
    },
    list: async () => (await listPage()).notifications,
    listPage,
    async markRead(url) {
      notification(url);
      const marker = `${url}${READ_SUFFIX}`;
      child(marker);
      const headers = new Headers({ "content-type": "text/turtle" });
      const dataset = new Store();
      new ReadMarker(`${marker}#it`, dataset, DataFactory).mark(url, webId);
      const body = await serialize([...dataset], { prefixes: { as: AS } });
      requireOk(await fetcher(marker, { method: "PUT", headers, body }));
    },
    async dismiss(url) {
      notification(url);
      await remove(url);
      try {
        await remove(`${url}${READ_SUFFIX}`);
      } catch {
        // Sidecar cleanup is best effort after the notification was dismissed.
      }
    },
  };
}
