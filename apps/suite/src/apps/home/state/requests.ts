// AUTHORED-BY Claude Opus 5.5
"use client";
/**
 * The Requests inbox binding (03-home-permissions §2.5): one shared list per session, so the
 * Permissions tab badge, the Requests page and a review sheet mounted elsewhere agree. Listing and
 * decisions go only through `@jeswr/pod-access/requests-solid` (listing via `listInboxRequests`,
 * which also recognises share notifications); every decision is one call.
 */

import { fetchRdf } from "@jeswr/fetch-rdf";
import { assertWithinPodScope } from "@jeswr/guarded-fetch";
import {
  type AccessRequestEntry,
  type DecisionPreview,
  type DecisionResult,
  type DenialResult,
  decide as decideRequest,
  deny as denyRequest,
  denyUnreadable as denyUnreadableRequest,
  MAX_MEMBERS,
  previewDecision,
  type RequestDecision,
  recordsRefused,
} from "@jeswr/pod-access/requests-solid";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { type AccountIdSet, createAccountIdSet } from "@/lib/account-id-set";
import type { PodSession } from "@/lib/session/pod-session";
import { onInboxChange } from "@/lib/shared/inbox-change";
import { sharedInboxStore } from "@/lib/shared/inbox-store";
import { useSuiteEnvironment } from "@/shell/environment";
import { type AskedItem, askedCompanions, readAskedItem } from "@/shell/share/asked-item";
import { useHomeSession } from "../components/home-app";
import { discoverDomainItems } from "../lib/model/discovery";
import { DiscoveryBudget } from "../lib/model/discovery-budget";
import { provenanceOf } from "../lib/model/provenance";
import { inStorage } from "../lib/model/rdf";
import { readTypeIndexes } from "../lib/model/type-index";
import { type RequestCaps, requestCaps } from "../lib/requests/caps";
import { type InboxListing, listInboxRequests } from "../lib/requests/listing";
import {
  askedResource,
  type ReadableRequest,
  type RequestCard,
  type RequestLists,
  splitRequests,
  type UnreadableRequest,
} from "../lib/requests/model";

/** Focus refreshes at most this often (§3). */
export const FOCUS_REFRESH_MS = 60_000;

export interface RequestsSnapshot {
  status: "loading" | "ready" | "error";
  entries: readonly AccessRequestEntry[];
  /** Unreadable entries recognised as share notifications, kept out of the unreadable note. */
  shares: ReadonlySet<string>;
  /** Set when the inbox holds more than was read: only the newest `read` of `listed` items. */
  truncated?: InboxListing["truncated"];
}

/** What a decision did: a denial has no choices, nor a record where the storage can't keep one. */
export type RequestOutcome = DecisionResult | (DenialResult & { choices?: undefined });

interface RequestsStore {
  identity: string;
  snapshot: RequestsSnapshot;
  loadedAt: number;
  loading?: Promise<void> | undefined;
  generation: number;
  /** Requests decided in this session, hidden from the waiting lists whatever a listing says. */
  answered: Set<string>;
  /** Items that aren't requests, denied where the storage can't keep a record: hidden here only. */
  hidden: AccountIdSet;
  /** How many of the newest inbox items are read. */
  limit: number;
  /** The owner dismissed the note about unreadable inbox items for this session. */
  unreadableDismissed: boolean;
  listeners: Set<() => void>;
}

const HIDDEN_ITEMS_PREFIX = "suite.requests.hidden.v1:";
const MAX_HIDDEN = 500;

const stores = new WeakMap<typeof globalThis.fetch, RequestsStore>();

