// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex
// AUTHORED-BY Codex GPT-6
"use client";

/**
 * Drive's client state: the storage client for the active account, the
 * resolved Drive root, preferences, live folder listings and the upload
 * queue. Screens read it through {@link useDrive} and {@link useFolder}.
 */

import { RdfFetchError } from "@jeswr/fetch-rdf";
import { toast } from "@jeswr/suite-ui";
import { termsEqual } from "@jeswr/suite-vocab";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { agreedFetch, hasAgreed } from "@/lib/other-pods/agreements";
import { warnRegistrationFailed } from "@/lib/registration-notice";
import { registerOpenCopy } from "@/lib/session/open-copies";
import { useDateRefresh } from "@/lib/use-date-format";
import { useOptionalPreferences } from "@/shell/settings/preferences";
import { boundedRead } from "../../../lib/session/bounded-read";
import type { PodSession } from "../../../lib/session/pod-session";
import { ResourceWriteError } from "../../docs/lib/model/errors";
import {
  discoverProfileRegistrations,
  ensureTypeRegistrations,
} from "../../docs/lib/model/type-index";
import { demoStars } from "../demo/stars";
import { DriveAccessDestinationError } from "../lib/client/access";
import { BootstrapIdentityError, driveBootstrapFetch } from "../lib/client/bootstrap";
import {
  createSolidDriveClient,
  type DriveClient,
  DriveError,
  type DriveItem,
  nameOf,
  parentOf,
} from "../lib/client/client";
import { isOwnStorage } from "../lib/client/ownership";
import { DRIVE_ROOT_CLASS } from "../lib/constants";
import { foreignPreviewFetch } from "../lib/preview/foreign";
import { useAccessConfirmation } from "./access-confirmation";
import { useDriveReplay } from "./outbox";
import { type DrivePreferences, useDrivePreferences } from "./prefs";
import { useReconnect } from "./reconnect";
import { isUnreachable, keepListings, listingsOf, SavedListings } from "./saved-listings";
import { forgetThumbnails } from "./thumbnails";
import { type UploadQueue, useUploadQueue } from "./uploads";
import {
  type KeptVersion,
  keepVersionAgainst,
  keepVersionBeforeReplace,
  reportVersionLost,
} from "./versions";

export interface DriveContextValue {
  readonly session: PodSession;
  readonly client: DriveClient;
  /** `undefined` while the root is being resolved. */
  readonly driveRoot: string | undefined;
  readonly rootError: unknown;
  readonly retryRoot: () => void;
  readonly prefs: DrivePreferences;
  readonly updatePrefs: (change: (current: DrivePreferences) => DrivePreferences) => void;
  readonly uploads: UploadQueue;
  /** Bumped for a folder URL whenever something inside it changes. */
  readonly changes: {
    subscribe(folder: string, listener: () => void): () => void;
    subscribeSubtree(root: string, listener: () => void): () => void;
  };
  /** Revalidate a resource, its parent and any open descendant listings/metadata. */
  readonly invalidate: (url: string) => void;
  /**
   * Keep the current content as a version before Drive replaces it (DRV-13), unless the
   * storage keeps versions itself. Never throws; tells the user when no copy was kept.
   */
  readonly keepVersion: (url: string) => Promise<void>;
  /** Keep the version a conditional save replaces; the caller reports a lost copy (M4). */
  readonly keepVersionAgainst: (url: string, ifMatch: string) => Promise<KeptVersion>;
}

const DriveContext = createContext<DriveContextValue | undefined>(undefined);

export class DriveRootDiscoveryError extends Error {
  constructor(cause: unknown) {
    // Only a refusal says something about access: a request that got no answer does not.
    const refused = cause instanceof RdfFetchError && [401, 403].includes(cause.status ?? 0);
    super(
      `Can't look up your Drive folder. ${refused ? "Check your access and try again." : "Try again."}`,
      { cause },
    );
  }
}

