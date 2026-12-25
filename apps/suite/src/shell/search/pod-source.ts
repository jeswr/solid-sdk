// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
import { fetchRdf } from "@jeswr/fetch-rdf";
import type { LocalIndex } from "@jeswr/rdf-engine";
import {
  createPodClient,
  type Entry,
  type PageCursor,
  type StorageClient,
  StorageError,
} from "@jeswr/storage-client";
import { createSearch, createSearchFeeder } from "@jeswr/suite-sdk/search";
import { NS } from "@jeswr/suite-vocab";
import type { DatasetCore } from "@rdfjs/types";
import { podCapabilities } from "@/lib/session/pod-client";
import { rankResults } from "../lib/search-rank";
import type { SearchSource } from "../lib/search-results";
import { MAX_BODY, PodIndex, rdfContentType } from "./pod-index";
import { podSearchResponse } from "./pod-results";
import { readWorkbookText } from "./workbook-text";

const MAX_REQUESTS = 200;
const MAX_DEPTH = 4;
const MAX_ENTRIES = 1000;
// Together with the request cap this bounds parsed response bodies when nobody is waiting.
const MAX_BYTES = 256 * 1024;
/**
 * Suite search reads the text of long documents too, up to this size. A document's file also holds
 * its earlier versions. Together, those over `MAX_BYTES` may take this much in one look at the pod;
 * the next look reads the others.
 */
const MAX_TEXT_BYTES = 8 * 1024 * 1024;
const MAX_LONG_BYTES = 48 * 1024 * 1024;
/** A listing says little about each entry, so a folder of thousands of files still fits. */
const MAX_LISTING_BYTES = 4 * 1024 * 1024;

/** What suite search may ask of a pod to build its index, once, when someone first searches. */
const SEARCH_WALK = {
  foreground: 8,
  maxRequests: 600,
  maxDepth: 8,
  maxBytes: MAX_TEXT_BYTES,
};
/** After this long a search checks the pod again, reading only what has changed. */
export const SEARCH_MAX_AGE_MS = 10 * 60_000;
/** How long a search waits for the index before it answers with what is there. */
const SEARCH_WAIT_MS = 400;
/** Past this many changes, one new look at the pod costs less than a look at each. */
const MAX_CHANGES = 50;

/** Yield before background reads, including between resources, without delaying foreground search. */
function idle(signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const finish = () => {
      signal.removeEventListener("abort", abort);
      resolve();
    };
    const cancel =
      typeof requestIdleCallback === "function"
        ? (() => {
            const id = requestIdleCallback(finish, { timeout: 1000 });
            return () => cancelIdleCallback(id);
          })()
        : (() => {
            const id = setTimeout(finish, 0);
            return () => clearTimeout(id);
          })();
    function abort() {
      cancel();
      reject(signal.reason);
    }
    signal.addEventListener("abort", abort, { once: true });
  });
}

/** Where a walk puts what it finds. */
interface WalkSink {
  /** False leaves an entry, and everything below it, out. */
  wants?(entry: Entry): boolean;
  /** This version was read before. */
  isCurrent?(entry: Entry): boolean;
  container(url: string, entries: readonly Entry[], complete: boolean): void | Promise<void>;
  resource(entry: Entry, dataset: DatasetCore, text?: string): unknown;
  /** The file with the text of this document, when it is kept apart, and how to read it. */
  text?(entry: Entry): (() => Promise<string>) | undefined;
  /** A document whose listing gave no type, and which turned out not to be RDF. */
  file?(entry: Entry): void;
  /** A document that was not read: too large, refused, broken or over the limit. */
  unread?(entry: Entry): void;
}
interface WalkOptions {
  foreground?: number;
  maxRequests?: number;
  maxDepth?: number;
  maxBytes?: number;
}
type QueueItem = Entry & { depth: number };

/**
 * Lists the pod's folders and reads their small RDF documents. Listings supply the names of other
 * files. The folders at the top of the pod take turns, so one large app cannot use up the
 * requests before the others are reached. A folder over the limits is taken in part.
 *
 * A background pass reads one resource at a time, whenever the browser is idle. With
 * `foreground` (someone is waiting for the index) it reads that many at once without pauses.
 */
