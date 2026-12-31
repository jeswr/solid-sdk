// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
import { type FetchedRdf, fetchRdf, parseRdf, RdfFetchError } from "@jeswr/fetch-rdf";
import { Parser, Store } from "n3";
import { httpsIri, inboxDiscovery } from "./client-discovery.js";
import {
  containerMembers,
  type InboxNotification,
  isInboxContainer,
  isReadMarker,
  memberDates,
  parseInboxNotification,
  serverDate,
  sortInboxNotifications,
} from "./inbox.js";
import {
  type ClientTransportOptions,
  clientFetch,
  type ListingBudget,
} from "./security/clientFetch.js";

export const MAX_INBOX_ITEMS = 500;

/** One authenticated session's bounded reader. Recreate transports on session changes. */
export interface InboxReaderOptions extends ClientTransportOptions {
  clock?: () => number;
  /**
   * The session's WebID. It partitions the shared discovery cache, so a transport reused
   * across an account switch cannot serve another account's cached result. Without it, a
   * reader over the bare global fetch keeps a private discovery cache.
   */
  webId?: string;
  /**
   * Maximum direct children to read (default 50), in the order the server lists them unless
   * `newestFirst` is set.
   */
  maxItems?: number;
  /**
   * Spend `maxItems` on the latest arrivals, by the date the server gives each child in the listing,
   * then on the undated ones in listing order. The result is sorted the same way without this.
   */
  newestFirst?: boolean;
  /**
   * Called when a listing was truncated, so some children were not read: it holds more eligible
   * children than `maxItems` (`cut` is `"items"`), or the listing exceeded its byte budget (`cut`
   * is `"bytes"`, and `listed` counts only the children parsed before the cut). Children past a
   * byte cut are never listed, so `remember` cannot reach them on later listings either.
   */
  onTruncated?: (listed: number, read: number, cut: "items" | "bytes") => void;
  /** Read only the children this accepts. The others count as neither listed nor unread. */
  select?: (url: string) => boolean;
  /** Preserve readable documents with no identifiable activity subject. */
  includeUnknownActivities?: boolean;
  /** Recognise a link in another inbox format, using the already bounded, parsed child. */
  readOther?: (
    url: string,
    dataset: import("@rdfjs/types").DatasetCore,
  ) => { type: string; object: string } | undefined;
  /**
   * Remember, per inbox, each child this reader has read, so a later listing fetches only
   * children it has not read yet. `maxItems` then bounds new fetches per listing, and an inbox
   * with more unread children than that is read a page at a time over successive listings, in
   * the order of `maxItems`. Remembered children are returned without a request (LDN receivers
   * create them once). A child that could not be read is retried, the longest-waiting ones first,
   * with a tenth of the budget (rounded up) plus whatever new children leave over, and still
   * counts as unread (so `truncated` is set) until it is retried. After
   * {@link MAX_CHILD_FAILURES} failures this reader gives up on it, and it no longer counts.
   * Children no longer listed are forgotten.
   */
  remember?: boolean;
}

/** Listing metadata remains available even when unreadable children are skipped. */
export interface InboxPage {
  notifications: InboxNotification[];
  /** All eligible direct children, before the fetch ceiling is applied. */
  members: string[];
  truncated: boolean;
}

export interface InboxReader {
  inbox(webId: string): Promise<string | null>;
  list(inboxUrl: string, options?: { signal?: AbortSignal }): Promise<InboxNotification[]>;
  listPage(inboxUrl: string, options?: { signal?: AbortSignal }): Promise<InboxPage>;
}

/** How often a remembered reader tries a child that it cannot read. */
export const MAX_CHILD_FAILURES = 3;

/** A remembered child that could not be read: how often, and which attempt was the last. */
class Failed {
  constructor(
    readonly times: number,
    readonly attempt: number,
  ) {}
}
/** What a reader remembers of a child: its notification, null (not one) or its failures. */
type Remembered = InboxNotification | null | Failed;

function checkAbort(signal?: AbortSignal): void {
  if (signal?.aborted) throw new DOMException("The operation was aborted", "AbortError");
}