function storeFor(session: PodSession): RequestsStore {
  const identity = `${session.webId}\u0000${session.storageUrl}`;
  let store = stores.get(session.fetch);
  if (!store || store.identity !== identity) {
    store = {
      identity,
      snapshot: { status: "loading", entries: [], shares: new Set() },
      loadedAt: 0,
      generation: 0,
      answered: new Set(),
      hidden: createAccountIdSet(
        `${HIDDEN_ITEMS_PREFIX}${session.webId}`,
        session.webId,
        MAX_HIDDEN,
      ),
      limit: MAX_MEMBERS,
      unreadableDismissed: false,
      listeners: new Set(),
    };
    stores.set(session.fetch, store);
  }
  return store;
}

function publish(store: RequestsStore, snapshot: RequestsSnapshot) {
  store.snapshot = snapshot;
  for (const listener of store.listeners) listener();
}

/** The SDK options for this session: the pod's fetch, and an unauthenticated one if it has one. */
export function requestOptions(session: PodSession) {
  return {
    fetch: session.fetch,
    webId: session.webId,
    storage: session.storageUrl,
    // The person who asked, and often their inbox, is on another server: it is reached without
    // the owner's sign-in. The demo's people have no server.
    ...(session.mode === "demo" ? {} : { publicFetch: session.publicFetch }),
  };
}

/** For a request about one file or folder: the files its app needs, and the owner's name for it. */
function resourceOptions(session: PodSession, entry: AccessRequestEntry) {
  if (entry.status === "unreadable" || !entry.resources?.length) return {};
  return {
    companions: (resource: string, role: "viewer" | "editor") =>
      askedCompanions(session, resource, role),
  };
}

/** Re-list the inbox; concurrent callers share one listing, and a later call supersedes it. */
function load(store: RequestsStore, session: PodSession): Promise<void> {
  if (store.loading) return store.loading;
  const generation = ++store.generation;
  const loading = (async () => {
    try {
      const shared = sharedInboxStore(session);
      const listing = await listInboxRequests(
        { ...requestOptions(session), limit: store.limit },
        shared.current,
      );
      if (generation === store.generation) publish(store, { status: "ready", ...listing });
    } catch {
      // A failed refresh keeps the requests already shown.
      if (generation === store.generation && store.snapshot.status !== "ready")
        publish(store, { status: "error", entries: [], shares: new Set() });
    } finally {
      store.loadedAt = Date.now();
      store.loading = undefined;
    }
  })();
  store.loading = loading;
  return loading;
}

export interface RequestsBinding extends RequestLists {
  status: RequestsSnapshot["status"];
  truncated: RequestsSnapshot["truncated"];
  refresh(): Promise<void>;
  /** Read more of an inbox that `truncated` says was left out. */
  showOlder(): Promise<void>;
  /**
   * One SDK decision; the inbox is re-listed afterwards whatever the outcome. A decided request
   * leaves the waiting lists as soon as the decision resolves, so it can't be decided twice while
   * the re-list runs or after it fails.
   */
  decide(
    entry: AccessRequestEntry,
    decision: RequestDecision,
    expected?: DecisionPreview,
  ): Promise<RequestOutcome>;
  /**
   * What `decision` would grant, read-only (GET/HEAD only). Pass the result to `decide` as
   * `expected` so the decision refuses (DecisionPreviewConflictError) if the access it would
   * grant changed after the owner saw it.
   */
  preview(
    entry: AccessRequestEntry,
    decision: RequestDecision,
    signal?: AbortSignal,
  ): Promise<DecisionPreview>;
  /** Whether the note about unreadable inbox items was dismissed in this session. */
  unreadableDismissed: boolean;
  dismissUnreadable(): void;
  /**
   * Deny an inbox item that couldn't be read (§5.4) through pod-access `denyUnreadable`, which
   * records the owner's denial so later listings leave it out. Like `decide`, the item leaves the
   * list as soon as the denial resolves and the inbox is re-listed whatever the outcome. Where the
   * storage can't keep that record the item is hidden on this device, never deleted: it can be an
   * invitation or a message, which the tray still shows.
   */
  denyUnreadable?: (entry: UnreadableRequest) => Promise<void>;
}