async function walkPod(
  storage: StorageClient,
  sink: WalkSink,
  fetch: typeof globalThis.fetch,
  signal: AbortSignal,
  {
    foreground,
    maxRequests = MAX_REQUESTS,
    maxDepth = MAX_DEPTH,
    maxBytes = MAX_BYTES,
  }: WalkOptions,
): Promise<{ partial: boolean }> {
  const root: QueueItem = {
    url: storage.root,
    kind: "container",
    contentType: null,
    size: null,
    modified: null,
    types: [],
    depth: 0,
  };
  const queues = new Map<string, QueueItem[]>([["", [root]]]);
  const seen = new Set([storage.root]);
  let queued = 1;
  let requests = 0;
  let longBytes = 0;
  let partial = false;
  const spend = () => {
    if (requests >= maxRequests) return false;
    requests++;
    return true;
  };
  /** Not searched this time, so the answer is not complete. */
  const skipped = (entry: Entry) => {
    partial = true;
    if (entry.kind !== "container") sink.unread?.(entry);
  };
  const next = (count: number): QueueItem[] => {
    const group: QueueItem[] = [];
    while (group.length < count && queues.size)
      for (const [name, queue] of [...queues]) {
        const item = queue.shift();
        if (!queue.length) queues.delete(name);
        if (item) group.push(item);
        if (group.length === count) break;
        // Take turns across rounds as well as within one.
        if (queue.length) {
          queues.delete(name);
          queues.set(name, queue);
        }
      }
    return group;
  };
  const enqueue = (entry: Entry, depth: number) => {
    const name = entry.url.slice(storage.root.length).split("/")[0] as string;
    const queue = queues.get(name) ?? [];
    queues.set(name, queue);
    queue.push({ ...entry, depth });
    queued++;
  };
  /** Read one item; the result puts it in the index, in queue order. */
  const read = async (item: QueueItem): Promise<() => unknown> => {
    if (item.kind !== "container") {
      if (!item.contentType) {
        if (!spend()) throw new Error("Search request budget reached");
        const metadata = await storage.head(item.url, { signal });
        signal.throwIfAborted();
        if (!rdfContentType.test(metadata.contentType ?? "")) return () => sink.file?.(item);
      }
      if (!spend()) throw new Error("Search request budget reached");
      const { dataset } = await fetchRdf(item.url, {
        fetch,
        signal,
        maxBytes,
        // The whole text of a document is one literal.
        maxTermLength: maxBytes,
      });
      const readText = sink.text?.(item);
      const text = readText && spend() ? await readText().catch(() => undefined) : undefined;
      return async () => {
        await sink.resource(item, dataset, text);
        // Found by its name for now; its text is asked for again later.
        if (readText && text === undefined) skipped(item);
      };
    }
    const entries: Entry[] = [];
    let cursor: PageCursor | undefined;
    let complete = true;
    const cursors = new Set<string>();
    do {
      if (!spend()) {
        if (!entries.length) throw new Error("Search request budget reached");
        complete = false;
        break;
      }
      const page = await storage.list(item.url, {
        signal,
        maxBytes: MAX_LISTING_BYTES,
        ...(cursor ? { cursor } : {}),
      });
      signal.throwIfAborted();
      entries.push(...page.items);
      cursor = page.next ?? undefined;
      if (entries.length > MAX_ENTRIES || (cursor && entries.length === MAX_ENTRIES)) {
        entries.length = MAX_ENTRIES;
        complete = false;
        break;
      }
      if (cursor && cursors.has(cursor.url)) throw new Error("Repeated search warm cursor");
      if (cursor) cursors.add(cursor.url);
    } while (cursor);
    const scoped = entries.filter(
      (entry) => storage.isWithinStorage(entry.url) && sink.wants?.(entry) !== false,
    );
    return async () => {
      partial ||= !complete;
      await sink.container(item.url, scoped, complete);
      for (const entry of scoped) {
        if (seen.has(entry.url)) continue;
        const folder = entry.kind === "container";
        if (!folder && entry.contentType !== null && !rdfContentType.test(entry.contentType))
          continue;
        seen.add(entry.url);
        if (!folder && sink.isCurrent?.(entry)) continue;
        const size = folder ? 0 : (entry.size ?? 0);
        const long = size > MAX_BYTES ? size : 0;
        const large = size > maxBytes || longBytes + long > MAX_LONG_BYTES;
        if (large || item.depth >= maxDepth || queued >= maxRequests) skipped(entry);
        else {
          longBytes += long;
          enqueue(entry, item.depth + 1);
        }
      }
    };
  };
  while (queues.size && requests < maxRequests) {
    if (!foreground) await idle(signal);
    signal.throwIfAborted();
    const group = next(foreground ?? 1);
    const results = await Promise.allSettled(group.map(read));
    for (const [position, result] of results.entries()) {
      signal.throwIfAborted();
      const item = group[position] as QueueItem;
      // An unreadable/oversized subtree does not hide other saved copies.
      try {
        if (result.status === "rejected") throw result.reason;
        await result.value();
      } catch (error) {
        signal.throwIfAborted();
        if (item === root) throw error;
        skipped(item);
      }
    }
  }
  for (const item of [...queues.values()].flat()) skipped(item);
  return { partial };
}

