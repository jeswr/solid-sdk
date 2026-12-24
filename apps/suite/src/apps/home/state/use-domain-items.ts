// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";
import { RdfFetchError } from "@jeswr/fetch-rdf";
import type { TypedViewData } from "@jeswr/suite-ui";
import type { DatasetCore } from "@rdfjs/types";
import { Store } from "n3";
import { useEffect, useSyncExternalStore } from "react";
import { dateLocale } from "@/lib/dates";
import { isDemoAddress } from "@/lib/demo-pod/constants";
import { nativeTarget } from "../../../components/native-offline-notice";
import { typedViewData } from "../../../components/typed-view-data";
import type { PodSession } from "../../../lib/session/pod-session";
import { type AppSummary, readAppSummaries } from "../lib/model/app-summaries";
import {
  capRecords,
  type DiscoveryOptions,
  type DomainItem,
  type DomainItems,
  discoverDomainItems,
  domainItemKey,
  isOwnItem,
  type RecordLimit,
  sortItems,
} from "../lib/model/discovery";
import { DiscoveryBudget } from "../lib/model/discovery-budget";
import { DOMAINS, UNCATEGORISED } from "../lib/model/domains";
import { inStorage, readResource } from "../lib/model/rdf";
import {
  type DiscoveryFailure,
  type RegisteredLocation,
  readTypeIndexes,
} from "../lib/model/type-index";
import { isUntouched } from "../lib/model/untouched";
import { demoStorageUsage } from "./demo-usage";
import { cardView } from "./presentation";
import { onStorageChange, REVALIDATE_MS } from "./storage-changes";
import { storageUsage } from "./storage-usage";

interface Snapshot {
  status: "loading" | "ready" | "error" | "offline";
  items: readonly DomainItem[];
  views: ReadonlyMap<DomainItem, TypedViewData>;
  failures: readonly DiscoveryFailure[];
  counts: ReadonlyMap<string, number>;
  /** What the apps hold that Home does not list record by record, such as Money's months. */
  apps: readonly AppSummary[];
  /** The pod was read, and holds only what a new account comes with. */
  untouched: boolean;
  truncated: boolean;
  /** Documents shown in part because of the record caps; Retry cannot change this. */
  limited: ReadonlyMap<string, RecordLimit>;
  refreshing: boolean;
  used: number | undefined;
  /** The storage walk is still counting; `used` is the previous total, if any. */
  measuring: boolean;
  updated: number;
  /** When the cards were last read from the pod (ms), for the offline "as of" line. */
  loadedAt?: number;
}
/** How long the profile may take: a slow phone needs more than ten seconds. */
export const PROFILE_TIMEOUT_MS = 25_000;
const initial: Snapshot = {
  status: "loading",
  items: [],
  views: new Map(),
  failures: [],
  counts: new Map(),
  apps: [],
  untouched: false,
  truncated: false,
  limited: new Map(),
  refreshing: false,
  used: undefined,
  measuring: false,
  updated: 0,
};
/** Drops `mode` from each member of a session union, keeping the members distinct. */
type WithoutMode<T> = T extends unknown ? Omit<T, "mode"> : never;
/** Any suite pod session; `mode` also admits a direct Solid login. */
export type HomeSession = WithoutMode<PodSession> & {
  readonly mode: PodSession["mode"] | "solid";
  readonly caps?: { readonly liveUpdates: boolean };
};

function affectsItem(url: string, item: DomainItem): boolean {
  return url === item.url || (url.endsWith("/") && inStorage(item.url, url));
}

function confirmedUnavailable(error: unknown): boolean {
  return error instanceof RdfFetchError && [401, 403, 404, 410].includes(error.status ?? 0);
}

function countItems(items: readonly DomainItem[]) {
  return new Map(
    [...DOMAINS, UNCATEGORISED].map((domain) => [
      domain.id,
      items.filter((item) => item.domain.id === domain.id).length,
    ]),
  );
}

/**
 * Fresh cards win; retain a saved card only where a transient failure prevented its read.
 * The record caps are applied afterwards, to fresh and retained cards alike.
 */