export function useRequests(): RequestsBinding {
  const session = useHomeSession();
  const store = storeFor(session);
  const snapshot = useSyncExternalStore(
    useCallback(
      (listener: () => void) => {
        store.listeners.add(listener);
        return () => store.listeners.delete(listener);
      },
      [store],
    ),
    () => store.snapshot,
    () => store.snapshot,
  );
  const refresh = useCallback(() => {
    // A newer refresh (after a decision, say) must not reuse a listing started before it.
    store.loading = undefined;
    return load(store, session);
  }, [store, session]);

  // Requests are in the inbox: turned on or off, there are others to show.
  useEffect(() => onInboxChange(() => void refresh()), [refresh]);

  const showOlder = useCallback(() => {
    store.limit += MAX_MEMBERS;
    return refresh();
  }, [store, refresh]);

  useEffect(() => {
    if (store.snapshot.status !== "ready" || store.loadedAt === 0) void load(store, session);
    const focus = () => {
      if (Date.now() - store.loadedAt >= FOCUS_REFRESH_MS) void load(store, session);
    };
    window.addEventListener("focus", focus);
    return () => window.removeEventListener("focus", focus);
  }, [store, session]);

  const decide = useCallback(
    async (entry: AccessRequestEntry, decision: RequestDecision, expected?: DecisionPreview) => {
      try {
        const asked = entry.status === "unreadable" ? undefined : askedResource(entry);
        // The person is told which file it is by the name its owner gave it.
        const name =
          decision.approve && asked
            ? await readAskedItem(session, asked).then(
                (item) => item.name,
                () => undefined,
              )
            : undefined;
        const result: RequestOutcome = decision.approve
          ? await decideRequest(entry, decision, {
              ...requestOptions(session),
              ...resourceOptions(session, entry),
              ...(name && { resourceName: name }),
              ...(expected && { expected }),
            })
          : // Also where nothing can be approved: the request must not wait for good.
            await denyRequest(entry, requestOptions(session));
        store.answered.add(entry.id);
        publish(store, { ...store.snapshot });
        return result;
      } finally {
        void refresh();
      }
    },
    [store, session, refresh],
  );

  const preview = useCallback(
    (entry: AccessRequestEntry, decision: RequestDecision, signal?: AbortSignal) =>
      previewDecision(entry, decision, {
        ...requestOptions(session),
        ...resourceOptions(session, entry),
        ...(signal && { signal }),
      }),
    [session],
  );

  const denyUnreadable = useCallback(
    async (entry: UnreadableRequest) => {
      try {
        await denyUnreadableRequest(entry, requestOptions(session)).catch((error: unknown) => {
          if (!recordsRefused(error)) throw error;
          store.hidden.save(new Set([entry.id]));
        });
        store.answered.add(entry.id);
        publish(store, { ...store.snapshot });
      } finally {
        void refresh();
      }
    },
    [store, session, refresh],
  );

  const dismissUnreadable = useCallback(() => {
    store.unreadableDismissed = true;
    publish(store, { ...store.snapshot });
  }, [store]);

  return {
    status: snapshot.status,
    truncated: snapshot.truncated,
    ...splitRequests(
      snapshot.entries,
      new Date(),
      store.answered,
      new Set([...snapshot.shares, ...store.hidden.load()]),
    ),
    refresh,
    showOlder,
    decide,
    preview,
    unreadableDismissed: store.unreadableDismissed,
    dismissUnreadable,
    denyUnreadable,
  };
}

/** The file or folder a request names, read from the owner's storage; absent for data types. */
export type Asked =
  | { status: "loading"; url: string }
  | { status: "ready"; url: string; item: AskedItem }
  | { status: "error"; url: string };
