// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex
// AUTHORED-BY Codex GPT-6
"use client";

/** Drive's route bodies: folder, Recent, Starred, Shared, Search, Trash and preview. */

import { visibleSharedItems } from "@jeswr/suite-sdk/shared";
import { Alert, AlertDescription, Button, EmptyState, IconButton } from "@jeswr/suite-ui";
import { OnlineGate } from "@jeswr/suite-ui/sync";
import {
  Clock,
  FolderOpen,
  FolderX,
  HardDrive,
  Search,
  Star,
  Trash2,
  Users,
  WifiOff,
} from "lucide-react";
import Link from "next/link";
import { notFound, useSearchParams } from "next/navigation";
import { type ComponentProps, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { OpenSharedLink, sharedLinkGrant } from "@/components/open-shared-link";
import { formatDateTime } from "@/lib/dates";
import { decodeRef, InvalidRefError } from "@/lib/refs";
import type { PodSession } from "@/lib/session/pod-session";
import { useHiddenSharedItems } from "@/lib/shared/hidden";
import { AppHeading } from "@/shell/app-frame";
import { useOnline } from "@/shell/lib/use-online";
import { AskForAccess } from "@/shell/share/ask-for-access";
import { usePageRouteParams } from "../../../lib/route-params";
import { groupRecentByDay } from "../lib/activity";
import {
  type DriveClient,
  DriveError,
  type DriveItem,
  isMissingItem,
  nameOf,
  parentOf,
} from "../lib/client/client";
import { isOwnStorage } from "../lib/client/ownership";
import { appName, documentApp, documentNoun, listDocuments } from "../lib/documents/documents";
import { keeperOf } from "../lib/documents/rules";
import { type TrashRow, wholeOf } from "../lib/documents/trashed";
import { matchesWords, queryWords } from "../lib/find/match";
import { listTrash, recentFiles, searchByName, trashFolderOf } from "../lib/operations/operations";
import type { TrashEntry } from "../lib/operations/trash-index";
import { withInboxShares } from "../lib/sharing/inbox-rows";
import { formatLocalDay, formatSize } from "../lib/view/view";
import { loadTitles, useTitledItems, withTitles } from "../state/documents";
import {
  ForeignPreviewScope,
  useDrive,
  useFolder,
  useForeignConsent,
} from "../state/drive-context";
import { useInsideSearch } from "../state/find-inside";
import { leavingOf, useStaying } from "../state/leaving";
import { useDriveListingFocus } from "../state/listing-focus";
import { pruneDeleted } from "../state/prefs";
import { useReconnect } from "../state/reconnect";
import { withHydratedMetadata } from "../state/resource";
import { isUnreachable, listingsOf } from "../state/saved-listings";
import { latestShared, sharedContentType, useRecordSharedOpen } from "../state/shared";
import { useSharedInbox } from "../state/shared-inbox";
import { type AllTrash, listAllTrash } from "../state/storage-services";
import { useTrashRows } from "../state/trash-rows";
import { useDriveActions, useDriveUi } from "../state/ui";
import { Breadcrumbs } from "./breadcrumbs";
import { KeptBanner } from "./documents-view";
import { type BrowserItem, FileBrowser } from "./file-browser";
import { ForeignDocument, WorkbookRedirect } from "./foreign-document";
import { ItemIcon } from "./item-icon";
import { trashMenu } from "./item-menu";
import { PreviewPage } from "./preview";
import { RecentTiles } from "./recent-tiles";

function useRefParam(pattern: string): string | undefined {
  const params = usePageRouteParams<{ ref: string }>(pattern);
  if (!params) return undefined;
  try {
    return decodeRef(params.ref);
  } catch (error) {
    if (error instanceof InvalidRefError) notFound();
    throw error;
  }
}

export function FolderView({ url }: { url?: string }) {
  const { driveRoot, uploads, session } = useDrive();
  const ui = useDriveUi();
  const folder = url ?? driveRoot;
  // Who else can open another person's items is theirs to know: a "—" there would read as
  // "private" for the very items that were shared with you, so that listing has no column.
  const ownFolder = !folder || isOwnStorage(folder, session.storageUrl);
  const listing = useFolder(folder);
  const online = useOnline();
  const refresh = listing.reload;
  useEffect(() => {
    if (!folder || !ownFolder || !online || typeof indexedDB === "undefined") return;
    let mounted = true;
    void import("../../docs/editor/drafts")
      .then(async ({ resumeFolderDocuments }) => {
        if (!mounted) return;
        const changed = await resumeFolderDocuments(session, folder);
        if (changed && mounted && session.active?.() !== false) refresh();
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, [session, folder, ownFolder, online, refresh]);
  const consent = useForeignConsent();
  const isRoot = folder === driveRoot;
  // The top of the pod, which My Drive is one folder of.
  const isPod = !isRoot && folder === session.storageUrl;
  const keeper =
    folder && ownFolder && !isRoot && !(driveRoot && folder.startsWith(driveRoot))
      ? keeperOf(folder, session.storageUrl)
      : undefined;
  const items = useTitledItems(listing.status === "ready" ? listing.items : undefined, folder);
  const recordOpen = useRecordSharedOpen();
  useEffect(() => {
    if (folder && listing.status === "ready")
      recordOpen({ url: folder, name: nameOf(folder), kind: "folder" });
  }, [folder, listing.status, recordOpen]);
  if (
    listing.status === "error" &&
    listing.error instanceof DriveError &&
    listing.error.kind === "not-found"
  ) {
    notFound();
  }
  const grant =
    folder && listing.status === "error"
      ? sharedLinkGrant(session, folder, listing.error)
      : undefined;
  if (folder && grant)
    return <PrivateItem session={session} grant={grant} url={folder} onGranted={consent} />;
  return (
    <>
      {folder && !isRoot && !isPod ? <Breadcrumbs folder={folder} /> : null}
      <FileBrowser
        title={!folder || isRoot ? "My Drive" : isPod ? "All files" : nameOf(folder)}
        items={items}
        {...(isRoot ? { lead: <RecentTiles /> } : {})}
        banner={
          <>
            <SavedListingNotice at={listing.status === "ready" ? listing.saved : undefined} />
            {keeper ? <KeptBanner keeper={keeper} /> : null}
          </>
        }
        error={listing.status === "error" ? listing.error : undefined}
        onRetry={listing.reload}
        refreshing={listing.status === "ready" && listing.refreshing}
        {...(folder ? { folder } : {})}
        columns={
          isPod || keeper
            ? ["modified", "size"]
            : ownFolder
              ? ["owner", "modified", "size", "shared"]
              : ["owner", "modified", "size"]
        }
        empty={
          isRoot
            ? {
                title: "Your Drive is empty",
                body: "Upload files or create a folder to get started",
                icon: <HardDrive size={32} />,
                actions: (
                  <>
                    <Button onClick={() => ui.requestUpload(false)}>Upload</Button>
                    <Button
                      variant="outline"
                      onClick={() =>
                        folder && ui.openDialog({ kind: "new-folder", parent: folder })
                      }
                    >
                      New folder
                    </Button>
                  </>
                ),
              }
            : {
                title: "This folder is empty",
                ...(keeper ? {} : { body: "Drag files here or use New" }),
                icon: <FolderOpen size={32} />,
              }
        }
      />
      {uploads.tasks.length > 0 ? <div className="drv-dock-spacer" /> : null}
    </>
  );
}

export function FolderRefView() {
  const url = useRefParam("/drive/f/[ref]");
  const { session } = useDrive();
  if (!url)
    return (
      <div className="drv-boot" role="status">
        Loading…
      </div>
    );
  if (!url.endsWith("/")) notFound();
  // Resolve legacy Drive folder links through metadata before showing workbook internals.
  if (parentOf(url) === new URL("sheets/", session.storageUrl).href)
    return (
      <ForeignPreviewScope url={url}>
        <ResolvedPreviewRouteView url={url} />
      </ForeignPreviewScope>
    );
  return (
    <ForeignPreviewScope url={url}>
      <ForeignDocument url={url} fallback={<FolderView url={url} />} />
    </ForeignPreviewScope>
  );
}

const RECENT_SHOWN = 50;
const SEARCH_SHOWN = 500;
const latest = (items: readonly BrowserItem[]) =>
  [...items]
    .sort((a, b) => (b.modified?.getTime() ?? 0) - (a.modified?.getTime() ?? 0))
    .slice(0, RECENT_SHOWN);

/** A cancellable tree scan; results are tied to the root, query and request generation. */
function useTreeFiles(query?: string) {
  const { client, driveRoot, changes, updatePrefs } = useDrive();
  const [snapshot, setSnapshot] = useState<{
    client: DriveClient;
    root: string;
    query: string | undefined;
    items?: BrowserItem[];
    error?: unknown;
    /** Documents from other apps may still join the items. */
    checking?: boolean;
    /** Documents whose titles could not be compared with the search. */
    unread?: number;
    /** Folders left out of the scan. */
    left?: readonly LeftOut[];
    /** Everything the walk met, for searching inside; documents may still be joining. */
    files?: readonly BrowserItem[];
    documents?: readonly BrowserItem[];
    /** Drive has more folders or matches than one search takes. */
    partial?: boolean;
    /** When the oldest listing that came from this device was read, without a connection. */
    saved?: Date | undefined;
  }>();
  const [tick, setTick] = useState(0);
  const generation = useRef(0);
  const found = useRef<{ client: DriveClient; items: BrowserItem[] }>(undefined);
  const active = useRef<AbortController | undefined>(undefined);
  const load = useCallback(() => {
    active.current?.abort();
    setTick((value) => value + 1);
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: tick requests a new scan
  useEffect(() => {
    if (!driveRoot) return;
    const request = ++generation.current;
    const controller = new AbortController();
    active.current = controller;
    // Live scans keep the rendered rows (and their focused controls) until the
    // replacement arrives. A root, client or query change still starts fresh.
    setSnapshot((previous) => ({
      client,
      root: driveRoot,
      query,
      ...(previous?.client === client &&
      previous.root === driveRoot &&
      previous.query === query &&
      previous.items
        ? { items: previous.items, ...(previous.left ? { left: previous.left } : {}) }
        : {}),
    }));
    // The operations' scan API does not expose cancellation. Bind its list seam to
    // this request so aborted scans stop issuing IO, even if a transport ignores abort.
    const listings = listingsOf(client);
    const reading = listings.reading(client);
    let saved: Date | undefined;
    const scoped: DriveClient = {
      ...client,
      list: async (url, options) => {
        controller.signal.throwIfAborted();
        const items = await reading
          .list(url, { ...options, signal: controller.signal })
          .catch((error: unknown) => {
            controller.signal.throwIfAborted();
            if (!isMissingItem(error)) throw error;
            updatePrefs((prefs) => pruneDeleted(prefs, [url]));
            throw error;
          });
        controller.signal.throwIfAborted();
        const at = listings.savedAt(items);
        if (at && (!saved || at < saved)) saved = at;
        return items;
      },
    };
    const isLive = () => !controller.signal.aborted && request === generation.current;
    const words = query === undefined ? undefined : queryWords(query);
    const noWords = words?.length === 0;
    // Documents from the other apps are part of what someone has been working on or looks for.
    // They are read beside the walk of Drive, join its rows as they arrive and never hold them
    // back. Until they have, the ones found last time stay.
    let own: BrowserItem[] | undefined;
    let documents = found.current?.client === client ? found.current.items : [];
    let settled = noWords;
    const files: BrowserItem[] = [];
    let partial = false;
    let failure: unknown;
    let unread = 0;
    const left: LeftOut[] = [];
    const onUnread = (url: string, error: unknown) => {
      controller.signal.throwIfAborted();
      left.push({ url, refused: error instanceof DriveError && error.kind === "forbidden" });
    };
    const show = () => {
      if (!own || !isLive()) return;
      const urls = new Set(own.map((item) => item.url));
      const more = documents.filter(
        (item) =>
          !urls.has(item.url) &&
          (words ? matchesWords(item.name, words) : item.modified !== undefined),
      );
      const items = words ? [...own, ...more] : latest([...own, ...more]);
      // Nothing yet is not the same as nothing found.
      if (items.length === 0 && !settled) return;
      setSnapshot({
        client,
        root: driveRoot,
        query,
        items,
        checking: !settled,
        unread,
        left,
        ...(words ? { files, documents, partial } : {}),
        saved,
        // Without a connection the notice says it all.
        ...(failure && !saved ? { error: failure } : {}),
      });
    };
    const readDocuments = async () => {
      // An app that was never used has no folder, which is no reason to touch preferences.
      const { items, failed } = await listDocuments({
        ...client,
        list: (url, options) => reading.list(url, { ...options, signal: controller.signal }),
      });
      if (!isLive()) return;
      failure = failed[0]?.error;
      const lost = new Set(failed.map(({ folder }) => folder));
      const listed = [...items, ...documents.filter((item) => lost.has(item.folder ?? ""))];
      const fill = () => {
        documents = withTitles(client, listed);
        found.current = { client, items: documents };
        show();
      };
      fill();
      // Recent has room for the newest; a search has to know every title.
      const wanted = words ? listed : latest(listed);
      unread = await loadTitles(client, wanted, isLive, fill);
    };
    if (!noWords)
      void readDocuments()
        .catch((error: unknown) => {
          failure = error;
        })
        .finally(() => {
          settled = true;
          show();
        });
    (query === undefined
      ? recentFiles(scoped, [driveRoot], { onUnread })
      : searchByName(scoped, driveRoot, query, {
          onUnread,
          limit: SEARCH_SHOWN,
          onItem: (item) => files.push(item),
          onPartial: () => {
            partial = true;
          },
        })
    ).then(
      (items) => {
        own = items;
        show();
      },
      (error: unknown) => {
        if (isLive()) setSnapshot({ client, root: driveRoot, query, error });
      },
    );
    return () => controller.abort();
  }, [client, driveRoot, query, tick, updatePrefs]);
  useReconnect(Boolean(snapshot?.saved ?? snapshot?.error), load);
  useEffect(
    () => (driveRoot ? changes.subscribeSubtree(driveRoot, load) : undefined),
    [driveRoot, changes, load],
  );
  const current =
    snapshot?.client === client && snapshot.root === driveRoot && snapshot.query === query
      ? snapshot
      : undefined;
  return {
    items: current?.items,
    error: current?.error,
    checking: current?.checking === true,
    unread: current?.unread ?? 0,
    left: current?.left ?? [],
    saved: current?.saved,
    files: current?.files,
    documents: current?.documents,
    partial: current?.partial === true,
    load,
  };
}

/** Says that a list comes from this device, and how old it is. */
function SavedListingNotice({ at }: { at: Date | undefined }) {
  if (!at) return null;
  return (
    <Alert className="drv-banner">
      <WifiOff aria-hidden="true" size={16} />
      <AlertDescription role="status">
        You're offline. This list is from {formatDateTime(at)}. Files you made available offline
        still open; everything else needs a connection.
      </AlertDescription>
    </Alert>
  );
}

interface LeftOut {
  readonly url: string;
  /** The storage refused; otherwise reading failed and may work next time. */
  readonly refused: boolean;
}

/** Says which folders a scan of Drive left out, so a short list is not taken for all there is. */
function LeftOutFolders({
  folders,
  onRetry,
}: {
  folders: readonly LeftOut[];
  onRetry: () => void;
}) {
  const [first] = folders;
  if (!first) return null;
  const refused = folders.every((folder) => folder.refused);
  const many = folders.length > 1;
  const which = many ? `${folders.length} folders` : `"${nameOf(first.url)}"`;
  return (
    <Alert className="drv-banner">
      <FolderX aria-hidden="true" size={16} />
      <AlertDescription role="status">
        {refused ? `You don't have access to ${which}` : `${which} couldn't be read`}, so{" "}
        {many ? "their" : "its"} files aren't listed here.
        {refused ? null : (
          <Button variant="outline" size="sm" onClick={onRetry}>
            Retry
          </Button>
        )}
      </AlertDescription>
    </Alert>
  );
}

/** Recent's Today / Yesterday / Earlier this week / Earlier headers (04-drive §2.3). */
function groupByDay(items: readonly BrowserItem[]) {
  return groupRecentByDay(items, new Date(), Intl.DateTimeFormat().resolvedOptions().timeZone);
}

export function RecentView() {
  const { items, error, left, saved, load } = useTreeFiles();
  return (
    <FileBrowser
      title="Recent"
      banner={
        <>
          <SavedListingNotice at={saved} />
          <LeftOutFolders folders={left} onRetry={load} />
        </>
      }
      items={items}
      error={error}
      onRetry={load}
      columns={["location", "modified", "size"]}
      fixedOrder
      groupBy={groupByDay}
      empty={{
        title: left.length > 0 ? "No recent files to show" : "Nothing recent yet",
        body: "Files you open or change will show up here",
        icon: <Clock size={32} />,
      }}
      footer={
        items && items.length >= RECENT_SHOWN ? (
          <p className="drv-footnote">Showing your 50 most recent items</p>
        ) : null
      }
    />
  );
}

export function StarredView() {
  const { client, prefs, driveRoot, changes, updatePrefs } = useDrive();
  const [snapshot, setSnapshot] = useState<{
    client: DriveClient;
    starred: string;
    items?: BrowserItem[];
    error?: unknown;
  }>();
  const [version, setVersion] = useState(0);
  const load = useCallback(() => setVersion((value) => value + 1), []);
  // Preference notifications parse fresh arrays even when the starred URLs are unchanged.
  const starred = JSON.stringify(prefs.starred);
  // Starred items live anywhere in Drive, so any change there may remove or alter a row.
  useEffect(
    () => (driveRoot ? changes.subscribeSubtree(driveRoot, load) : undefined),
    [changes, driveRoot, load],
  );
  useEffect(() => {
    void version;
    let live = true;
    setSnapshot((previous) => ({
      client,
      starred,
      ...(previous?.client === client && previous.items?.length ? { items: previous.items } : {}),
    }));
    const urls = JSON.parse(starred) as string[];
    Promise.allSettled(
      urls.map((url) =>
        client
          .stat(url)
          .catch((error: unknown) => {
            const saved = isUnreachable(error) ? listingsOf(client).find(url) : undefined;
            if (!saved) throw error;
            return saved;
          })
          .then((item): BrowserItem => {
            const parent = parentOf(url);
            return parent ? { ...item, folder: parent } : item;
          }),
      ),
    ).then((results) => {
      if (!live) return;
      const items: BrowserItem[] = [];
      const errors: unknown[] = [];
      const missing: string[] = [];
      for (const [i, result] of results.entries()) {
        if (result.status === "fulfilled") items.push(result.value);
        else if (isMissingItem(result.reason)) missing.push(urls[i] as string);
        else errors.push(result.reason);
      }
      if (missing.length) updatePrefs((prefs) => pruneDeleted(prefs, missing));
      setSnapshot({
        client,
        starred,
        ...(errors.length
          ? { error: new AggregateError(errors, "Some items couldn't be read.") }
          : {}),
        ...(items.length || !errors.length ? { items } : {}),
      });
    });
    return () => {
      live = false;
    };
  }, [client, starred, version, updatePrefs]);
  // Keep controls mounted during same-account refreshes so removal can restore focus.
  const current = snapshot?.client === client ? snapshot : undefined;
  const items = useTitledItems(current?.items);
  return (
    <FileBrowser
      title="Starred"
      items={items}
      error={current?.starred === starred ? current.error : undefined}
      onRetry={load}
      columns={["location", "modified", "size"]}
      empty={{
        title: "No starred items",
        body: "Star items to find them quickly",
        icon: <Star size={32} />,
      }}
    />
  );
}

export function SharedView() {
  const { client, prefs, updatePrefs, session } = useDrive();
  const { hidden } = useHiddenSharedItems(session.webId);
  const saved = useMemo<BrowserItem[]>(
    () =>
      latestShared(prefs.openedShared).map((entry) => {
        const { url, name, type, openedAt, size, modified } = entry;
        const kind = type ?? (url.endsWith("/") ? "folder" : "file");
        const contentType =
          kind === "file" ? sharedContentType(nameOf(url), entry.contentType) : undefined;
        return withHydratedMetadata(client, {
          url,
          name: name ?? nameOf(url),
          kind,
          ...(contentType !== undefined ? { contentType } : {}),
          ...(size !== undefined ? { size } : {}),
          ...(modified ? { modified: new Date(modified) } : {}),
          openedAt: new Date(openedAt),
          // Sticky: an item an announcement named keeps opening as a preview only.
          ...(entry.announced ? { announced: true as const } : {}),
        });
      }),
    [client, prefs.openedShared],
  );
  // An announced URL is the sender's choice: it is requested only when the user opens it.
  const announced = new Set(
    prefs.openedShared.filter((entry) => entry.announced).map((entry) => entry.url),
  );
  const urls = JSON.stringify(saved.map(({ url }) => url).filter((url) => !announced.has(url)));
  const [snapshot, setSnapshot] = useState<{
    client: DriveClient;
    urls: string;
    missing: string[];
    error?: unknown;
  }>();
  const [version, setVersion] = useState(0);
  const load = useCallback(() => setVersion((value) => value + 1), []);
  useEffect(() => {
    void version;
    let live = true;
    const targets = JSON.parse(urls) as string[];
    Promise.allSettled(targets.map((url) => client.stat(url))).then((results) => {
      if (!live) return;
      const missing: string[] = [];
      const errors: unknown[] = [];
      for (const [i, result] of results.entries()) {
        if (result.status === "fulfilled") continue;
        if (isMissingItem(result.reason)) missing.push(targets[i] as string);
        else errors.push(result.reason);
      }
      if (missing.length) updatePrefs((prefs) => pruneDeleted(prefs, missing));
      setSnapshot({
        client,
        urls,
        missing,
        ...(errors.length
          ? { error: new AggregateError(errors, "Some items couldn't be read.") }
          : {}),
      });
    });
    return () => {
      live = false;
    };
  }, [client, urls, version, updatePrefs]);
  const current = snapshot?.client === client && snapshot.urls === urls ? snapshot : undefined;
  // DRV-12: share notifications add rows (never requested until opened, then preview-only,
  // except a spreadsheet or presentation, which Drive's page hands to its app once it has read
  // its title).
  const inbox = useSharedInbox(session);
  const items = useMemo<BrowserItem[]>(
    () =>
      withInboxShares(
        visibleSharedItems(
          saved.filter(({ url }) => !current?.missing.includes(url)),
          hidden,
        ),
        visibleSharedItems(inbox.items ?? [], hidden),
      ).map((row) => {
        const app = documentApp(row, session.storageUrl);
        if (app) return { ...row, app };
        if (row.kind !== "file" || row.contentType !== undefined) return row;
        // The URL names the file; the sender's title is display text only.
        const contentType = sharedContentType(nameOf(row.url));
        return contentType === undefined ? row : { ...row, contentType };
      }),
    [saved, current?.missing, hidden, inbox.items, session.storageUrl],
  );
  return (
    <FileBrowser
      title="Shared with me"
      items={items}
      error={current?.error}
      onRetry={load}
      fixedOrder
      showModifiedFilter={false}
      columns={["shared-by", "shared-on", "role", "opened", "host"]}
      banner={
        <Alert className="drv-banner">
          <Users aria-hidden="true" size={16} />
          <AlertDescription>
            Items appear here when someone notifies you that they shared them, or when you open
            their link. Items from notifications open only as a preview, except spreadsheets and
            presentations, which open in Sheets and Slides.
            {inbox.failure
              ? " Your inbox couldn't be read, so only items you've opened are listed."
              : ""}
          </AlertDescription>
        </Alert>
      }
      empty={{
        title: "Nothing shared with you yet",
        body: "When someone sends you a link, open it and it will appear here",
        icon: <Users size={32} />,
      }}
    />
  );
}

const byNameThenInside = (items: readonly BrowserItem[]) =>
  [
    { label: "Names", items: items.filter((item) => !item.match) },
    { label: "Inside files", items: items.filter((item) => item.match) },
  ].filter((section) => section.items.length > 0);

export function SearchView() {
  const query = (useSearchParams().get("q") ?? "").trim();
  const { client } = useDrive();
  const found = useTreeFiles(query);
  const { items, error, checking, unread, left, saved, load, partial } = found;
  // Without a connection there is only what the saved listings say.
  const inside = useInsideSearch(
    client,
    query,
    saved ? undefined : found.files,
    saved ? undefined : found.documents,
  );
  const looking = !saved && inside.searching && Boolean(items);
  const all = useMemo(() => {
    if (!items) return undefined;
    const named = new Set(items.map((item) => item.url));
    const more = inside.items.filter((item) => !named.has(item.url));
    // Nothing yet is not the same as nothing found.
    return items.length + more.length === 0 && looking ? undefined : [...items, ...more];
  }, [items, inside.items, looking]);
  const missed = [
    ...(partial ? ["Your Drive has more folders or matches than one search shows."] : []),
    ...(!checking && unread > 0
      ? [
          `${unread === 1 ? "1 document's title" : `${unread} documents' titles`} couldn't be checked.`,
        ]
      : []),
    ...(!looking && inside.unsearched > 0
      ? [
          "Some files couldn't be searched, or not all of them: they are too large, scanned or locked.",
        ]
      : []),
  ];
  return (
    <FileBrowser
      title={query ? `Results for "${query}"` : "Search"}
      banner={
        <>
          <SavedListingNotice at={saved} />
          <LeftOutFolders folders={left} onRetry={load} />
        </>
      }
      items={all}
      error={error}
      onRetry={load}
      columns={["location", "modified", "size"]}
      showModifiedFilter
      {...(all?.some((item) => item.match) ? { groupBy: byNameThenInside } : {})}
      empty={{
        title: !query
          ? "Search your Drive"
          : left.length > 0
            ? "Nothing found in the folders that could be read"
            : "No results",
        body: query
          ? "Try other words, or fewer of them"
          : "Type a name, or words from inside a file, in the search box",
        icon: <Search size={32} />,
      }}
      footer={
        query ? (
          <p className="drv-footnote">
            <span role="status">
              {checking
                ? "Still checking your documents. "
                : looking
                  ? "Still looking inside your files. "
                  : null}
            </span>
            {missed.map((note) => `${note} `)}
            <Link href={`/search?${new URLSearchParams({ q: query })}`}>Search all your apps</Link>
          </p>
        ) : null
      }
    />
  );
}

export function PreviewRouteView() {
  const url = useRefParam("/drive/p/[ref]");
  if (!url)
    return (
      <div className="drv-boot" role="status">
        Loading…
      </div>
    );
  return (
    <ForeignPreviewScope url={url}>
      <ForeignDocument url={url} fallback={<ResolvedPreviewRouteView url={url} />} />
    </ForeignPreviewScope>
  );
}

/** Another person's private file or folder, before the reader agrees to open it as themselves. */
function PrivateItem({
  session,
  grant,
  url,
  onGranted,
}: {
  session: PodSession;
  grant: ComponentProps<typeof OpenSharedLink>["grant"];
  url: string;
  onGranted: () => void;
}) {
  // Only a file is remembered on this device: a folder would cover what is added to it later.
  const kind = url.endsWith("/") ? "folder" : "file";
  return (
    <div className="drv-state">
      <AppHeading>This item is private</AppHeading>
      <OpenSharedLink
        grant={grant}
        addresses={[url]}
        kind={kind}
        keep={{ session, item: { url, kind } }}
        onGranted={onGranted}
      />
    </div>
  );
}

function ResolvedPreviewRouteView({ url }: { url: string }) {
  const { client, session } = useDrive();
  const consent = useForeignConsent();
  const [result, setResult] = useState<{
    url: string;
    client: DriveClient;
    item?: DriveItem;
    error?: unknown;
  }>();
  const [attempt, setAttempt] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt retries HEAD
  useEffect(() => {
    let live = true;
    setResult(undefined);
    client.stat(url).then(
      (item) => live && setResult({ url, client, item }),
      (error: unknown) => live && setResult({ url, client, error }),
    );
    return () => {
      live = false;
    };
  }, [client, url, attempt]);
  const current = result?.url === url && result.client === client ? result : undefined;
  const error = current?.error;
  if (error instanceof DriveError && (error.status === 404 || error.status === 410)) notFound();
  if (current && !current.item) {
    const status = error instanceof DriveError ? error.status : undefined;
    const retry = () => setAttempt((value) => value + 1);
    const grant = sharedLinkGrant(session, url, error);
    if (grant) return <PrivateItem session={session} grant={grant} url={url} onGranted={consent} />;
    return (
      <div className="drv-state" role="alert">
        <AppHeading>
          {status === 401
            ? "Sign in to open this file"
            : status === 403
              ? "You don't have access to this file"
              : "Can't open this file"}
        </AppHeading>
        <p>
          {status === 401
            ? "Sign in again, then retry."
            : status === 403
              ? "Request access from the owner, then retry."
              : "The storage didn't respond. Try again."}
        </p>
        {status === 403 && <AskForAccess session={session} url={url} />}
        <Button variant="outline" onClick={retry}>
          Retry
        </Button>
      </div>
    );
  }
  const item = current?.item;
  if (!item)
    return (
      <div className="drv-boot" role="status">
        Loading…
      </div>
    );
  if (item.workbook) return <WorkbookRedirect url={item.url} />;
  if (item.kind === "folder") return <FolderView url={url} />;
  return <PreviewPage item={item} parent={parentOf(url)} />;
}

const canRestore = (entry: TrashEntry) => entry.status !== "deleting" && !entry.boardIssue;

function trashNote(entry: TrashEntry): string | undefined {
  if (entry.boardIssue === "unchecked")
    return "Couldn't check the drawing. Refresh Trash to try again.";
  if (entry.boardIssue === "missing")
    return "The drawing is missing. You can only delete this entry.";
  if (entry.boardIssue === "changed")
    return "The drawing has changed. You can only delete this entry.";
  if (entry.status === "deleting") return "Deletion incomplete. Choose Delete for ever to finish.";
}

export function TrashView() {
  const { client, driveRoot, changes, session } = useDrive();
  const ui = useDriveUi();
  const online = useOnline();
  const [snapshot, setSnapshot] = useState<{
    client: DriveClient;
    root: string;
    entries?: readonly TrashEntry[];
    /** The storage's own TrashService lists (and keeps) some entries. */
    server?: boolean;
    /** The storage's trash could not be listed (or checked); Drive's own entries still show. */
    serverFailed?: boolean;
    failed?: boolean;
  }>();
  const generation = useRef(0);
  const current = snapshot?.client === client && snapshot.root === driveRoot ? snapshot : undefined;
  // The two halves of a document leave together.
  const entries = useStaying(client, useTrashRows(client, current?.entries));
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const load = useCallback(() => {
    const request = ++generation.current;
    if (!driveRoot) return;
    const accept = ({ entries, server, serverFailed }: AllTrash) => {
      if (request === generation.current)
        setSnapshot({
          client,
          root: driveRoot,
          entries,
          ...(server ? { server } : {}),
          ...(serverFailed ? { serverFailed } : {}),
        });
    };
    listAllTrash(session, driveRoot, () => listTrash(client, driveRoot)).then(accept, () => {
      if (request !== generation.current) return;
      setSnapshot((previous) => ({
        client,
        root: driveRoot,
        ...(previous?.client === client && previous.root === driveRoot && previous.entries
          ? { entries: previous.entries, ...(previous.server ? { server: true } : {}) }
          : {}),
        failed: true,
      }));
    });
  }, [client, driveRoot, session]);
  useEffect(() => {
    load();
    return () => {
      ++generation.current;
    };
  }, [load]);
  useEffect(
    () => (driveRoot ? changes.subscribeSubtree(trashFolderOf(driveRoot), load) : undefined),
    [driveRoot, changes, load],
  );
  useReconnect(Boolean(current?.failed || current?.serverFailed), load);
  const chosen = (entries ?? []).filter((entry) => selected.has(entry.url));
  const { restore } = useDriveActions();
  const listing = useRef<HTMLDivElement>(null);
  const listingFocus = useDriveListingFocus(
    entries?.map((entry) => entry.url) ?? [],
    listing,
    "Trash",
  );
  const focusAfterRemoval = (removedUrls: readonly string[]) => {
    const removed = new Set(removedUrls);
    if (removed.size === 0) return;
    // The server's trash sends Drive no change events: list it again.
    if (current?.server) load();
    setSelected((current) => new Set([...current].filter((url) => !removed.has(url))));
    listingFocus.focusAfterRemoval(removedUrls);
  };
  const restoreEntries = async (targets: readonly TrashRow[]) => {
    const parts = wholeOf(targets);
    const result = await leavingOf(client).run(
      parts,
      () => restore(parts),
      (result) => result?.done.map(({ entry }) => entry.url) ?? [],
      { undoable: false },
    );
    focusAfterRemoval(result?.done.map(({ entry }) => entry.url) ?? []);
  };
  const confirmDelete = (targets: readonly TrashRow[], empty = false) =>
    ui.openDialog({
      kind: empty ? "empty-trash" : "delete-forever",
      entries: targets,
      onRemoved: focusAfterRemoval,
    });
  return (
    <div className="drv-page">
      <div className="drv-heading">
        <AppHeading>Trash</AppHeading>
      </div>
      {entries?.length ? (
        <>
          <Alert className="drv-banner">
            <Trash2 aria-hidden="true" size={16} />
            <AlertDescription>
              {current?.server
                ? "Your storage decides how long items stay in the trash."
                : current?.serverFailed
                  ? "Items Drive moved to the trash are deleted for ever after 30 days."
                  : "Items in the trash are deleted for ever after 30 days."}
            </AlertDescription>
          </Alert>
          <div
            className="drv-toolbar"
            role="toolbar"
            aria-label="Trash actions"
            onFocusCapture={(event) => listingFocus.onFocusCapture(event, chosen[0]?.url)}
            onBlurCapture={listingFocus.onBlurCapture}
          >
            {chosen.length > 0 ? (
              <>
                <span className="drv-selection-count">{chosen.length} selected</span>
                {chosen.every(canRestore) ? (
                  <Button size="sm" variant="outline" onClick={() => void restoreEntries(chosen)}>
                    Restore
                  </Button>
                ) : null}
                <OnlineGate online={online}>
                  <Button size="sm" variant="outline" onClick={() => confirmDelete(chosen)}>
                    Delete for ever
                  </Button>
                </OnlineGate>
              </>
            ) : null}
            <div className="drv-toolbar-end">
              {/* 04-drive §6: Empty trash is requiresOnline. */}
              <OnlineGate online={online}>
                <Button
                  size="sm"
                  variant="destructive"
                  onClick={() => entries && confirmDelete(entries, true)}
                >
                  Empty trash
                </Button>
              </OnlineGate>
            </div>
          </div>
        </>
      ) : null}
      <div
        className="drv-content"
        ref={listing}
        data-drive-listing=""
        tabIndex={-1}
        onFocusCapture={listingFocus.onFocusCapture}
        onBlurCapture={listingFocus.onBlurCapture}
      >
        {current?.failed && !online ? (
          <p role="status">
            You're offline. Your trash needs a connection; everything in it is kept.
          </p>
        ) : current?.failed ? (
          <div role="alert">
            <p>Couldn't refresh Trash. Your recovery items are kept. Try again.</p>
            <Button variant="outline" onClick={load}>
              Retry
            </Button>
          </div>
        ) : current?.serverFailed && online ? (
          <div role="alert">
            <p>Couldn't check your storage's trash. Items it keeps may be missing here.</p>
            <Button variant="outline" onClick={load}>
              Retry
            </Button>
          </div>
        ) : null}
        {!entries ? (
          current?.failed ? null : (
            <div className="drv-state" role="status">
              Loading…
            </div>
          )
        ) : entries.length === 0 && !current?.failed ? (
          <EmptyState
            icon={<Trash2 size={24} />}
            title="Trash is empty"
            body="Files and folders that you delete appear here."
            primaryAction={
              <Button asChild>
                <Link href="/drive/my">Go to My Drive</Link>
              </Button>
            }
          />
        ) : entries.length === 0 ? null : (
          <table
            className="drv-table"
            aria-label="Trash"
            onKeyDown={(event) => {
              // 04-drive §8: Shift+Delete in Trash deletes the selected entries for ever.
              if (event.defaultPrevented || event.key !== "Delete" || !event.shiftKey) return;
              if (chosen.length === 0 || !online) return;
              event.preventDefault();
              confirmDelete(chosen);
            }}
          >
            <thead>
              <tr>
                <th scope="col">
                  <span className="sr-only">Select</span>
                </th>
                <th scope="col">Name</th>
                <th scope="col" className="drv-col-location">
                  Original location
                </th>
                <th scope="col" className="drv-col-modified">
                  Trashed on
                </th>
                <th scope="col" className="drv-col-size">
                  Size
                </th>
                <th scope="col">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {entries.map((entry) => {
                const note = trashNote(entry);
                const menu = trashMenu(
                  () => void restoreEntries([entry]),
                  () => confirmDelete([entry]),
                );
                return (
                  <tr
                    key={entry.url}
                    data-url={entry.url}
                    tabIndex={-1}
                    data-selected={selected.has(entry.url) || undefined}
                  >
                    <td className="drv-cell-check">
                      <input
                        type="checkbox"
                        aria-label={`Select ${entry.name}`}
                        checked={selected.has(entry.url)}
                        onChange={(event) =>
                          setSelected((current) => {
                            const next = new Set(current);
                            if (event.target.checked) next.add(entry.url);
                            else next.delete(entry.url);
                            return next;
                          })
                        }
                      />
                    </td>
                    <td>
                      <div className="drv-cell-name">
                        <ItemIcon
                          item={{
                            kind: entry.original.endsWith("/") ? "folder" : "file",
                            name: entry.name,
                            ...(entry.app ? { app: entry.app } : {}),
                            ...(entry.contentType ? { contentType: entry.contentType } : {}),
                          }}
                          size={24}
                        />
                        {note ? (
                          <span className="drv-name-text">
                            <span className="drv-name">{entry.name}</span>
                            <span role="note" className="drv-deleting">
                              {note}
                            </span>
                          </span>
                        ) : (
                          <span className="drv-name">{entry.name}</span>
                        )}
                        {entry.app ? (
                          <span className="sr-only">, {documentNoun(entry.app)}</span>
                        ) : null}
                        {entry.status === "partial" && !note ? (
                          <span role="note">
                            Partly moved to Trash. Restore to recover missing items; existing files
                            will be kept.
                            {entry.remaining?.length
                              ? ` Recovery copies: ${entry.remaining.map(nameOf).join(", ")}.`
                              : null}
                          </span>
                        ) : null}
                      </div>
                    </td>
                    <td className="drv-col-location">
                      {entry.app
                        ? appName(entry.app)
                        : originalLabel(entry.original, driveRoot, session.storageUrl)}
                    </td>
                    <td className="drv-col-modified">{formatLocalDay(entry.trashedAt)}</td>
                    <td className="drv-col-size">
                      {formatSize({
                        kind: entry.original.endsWith("/") && !entry.app ? "folder" : "file",
                        ...(entry.size !== undefined ? { size: entry.size } : {}),
                      })}
                    </td>
                    <td className="drv-cell-menu">
                      {menu.map((action) => {
                        if (action.id === "restore" && !canRestore(entry)) return null;
                        const button = (
                          <IconButton
                            key={action.id}
                            label={`${action.label}: ${entry.name}`}
                            variant="ghost"
                            onClick={action.onSelect}
                          >
                            <action.icon aria-hidden="true" size={16} />
                          </IconButton>
                        );
                        // 04-drive §6: deleting for ever is requiresOnline.
                        return action.id === "delete" ? (
                          <OnlineGate key={action.id} online={online}>
                            {button}
                          </OnlineGate>
                        ) : (
                          button
                        );
                      })}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

function originalLabel(
  original: string,
  driveRoot: string | undefined,
  storageUrl: string,
): string {
  const parent = parentOf(original);
  if (parent === storageUrl && parent !== driveRoot) return "All files";
  if (!parent || parent === driveRoot) return "My Drive";
  return nameOf(parent);
}
