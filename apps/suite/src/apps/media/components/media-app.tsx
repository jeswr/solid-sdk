// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  createMediaRepository,
  type MediaEntry,
  type MediaList,
  type MediaListFile,
  MediaPrivacyError,
  type MediaRecord,
  type MediaRepository,
  mediaImportKey,
  type SharedMediaTitle,
} from "@jeswr/solid-media-log";
import { Button, EmptyState, ErrorState, LoadingSkeleton, toast } from "@jeswr/suite-ui";
import { BarChart3, CalendarDays, FileUp, Library, List, ListPlus, Plus } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  lazy,
  type ReactNode,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { type AppShortcut, AppShortcuts } from "@/apps/bookmarks/components/app-shortcuts";
import { folderAudience } from "@/components/shared-addition";
import { lendFirstLoad } from "@/lib/lend-first-load";
import { changeTouches, foldersOf, groupReloads } from "@/lib/pod-reloads";
import { privateContainerCheck } from "@/lib/private-container";
import { useRoutePathname } from "@/lib/route-params";
import { openPodClient } from "@/lib/session/pod-client";
import { type PodSession, PodSessionProvider } from "@/lib/session/pod-session";
import { AppFrame, AppHeading, AppSessionGuard, PodSessionGate } from "@/shell/app-frame";
import { warnBeforeLeaving } from "@/shell/lib/leave-warning";
import { useConnectionState } from "@/shell/sync/connection-state";
import { useOptionalUndo } from "@/shell/undo/provider";
import { ensureMediaSample } from "../demo/sample";
import { readKind } from "../lib/diary";
import { itemFor, itemHref } from "../lib/links";
import { collections, LISTS_HREF, listHref } from "../lib/lists";
import { type MediaFiles, mediaFiles } from "../lib/pod-files";
import { checkMember } from "../lib/shared/access";
import { SHARED_PATH, sharedListIn } from "../lib/shared/address";
import { entryOf } from "../lib/shared/contents";
import {
  againEntry,
  entryPatch,
  isOpen,
  onePerWork,
  oneSitting,
  readFilters,
  SHELF_KINDS,
  SHELF_LABELS,
  savedMessage,
  shelfHref,
  shelfKind,
} from "../lib/view";
import { type ListSnapshot, ListStore } from "../state/list-store";
import { MediaContext, type MediaContextValue } from "../state/media-context";
import { MediaStore } from "../state/media-store";
import { isUnsaved, type ReviewDraft, reviewDraftsFor } from "../state/review-drafts";
import { useMediaSearchItems } from "../state/use-search-items";
import { useSharing } from "../state/use-sharing";
import { AddDialog, type AddOutcome, DetailsDialog, FinishDialog } from "./dialogs";
import { DiaryView } from "./diary-view";
import { KIND_ICONS, storageProblem } from "./fields";
import { Front } from "./front";
import { ItemView } from "./item-view";
import { useKeyboardRoom } from "./keyboard-room";
import { listActions } from "./list-actions";
import { AddToListDialog, ListDetailsDialog } from "./list-dialogs";
import { endingProblem } from "./list-sharing";
import { ListPage, ListsView } from "./lists-view";
import { MediaImportDialog } from "./media-import";
import { usePagePosition } from "./page-position";
import { IncompleteLink, SharedEntry } from "./shared-entry";
import { SharedList } from "./shared-list";
import { UnsavedReviews } from "./unsaved-reviews";
import { YearView } from "./year-view";

// Reads the Photos library, which nobody needs until they choose a cover.
const CoverDialog = lazy(async () => ({ default: (await import("./cover-dialog")).CoverDialog }));

// Most visits share nothing, and it brings the suite's share dialog along.
const ShareList = lazy(async () => ({ default: (await import("./share-list")).ShareList }));
const ReceivedLists = lazy(async () => ({
  default: (await import("./received-lists")).ReceivedLists,
}));

const accountOf = ({ mode, webId, storageUrl }: PodSession) =>
  `${mode}\u0000${webId}\u0000${storageUrl}`;