/** Fill a caller's RDF index with the pod's listings and small RDF documents (used by Ask). */
export async function warmSearchIndex(
  storage: StorageClient,
  index: LocalIndex,
  fetch: typeof globalThis.fetch,
  signal: AbortSignal,
  options: { foreground?: number } = {},
): Promise<void> {
  const feeder = createSearchFeeder(index);
  await walkPod(
    storage,
    {
      container: (url, entries) =>
        feeder.container(
          url,
          entries.map((entry) =>
            entry.kind === "container"
              ? { ...entry, types: [...entry.types, `${NS.LDP}Container`] }
              : entry,
          ),
        ),
      resource: ({ url }, dataset) => feeder.resource(url, dataset),
    },
    fetch,
    signal,
    options,
  ).catch(() => {
    // An unreadable storage leaves the index empty; only cancelling is an error here.
    signal.throwIfAborted();
  });
}

export interface PodSearchSource extends SearchSource {
  /** A resource in the pod was written or deleted; the next search looks at it again. */
  changed(url: string): void;
  /** Check the whole pod again at the next search. */
  expire(): void;
  dispose(): void;
}

/**
 * Search for one account's storage. A storage with its own search service answers for itself.
 * For any other, the first search builds an index in memory, and later ones reuse it, looking
 * again only at what the suite has changed and, after `SEARCH_MAX_AGE_MS`, at the pod's listings.
 * Nothing is requested before the first search. Disposing also fences late deliveries.
 */
