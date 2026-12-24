// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
import { isWithinPodScope } from "@jeswr/guarded-fetch";
import { serialize } from "@jeswr/rdf-serialize";
import { LiteralFrom, NamedNodeFrom, OptionalAs, TermWrapper } from "@rdfjs/wrapper";
import { DataFactory, Store } from "n3";
import {
  createInboxReader as createClientInboxReader,
  createNotifyClient,
  createNotifyFetch,
  type InboxNotification,
  type InboxReader,
  type InboxReaderOptions,
  isInboxChild,
  isReadMarker,
  MAX_INBOX_ITEMS,
  type Notify,
  type NotifyActivity,
  type NotifyOptions,
  READ_SUFFIX,
} from "solid-agent-notify/client";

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

/** Classify suite activity shapes; unfamiliar activities remain other. */
export function notificationKind(
  notification: InboxNotification,
): "share" | "assignment" | "mention" | "invitation" | "other" {
  if (notification.type === "Announce") {
    if (notification.summary?.startsWith("Shared with you as ")) return "share";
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
}

/** Trusted storage roots come from the active owner's session, never notification RDF. */
export interface InboxManagerOptions extends InboxReaderOptions {
  webId: string;
  storageRoots: readonly string[];
}

const AS = "https://www.w3.org/ns/activitystreams#";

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
  return {
    inboxUrl,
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
