// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 4.8 (Fable unavailable) — re-review/upgrade candidate
//
// The document-browser's data hook — the SINGLE place the view touches the data
// layer. It owns the "which documents are in my store + which one (if any) am I
// reading + their loading/error state" concern and delegates the actual pod I/O
// to `DocsStore` (src/store.ts); it never re-implements LDP/RDF reading.
//
// ── AUTH SEAM ────────────────────────────────────────────────────────────────
// The authenticated `fetch` is INJECTED, not imported. Pass the session's fetch
// via the `fetch` option (a host passes its pod-auth session's `auth.fetch`);
// omit it and the data layer falls back to the unauthenticated global `fetch`.
// This hook is DELIBERATELY unaware of how the session was created.
// Do NOT hard-wire a login flow here.

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { documentSnapshot } from "../document.js";
import {
  createDocsStore,
  type DocsStore,
  type DocumentEntry,
  nameFromUrl,
  type StoredDocument,
} from "../store.js";
import { errorMessage } from "./format.js";

/**
 * The lifecycle of a write (create / save-edit) as the view renders it: `idle`
 * before any write, `saving` while the pod PUT is in flight (the optimistic
 * state is already visible), `saved` on success, `failed` when the persist
 * rejected (the optimistic change has been reverted). Drives the
 * "Saving…/Saved/failed" indicator.
 */
export type SaveStatus = "idle" | "saving" | "saved" | "failed";

/** True when a caught value is an HTTP access failure (401 / 403). */
function isAccessFailure(err: unknown): err is { status: 401 | 403 } {
  // `@jeswr/fetch-rdf`'s RdfFetchError (and the data layer's write/delete
  // errors) carry a numeric `.status`; we duck-type rather than import the class
  // so the view stays decoupled from the fetch library's identity.
  if (typeof err !== "object" || err === null || !("status" in err)) {
    return false;
  }
  const status = (err as { status?: unknown }).status;
  return status === 401 || status === 403;
}

interface PendingSave {
  optimistic: StoredDocument;
  requestId: number;
}

interface FailedSave {
  url: string;
  title: string;
  body: string;
  message: string;
}

function saveFailureMessage(err: unknown): string {
  if (!isAccessFailure(err)) return errorMessage(err);
  return err.status === 401
    ? "You need to log in to save changes."
    : "You don't have permission to save changes here.";
}

/** Optimistic rows are local until the store returns a document URL. */
export const PENDING_URL_PREFIX = "pod-docs:pending:";

/** What the view needs to render the listing + the open document + states. */
export interface DocsListingState {
  /** Resets local draft state when switching to a different collection. */
  collectionKey: number;
  /** Reset the create form after persistence even if navigation prevented opening the document. */
  createdCount: number;
  /** Submitted edits available for retry within this collection, independent of navigation. */
  failedSaves: readonly FailedSave[];
  /** The documents in the store's container; `[]` until the first load resolves. */
  entries: DocumentEntry[];
  /** The currently open document, or `null` when browsing the list. */
  openDocument: StoredDocument | null;
  /** True while the listing load is in flight. */
  loading: boolean;
  /** True while an individual document is being opened. */
  opening: boolean;
  /**
   * A user-facing error for the current operation, or `null`. A 401/403 is
   * reported as a distinct, login-/permission-flavoured message; any other
   * failure (404, network, parse) is reported generically.
   */
  error: string | null;
  /** True when the current error is an authentication/authorization failure. */
  isAccessError: boolean;
  /** Open a document by URL. Must be a document in this store. */
  open: (url: string) => void;
  /** Close the open document and return to the listing. */
  close: () => void;
  /** Re-fetch the listing (e.g. a manual "retry" after an error). */
  refresh: () => void;
  /**
   * The current write lifecycle for the create / save-edit flows — drives the
   * "Saving…/Saved/failed" indicator. `idle` until the first write.
   */
  saveStatus: SaveStatus;
  /**
   * A user-facing error for the last write that failed, or `null`. A 401/403 is
   * reported with a login-/permission-flavoured message; any other failure is
   * generic. (`saveStatus === "failed"` whenever this is set.)
   */
  saveError: string | null;
  /** True when the last write error was an authentication/authorization failure. */
  isSaveAccessError: boolean;
  /**
   * Create a new document (optimistic): a placeholder row is inserted into the
   * listing immediately, the pod write runs async, and on success the row is
   * replaced with the persisted entry and the document is opened. On failure the
   * placeholder is removed and `saveStatus` becomes `failed` with `saveError`.
   * Rejects (and surfaces an error) when `title` and `body` are both blank.
   */
  createDocument: (input: { title: string; body: string }) => Promise<void>;
  /**
   * Save an edit to the currently-open document's body (optimistic): the open
   * document's body updates immediately, the pod write (a new PROV revision)
   * runs async under the document's `If-Match` etag. On success the open
   * document is refreshed with the new etag/revision; on failure the body is
   * reverted and `saveStatus` becomes `failed`. A no-op when no document is open.
   * SINGLE-FLIGHT (per document): calling this while a save to the SAME open
   * document is already in flight is a no-op (the second call returns
   * immediately, no second write) — so saves to one document never overlap and a
   * save always resolves against the etag/body it started from (no lost update /
   * etag desync). A save to a DIFFERENT document (after navigating to open it) is
   * NOT blocked by another document's in-flight save.
   */
  saveOpenDocument: (body: string) => Promise<void>;
}