export function createPodSearchSource(
  storageUrl: string,
  authenticatedFetch: typeof globalThis.fetch,
  webId?: string,
): PodSearchSource {
  const controller = new AbortController();
  const { signal } = controller;
  const account = { storageUrl, ...(webId ? { webId } : {}) };
  const capabilities = podCapabilities(authenticatedFetch);
  const fetch: typeof globalThis.fetch = async (input, init) => {
    signal.throwIfAborted();
    const response = await authenticatedFetch(input, {
      ...init,
      signal: init?.signal ? AbortSignal.any([signal, init.signal]) : signal,
    });
    signal.throwIfAborted();
    return response;
  };
  let index = new PodIndex(storageUrl);
  const textOf = ({ url }: Entry) => {
    const workbook = index.workbook(url);
    return workbook && (() => readWorkbookText(workbook.cells, MAX_BODY, fetch, signal));
  };
  const sink: WalkSink = {
    text: textOf,
    wants: ({ url }) => !index.skips(url),
    isCurrent: (entry) => index.isCurrent(entry),
    container: (url, entries, complete) => index.list(url, entries, complete),
    resource: (entry, dataset, text) => index.describe(entry, dataset, text, signal),
    file: (entry) => index.name(entry),
    unread: (entry) => index.unread(entry),
  };
  let discovered: Promise<StorageClient | undefined> | undefined;
  const storage = () => {
    discovered ??= createPodClient({ storage: storageUrl, fetch, capabilities, signal })
      .then((pod) => pod.storage)
      .catch(() => {
        // The next search tries again.
        discovered = undefined;
        return undefined;
      });
    return discovered;
  };

  let builtAt: number | undefined;
  let partial = false;
  let updating: Promise<void> | undefined;
  /** The last look at the pod failed and no search has said so yet. */
  let broken = false;
  const changes = new Set<string>();
  /** Changes that could not be read the last time. */
  const unreadable = new Set<string>();
  /**
   * Only such changes are being tried again. Whoever waits for a finished index would ask for ever
   * if one of them never answers in time, so this counts as an index with something missing.
   */
  let retrying = false;

  /** False when it has to be tried again; until then the old entry stays. */
  const reread = async (pod: StorageClient, url: string): Promise<boolean> => {
    try {
      const found = await pod.head(url, { signal });
      const entry: Entry = {
        url,
        kind: url.endsWith("/") ? "container" : "resource",
        contentType: found.contentType,
        size: found.contentLength ?? null,
        modified: found.lastModified,
        types: [],
      };
      index.add(url);
      if (entry.kind === "container" || !rdfContentType.test(entry.contentType ?? "")) {
        index.name(entry);
        return true;
      }
      if ((entry.size ?? 0) > MAX_TEXT_BYTES) {
        index.unread(entry);
        partial = true;
        return true;
      }
      const { dataset } = await fetchRdf(url, {
        fetch,
        signal,
        maxBytes: MAX_TEXT_BYTES,
        maxTermLength: MAX_TEXT_BYTES,
      });
      const readText = textOf(entry);
      const text = await readText?.().catch(() => undefined);
      signal.throwIfAborted();
      await index.describe(entry, dataset, text, signal);
      if (readText && text === undefined) {
        index.unread(entry);
        partial = true;
      }
      return true;
    } catch (error) {
      signal.throwIfAborted();
      const gone = error instanceof StorageError && (error.status === 404 || error.status === 410);
      if (gone) index.remove(url);
      return gone;
    }
  };
  const update = async (pod: StorageClient): Promise<void> => {
    // Without it, bookings are found by their names alone.
    index.readBooking ??= await import("./bookings").then(
      ({ readBooking }) => readBooking,
      () => undefined,
    );
    if (changes.size > MAX_CHANGES) builtAt = undefined;
    const look = builtAt === undefined || Date.now() - builtAt >= SEARCH_MAX_AGE_MS;
    retrying = !look && changes.size > 0 && [...changes].every((url) => unreadable.has(url));
    if (look) {
      changes.clear();
      unreadable.clear();
      const started = Date.now();
      ({ partial } = await walkPod(pod, sink, fetch, signal, SEARCH_WALK));
      builtAt = started;
    }
    // Those that could not be read wait for the next search; new ones may arrive meanwhile.
    const failed: string[] = [];
    for (const url of changes) {
      changes.delete(url);
      if (await reread(pod, url)) unreadable.delete(url);
      else {
        unreadable.add(url);
        failed.push(url);
      }
    }
    for (const url of failed) changes.add(url);
  };

  return {
    async search(query, { scope, signal: requestSignal }) {
      const combined = AbortSignal.any([signal, requestSignal]);
      combined.throwIfAborted();
      const pod = await storage();
      combined.throwIfAborted();
      if (pod?.features.serverSearch.state === "available") {
        const page = await createSearch({
          capabilities: pod,
          fetch,
          local: { search: () => Promise.reject(new Error("Unused: the storage has search")) },
        }).search({ text: query, within: [storageUrl], limit: 1000 }, { signal: combined });
        combined.throwIfAborted();
        const found = podSearchResponse(page, scope, account);
        return { ...found, results: rankResults(query, found.results) };
      }
      let failed = !pod;
      // Report a failure once instead of starting over; the search after that tries again.
      if (pod && !broken) {
        updating ??= update(pod)
          .catch(() => {
            broken = true;
          })
          .finally(() => {
            updating = undefined;
          });
        let timer: ReturnType<typeof setTimeout> | undefined;
        await Promise.race([
          updating,
          new Promise((resolve) => {
            timer = setTimeout(resolve, SEARCH_WAIT_MS);
          }),
        ]);
        clearTimeout(timer);
        combined.throwIfAborted();
      }
      failed ||= broken;
      broken = false;
      const found = podSearchResponse(
        { source: "local", results: index.search(query) },
        scope,
        account,
      );
      return {
        ...found,
        results: rankResults(query, found.results),
        ...(updating && !retrying ? { indexing: true } : {}),
        // A pod that could not be reached leaves the index as it was, which may be empty.
        ...(partial || failed || changes.size || index.cut || (updating && retrying)
          ? { partial: true }
          : {}),
      };
    },
    changed(url) {
      const address = url.split("#")[0] as string;
      // Before the first search there is nothing to correct.
      if ((builtAt === undefined && !updating) || !address.startsWith(storageUrl)) return;
      if (index.skips(address)) return;
      const found = index.workbook(address)?.index ?? address;
      changes.add(found);
      unreadable.delete(found);
      retrying = false;
    },
    expire() {
      if (builtAt !== undefined) builtAt = 0;
    },
    dispose() {
      controller.abort();
      changes.clear();
      unreadable.clear();
      index = new PodIndex(storageUrl);
    },
  };
}