function reconcileItems(
  previous: readonly DomainItem[],
  result: DomainItems,
  failures: readonly DiscoveryFailure[],
  unavailable: readonly string[],
  preserveUnvisited: (item: DomainItem) => boolean,
  /**
   * Resources read by the scan of the item's own domain. Another domain's scan may read
   * the item and discard it, which says nothing about whether it still exists.
   */
  visitedFor: (item: DomainItem) => ReadonlyMap<string, string | null>,
): DomainItem[] {
  const items = new Map(result.items.map((item) => [domainItemKey(item), item]));
  for (const item of previous) {
    // A successful read of the item's own document is authoritative: an ancestor
    // listing failure must not bring back a record that document no longer holds.
    const failedRead =
      !visitedFor(item).has(item.url) && failures.some((failure) => affectsItem(failure.url, item));
    const unvisited =
      preserveUnvisited(item) &&
      !visitedFor(item).has(item.url) &&
      (!result.listings.has(item.containerUrl) ||
        result.listings.get(item.containerUrl)?.has(item.url));
    if (
      !items.has(domainItemKey(item)) &&
      (failedRead || unvisited) &&
      !unavailable.some((url) => affectsItem(url, item))
    )
      items.set(domainItemKey(item), item);
  }
  return sortItems([...items.values()]);
}

const stores = new WeakMap<HomeSession, ReturnType<typeof createDomainStore>>();

/** One store per session object: navigation shares requests; another account never shares data. */
export function domainStore(session: HomeSession) {
  let store = stores.get(session);
  if (!store) {
    store = createDomainStore(session);
    stores.set(session, store);
  }
  return store;
}