/** Options for {@link useDocsListing}. */
export interface UseDocsListingOptions {
  /** Development only: allow HTTP loopback identity metadata during registration. */
  allowInsecureLoopback?: boolean;
  /** Restore the collection saved for this WebID and storage root, preserving its identifier. */
  container?: string;
  /** Save the assigned collection under the supplied identity, including when a write finishes after navigation. */
  onContainerChange?: (selection: { podRoot: string; webId: string; container: string }) => void;
  /**
   * The authenticated fetch. Omit to use the unauthenticated global fetch.
   * This is the injectable auth seam — see the file header.
   */
  fetch?: typeof fetch;
  /**
   * Construct the data-layer store. Injectable so a test can supply a
   * pre-wired/stub store; defaults to the real `createDocsStore`. The view never
   * imports the store directly — it flows through this seam.
   */
  createStore?: typeof createDocsStore;
}

/**
 * React state for browsing a pod's Pod-Docs documents. Builds a `DocsStore`
 * bound to (`podRoot`, `webId`) and lists it on mount; re-lists whenever either
 * identity prop (or the injected fetch/store factory) changes — a new pod/WebID
 * resets the open document and re-loads that store rather than stranding the
 * view on the previous pod's documents.
 *
 * The data layer exposes NO `AbortSignal`, so staleness is handled here: a
 * monotonic request counter is bumped on every load/open/close/unmount, and an
 * async result is committed only if its captured id is still current — so a slow
 * earlier load can never overwrite a newer one, and a read resolving after
 * unmount is dropped (the classic stale race + no-setState-after-unmount).
 */