async function openRepository(session: PodSession): Promise<MediaRepository> {
  const opened = await createMediaRepository({
    knownSolid: session.mode === "demo",
    fetch: session.fetch,
    storage: session.storageUrl,
    webId: session.webId,
  });
  const { store: repository, take } = lendFirstLoad(opened, "load");
  await ensureMediaSample(repository, session.mode, new Date(), accountOf(session));
  // The store waiting for this repository loads at once: only that load takes the listing.
  let waiting = true;
  setTimeout(() => {
    waiting = false;
  }, 0);
  return {
    ...opened,
    load: (options) => (waiting && !options ? take() : opened.load(options)),
  };
}
async function openFiles(session: PodSession): Promise<MediaFiles> {
  const { storage } = await openPodClient(session);
  return mediaFiles(storage, privateContainerCheck(session, "Media"), (url) =>
    checkMember(session, url, storage),
  );
}
/** Where the sidebar, with its "Add item", is a closed drawer. */
const compactQuery = "(max-width: 1023px)";
function useCompact() {
  return useSyncExternalStore(
    (listener) => {
      const media = window.matchMedia?.(compactQuery);
      media?.addEventListener("change", listener);
      return () => media?.removeEventListener("change", listener);
    },
    () => window.matchMedia?.(compactQuery).matches ?? false,
    () => false,
  );
}
/** How many lists the sidebar names; the rest are a press away. */
const LISTS_NAMED = 8;
function Sidebar({
  records,
  lists: { lists, unsupported },
  shelf,
  create,
}: {
  records: readonly MediaRecord[];
  lists: ListSnapshot;
  shelf: string | null;
  create: ReactNode;
}) {
  const pathname = useRoutePathname();
  const params = useSearchParams();
  const importing = params.get("do") === "import";
  const works = useMemo(() => onePerWork(records), [records]);
  const named = useMemo(() => collections(lists), [lists]);
  const open = pathname === "/media/list" ? params.get("ref") : null;
  const kinds = [
    { kind: "all" as const, label: "All", Icon: Library },
    ...SHELF_KINDS.map((kind) => ({ kind, label: SHELF_LABELS[kind], Icon: KIND_ICONS[kind] })),
  ];
  return (
    <div className="media-sidebar">
      {create}
      <nav aria-label="Media">
        <ul>
          {kinds.map(({ kind, label, Icon }) => (
            <li key={kind}>
              <Link href={shelfHref({ kind })} aria-current={shelf === kind ? "page" : undefined}>
                <Icon size={18} aria-hidden="true" />
                {label}
                <span className="media-count">
                  {
                    works.filter(({ data }) => kind === "all" || shelfKind(data.kind) === kind)
                      .length
                  }
                </span>
              </Link>
            </li>
          ))}
        </ul>
        <ul>
          <li>
            <Link
              href="/media/diary"
              aria-current={pathname === "/media/diary" ? "page" : undefined}
            >
              <CalendarDays size={18} aria-hidden="true" />
              Diary
            </Link>
          </li>
          <li>
            <Link href="/media/year" aria-current={pathname === "/media/year" ? "page" : undefined}>
              <BarChart3 size={18} aria-hidden="true" />
              Your year
            </Link>
          </li>
          <li hidden={unsupported}>
            <Link href={LISTS_HREF} aria-current={pathname === LISTS_HREF ? "page" : undefined}>
              <List size={18} aria-hidden="true" />
              Lists
              {named.length > 0 && <span className="media-count">{named.length}</span>}
            </Link>
            {named.length > 0 && (
              <ul className="media-sidebar-lists" aria-label="Your lists">
                {named.slice(0, LISTS_NAMED).map((list) => (
                  <li key={list.url}>
                    <Link
                      href={listHref(list)}
                      title={list.data.title}
                      aria-current={open === list.url ? "page" : undefined}
                    >
                      <span>{list.data.title}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </li>
          <li>
            <Link href="/media?do=import" aria-current={importing ? "page" : undefined}>
              <FileUp size={18} aria-hidden="true" />
              Import and export
            </Link>
          </li>
        </ul>
      </nav>
    </div>
  );
}
function plainError(error: unknown, fallback: string): string {
  return error instanceof TypeError || error instanceof MediaPrivacyError
    ? error.message
    : (storageProblem(error) ?? fallback);
}
function previousValues(record: MediaRecord, patch: Partial<MediaEntry>) {
  return Object.fromEntries(
    Object.keys(patch).map((key) => [key, record.data[key as keyof MediaEntry]]),
  ) as Partial<MediaEntry>;
}
type OpenDialog =
  | { name: "add"; title?: string; list?: MediaList }
  | { name: "list"; list?: MediaList }
  | { name: "lists"; records: readonly MediaRecord[] }
  | { name: "share"; list: MediaList; records: readonly MediaRecord[]; folder: string }
  | { name: "finish" | "again" | "details" | "cover"; record: MediaRecord }
  | null;

const PAGES = ["item", "year", "diary", "lists", "list", "shared"] as const;

function Tracker({ session }: { session: PodSession }) {
  const [attempt, setAttempt] = useState(0);
  const active = useRef<PodSession | null>(null);
  useLayoutEffect(() => {
    active.current = session;
    return () => {
      active.current = null;
    };
  }, [session]);
  const here = () => active.current === session && session.active?.() !== false;
  // React may begin this render many times before it keeps one, each time with a session of its
  // own, so nothing is asked of the pod here: the store opens its repository on its first load,
  // which an effect starts.
  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt recreates failed initialisation
  const [store, listStore] = useMemo(() => {
    let opening: Promise<MediaRepository> | undefined;
    const open = () => {
      opening ??= openRepository(session);
      return opening;
    };
    const lists = new ListStore(open);
    return [new MediaStore(open, lists), lists] as const;
  }, [session, attempt]);
  const lists = useSyncExternalStore(
    listStore.subscribe,
    listStore.getSnapshot,
    listStore.getSnapshot,
  );
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  const connection = useConnectionState();
  const offline = connection !== "online";
  const pathname = useRoutePathname();
  const params = useSearchParams();
  const router = useRouter();
  const undo = useOptionalUndo();
  const compact = useCompact();
  useKeyboardRoom();
  const [dialog, setDialog] = useState<OpenDialog>(null);
  const [allowed, setAllowed] = useState<ReadonlySet<string>>(new Set());
  const page = PAGES.find((name) => pathname.endsWith(`/${name}`)) ?? "shelf";
  const kind = readKind(params.get("kind"));
  const filters = useMemo(() => readFilters(params), [params]);
  const importing = page === "shelf" && params.get("do") === "import";
  const shelfAddress = useRef("/media");
  if (page === "shelf" && !importing) shelfAddress.current = shelfHref(filters);
  const ref = params.get("ref");
  usePagePosition(
    page === "item"
      ? itemHref({ id: ref ?? "", url: null })
      : page === "shelf"
        ? shelfAddress.current
        : `${pathname}?${params}`,
    page,
    !state.loading,
  );

  useEffect(() => {
    const reloads = groupReloads(() => store.load());
    const unsubscribe = session.subscribe((url) => {
      const { records, skipped } = store.getSnapshot();
      const read = [
        ...records.map((record) => record.url ?? record.id),
        ...skipped.map((s) => s.url),
      ];
      // Connected services write what was watched and read to folders of their own.
      const folders = foldersOf(session.storageUrl, ["media/", "integrations/"], read);
      if (changeTouches(url, folders)) reloads.request();
    });
    return () => {
      unsubscribe();
      reloads.stop();
      store.cancelImport();
    };
  }, [store, session]);
  // A new store loads once, even offline; after that, load on reconnecting and after saving.
  const loadedStore = useRef<MediaStore>(undefined);
  useEffect(() => {
    const opening = loadedStore.current !== store;
    loadedStore.current = store;
    if (opening || (!offline && state.saving === 0)) void store.load();
  }, [offline, state.saving, store]);
  // Reviews being written stay when a page, or Media itself, is left.
  const drafts = reviewDraftsFor(accountOf(session));
  const noteDrafts = reviewDraftsFor(accountOf(session), "privateNote");
  const nowOffline = useRef(offline);
  nowOffline.current = offline;
  useEffect(() => {
    const library = {
      records: () => store.getSnapshot().records,
      loaded: () => {
        const { loading, error, incomplete } = store.getSnapshot();
        return !loading && !error && !incomplete;
      },
      offline: () => nowOffline.current,
      change: (record: MediaRecord, patch: Partial<MediaEntry>) => store.change(record.id, patch),
    };
    // No title: the message can outlast this account's session.
    const unsaved =
      (what: string) =>
      ({ id, url }: Pick<MediaRecord, "id" | "url">) =>
        void toast.error(`${what} in Media isn't saved yet. It is kept until you close this tab.`, {
          id: `media-${what}`,
          duration: 30_000,
          action: { label: "Retry", onClick: () => router.push(itemHref({ id, url })) },
        });
    const close = drafts.open({ ...library, onUnsaved: unsaved("A review") });
    const closeNotes = noteDrafts.open({ ...library, onUnsaved: unsaved("A private note") });
    const release = warnBeforeLeaving(() => drafts.hasUnsaved() || noteDrafts.hasUnsaved(), {
      within: "/media",
    });
    return () => {
      release();
      close();
      closeNotes();
    };
  }, [drafts, noteDrafts, store, router]);
  useEffect(() => {
    if (offline || state.loading || state.error) return;
    drafts.saveAll();
    noteDrafts.saveAll();
  }, [offline, state.loading, state.error, drafts, noteDrafts]);
  const retry = () => {
    if (state.records.length) void store.load();
    else setAttempt((value) => value + 1);
  };

  // Opened only when a cover, a goal or an upload needs it, and once for the session.
  const opened = useRef<{ session: PodSession; files: Promise<MediaFiles> }>(undefined);
  const files = useCallback(() => {
    if (opened.current?.session !== session) {
      const opening = openFiles(session);
      opened.current = { session, files: opening };
      opening.catch(() => {
        if (opened.current?.files === opening) opened.current = undefined;
      });
    }
    return opened.current.files;
  }, [session]);

  const [said, setSaid] = useState("");
  const change = useCallback<MediaContextValue["change"]>(
    async (record, patch) => {
      setSaid("");
      const changed = entryPatch(record.data, { ...record.data, ...patch });
      await store.change(record.id, changed, previousValues(record, changed));
      setSaid(savedMessage(record.data, patch) ?? "");
    },
    [store],
  );
  useMediaSearchItems(
    session.webId,
    state.loading || state.error || state.incomplete ? undefined : state.records,
    lists.lists,
  );
  const settled =
    !offline &&
    !state.loading &&
    !state.error &&
    !state.incomplete &&
    !state.saving &&
    !state.importJob?.running &&
    lists.loaded &&
    !lists.unavailable &&
    !lists.unsupported &&
    !lists.saving;
  const sharing = useSharing(
    session,
    settled ? { lists: lists.lists, records: state.records } : undefined,
  );
  const share = async (list: MediaList) => {
    if (!settled) {
      toast.error("Wait until your library has loaded and your changes are saved, then try again.");
      return;
    }
    try {
      const records = store.getSnapshot().records;
      const folder = await sharing.store.prepare(list, records);
      if (here()) setDialog({ name: "share", list, records, folder });
    } catch (error) {
      if (!here()) return;
      toast.error(plainError(error, `Couldn't check access to '${list.data.title}'. Try again.`));
    }
  };
  const stopSharing = async (list: MediaList) => {
    try {
      await sharing.store.end(list.url);
      if (!here()) return false;
      toast.success(`'${list.data.title}' is no longer shared`);
      return true;
    } catch {
      if (!here()) return false;
      const { closed } = sharing.store.getSnapshot()[list.url] ?? {};
      toast.error(endingProblem(list.data.title, closed));
      return false;
    }
  };
  /** What the person chose in the share dialog, looked at once it closes. */
  const settleSharing = async ({ url, data: { title } }: MediaList) => {
    try {
      if ((await sharing.settle(url)) === undefined && here())
        toast.error(`Couldn't check who can open '${title}'. Its page shows it once that's known.`);
    } catch {
      if (here()) toast.error(endingProblem(title, sharing.store.getSnapshot()[url]?.closed));
    }
  };
  const update: MediaContextValue["update"] = (record, patch) => {
    void change(record, patch).catch((error: unknown) => {
      if (here()) toast.error(plainError(error, `Couldn't save ${record.data.title}. Try again.`));
    });
  };
  /** Returns how to take the offer back, when nothing was changed after all. */
  const offerUndo = (label: string, restore: () => Promise<void>) => {
    if (undo) {
      const id = undo.push({ label, undo: restore });
      return () => undo.amend(id, undefined);
    }
    const id = toast(label, {
      action: {
        label: "Undo",
        onClick: () => void restore().catch(() => toast.error("Couldn't undo this change.")),
      },
    });
    return () => void toast.dismiss(id);
  };
  const offer = useRef(offerUndo);
  offer.current = offerUndo;
  const onLists = useMemo(
    () =>
      listActions(
        listStore,
        () => store.getSnapshot().records,
        (label, restore) => offer.current(label, restore),
      ),
    [listStore, store],
  );
  /** Started or finished, it is no longer next. Returns what puts it back in its place. */
  const leaveNext = (record: MediaRecord, { status }: Partial<MediaEntry>) =>
    record.data.status === "want" && status && status !== "want"
      ? onLists.leaveNext(record)
      : undefined;
  const changeWithUndo: MediaContextValue["changeWithUndo"] = async (record, patch, label) => {
    const changed = entryPatch(record.data, { ...record.data, ...patch });
    const before = previousValues(record, changed);
    await change(record, patch);
    if (!here()) return;
    const putBack = leaveNext(record, patch);
    offerUndo(label, async () => {
      await store.change(record.id, before, changed);
      await putBack?.();
    });
  };
  const updateWithUndo: MediaContextValue["updateWithUndo"] = (record, patch, label) => {
    void changeWithUndo(record, patch, label).catch((error: unknown) => {
      if (here()) toast.error(plainError(error, `Couldn't save ${record.data.title}. Try again.`));
    });
  };
  /** Says what was added, with a way to it: it may stand anywhere on the shelf. */
  const added = (record: MediaRecord, how: AddOutcome) => {
    if (!here()) return;
    const { title } = record.data;
    toast.success(how === "added" ? `Added ${title}` : `${title} is on your shelf already`, {
      id: `media-added-${crypto.randomUUID()}`,
      action: {
        label: "Open",
        onClick: () => {
          if (here()) router.push(itemHref(latest(record)));
        },
      },
    });
  };
  /** The same entry as it is now: a change can give one from an import an address of its own. */
  const latest = (record: MediaRecord) =>
    store.getSnapshot().records.find(({ id }) => id === record.id) ?? record;
  const addedTo = async (list: MediaList, record: MediaRecord, quiet = false) => {
    if (session.active?.() === false) return;
    const { title } = record.data;
    const count = await onLists.add(list, [latest(record)]);
    if (quiet || !here()) return;
    toast.success(
      count
        ? `Added ${title} to '${list.data.title}'`
        : `${title} is on '${list.data.title}' already`,
    );
  };
  const shown = page === "item" ? itemFor(state.records, ref) : undefined;
  // Retain the form for copying even if a reload stops showing its item.
  const chosen = dialog && "record" in dialog ? latest(dialog.record) : undefined;
  const remove = async (record: MediaRecord) => {
    // What is still being written goes with its item, and comes back with it.
    const taken = [drafts, noteDrafts].map((kept) => ({
      kept,
      draft: kept.take(record),
      copy: undefined as ReviewDraft | undefined,
    }));
    const putBack = () => {
      for (const { kept, draft, copy } of taken)
        if (draft && (!copy || kept.take(copy))) void kept.putBack({ ...draft, focused: false });
    };
    router.replace(shelfAddress.current);
    const removing = store.remove(record);
    // Offered as soon as the item is gone from the shelf, so that Ctrl+Z means this deletion and
    // not the change before it. The undo waits for the pod's answer.
    const takeBack = offerUndo(`Deleted '${record.data.title}'`, async () => {
      const deleted = await removing.catch(() => undefined);
      // It couldn't be deleted, so it is on the shelf still.
      if (!deleted) return;
      try {
        await store.restore(deleted);
      } catch (error) {
        for (const item of taken)
          if (item.draft && isUnsaved(item.draft)) item.copy ??= item.kept.keepForCopy(item.draft);
        throw error;
      }
      putBack();
    });
    try {
      await removing;
    } catch (error) {
      takeBack();
      putBack();
      if (here())
        toast.error(plainError(error, `Couldn't delete ${record.data.title}. Try again.`));
    }
  };
  const runImport = (
    entries: MediaEntry[],
    already: number,
    own: ReadonlySet<MediaEntry> | undefined,
    files: readonly MediaListFile[],
  ) => {
    router.replace(entries.length ? "/media" : LISTS_HREF);
    void store
      .importEntries(entries, already, own, files.length ? { files, store: listStore } : undefined)
      .then((job) => {
        if (!here()) return;
        if (job.error === "incomplete-library") {
          toast.error(
            "Couldn't check your whole library for duplicates, so nothing was imported. Refresh and try again.",
          );
          return;
        }
        const progress = job.lists;
        const message = [
          job.cancelled && "Import cancelled.",
          job.error === "owner-only" &&
            "Some items weren't saved because your pod couldn't confirm that only you can see them.",
          entries.length > 0 && `Added ${job.imported} ${job.imported === 1 ? "item" : "items"}.`,
          job.keptDetails > 0 &&
            `Kept your existing reviews, ratings or notes on ${job.keptDetails} ${job.keptDetails === 1 ? "item" : "items"}.`,
          job.skipped > 0 && `${job.skipped} already on your shelf.`,
          job.failed > 0 && `${job.failed} couldn't be saved.`,
          files.length > 0 && job.failed > 0 && "No lists were added. Try the same files again.",
          progress &&
            progress.added > 0 &&
            `Added ${progress.added} ${progress.added === 1 ? "list" : "lists"}.`,
          progress && progress.skipped > 0 && `${progress.skipped} already in your lists.`,
          progress &&
            progress.failed.length > 0 &&
            `Couldn't save ${progress.failed.length === 1 ? `'${progress.failed[0]}'` : `${progress.failed.length} lists`}. Try the same files again.`,
        ]
          .filter(Boolean)
          .join(" ");
        if (job.failed || progress?.failed.length) toast.error(message);
        else toast.success(message);
      })
      .catch(() => {
        if (here()) toast.error("Couldn't start this import. Try again.");
      });
  };
  const add = () =>
    setDialog({
      name: "add",
      ...(page === "shelf" && filters.query ? { title: filters.query } : {}),
    });
  const accessRefused = state.failure === "forbidden" || state.failure === "reauth";
  const canAdd = !state.loading && !offline && !accessRefused;
  const shelf = {
    records: state.records,
    ready: canAdd && !state.error && !state.incomplete && !state.importJob?.running,
    async add(item: SharedMediaTitle, status: "want" | "finished") {
      const record = await store.save(entryOf(item, status));
      if (!here()) return;
      toast.success(
        status === "want"
          ? `Added ${item.title} to what you want to try`
          : `Added ${item.title} as finished`,
        {
          action: {
            label: status === "want" ? "Open" : "Rate it",
            onClick: () => {
              if (here()) router.push(itemHref(latest(record)));
            },
          },
        },
      );
    },
    async addAll(items: readonly SharedMediaTitle[]) {
      // The same work can be on a list twice.
      const entries = new Map(
        items.map((item) => [mediaImportKey(entryOf(item)), entryOf(item)] as const),
      );
      const job = await store.importEntries([...entries.values()]).catch(() => undefined);
      if (!here()) return;
      const added = job?.imported ?? 0;
      if (added)
        toast.success(`Added ${added} ${added === 1 ? "title" : "titles"} to what you want to try`);
      if (!job || job.failed || job.error)
        toast.error("Some titles couldn't be added. Try again for the ones that are left.");
    },
  };
  const context: MediaContextValue = {
    records: state.records,
    webId: session.webId,
    offline,
    files,
    storageUrl: session.storageUrl,
    allowed,
    allowCover: (url) => setAllowed((current) => new Set(current).add(url)),
    change: async (record, patch) => {
      await change(record, patch);
      leaveNext(record, patch);
    },
    changeWithUndo,
    update,
    updateWithUndo,
    drafts,
    noteDrafts,
    coverNeeded: (cover, exceptId) => store.coverNeeded(cover, exceptId),
    finish: (record) => setDialog({ name: "finish", record }),
    lists,
    listActions: onLists,
    addToLists: (records) => setDialog({ name: "lists", records }),
    addForList: (list, title) => setDialog({ name: "add", title, list }),
    shared: sharing.shared,
    checkSharing: (list) => sharing.store.checkBeforeDelete(list.url),
    additionAudience: async (list) => {
      if (!(await sharing.store.checkBeforeDelete(list.url))) return undefined;
      const shared = sharing.store.getSnapshot()[list.url];
      if (shared?.state !== "shared") throw new Error("Sharing is changing");
      return folderAudience(session, shared.folder);
    },
    share,
    stopSharing,
    shelfAddress: shelfAddress.current,
  };
  /** They are listed under "?". One letter does what the page's own button does. */
  const shortcuts: AppShortcut[] = [
    page === "lists" && !lists.unsupported
      ? ["c", "New list", () => setDialog({ name: "list" }), canAdd]
      : ["c", "Add item", add, canAdd],
  ];
  if (shown)
    shortcuts.push([
      "e",
      "Edit details",
      () => setDialog({ name: "details", record: shown }),
      canAdd,
    ]);
  if (shown && !lists.unsupported)
    shortcuts.push(["l", "Add to a list", () => context.addToLists([shown]), canAdd]);
  if (shown && isOpen(shown.data))
    shortcuts.push(["f", "Mark as finished", () => context.finish(shown), canAdd]);
  const job = state.importJob;
  const listsDone = job?.lists && job.lists.added + job.lists.skipped + job.lists.failed.length;
  const sharedFolder = sharedListIn(params.get("list"));
  const toLists = (
    <Button asChild variant="outline">
      <Link href={LISTS_HREF}>Go to your lists</Link>
    </Button>
  );
  const addButton = (className?: string) =>
    // Small screens have a round button within thumb's reach instead.
    compact ? undefined : (
      <Button className={className} onClick={add} disabled={!canAdd}>
        <Plus size={16} aria-hidden="true" />
        Add item
      </Button>
    );
  return (
    <MediaContext value={context}>
      <AppFrame
        app="media"
        sidebar={
          <Sidebar
            records={state.records}
            lists={lists}
            shelf={page === "shelf" && !importing && !filters.query ? filters.kind : null}
            create={addButton()}
          />
        }
        search={{
          placeholder: "Search Media",
          action: "/media",
          scopeLabel: "in Media",
          query: page === "shelf" ? filters.query : "",
          suggest: true,
          onSubmit: (query) =>
            router.push(
              query === "" && page === "shelf"
                ? shelfHref({ ...filters, query })
                : shelfHref({ query }),
            ),
        }}
        // Shown only while the sidebar, which has the same button, is closed.
        actions={addButton("suite-in-sidebar")}
      >
        <AppShortcuts group="Media" shortcuts={shortcuts} />
        <div className="media-page" data-page={page}>
          {offline && (
            <p className="media-notice" role="status">
              You're offline. You can still look around. Reconnect to save changes.
            </p>
          )}
          <UnsavedReviews drafts={drafts} offline={offline} except={shown} />
          <UnsavedReviews drafts={noteDrafts} offline={offline} except={shown} />
          {job?.running && (
            <div className="media-notice" role="status">
              <p>
                {job.checking
                  ? "Checking your library for duplicates…"
                  : job.lists
                    ? `Saving lists… ${listsDone} of ${job.lists.total}`
                    : `Added ${job.imported} of ${job.total}`}
              </p>
              <progress
                aria-label="Import"
                max={job.lists?.total ?? (job.total || 1)}
                {...(job.checking ? {} : { value: listsDone ?? job.processed })}
              />
              <Button size="sm" variant="ghost" onClick={() => store.cancelImport()}>
                Cancel import
              </Button>
            </div>
          )}
          {state.incomplete && (
            <p className="media-notice" role="status">
              Some of your library couldn't be read yet. Refresh to try again.
            </p>
          )}
          {sharing.problem && (page === "list" || page === "lists") && (
            <div className="media-notice" role="status">
              <p>Couldn't check your shared lists. Other people may still see an older copy.</p>
              <Button size="sm" variant="outline" disabled={!settled} onClick={sharing.retry}>
                Check sharing again
              </Button>
            </div>
          )}
          {page === "shared" ? (
            sharedFolder ? (
              <SharedList
                key={sharedFolder}
                session={session}
                folder={sharedFolder}
                shelf={shelf}
                back={toLists}
              />
            ) : (
              <IncompleteLink action={toLists} />
            )
          ) : state.loading ? (
            <>
              {page === "shelf" && <AppHeading>Media</AppHeading>}
              <LoadingSkeleton preset="grid" label="Loading your shelf" />
            </>
          ) : (
            <>
              {state.error && (
                <ErrorState error={state.failure ?? "unreachable"} actions={{ retry }}>
                  <p>
                    {state.failure === "forbidden"
                      ? "Check that you’re using the right account to open this shelf."
                      : state.failure === "reauth"
                        ? "Sign in again to open your Media folder."
                        : state.records.length
                          ? "Couldn't refresh your shelf. This is how it looked last time."
                          : "Couldn't load your shelf. Check your connection and try again."}
                  </p>
                  {state.failure &&
                    !["offline", "unreachable", "quota"].includes(state.failure) && (
                      <Button variant="outline" onClick={retry}>
                        Retry
                      </Button>
                    )}
                </ErrorState>
              )}
              {page === "item" &&
                (shown ? (
                  <ItemView
                    key={shown.id}
                    record={shown}
                    onEdit={() => setDialog({ name: "details", record: shown })}
                    onCover={() => setDialog({ name: "cover", record: shown })}
                    onRemove={() => void remove(shown)}
                    onAgain={() => {
                      // Seen in one sitting: ask when and how it was, and log that.
                      if (oneSitting(shown.data.kind))
                        return setDialog({ name: "again", record: shown });
                      const entry = againEntry(shown);
                      void store
                        .save(entry)
                        .then(() => {
                          if (here()) toast.success(`${entry.title} is in progress again`);
                        })
                        .catch((error: unknown) => {
                          if (here())
                            toast.error(plainError(error, "Couldn't add this. Try again."));
                        });
                      router.push("/media");
                    }}
                  />
                ) : (
                  !state.error && (
                    <EmptyState
                      headingLevel={2}
                      title="This isn't on your shelf"
                      body="It may have been deleted."
                      primaryAction={
                        <Button asChild>
                          <Link href={shelfAddress.current}>Go to your shelf</Link>
                        </Button>
                      }
                    />
                  )
                ))}
              {page === "year" && (state.records.length > 0 || !state.error) && (
                <YearView asked={params.get("year")} kind={kind} />
              )}
              {page === "diary" && (state.records.length > 0 || !state.error) && (
                <DiaryView
                  asked={params.get("year")}
                  kind={kind}
                  month={params.get("month")}
                  onAdd={add}
                />
              )}
              {page === "lists" && (state.records.length > 0 || !state.error) && (
                <ListsView onNew={() => setDialog({ name: "list" })} onRetry={retry}>
                  <Suspense>
                    <ReceivedLists session={session} />
                  </Suspense>
                </ListsView>
              )}
              {page === "list" && (state.records.length > 0 || !state.error) && (
                <ListPage
                  key={ref}
                  list={lists.lists.find(({ url }) => url === ref)}
                  covers={params.get("view") === "covers"}
                  onEdit={(list) => setDialog({ name: "list", list })}
                  onRetry={retry}
                />
              )}
              {page === "shelf" &&
                (state.records.length > 0 ? (
                  <>
                    <AppHeading>
                      {filters.kind === "all" ? "Media" : SHELF_LABELS[filters.kind]}
                    </AppHeading>
                    <Front filters={filters} onAdd={add} />
                  </>
                ) : (
                  !state.error && (
                    <>
                      <AppHeading>Media</AppHeading>
                      <EmptyState
                        variant={offline ? "not-available-offline" : "first-use"}
                        icon={<Library aria-hidden="true" />}
                        headingLevel={2}
                        title={offline ? undefined : "What are you in the middle of?"}
                        body={
                          offline
                            ? "Reconnect to load your shelf."
                            : "Add a film, series, book or game, or bring your list from Letterboxd, Goodreads, StoryGraph or Netflix."
                        }
                        primaryAction={
                          <Button onClick={add} disabled={offline}>
                            Add your first item
                          </Button>
                        }
                        secondaryAction={
                          <Button variant="outline" asChild>
                            <Link href="/media?do=import">Import a list</Link>
                          </Button>
                        }
                      />
                    </>
                  )
                ))}
            </>
          )}
          {state.skipped.length > 0 && (
            <p className="media-small" role="status">
              {state.skipped.length} {state.skipped.length === 1 ? "file" : "files"} in your media
              folder couldn't be read as an item or a list.
            </p>
          )}
          <p className="media-save-status" role="status">
            {state.saving || lists.saving ? "Saving…" : ""}
          </p>
          <p className="sr-only" role="status" data-media-said>
            {state.saving ? "" : said}
          </p>
        </div>
        {compact && page === "lists" && !lists.unsupported && (
          <button
            type="button"
            className="media-add"
            onClick={() => setDialog({ name: "list" })}
            disabled={!canAdd}
          >
            <ListPlus size={24} aria-hidden="true" />
            <span className="sr-only">New list</span>
          </button>
        )}
        {compact && !["item", "lists", "list", "shared"].includes(page) && (
          <button type="button" className="media-add" onClick={add} disabled={!canAdd}>
            <Plus size={24} aria-hidden="true" />
            <span className="sr-only">Add item</span>
          </button>
        )}
      </AppFrame>
      {dialog?.name === "add" && (
        <AddDialog
          initialKind={kind === "all" ? "film" : kind}
          // The diary is of what was finished.
          initialStatus={
            page === "diary" ? "finished" : filters.status === "all" ? "want" : filters.status
          }
          initialTitle={dialog.title ?? ""}
          onClose={() => setDialog(null)}
          onSave={(entry, token) => store.save(entry, undefined, token)}
          list={dialog.list}
          onSaved={(record, how, more) => {
            // What was on the shelf already goes on the list as well.
            if (dialog.list) return addedTo(dialog.list, record, more);
            // A change says so itself, with its Undo, and the open form says the rest.
            else if (how !== "updated" && !more) added(record, how);
          }}
          onUse={dialog.list && ((record) => addedTo(dialog.list as MediaList, record))}
        />
      )}
      {dialog?.name === "list" && (
        <ListDetailsDialog
          list={dialog.list}
          onClose={() => setDialog(null)}
          onCreated={(list) => {
            if (here()) router.push(listHref(list));
          }}
        />
      )}
      {dialog?.name === "lists" && (
        <AddToListDialog chosen={dialog.records} onClose={() => setDialog(null)} />
      )}
      {dialog?.name === "share" && (
        <Suspense>
          <ShareList
            session={session}
            folder={dialog.folder}
            list={dialog.list}
            records={dialog.records}
            onClose={() => {
              setDialog(null);
              void settleSharing(dialog.list);
            }}
          />
        </Suspense>
      )}
      {dialog?.name === "finish" && chosen && (
        <FinishDialog record={chosen} onClose={() => setDialog(null)} />
      )}
      {dialog?.name === "again" && chosen && (
        <FinishDialog
          record={chosen}
          onClose={() => setDialog(null)}
          onAgain={async (entry, token) => {
            await store.save(entry, undefined, token);
            if (here()) toast.success(`${entry.title} logged again`);
          }}
        />
      )}
      {dialog?.name === "details" && chosen && (
        <DetailsDialog record={chosen} onClose={() => setDialog(null)} />
      )}
      {dialog?.name === "cover" && chosen && (
        <Suspense>
          <CoverDialog record={chosen} session={session} onClose={() => setDialog(null)} />
        </Suspense>
      )}
      {importing && !state.loading && (
        <MediaImportDialog
          records={state.records}
          lists={lists.loaded && !lists.unavailable && !lists.unsupported ? lists.lists : undefined}
          offline={offline}
          busy={!!job?.running}
          partial={state.incomplete || state.error || state.skipped.length > 0}
          onClose={() => router.replace(shelfAddress.current)}
          onImport={runImport}
        />
      )}
    </MediaContext>
  );
}
export function MediaApp() {
  const pathname = useRoutePathname();
  // Someone without an account can open a link to a shared list, and nothing else.
  const [inside, setInside] = useState(pathname !== SHARED_PATH);
  if (!inside && pathname === SHARED_PATH) return <SharedEntry onAccount={() => setInside(true)} />;
  return (
    <AppSessionGuard>
      <PodSessionProvider>
        <PodSessionGate
          loading={
            <div className="media-page">
              <AppHeading>Media</AppHeading>
              <LoadingSkeleton preset="grid" />
            </div>
          }
          signedOut={
            <div className="media-page">
              <AppHeading>Media</AppHeading>
              <p role="status">Sign in to open your shelf.</p>
            </div>
          }
          error={() => (
            <div className="media-page">
              <AppHeading>Can't open Media</AppHeading>
              <ErrorState error="unreachable" actions={{ retry: () => location.reload() }} />
            </div>
          )}
        >
          {(session) => (
            <Tracker
              key={`${session.mode}:${session.webId}:${session.storageUrl}`}
              session={session}
            />
          )}
        </PodSessionGate>
      </PodSessionProvider>
    </AppSessionGuard>
  );
}