/** Read LDN inboxes with the caller's authenticated, bounded, redirect-refusing fetch. */
export function createInboxReader(options: InboxReaderOptions): InboxReader {
  const maxItems = options.maxItems ?? 50;
  if (!Number.isSafeInteger(maxItems) || maxItems < 0 || maxItems > MAX_INBOX_ITEMS) {
    throw new TypeError("maxItems must be a non-negative safe integer at most 500");
  }
  const fetcher = clientFetch(options);
  const discover = inboxDiscovery(options);
  const memory = new Map<string, Map<string, Remembered>>();
  let attempts = 0;
  async function listPage(
    inboxUrl: string,
    { signal }: { signal?: AbortSignal } = {},
  ): Promise<InboxPage> {
    checkAbort(signal);
    httpsIri(inboxUrl, options.devLoopback);
    if (new URL(inboxUrl).hash) throw new TypeError("Inbox URLs cannot have fragments");
    let container: FetchedRdf<import("@rdfjs/types").DatasetCore>;
    const budget: ListingBudget = { truncated: false };
    try {
      container = await fetchRdf(inboxUrl, {
        fetch: clientFetch(options, budget),
        signal,
        // fetch-rdf owns negotiation, byte budgets and remote-context refusal. Its
        // parser seam preserves complete Turtle statements from a capped listing.
        engine: {
          async parse(input, mediaType, parserOptions) {
            if (!budget.truncated) return parseRdf(input, mediaType, { baseIRI: inboxUrl, signal });
            const dataset = new Store();
            if (mediaType !== "text/turtle" && mediaType !== "application/n-triples")
              return dataset;
            await new Promise<void>((resolve) => {
              new Parser({ format: mediaType, baseIRI: parserOptions?.baseIri }).parse(
                input,
                (error, quad) => {
                  if (error || !quad) resolve();
                  else dataset.addQuad(quad);
                },
              );
            });
            return dataset;
          },
        },
      });
    } catch (error) {
      checkAbort(signal);
      if (
        error instanceof RdfFetchError &&
        ((error.status === undefined && error.contentType !== undefined) || error.status === 404)
      ) {
        if (budget.truncated) options.onTruncated?.(0, 0, "bytes");
        return { notifications: [], members: [], truncated: budget.truncated };
      }
      throw error;
    }
    checkAbort(signal);
    const allMembers = containerMembers(inboxUrl, container.dataset);
    const dates = memberDates(allMembers, container.dataset);
    const eligible = allMembers.filter(
      (member) => !isReadMarker(member) && options.select?.(member) !== false,
    );
    // So a page always holds the latest arrivals. The sort is stable: children that the server does
    // not date keep their listing order, after the dated ones.
    if (options.newestFirst) {
      const date = (member: string) => dates.get(member) ?? "";
      eligible.sort((a, b) => (date(a) === date(b) ? 0 : date(a) < date(b) ? 1 : -1));
    }
    const items: InboxNotification[] = [];
    let members = eligible.slice(0, maxItems);
    let unread = eligible.length - members.length;
    let remembered: Map<string, Remembered> | undefined;
    if (options.remember) {
      remembered = memory.get(inboxUrl) ?? new Map();
      memory.set(inboxUrl, remembered);
      const listed = new Set(eligible);
      for (const member of remembered.keys()) if (!listed.has(member)) remembered.delete(member);
      const fresh: string[] = [];
      const waiting: { member: string; attempt: number }[] = [];
      for (const member of eligible) {
        const known = remembered.get(member);
        if (known === undefined) fresh.push(member);
        else if (known instanceof Failed) {
          if (known.times < MAX_CHILD_FAILURES) waiting.push({ member, attempt: known.attempt });
        } else if (known) items.push({ ...known });
      }
      // The child tried longest ago comes first, so each gets its turn.
      const failed = waiting.sort((a, b) => a.attempt - b.attempt).map(({ member }) => member);
      // New children first, so unreadable ones cannot spend the budget on every listing, but a
      // tenth of it is kept for retries, so a flood of new children cannot starve them either.
      // The reserve never takes the whole budget, so unreadable children cannot block new ones.
      const retries = Math.min(failed.length, Math.ceil(maxItems / 10), maxItems - 1);
      const newReads = Math.min(fresh.length, maxItems - retries);
      members = [...fresh.slice(0, newReads), ...failed.slice(0, maxItems - newReads)];
      // A failed child not retried in this listing is still unread.
      unread = fresh.length + failed.length - members.length;
    }
    // A byte-budget cut also leaves unread children, though `listed` is then only a lower bound.
    if (budget.truncated || unread > 0)
      options.onTruncated?.(
        eligible.length,
        eligible.length - unread,
        budget.truncated ? "bytes" : "items",
      );
    let next = 0;
    await Promise.all(
      Array.from({ length: Math.min(6, members.length) }, async () => {
        while (next < members.length) {
          checkAbort(signal);
          const member = members[next++];
          try {
            const { dataset, headers } = await fetchRdf(member, { fetch: fetcher, signal });
            checkAbort(signal);
            let item = parseInboxNotification(member, dataset);
            if (!item && options.readOther && !isInboxContainer(member, dataset)) {
              const link = options.readOther(member, dataset);
              if (link) item = { url: member, type: link.type, object: link.object };
            }
            if (!item && options.includeUnknownActivities && !isInboxContainer(member, dataset))
              item = { url: member, type: "Notification" };
            const received = dates.get(member) ?? serverDate(headers.get("last-modified"));
            if (item && received) item = { ...item, received };
            if (item) items.push(item);
            remembered?.set(member, item ? { ...item } : null);
          } catch {
            checkAbort(signal);
            // An unreadable member must not hide other notifications.
            const before = remembered?.get(member);
            remembered?.set(
              member,
              new Failed((before instanceof Failed ? before.times : 0) + 1, ++attempts),
            );
          }
        }
      }),
    );
    checkAbort(signal);
    return {
      notifications: sortInboxNotifications(items, options.clock?.()),
      members: allMembers,
      truncated: budget.truncated || unread > 0,
    };
  }
  return {
    inbox: async (webId) => (await discover(webId)).inbox,
    async list(inboxUrl, options) {
      return (await listPage(inboxUrl, options)).notifications;
    },
    listPage,
  };
}