export function useDocsListing(
  podRoot: string,
  webId: string,
  options: UseDocsListingOptions = {},
): DocsListingState {
  const {
    fetch: authedFetch,
    createStore = createDocsStore,
    container,
    onContainerChange,
    allowInsecureLoopback = false,
  } = options;
  const containerCallback = useRef(onContainerChange);
  useEffect(() => {
    containerCallback.current = onContainerChange;
  }, [onContainerChange]);

  // The store is rebuilt only when an identity input changes — so the load
  // effect's dependency is a stable reference across unrelated re-renders.
  const storeOptions = useMemo(
    () => ({
      podRoot,
      webId,
      allowInsecureLoopback,
      onContainerChange: (assigned: string) =>
        containerCallback.current?.({ podRoot, webId, container: assigned }),
      ...(authedFetch ? { fetchImpl: authedFetch } : {}),
    }),
    [podRoot, webId, authedFetch, allowInsecureLoopback],
  );
  const [selection, setSelection] = useState(() => ({
    storeOptions,
    createStore,
    container,
    store: createStore({ ...storeOptions, container }),
    collectionKey: 0,
    inFlight: new Map<string, PendingSave>(),
  }));
  if (
    selection.storeOptions !== storeOptions ||
    selection.createStore !== createStore ||
    selection.container !== container
  ) {
    // A host saving the just-assigned identifier acknowledges this store's
    // collection; keep its open document and in-flight creation intact.
    const acknowledged =
      selection.storeOptions === storeOptions &&
      selection.createStore === createStore &&
      selection.store.container === container;
    setSelection({
      storeOptions,
      createStore,
      container,
      collectionKey: acknowledged ? selection.collectionKey : selection.collectionKey + 1,
      inFlight: acknowledged ? selection.inFlight : new Map<string, PendingSave>(),
      store: acknowledged ? selection.store : createStore({ ...storeOptions, container }),
    });
  }
  const store: DocsStore = selection.store;

  const [entries, setEntries] = useState<DocumentEntry[]>([]);
  const [openDocument, setOpenDocument] = useState<StoredDocument | null>(null);
  const [loading, setLoading] = useState(false);
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isAccessError, setIsAccessError] = useState(false);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>("idle");
  const [saveError, setSaveError] = useState<string | null>(null);
  const [isSaveAccessError, setIsSaveAccessError] = useState(false);
  const [failedSaves, setFailedSaves] = useState<FailedSave[]>([]);
  const [createdCount, setCreatedCount] = useState(0);
  // Bumped to force a re-fetch of the listing (refresh) without a store change.
  const [reloadToken, setReloadToken] = useState(0);
  // Monotonic id for the in-flight async op; bumped on every navigation action
  // (and on effect cleanup / unmount) so a resolved-but-stale response is
  // discarded. Imperative, event-driven bookkeeping — a ref is the right home
  // (NOT render-derived state). The render-time reset below is what must NOT
  // use a render-mutated ref; this guard is only ever read/written in effects
  // and event handlers, never during render.
  const requestRef = useRef(0);
  // A refresh may cancel auto-opening a new document while its form is still mounted.
  const formRequest = useRef<number | null>(null);
  // A different store must never inherit a previous editor's in-flight saves.
  const { inFlight, collectionKey } = selection;
  // A write outlives editor navigation and refreshes, but never the collection.
  const activeCollection = useRef<number | null>(collectionKey);
  useLayoutEffect(() => {
    activeCollection.current = collectionKey;
    return () => {
      activeCollection.current = null;
    };
  }, [collectionKey]);

  const clearSaveStatus = useCallback(() => {
    setSaveStatus("idle");
    setSaveError(null);
    setIsSaveAccessError(false);
  }, []);
  // A host may reuse a store instance across identities.
  const [prevCollectionKey, setPrevCollectionKey] = useState(collectionKey);

  // Reset the navigation state DURING render when the collection changes
  // (React's documented "adjusting state when a prop changes" pattern — applies
  // in the same commit, so the view never flashes the previous pod's open
  // document). The load effect below then lists the new store.
  //
  // `opening` MUST be reset here too: if a store dep (podRoot/webId/fetch/
  // createStore) changes while an open `store.read()` is in flight, that read's
  // captured request id is staled by the load effect's guard bump (below) and is
  // therefore dropped — its `setOpening(false)` never runs. Without this reset
  // the view would stay stuck on the open/loading flag (table hidden) forever
  // after the new listing loads. The guard is bumped — not here (mutating the
  // request ref during render would break concurrent rendering; see its note
  // above) — but in the load effect that re-runs on the store change AND in the
  // old effect's cleanup, both of which invalidate the in-flight read so it can
  // never later flip state for the old store.
  if (prevCollectionKey !== collectionKey) {
    setPrevCollectionKey(collectionKey);
    setEntries([]);
    setFailedSaves([]);
    setLoading(true);
    setOpenDocument(null);
    setOpening(false);
    setError(null);
    setIsAccessError(false);
    // A new pod/WebID also resets the write indicator — a "Saved"/"failed" from
    // the previous store must not bleed into the new one's view.
    setSaveStatus("idle");
    setSaveError(null);
    setIsSaveAccessError(false);
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: reloadToken and collectionKey trigger re-listing even with a reused store
  useEffect(() => {
    // Bumping the request id here invalidates any in-flight open `read()` (its
    // captured id is now stale), so a load starting (store change or refresh)
    // can never have its `setOpening(false)` run from the dropped read — we must
    // clear `opening` ourselves. (The store-change render reset clears it in the
    // same commit for the no-flash case; this also covers a refresh-while-opening.)
    requestRef.current++;
    let stale = false;
    // The list may still be loading when the author creates a document.
    // Only a change of store or a refresh supersedes this listing.
    setEntries((rows) => rows.filter((row) => row.url.startsWith(PENDING_URL_PREFIX)));
    clearSaveStatus();
    setLoading(true);
    setOpening(false);
    setError(null);
    setIsAccessError(false);
    setOpenDocument(null);

    store
      .list({ reportForbidden: "known" })
      .then((result) => {
        if (stale) return;
        const listed = new Set(result.map((entry) => entry.url));
        setEntries((created) => [...result, ...created.filter((entry) => !listed.has(entry.url))]);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (stale) return;
        if (isAccessFailure(err)) {
          setIsAccessError(true);
          setError(
            err.status === 401
              ? "You need to log in to view these documents."
              : "You don't have permission to view these documents.",
          );
        } else {
          setError(errorMessage(err));
        }
        setLoading(false);
      });

    return () => {
      // Invalidate any in-flight load so its response (the store can't abort) is
      // dropped on store change / refresh / unmount.
      stale = true;
      requestRef.current++;
    };
  }, [store, collectionKey, reloadToken, clearSaveStatus]);

  const open = useCallback(
    (url: string) => {
      const requestId = ++requestRef.current;
      formRequest.current = null;
      clearSaveStatus();
      setOpening(true);
      setError(null);
      setIsAccessError(false);

      // A GET racing this editor's own PUT could return its previous ETag
      // and lose the pending revision on the next edit. Resume that save.
      const pending = inFlight.get(url);
      if (pending) {
        pending.requestId = requestId;
        setOpenDocument(pending.optimistic);
        setOpening(false);
        setSaveStatus("saving");
        return;
      }
      store
        .read(url)
        .then((doc) => {
          if (requestId !== requestRef.current) {
            return; // navigated away before this read resolved
          }
          if (doc === undefined) {
            setError("That document could not be found.");
          } else {
            setOpenDocument(doc);
          }
          setOpening(false);
        })
        .catch((err: unknown) => {
          if (requestId !== requestRef.current) {
            return;
          }
          if (isAccessFailure(err)) {
            setIsAccessError(true);
            setError(
              err.status === 401
                ? "You need to log in to view this document."
                : "You don't have permission to view this document.",
            );
          } else {
            setError(errorMessage(err));
          }
          setOpening(false);
        });
    },
    [store, clearSaveStatus, inFlight],
  );

  const close = useCallback(() => {
    // Invalidate any in-flight open and return to the listing.
    requestRef.current++;
    clearSaveStatus();
    setOpenDocument(null);
    setOpening(false);
    setError(null);
    setIsAccessError(false);
  }, [clearSaveStatus]);

  const refresh = useCallback(() => {
    setReloadToken((n) => n + 1);
  }, []);

  const reportSaveFailure = useCallback((err: unknown) => {
    setIsSaveAccessError(isAccessFailure(err));
    setSaveError(saveFailureMessage(err));
    setSaveStatus("failed");
  }, []);

  const createDocument = useCallback(
    async (input: { title: string; body: string }) => {
      const title = input.title.trim();
      const body = input.body;
      // Validation: a document with neither a title nor a body is rejected
      // before any optimistic insert or pod I/O — there is nothing to create.
      if (title === "" && body.trim() === "") {
        setIsSaveAccessError(false);
        setSaveError("Enter a title or some content before creating a document.");
        setSaveStatus("failed");
        return;
      }

      // Optimistic insert: a placeholder row keyed by a temporary, local-only URL
      // appears in the listing IMMEDIATELY, before the pod write resolves. The
      // temp URL is never sent to the pod and is replaced by the real persisted
      // URL on success. Don't override a later navigation when it settles.
      const requestId = ++requestRef.current;
      formRequest.current = requestId;
      setOpening(false);
      const now = new Date();
      const tempUrl = `${PENDING_URL_PREFIX}${requestId}`;
      const placeholder: DocumentEntry = {
        url: tempUrl,
        name: title || "Untitled",
        title,
        isContainer: false,
        modified: now.toISOString(),
      };
      setEntries((prev) => [...prev, placeholder]);
      setSaveStatus("saving");
      setSaveError(null);
      setIsSaveAccessError(false);

      try {
        const { url, etag } = await store.create({ title, body, now });
        if (activeCollection.current !== collectionKey) return;
        setCreatedCount((count) => count + 1);
        // Swap the placeholder for the persisted entry (real URL keeps the row
        // stable for React + makes it openable). Then open the new document so
        // the author lands in it.
        setEntries((prev) =>
          prev.some((entry) => entry.url === url)
            ? prev.filter((entry) => entry.url !== tempUrl)
            : prev.map((entry) =>
                entry.url === tempUrl ? { ...entry, url, name: nameFromUrl(url) } : entry,
              ),
        );
        if (requestId !== requestRef.current) return;
        setSaveStatus("saved");
        setOpenDocument({ url, etag, data: documentSnapshot(url, { title, body, now }) });
        setOpening(false);
      } catch (err) {
        if (activeCollection.current !== collectionKey) return;
        // Revert: drop the optimistic placeholder so the listing reflects the
        // pod's true (unchanged) state, and surface the failure.
        setEntries((prev) => prev.filter((e) => e.url !== tempUrl));
        if (formRequest.current === requestId) reportSaveFailure(err);
      }
    },
    [store, collectionKey, reportSaveFailure],
  );

  const saveOpenDocument = useCallback(
    async (body: string) => {
      const current = openDocument;
      if (current === null) return; // nothing open to save

      if (inFlight.has(current.url)) return;
      const input = {
        title: current.data.title,
        body,
        format: current.data.format,
        creator: current.data.creator,
        created: current.data.created,
        priorRevisions: current.data.revisions,
        now: new Date(),
      };
      const data = documentSnapshot(current.url, input);
      const pending = { optimistic: { ...current, data }, requestId: requestRef.current };
      inFlight.set(current.url, pending);
      setFailedSaves((failures) => failures.filter((failure) => failure.url !== current.url));
      setOpenDocument(pending.optimistic);
      setSaveStatus("saving");
      setSaveError(null);
      setIsSaveAccessError(false);

      try {
        const { etag } = await store.save(current.url, input, current.etag);
        if (activeCollection.current !== collectionKey) return;
        setEntries((rows) =>
          rows.map((row) => (row.url === current.url ? { ...row, modified: data.modified } : row)),
        );
        if (pending.requestId !== requestRef.current) return;
        setOpenDocument({ url: current.url, etag, data });
        setSaveStatus("saved");
      } catch (err) {
        if (activeCollection.current !== collectionKey) return;
        const failure = {
          url: current.url,
          title: data.title || nameFromUrl(current.url),
          body,
          message: saveFailureMessage(err),
        };
        setFailedSaves((failures) => [...failures, failure]);
        if (pending.requestId !== requestRef.current) return;
        setOpenDocument(current);
        reportSaveFailure(err);
      } finally {
        // Other documents may still have independent writes in progress.
        inFlight.delete(current.url);
      }
    },
    [store, collectionKey, openDocument, reportSaveFailure, inFlight],
  );

  return {
    collectionKey,
    createdCount,
    failedSaves,
    entries,
    openDocument,
    loading,
    opening,
    error,
    isAccessError,
    open,
    close,
    refresh,
    saveStatus:
      !openDocument && entries.some((entry) => entry.url.startsWith(PENDING_URL_PREFIX))
        ? "saving"
        : saveStatus,
    saveError,
    isSaveAccessError,
    createDocument,
    saveOpenDocument,
  };
}