export function useAsked(entry: ReadableRequest): Asked | undefined {
  return useOwnItem(askedResource(entry));
}
/** The owner's name for something in their storage. */
export function useOwnItem(url: string | undefined): Asked | undefined {
  const session = useHomeSession();
  const [read, setRead] = useState<Asked>();
  useEffect(() => {
    if (!url) return;
    let live = true;
    readAskedItem(session, url).then(
      (item) => live && setRead({ status: "ready", url, item }),
      () => live && setRead({ status: "error", url }),
    );
    return () => {
      live = false;
    };
  }, [session, url]);
  if (!url) return undefined;
  return read?.url === url ? read : { status: "loading", url };
}

/** Capability flags for the Requests surfaces, from the server-provided environment. */
export function useRequestCaps(): RequestCaps {
  const environment = useSuiteEnvironment();
  return requestCaps(environment.SUITE_TEST_CAPS, process.env.NEXT_PUBLIC_SUITE_CAPS);
}

export interface CardSummary {
  count: number;
  /** Connected services that provided the items ("Provided by Spotify"). */
  sources: string[];
}

/**
 * Item counts and sources for each card from the Home model's discovery. A domain whose
 * discovery failed or stopped early has no reliable count, so its cards get none.
 */
export async function summarizeCards(
  session: Pick<PodSession, "fetch" | "webId" | "storageUrl">,
  cards: readonly RequestCard[],
  signal?: AbortSignal,
): Promise<Record<string, CardSummary>> {
  const domains = [...new Set(cards.flatMap((card) => (card.domainId ? [card.domainId] : [])))];
  if (!domains.length) return {};
  const storage = session.storageUrl;
  const scoped: typeof globalThis.fetch = (input, init) =>
    session.fetch(assertWithinPodScope(storage, String(input)), { ...init, redirect: "error" });
  const budget = new DiscoveryBudget({
    maxRequests: 128,
    timeoutMs: 15_000,
    ...(signal && { signal }),
  });
  const profileUrl = session.webId.split("#")[0] as string;
  // A profile hosted elsewhere is never read with the pod's credentials here.
  const profile = inStorage(profileUrl, storage)
    ? (await fetchRdf(profileUrl, { fetch: scoped, ...(signal && { signal }) })).dataset
    : undefined;
  const { locations } = profile
    ? await readTypeIndexes(scoped, session.webId, profile, storage, { budget })
    : { locations: [] };
  const out: Record<string, CardSummary> = {};
  for (const domain of domains) {
    const found = await discoverDomainItems(domain, {
      fetch: scoped,
      storage,
      typeIndex: locations,
      webId: session.webId,
      ...(profile && { profile }),
      budget,
    });
    if (found.failures.length || found.truncated) continue;
    for (const card of cards.filter((card) => card.domainId === domain)) {
      const items = found.items.filter((item) => item.dataType?.id === card.id);
      const sources = items
        .map((item) =>
          provenanceOf(item.dataset, item.subject, item.containerUrl, {
            userWebId: session.webId,
            storage,
          }),
        )
        .filter((provenance) => provenance.kind !== "you")
        .map((provenance) => provenance.label);
      out[card.id] = { count: items.length, sources: [...new Set(sources)] };
    }
  }
  return out;
}

/** Counts and sources for the open review's cards; empty until (or unless) they are known. */
export function useCardSummaries(cards: readonly RequestCard[]): Record<string, CardSummary> {
  const session = useHomeSession();
  const [summaries, setSummaries] = useState<Record<string, CardSummary>>({});
  const key = cards.map((card) => card.id).join("\u0000");
  // biome-ignore lint/correctness/useExhaustiveDependencies: the card ids are the identity.
  useEffect(() => {
    const controller = new AbortController();
    summarizeCards(session, cards, controller.signal).then(
      (next) => {
        if (!controller.signal.aborted) setSummaries(next);
      },
      () => {
        /* Counts are optional: without them the cards simply show none. */
      },
    );
    return () => controller.abort();
  }, [session, key]);
  return summaries;
}