/** What the attempts to set up a new Drive folder have done so far. */
interface Progress {
  /** This visit made the folder. */
  created: boolean;
  /** The folder this attempt had settled and was registering when it ended. */
  registering?: string | undefined;
}

async function resolveDriveRoot(
  client: DriveClient,
  session: PodSession,
  signal: AbortSignal,
  provision: boolean,
  onFolder: (root: string) => void,
): Promise<string> {
  const progress: Progress = { created: false };
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted();
    try {
      return await resolveDriveRootAttempt(client, session, signal, provision, progress, onFolder);
    } catch (error) {
      const conflict =
        error instanceof BootstrapIdentityError ||
        (error instanceof DriveError && error.kind === "conflict") ||
        (error instanceof ResourceWriteError && error.status === 412);
      if (!conflict || attempt >= 3) {
        // An earlier visit that could not register it either may have left files here: show them.
        const { registering } = progress;
        if (registering && (await readable(client, registering, signal))) onFolder(registering);
        throw error;
      }
      // Another tab may have linked or registered its index. Start with discovery
      // again and fresh bootstrap captures, never replay a stale conditional write.
    }
  }
}

async function readable(client: DriveClient, folder: string, signal: AbortSignal) {
  try {
    await client.list(folder, { signal });
    return true;
  } catch {
    return false;
  }
}

async function resolveDriveRootAttempt(
  client: DriveClient,
  session: PodSession,
  signal: AbortSignal,
  provision: boolean,
  progress: Progress,
  onFolder: (root: string) => void,
): Promise<string> {
  progress.registering = undefined;
  try {
    const discover = () =>
      discoverProfileRegistrations(
        session.webId,
        session.fetch,
        session.storageUrl,
        session.mode === "extension" ? session.publicFetch : undefined,
      );
    // One budget covers the profile and every linked index/preferences read.
    const locations =
      session.mode === "extension" ? await boundedRead(discover, 5000, signal) : await discover();
    // Reuse the first DriveRoot container in discovery order (public, then private).
    // A DriveRoot can also be registered as an instance of the root container.
    // Resource instances without a trailing slash cannot serve as a folder.
    const existing = locations.find(
      (location) =>
        termsEqual(location.forClass, DRIVE_ROOT_CLASS) &&
        (location.container || location.instance?.endsWith("/")),
    );
    const root = existing?.container ?? existing?.instance;
    if (root) return root;
  } catch (cause) {
    if (session.mode === "extension") return session.storageUrl;
    throw new DriveRootDiscoveryError(cause);
  }
  // Extension storage grants don't confer access to the profile/preferences or Control
  // needed to bootstrap a private Type Index. Browse the granted root without provisioning.
  if (session.mode === "extension") return session.storageUrl;
  const root = `${session.storageUrl}drive/`;
  if (!provision) return root;
  // The suite's own first set-up often links the index at the same moment, so registering has to
  // start again. The folder is settled by then and need not be.
  if (!progress.created) {
    try {
      await client.createFolder(root, { kind: "inherit-verified" });
      // A conflict means another tab is creating it and may yet withdraw it: check again.
      progress.created = true;
    } catch (error) {
      if (!(error instanceof DriveError && error.kind === "conflict")) throw error;
    }
  }
  // The folder is ready to use: listing it does not wait for the rest.
  if (progress.created) onFolder(root);
  progress.registering = root;
  // Register the root so other apps (and Drive on another device) find it.
  await ensureTypeRegistrations({
    webId: session.webId,
    podRoot: session.storageUrl,
    registrations: [{ forClass: DRIVE_ROOT_CLASS, container: root }],
    fetchImpl: driveBootstrapFetch(session.fetch, session.storageUrl),
  });
  return root;
}