function createDomainStore(session: HomeSession) {
  let snapshot = initial;
  const listeners = new Set<() => void>();
  let pending: Promise<void> | undefined;
  let dirty = false;
  /** Counts refreshes, so that a storage total never outlives the cards it was counted for. */
  let round = 0;
  let lastFocus = 0;
  let lastRead = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let detach: (() => void) | undefined;
  type IndexSource = { locations: readonly RegisteredLocation[]; via: readonly string[] };
  /** The profile that failed has been asked for again already. */
  let profileRetried = false;
  let knownIndexes = new Map<string, IndexSource>();
  const publish = (next: Snapshot) => {
    snapshot = next;
    for (const listener of listeners) listener();
  };
  const refresh = (): Promise<void> => {
    if (pending) {
      dirty = true;
      return pending;
    }
    // Every session, the in-browser demo pod included, is unreachable offline: keep
    // what this tab already read, otherwise settle on the offline state. The phone app
    // answers reads with what it saved, so there a first look is worth taking.
    const offline = typeof navigator !== "undefined" && !navigator.onLine;
    if (offline && (snapshot.items.length || !nativeTarget())) {
      publish({
        ...snapshot,
        status: snapshot.items.length ? "ready" : "offline",
        refreshing: false,
      });
      return Promise.resolve();
    }
    const current = ++round;
    lastRead = Date.now();
    let open = true;
    /** The cards are settled: a waiting refresh can start, and new ones needn't wait. */
    const finish = () => {
      if (!open) return;
      open = false;
      pending = undefined;
      if (dirty) {
        dirty = false;
        void refresh();
      }
    };
    const background = snapshot.status !== "loading";
    publish({ ...snapshot, refreshing: background });
    const profileUrl = session.webId.split("#")[0] as string;
    const work = (async () => {
      try {
        const unavailable: string[] = [];
        // One response per request within this refresh: the per-domain scans and the
        // usage walk overlap on containers and registrations.
        const responses = new Map<string, Promise<Response>>();
        const fetch: typeof globalThis.fetch = async (input, init) => {
          const key = `${init?.method ?? "GET"} ${String(input)}`;
          let responsePromise = responses.get(key);
          if (!responsePromise) {
            responsePromise = session.fetch(input, init);
            responses.set(key, responsePromise);
          }
          const response = (await responsePromise).clone();
          // Discovery omits expected 404s; retain their outcome for cache eviction.
          if ([401, 403, 404, 410].includes(response.status)) unavailable.push(String(input));
          return response;
        };
        const profileFetch: typeof globalThis.fetch = inStorage(profileUrl, session.storageUrl)
          ? fetch
          : (input, init) =>
              globalThis.fetch(input, { ...init, credentials: "omit", redirect: "error" });
        let profile: DatasetCore = new Store();
        const profileFailures: DiscoveryFailure[] = [];
        try {
          // Profile discovery has its own deadline so a slow identity host cannot exhaust the scan.
          // Without the profile most folders are never found, so it waits for a slow device too.
          profile = (
            await readResource(profileFetch, profileUrl, AbortSignal.timeout(PROFILE_TIMEOUT_MS))
          ).dataset;
          profileRetried = false;
        } catch (error) {
          profileFailures.push({ url: profileUrl, error });
          if (confirmedUnavailable(error)) unavailable.push(profileUrl);
          else if (!profileRetried) {
            // Show what was found, then read everything once more without being asked.
            profileRetried = true;
            dirty = true;
          }
        }
        const budget = new DiscoveryBudget();
        const freshIndexes = new Map<string, IndexSource>();
        const indexes = await readTypeIndexes(fetch, session.webId, profile, session.storageUrl, {
          budget,
          onIndex: (url, locations, via) => freshIndexes.set(url, { locations, via }),
        });
        // Usage is a separate, complete walk; it runs alongside discovery.
        // A newer refresh counts afresh, so this count stops asking.
        const walk = () =>
          storageUsage(
            (input, init) =>
              current === round ? fetch(input, init) : Promise.reject(new Error("Superseded")),
            session.storageUrl,
          );
        const usage =
          session.mode === "demo" && isDemoAddress(session.storageUrl)
            ? demoStorageUsage().then((used) => used ?? walk())
            : walk();
        // Independent budgets keep a large domain from starving every other domain.
        const scanned = [...DOMAINS, UNCATEGORISED];
        const documentCache: NonNullable<DiscoveryOptions["documentCache"]> = new Map();
        const [domains, summaries] = await Promise.all([
          Promise.all(
            scanned.map((domain) =>
              discoverDomainItems(domain, {
                fetch,
                storage: session.storageUrl,
                webId: session.webId,
                profile,
                typeIndex: indexes.locations,
                documentCache,
              }),
            ),
          ),
          readAppSummaries(fetch, session.storageUrl),
        ]);
        // A folder that could not be read this time keeps what it was last known to hold.
        const apps = summaries.map((summary) =>
          summary.text
            ? summary
            : (snapshot.apps.find(({ app }) => app === summary.app) ?? summary),
        );
        const result: DomainItems = {
          items: [
            ...new Map(
              domains.flatMap((domain) => domain.items).map((i) => [domainItemKey(i), i]),
            ).values(),
          ],
          limited: new Map(domains.flatMap((domain) => [...domain.limited])),
          failures: [
            ...new Map(
              domains.flatMap((domain) => domain.failures).map((failure) => [failure.url, failure]),
            ).values(),
          ],
          truncated: domains.some((domain) => domain.truncated),
          etags: new Map(domains.flatMap((domain) => [...domain.etags])),
          listings: new Map(domains.flatMap((domain) => [...domain.listings])),
        };
        const failures = [...profileFailures, ...indexes.failures, ...result.failures];
        const indexFailures = [...profileFailures, ...indexes.failures];
        const preservedLocations: RegisteredLocation[] = [];
        for (const [url, source] of knownIndexes) {
          if (freshIndexes.has(url)) continue;
          const affected = indexFailures.filter((failure) =>
            [profileUrl, url, ...source.via].includes(failure.url),
          );
          if (
            (indexes.truncated || affected.length > 0) &&
            !affected.some((failure) => confirmedUnavailable(failure.error))
          ) {
            preservedLocations.push(...source.locations);
            freshIndexes.set(url, source);
          }
        }
        const reconciled = reconcileItems(
          snapshot.items,
          result,
          failures,
          unavailable,
          (item) =>
            indexes.truncated ||
            result.truncated ||
            preservedLocations.some(
              (location) =>
                location.instance?.split("#")[0] === item.url ||
                (location.container !== undefined && inStorage(item.url, location.container)),
            ),
          (item) =>
            domains[scanned.findIndex((domain) => domain.id === item.domain.id)]?.etags ??
            result.etags,
        );
        // The refresh-wide record budget is shared in a stable document order once every
        // scan has finished, so response order never decides which cards appear. Cards kept
        // from an unread document take their share like fresh ones, so a full budget never
        // drops them wholesale; a kept document's earlier limit still describes it.
        const capped = capRecords(
          reconciled,
          new Map([
            ...[...snapshot.limited].filter(
              ([url]) => !result.etags.has(url) && reconciled.some((item) => item.url === url),
            ),
            ...result.limited,
          ]),
        );
        const items = sortItems(capped.items);
        const locale = dateLocale();
        const views = new Map(
          await Promise.all(
            items.map(
              async (item) =>
                [
                  item,
                  cardView(
                    item,
                    await typedViewData(item.dataset, item.subject, {
                      storage: session.storageUrl,
                      includeRawData: false,
                      ...(locale ? { locale } : {}),
                      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
                    }),
                  ),
                ] as const,
            ),
          ),
        );
        const untouched =
          !apps.length &&
          !items.some((item) => isOwnItem(item, session.storageUrl, session.webId)) &&
          (await isUntouched(fetch, session.storageUrl, session.webId));
        knownIndexes = freshIndexes;
        publish({
          status:
            failures.length && !items.length && !apps.some(({ text }) => text)
              ? offline
                ? "offline"
                : "error"
              : "ready",
          items,
          views,
          failures,
          counts: countItems(items),
          apps,
          untouched,
          truncated: indexes.truncated || result.truncated,
          limited: capped.limited,
          refreshing: false,
          used: snapshot.used,
          measuring: true,
          updated: background ? snapshot.updated + 1 : snapshot.updated,
          // Saved copies are older than this read of them, by an unknown amount.
          ...(offline ? {} : { loadedAt: Date.now() }),
        });
        // Counting every folder takes longer than finding the cards, so it reports afterwards.
        finish();
        const used = await usage;
        if (current === round) publish({ ...snapshot, used, measuring: false });
      } catch (error) {
        // A newer refresh has taken over, so this one has nothing left to say.
        if (current !== round) return;
        const url = error instanceof RdfFetchError ? (error.url ?? profileUrl) : profileUrl;
        const items = confirmedUnavailable(error)
          ? snapshot.items.filter((item) => !affectsItem(url, item))
          : snapshot.items;
        publish({
          ...snapshot,
          status: items.length ? "ready" : offline ? "offline" : "error",
          items,
          views: new Map([...snapshot.views].filter(([item]) => items.includes(item))),
          counts: countItems(items),
          refreshing: false,
          measuring: false,
          failures: [{ url, error }],
        });
      } finally {
        finish();
      }
    })();
    pending = work;
    return work;
  };
  const invalidate = () => {
    clearTimeout(timer);
    timer = setTimeout(() => void refresh(), 300);
  };
  // Focus alone reads the whole pod at most once a minute; a real change is read at once.
  const revalidate = () => {
    if (Date.now() - lastRead >= REVALIDATE_MS) void refresh();
  };
  const focus = () => {
    // A session with live updates reports focus itself, as a change of its storage root.
    if (detach) return;
    if (Date.now() - lastFocus >= REVALIDATE_MS) {
      lastFocus = Date.now();
      void refresh();
    }
  };
  return {
    getSnapshot: () => snapshot,
    refresh,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      if (listeners.size === 1) {
        // Demo subscribe is its liveUpdates capability. Future sessions can omit it via caps.
        detach =
          session.caps?.liveUpdates === false
            ? undefined
            : onStorageChange(session, invalidate, revalidate);
        if (typeof window !== "undefined") {
          window.addEventListener("focus", focus);
          window.addEventListener("online", invalidate);
        }
      }
      return () => {
        listeners.delete(listener);
        if (!listeners.size) {
          detach?.();
          detach = undefined;
          clearTimeout(timer);
          if (typeof window !== "undefined") {
            window.removeEventListener("focus", focus);
            window.removeEventListener("online", invalidate);
          }
        }
      };
    },
    ensureLoaded: () => {
      if (snapshot.status === "loading" && !pending) void refresh();
    },
  };
}

export function useDomainItems(session: HomeSession) {
  const store = domainStore(session);
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, () => initial);
  useEffect(() => store.ensureLoaded(), [store]);
  return { ...snapshot, refresh: store.refresh };
}