export function DriveProvider({
  session,
  children,
  provision = true,
}: {
  session: PodSession;
  children: ReactNode;
  /** Share intake may browse without provisioning or resuming any pod writes on mount. */
  provision?: boolean;
}) {
  const { confirmAccess, dialog } = useAccessConfirmation();
  const [driveRoot, setDriveRoot] = useState<string>();
  const [rootError, setRootError] = useState<unknown>();
  /** The Drive folder has to be looked up again once there is a connection. */
  const [rootWaiting, setRootWaiting] = useState(false);
  const [rootAttempt, setRootAttempt] = useState(0);
  const retryRoot = useCallback(() => setRootAttempt((attempt) => attempt + 1), []);
  const [prefs, updatePrefs] = useDrivePreferences(session.webId);
  useEffect(() => {
    let live = true;
    void demoStars(session).then((stars) => {
      if (live && stars)
        updatePrefs((current) => ({ ...current, starred: [...current.starred, ...stars] }));
    });
    return () => {
      live = false;
    };
  }, [session, updatePrefs]);
  const listeners = useRef(new Map<string, Set<() => void>>());
  const subtreeListeners = useRef(new Map<string, Set<() => void>>());
  const changes = useMemo<DriveContextValue["changes"]>(
    () => ({
      subscribe(folder, listener) {
        const set = listeners.current.get(folder) ?? new Set();
        set.add(listener);
        listeners.current.set(folder, set);
        return () => set.delete(listener);
      },
      subscribeSubtree(root, listener) {
        const set = subtreeListeners.current.get(root) ?? new Set();
        set.add(listener);
        subtreeListeners.current.set(root, set);
        return () => {
          set.delete(listener);
          if (set.size === 0) subtreeListeners.current.delete(root);
        };
      },
    }),
    [],
  );

  const invalidate = useCallback((url: string) => {
    const notify = (folder: string | undefined) => {
      if (!folder) return;
      for (const listener of listeners.current.get(folder) ?? []) listener();
    };
    // ACL endpoints are discovered URLs and may have opaque names. A file event
    // can change inherited access anywhere below its parent, so fan out there too.
    const affectedRoot = url.endsWith("/") ? url : parentOf(url);
    for (const folder of listeners.current.keys())
      if (affectedRoot && folder.startsWith(affectedRoot)) notify(folder);
    if (url.endsWith("/")) notify(parentOf(url));
    for (const [root, subscribers] of subtreeListeners.current) {
      if (
        url === root ||
        url.startsWith(root.endsWith("/") ? root : `${root}/`) ||
        (affectedRoot && root.startsWith(affectedRoot))
      ) {
        for (const listener of subscribers) listener();
      }
    }
  }, []);

  const client = useMemo(
    () =>
      createSolidDriveClient({
        storageUrl: session.storageUrl,
        fetch: session.fetch,
        confirmAccess,
        webId: session.webId,
        provision,
        onProtectionChange: invalidate,
        onPrivateFolder: (url) =>
          toast(`${nameOf(url)} was restored as private`, {
            description:
              "Its original access was unknown. Only you can access this folder and new files in it.",
          }),
      }),
    [session, confirmAccess, invalidate, provision],
  );

  const settings = useOptionalPreferences();
  // Settings > Offline governs this copy too; until the settings are read nothing is written.
  const keepOffline = !settings || (settings.ready ? settings.preferences.offline : null);
  const listings = useMemo(() => {
    let storage: Storage | undefined;
    try {
      storage = globalThis.localStorage;
    } catch {
      // Blocked storage: Drive works without a copy.
    }
    return new SavedListings(session, session.mode === "demo" ? undefined : storage, null);
  }, [session]);
  keepListings(client, listings);
  useEffect(() => {
    if (keepOffline !== null) listings.setEnabled(keepOffline);
  }, [listings, keepOffline]);
  useEffect(() => {
    const settled = registerOpenCopy(session.webId, async () => listings.close());
    return () => {
      listings.flush();
      settled();
    };
  }, [listings, session.webId]);

  // Pictures of private files do not outlive the session they were read with.
  useEffect(() => () => forgetThumbnails(client), [client]);
  useEffect(() => session.subscribe((url) => invalidate(url)), [session, invalidate]);
  useDriveReplay(session, driveRoot, invalidate);

  useEffect(() => {
    if (!provision) return;
    let live = true;
    const check = async (retry = false) => {
      try {
        // Usually nothing was waiting on load: listings are current, so leave them alone.
        // Before a Retry, another tab or operation may already have settled the deletion.
        let refresh = retry;
        const unresolved = await client.recheckDeletions?.(() => {
          refresh = true;
        });
        if (!live) return;
        if (refresh) invalidate(session.storageUrl);
        if (unresolved?.length)
          toast.error("Still deleting on the server", {
            action: { label: "Retry", onClick: () => void check(true) },
          });
      } catch {
        if (live)
          toast.error("Couldn't check pending deletions", {
            action: { label: "Retry", onClick: () => void check(true) },
          });
      }
    };
    void check();
    return () => {
      live = false;
    };
  }, [client, invalidate, session.storageUrl, provision]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: rootAttempt retries discovery without reloading the session
  useEffect(() => {
    let live = true;
    const controller = new AbortController();
    setDriveRoot(undefined);
    setRootError(undefined);
    setRootWaiting(false);
    let ready = false;
    const opened = (root: string) => {
      listings.root = root;
      setDriveRoot(root);
    };
    resolveDriveRoot(client, session, controller.signal, provision, (root) => {
      ready = true;
      if (live) opened(root);
    }).then(
      (root) => {
        if (live) opened(root);
      },
      (error: unknown) => {
        if (!live) return;
        // Files can be saved without the registration, and the next visit registers again.
        // Never work on in a pod whose own files would be written over its access rules.
        if (ready && !(error instanceof DriveAccessDestinationError))
          return void warnRegistrationFailed("Your files");
        // Without a connection Drive opens where it was last time, to look around.
        const unreachable = isUnreachable(error);
        setRootWaiting(unreachable);
        const last = unreachable ? listings.root : undefined;
        setDriveRoot(last);
        if (!last) setRootError(error);
      },
    );
    return () => {
      live = false;
      controller.abort();
    };
  }, [client, session, listings, rootAttempt, provision]);
  useReconnect(rootWaiting, retryRoot);

  const keepVersion = useCallback(
    async (url: string) => {
      if (!(await keepVersionBeforeReplace({ client, driveRoot, session }, url)))
        reportVersionLost(url);
    },
    [client, driveRoot, session],
  );
  const keepAgainst = useCallback(
    (url: string, ifMatch: string) =>
      keepVersionAgainst({ client, driveRoot, session }, url, ifMatch),
    [client, driveRoot, session],
  );
  const uploads = useUploadQueue(
    client,
    invalidate,
    JSON.stringify([session.storageUrl, session.webId]),
    keepVersion,
  );

  const value = useMemo<DriveContextValue>(
    () => ({
      session,
      client,
      driveRoot,
      rootError,
      retryRoot,
      prefs,
      updatePrefs,
      uploads,
      invalidate,
      changes,
      keepVersion,
      keepVersionAgainst: keepAgainst,
    }),
    [
      session,
      client,
      driveRoot,
      rootError,
      retryRoot,
      prefs,
      updatePrefs,
      uploads,
      invalidate,
      changes,
      keepVersion,
      keepAgainst,
    ],
  );
  return (
    <DriveContext value={value}>
      {children}
      {dialog}
    </DriveContext>
  );
}

/**
 * A resource outside the user's storage is read with a client whose transport uses the session
 * only inside the storage: everything else goes credential-free, without referrer or cache.
 * Once the reader consents (`useForeignConsent`), the item's own folder uses the session too,
 * whose grant still decides which addresses there receive credentials.
 * Resources inside the storage keep the account's own client unchanged.
 */
export function ForeignPreviewScope({ url, children }: { url: string; children: ReactNode }) {
  const parent = useDrive();
  const { session } = parent;
  const own = isOwnStorage(url, session.storageUrl);
  // The folder that holds the item, or the shared folder itself: never the rest of that pod.
  // Within it, the account still goes only to the addresses that the reader agreed to.
  const scope = new URL(".", url).href;
  const [consented, setConsented] = useState<{ session: PodSession; url: string }>();
  const granted =
    (consented?.session === session && consented.url === url) || hasAgreed(session, url);
  const consent = useCallback(() => setConsented({ session, url }), [session, url]);
  const client = useMemo(
    () =>
      own
        ? undefined
        : createSolidDriveClient({
            storageUrl: scope,
            fetch: foreignPreviewFetch(
              session.mode === "solid" ? { ...session, fetch: agreedFetch(session) } : session,
              granted ? scope : undefined,
            ),
            webId: session.webId,
            provision: false,
          }),
    [own, session, scope, granted],
  );
  useEffect(() => (client ? () => forgetThumbnails(client) : undefined), [client]);
  const value = useMemo(() => (client ? { ...parent, client } : parent), [parent, client]);
  return (
    <ForeignConsent value={consent}>
      <DriveContext value={value}>{children}</DriveContext>
    </ForeignConsent>
  );
}

const ForeignConsent = createContext<() => void>(() => {});
/** Records that the reader agreed to open the foreign item in scope with their account. */
export const useForeignConsent = () => useContext(ForeignConsent);

export function useDrive(): DriveContextValue {
  useDateRefresh();
  const value = useContext(DriveContext);
  if (!value) throw new Error("useDrive outside DriveProvider");
  return value;
}

export type FolderState =
  | { status: "loading" }
  | {
      status: "ready";
      items: DriveItem[];
      refreshing: boolean;
      /** When it was read, if there is no connection and it comes from this device. */
      saved?: Date | undefined;
    }
  | { status: "error"; error: unknown };

/** A live listing of a folder: reloads when anything inside it changes. */
export function useFolder(url: string | undefined): FolderState & { reload: () => void } {
  const { client, changes } = useDrive();
  const [snapshot, setSnapshot] = useState<{
    url: string | undefined;
    client: DriveClient;
    state: FolderState;
  }>({ url, client, state: { status: "loading" } });
  const generation = useRef(0);
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((n) => n + 1), []);
  useEffect(() => {
    if (!url) return;
    return changes.subscribe(url, reload);
  }, [url, changes, reload]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: tick forces a re-list
  useEffect(() => {
    if (!url) return;
    const request = ++generation.current;
    const controller = new AbortController();
    setSnapshot((current) => ({
      url,
      client,
      state:
        current.url === url && current.client === client && current.state.status === "ready"
          ? { ...current.state, refreshing: true }
          : { status: "loading" },
    }));
    const listings = listingsOf(client);
    listings
      .reading(client, { opened: true })
      .list(url, { signal: controller.signal })
      .then(
        (items) => {
          if (!controller.signal.aborted && request === generation.current)
            setSnapshot({
              url,
              client,
              state: { status: "ready", items, refreshing: false, saved: listings.savedAt(items) },
            });
        },
        (error: unknown) => {
          if (!controller.signal.aborted && request === generation.current)
            setSnapshot({ url, client, state: { status: "error", error } });
        },
      );
    return () => controller.abort();
  }, [url, client, tick]);
  // Hide the preceding folder during the render before effect cleanup/setup runs.
  const state: FolderState =
    snapshot.url === url && snapshot.client === client && url
      ? snapshot.state
      : { status: "loading" };
  useReconnect(
    state.status === "error" || (state.status === "ready" && state.saved !== undefined),
    reload,
  );
  return { ...state, reload };
}
