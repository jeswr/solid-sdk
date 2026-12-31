// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
"use client";
import { serializeNetscapeBookmarks } from "@jeswr/solid-bookmark/netscape";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  EmptyState,
  ErrorState,
  IconButton,
  LoadingSkeleton,
  toast,
} from "@jeswr/suite-ui";
import { downloadBlobUrl } from "@jeswr/suite-ui/blob-url";
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Bookmark,
  BookmarkCheck,
  CheckSquare,
  Circle,
  Ellipsis,
  PanelTop,
  Plus,
  RefreshCw,
  Tag,
  Tags,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { accessDenied, BIN_DAYS, NO_ACCESS } from "@/lib/bin";
import { useHandedFile } from "@/lib/handed-file";
import { saveNatively } from "@/lib/native/save-file";
import { usePodSessionState } from "@/lib/session/pod-session";
import { AppFrame, AppHeading } from "@/shell/app-frame";
import { warnBeforeLeaving } from "@/shell/lib/leave-warning";
import { useConnectionState } from "@/shell/sync/connection-state";
import { searchTerms } from "../lib/highlight";
import {
  type BookmarkItem,
  type BookmarkSort,
  type BookmarkView,
  bookmarkTags,
  bookmarkTitle,
  commonTags,
  visibleBookmarks,
} from "../lib/library";
import { draftKey, type EditDraft, readEdits } from "../lib/quick-draft";
import {
  cancelUnsent,
  dropUnsent,
  holdUnsent,
  releaseUnsent,
  stillSending,
  unsentKey,
} from "../lib/unsent-links";
import {
  type BookmarkLayout,
  type LibraryFilters,
  readFilters,
  readPreferences,
  writeFilters,
  writePreferences,
} from "../lib/view-state";
import { useBookmarkBin, useBookmarkSnapshot, useBookmarks } from "../state/bookmarks-context";
import { UNDO_MS, undoHovered } from "../state/undo-window";
import { type AppShortcut, AppShortcuts } from "./app-shortcuts";
import { BookmarkRow, type RowActions } from "./bookmark-row";
import { DeletedBookmarks } from "./deleted-bookmarks";
import { Editor } from "./editor";
import { ImportDialog } from "./import-dialog";
import { QuickAdd } from "./quick-add";
import { SaveButtonDialog } from "./save-button-dialog";
import { fromSidebar, SideLink } from "./side-link";
import { escapeSuggestionsFirst, TagField } from "./tag-field";
import { TagManager } from "./tag-manager";
import { useTopOnChange } from "./use-top-on-change";
import { type AddressMode, useUrlQuery } from "./use-url-query";

const PAGE = 50;
/** The sidebar starts with this many tags, the most used ones. */
const TAGS = 20;
const plural = (count: number) =>
  `${count.toLocaleString("en-GB")} ${count === 1 ? "bookmark" : "bookmarks"}`;
const DELETED: LibraryFilters = { view: "deleted", tags: [] };
export function Library() {
  const store = useBookmarks();
  const bin = useBookmarkBin();
  const snapshot = useBookmarkSnapshot();
  const connection = useConnectionState();
  const [query, setQuery] = useUrlQuery();
  // Searched words are not in the address, which the browser's history keeps after sign-out.
  const [search, setSearch] = useState("");
  /** Chosen by pressing a site's name in the list. Like searched words, it stays off the address. */
  const [site, setSite] = useState<string>();
  const address = useMemo(() => readFilters(query), [query]);
  const deleted = address.view === "deleted";
  const filters = useMemo(() => {
    const view: BookmarkView = address.view === "deleted" ? "all" : address.view;
    return { view, tags: address.tags, search, site };
  }, [address, search, site]);
  const { view, tags: chosen } = filters;
  useTopOnChange(JSON.stringify([filters, deleted]));
  const [everyTag, setEveryTag] = useState(false);
  const [preferences, setPreferences] = useState(() => readPreferences(() => localStorage));
  const { sort, layout } = preferences;
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  /** The first is open. A failed edit waits its turn behind it, so neither text is dropped. */
  const [editors, setEditors] = useState<
    { key: string; item: BookmarkItem; initial?: EditDraft }[]
  >([]);
  const editor = editors[0];
  const [dialog, setDialog] = useState<"import" | "tag" | "tags" | "button">();
  const session = usePodSessionState();
  const storageKey = session.status === "ready" ? draftKey(session.session) : "";
  const [recovered, setRecovered] = useState(() => readEdits(storageKey));
  useEffect(
    () =>
      recovered.length
        ? warnBeforeLeaving(undefined, { within: "/bookmarks", save: async () => true })
        : undefined,
    [recovered.length],
  );
  const [handed, setHanded] = useState<File>();
  const [bulkTags, setBulkTags] = useState<string[]>([]);
  const [registrationHintDismissed, setRegistrationHintDismissed] = useState(false);
  const [filterNotice, setFilterNotice] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const announcementTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(announcementTimer.current), []);
  const linkInput = useRef<HTMLInputElement>(null);
  const recoverLink = useRef<((item: BookmarkItem) => void) | null>(null);
  const list = useRef<HTMLUListElement>(null);
  /** Where j and k carry on from once the row that had focus has left the list. */
  const cursor = useRef(-1);

  const { items } = snapshot;
  const matching = useMemo(
    () => visibleBookmarks(items, { ...filters, sort }),
    [items, filters, sort],
  );
  const terms = useMemo(() => searchTerms(search), [search]);
  const selection = useMemo(() => {
    if (!selected.length) return selected;
    const shown = new Set(matching.map((item) => item.id));
    return selected.filter((id) => shown.has(id));
  }, [matching, selected]);
  const selectedIds = useMemo(() => new Set(selection), [selection]);
  const allTags = useMemo(() => bookmarkTags(items), [items]);
  // Only tags that would still find something, counted within the current choice.
  const tagChoices = useMemo(
    () => bookmarkTags(visibleBookmarks(items, { ...filters, sort: "newest", search: "" })),
    [items, filters],
  );
  const shownTags = everyTag ? tagChoices : commonTags(tagChoices, TAGS, chosen);
  const filtered = view !== "all" || chosen.length > 0 || search !== "" || !!site;
  const editable = snapshot.status === "ready" && connection === "online";
  useHandedFile("bookmarks", editable, (file) => {
    setHanded(file);
    setDialog("import");
  });
  const unreadable = snapshot.skipped.filter(
    ({ reason }) => reason !== "not-found" && reason !== "not-rdf",
  ).length;
  const rateLimited = snapshot.skipped.some(({ reason }) => reason === "rate-limited");
  const unread = useMemo(() => items.filter((item) => !item.data.archived).length, [items]);
  const views = [
    { key: "all", label: "All bookmarks", icon: Bookmark, count: snapshot.items.length },
    { key: "unread", label: "Unread", icon: Circle, count: unread },
    {
      key: "archived",
      label: "Read",
      icon: BookmarkCheck,
      count: snapshot.items.length - unread,
    },
  ] satisfies { key: BookmarkView; label: string; icon: typeof Bookmark; count: number }[];
  // Leaving for another app carries out a deletion at once, but closing the page would undo it.
  const saving = snapshot.saving > 0;
  useEffect(() => {
    if (!saving) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    addEventListener("beforeunload", warn);
    return () => removeEventListener("beforeunload", warn);
  }, [saving]);

  const filter = (patch: Partial<typeof filters>, mode: AddressMode = "push") => {
    const next = { ...filters, ...patch };
    const count = visibleBookmarks(snapshot.items, { ...next, sort }).length;
    if (count !== matching.length) {
      clearTimeout(announcementTimer.current);
      announcementTimer.current = setTimeout(() => setFilterNotice(plural(count)), 300);
    }
    setSearch(next.search);
    setSite(next.site);
    setQuery(writeFilters(next), mode);
    setSelected([]);
    setLimit(PAGE);
  };
  const withTag = (tag: string) =>
    chosen.includes(tag) ? chosen.filter((item) => item !== tag) : [...chosen, tag];
  const toggleTag = (tag: string) => filter({ tags: withTag(tag) });
  /** What the page shows now, for a tag change that fails later. */
  const latest = useRef({ query, filter });
  latest.current = { query, filter };
  const prefer = (patch: Partial<typeof preferences>) => {
    const next = { ...preferences, ...patch };
    setPreferences(next);
    writePreferences(() => localStorage, next);
  };
  const stopSelecting = () => {
    setSelecting(false);
    setSelected([]);
  };
  const showDeleted = () => {
    stopSelecting();
    setSearch("");
    setSite(undefined);
    setQuery(writeFilters(DELETED), "push");
  };
  const newBookmark = () => {
    // The box has to be on screen before it can take the keyboard.
    if (deleted) flushSync(() => filter({ view: "all", tags: [] }));
    linkInput.current?.focus();
  };
  const closeBulkTags = () => {
    setDialog(undefined);
    setBulkTags([]);
  };
  const remove = (ids: string[]) => {
    if (!store) return;
    const [only] = snapshot.items.filter((item) => item.id === ids[0]);
    const toastId = crypto.randomUUID();
    // One still being saved must not be saved again by the next page.
    const key = session.status === "ready" ? unsentKey(session.session) : "";
    const unsent = cancelUnsent(key, ids);
    if (!unsent) {
      toast.error("Couldn't delete the pending links on this device. Try again.");
      return;
    }
    let available = true;
    const restore = store.remove(
      ids,
      () => {
        available = false;
        toast.dismiss(toastId);
      },
      undoHovered,
    );
    const undo = () => {
      // A toast can still receive a click while it is disappearing.
      if (!available) return;
      available = false;
      for (const item of unsent) holdUnsent(key, item);
      restore();
      // A deleted link's save may have ended before Undo. Its words then need
      // to go back to the quick box, unless it was deleted a second time.
      if (unsent.length)
        void store.settled().then(() => {
          const listed = store.getSnapshot().items;
          for (const item of unsent) {
            if (!stillSending(item.id)) continue;
            if (listed.some(({ id }) => item.id === id)) dropUnsent(key, item.id);
            else if (recoverLink.current) recoverLink.current(item);
            else releaseUnsent(item.id);
          }
        });
    };
    stopSelecting();
    const what = ids.length === 1 && only ? `'${bookmarkTitle(only.data)}'` : plural(ids.length);
    toast(`Deleted ${what}`, {
      id: toastId,
      description: bin?.available
        ? `${ids.length === 1 ? "It stays" : "They stay"} in Recently deleted for ${BIN_DAYS} days.`
        : "Your pod has no bin. Once Undo closes, this can't be undone.",
      duration: UNDO_MS,
      action: { label: "Undo", onClick: undo },
    });
  };
  const setRead = (ids: string[], read: boolean) => {
    const wanted = new Set(ids);
    const changed = snapshot.items
      .filter(({ id, data }) => wanted.has(id) && (data.archived ?? false) !== read)
      .map(({ id }) => id);
    if (!store || !changed.length) return;
    void store.edit(changed, { archived: read });
    setSelected([]);
    toast(
      `${changed.length === 1 ? "Marked" : `${plural(changed.length)} marked`} as ${read ? "read" : "unread"}`,
      {
        action: {
          label: "Undo",
          onClick: () => void store.edit(changed, { archived: !read }),
        },
      },
    );
  };
  /** An edited bookmark may share its link with another. Only resume on the same resource. */
  const resume = (initial: EditDraft) => {
    const item = store
      ?.getSnapshot()
      .items.find(
        ({ id }) => id === initial.target || store.resourceFor(id) === initial.target,
      ) ?? { id: initial.target, data: initial.opening };
    setRecovered((all) => all.filter(({ id }) => id !== initial.id));
    setEditors((open) => [...open, { key: initial.id, item, initial }]);
  };
  /** The latest copy of an item, which may have been saved or changed since it was offered. */
  const edit = (item: BookmarkItem) => {
    const now = store?.getSnapshot().items.find(({ id }) => id === item.id);
    if (!now || !store) return;
    const draft = recovered.find(({ target }) => target === store.resourceFor(now.id));
    if (draft) resume(draft);
    else setEditors((open) => [...open, { key: crypto.randomUUID(), item: now }]);
  };
  const rowActions: RowActions = {
    edit,
    setRead,
    remove,
    toggleTag,
    toggleSite: (name) => filter({ site: site === name ? undefined : name }),
    select: (id, on) => {
      setSelecting(true);
      setSelected(on ? [...selection, id] : selection.filter((item) => item !== id));
    },
  };
  const latestActions = useRef(rowActions);
  latestActions.current = rowActions;
  /** The same object every time, so the rows need not be drawn again for it. */
  const actions = useMemo<RowActions>(
    () => ({
      edit: (item) => latestActions.current.edit(item),
      setRead: (ids, read) => latestActions.current.setRead(ids, read),
      remove: (ids) => latestActions.current.remove(ids),
      select: (id, on) => latestActions.current.select(id, on),
      toggleTag: (tag) => latestActions.current.toggleTag(tag),
      toggleSite: (name) => latestActions.current.toggleSite(name),
    }),
    [],
  );
  const more = useRef<HTMLButtonElement>(null);
  const hasMore = matching.length > limit;
  // The next ones are there before the end of the list is reached. The button stays for keyboards.
  // `limit` starts it again after each step, for a screen taller than one step.
  // biome-ignore lint/correctness/useExhaustiveDependencies: see above
  useEffect(() => {
    if (!hasMore || !more.current || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) =>
        entries.some((entry) => entry.isIntersecting) && setLimit((value) => value + PAGE),
      { rootMargin: "1200px" },
    );
    observer.observe(more.current);
    return () => observer.disconnect();
  }, [hasMore, limit]);
  const exportFile = async () => {
    try {
      const blob = new Blob([serializeNetscapeBookmarks(snapshot.items.map((item) => item.data))], {
        type: "text/html;charset=utf-8",
      });
      if (process.env.NEXT_PUBLIC_SUITE_TARGET === "native") {
        await saveNatively(blob, "bookmarks.html", "text/html");
        return;
      }
      const url = downloadBlobUrl(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = "bookmarks.html";
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
    } catch {
      toast.error("Couldn't export your bookmarks. Try again.");
    }
  };

  const rows = () => [...(list.current?.querySelectorAll<HTMLElement>(".bkm-item") ?? [])];
  const focusRow = (index: number) => {
    const all = rows();
    const at = Math.max(0, Math.min(index, all.length - 1));
    const link = all[at]?.querySelector<HTMLElement>("h2 a");
    if (!link) return;
    cursor.current = at;
    link.focus();
    all[at]?.scrollIntoView({ block: "nearest" });
  };
  const current = () => {
    const row = document.activeElement?.closest<HTMLElement>(".bkm-item");
    return row ? matching.find((item) => item.id === row.dataset.id) : undefined;
  };
  const step = (by: number) => {
    const at = rows().findIndex((row) => row.contains(document.activeElement));
    // Without a focused row, `cursor` already points at the one that took the lost row's place.
    if (at >= 0) focusRow(at + by);
    else focusRow(cursor.current < 0 ? 0 : cursor.current);
  };
  const shortcuts: AppShortcut[] = [
    ["a", "New bookmark", newBookmark],
    ["j", "Next bookmark", () => step(1)],
    ["k", "Previous bookmark", () => step(-1)],
    [
      "o",
      "Open bookmark",
      () => {
        const item = current();
        if (item) window.open(item.data.url, "_blank", "noopener,noreferrer");
      },
    ],
    [
      "e",
      "Edit bookmark",
      () => {
        const item = current();
        if (item) edit(item);
      },
      editable,
    ],
    [
      "m",
      "Mark as read or unread",
      () => {
        const item = current();
        if (item) setRead([item.id], !item.data.archived);
      },
      editable,
    ],
    [
      "x",
      "Select bookmark",
      () => {
        const item = current();
        if (item) actions.select(item.id, !selectedIds.has(item.id));
      },
    ],
  ];

  const sidebar = (
    <div className="bkm-sidebar">
      <Button onClick={() => fromSidebar(newBookmark)}>
        <Plus size={18} aria-hidden="true" />
        New bookmark
      </Button>
      <nav aria-label="Bookmark views">
        {views.map(({ key, label, icon: Icon, count }) => {
          const next =
            key === "all" ? { view: key, tags: [], site: undefined } : { view: key, tags: chosen };
          return (
            <SideLink
              key={key}
              query={writeFilters(next)}
              current={!deleted && view === key}
              onSelect={() => filter(next)}
            >
              <Icon size={18} aria-hidden="true" />
              <span>{label}</span>
              {snapshot.status !== "loading" && <span className="bkm-count">{count}</span>}
            </SideLink>
          );
        })}
        <SideLink query={writeFilters(DELETED)} current={deleted} onSelect={showDeleted}>
          <Trash2 size={18} aria-hidden="true" />
          <span>Recently deleted</span>
        </SideLink>
      </nav>
      <div className="bkm-tag-heading">
        <h2>Tags</h2>
        {allTags.length > 0 && (
          <Button variant="ghost" size="sm" onClick={() => setDialog("tags")}>
            Manage
          </Button>
        )}
      </div>
      <nav aria-label="Bookmark tags">
        {tagChoices.length
          ? shownTags.map(([name, count]) => (
              <SideLink
                key={name}
                query={writeFilters({ view, tags: withTag(name) })}
                current={chosen.includes(name)}
                onSelect={() => toggleTag(name)}
              >
                <Tag size={18} aria-hidden="true" />
                <span dir="auto" className="bkm-tag-name">
                  {name}
                </span>
                <span className="bkm-count">{count}</span>
              </SideLink>
            ))
          : snapshot.status !== "loading" && (
              <p className="bkm-muted">
                {allTags.length ? "No tags in this view." : "No tags yet."}
              </p>
            )}
      </nav>
      {tagChoices.length > (everyTag ? TAGS : shownTags.length) && (
        <Button
          variant="ghost"
          size="sm"
          aria-expanded={everyTag}
          onClick={() => setEveryTag(!everyTag)}
        >
          {everyTag ? "Show fewer tags" : `Show all ${tagChoices.length} tags`}
        </Button>
      )}
    </div>
  );
  return (
    <AppFrame
      app="bookmarks"
      sidebar={sidebar}
      search={{
        placeholder: "Search bookmarks",
        action: "/bookmarks",
        scopeLabel: "in Bookmarks",
        query: search,
        suggest: true,
        onSubmit: (words) => filter({ search: words }, "replace"),
      }}
    >
      <AppShortcuts group="Bookmarks" shortcuts={deleted ? shortcuts.slice(0, 1) : shortcuts} />
      {deleted && (
        <DeletedBookmarks
          editable={connection === "online"}
          saving={saving}
          onRestored={() => void store?.reload()}
          onLeave={() => filter({ view: "all", tags: [] })}
        />
      )}
      {/* Kept while Recently deleted is open, with a link typed but not yet saved. */}
      <div className="bkm-page" hidden={deleted}>
        <header className="bkm-heading">
          <AppHeading>{views.find((entry) => entry.key === view)?.label}</AppHeading>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton
                label="Bookmark options"
                variant="ghost"
                data-slot="dropdown-menu-trigger"
              >
                <Ellipsis size={20} aria-hidden="true" />
              </IconButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="bkm-menu">
              <DropdownMenuLabel>Sort by</DropdownMenuLabel>
              <DropdownMenuRadioGroup
                value={sort}
                onValueChange={(value) => prefer({ sort: value as BookmarkSort })}
              >
                <DropdownMenuRadioItem value="newest">Newest first</DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="oldest">Oldest first</DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="title">Title A–Z</DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
              <DropdownMenuSeparator />
              <DropdownMenuLabel>Show as</DropdownMenuLabel>
              <DropdownMenuRadioGroup
                value={layout}
                onValueChange={(value) => prefer({ layout: value as BookmarkLayout })}
              >
                <DropdownMenuRadioItem value="list">List</DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="cards">Cards</DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
              <DropdownMenuSeparator />
              <DropdownMenuItem disabled={!matching.length} onSelect={() => setSelecting(true)}>
                <CheckSquare aria-hidden="true" />
                Select bookmarks
              </DropdownMenuItem>
              <DropdownMenuItem disabled={!allTags.length} onSelect={() => setDialog("tags")}>
                <Tags aria-hidden="true" />
                Manage tags
              </DropdownMenuItem>
              <DropdownMenuItem disabled={!editable} onSelect={() => setDialog("import")}>
                <ArrowDownToLine aria-hidden="true" />
                Import
              </DropdownMenuItem>
              {process.env.NEXT_PUBLIC_SUITE_TARGET !== "native" && (
                <DropdownMenuItem onSelect={() => setDialog("button")}>
                  <PanelTop aria-hidden="true" />
                  Save from your browser
                </DropdownMenuItem>
              )}
              <DropdownMenuItem
                disabled={!snapshot.items.length}
                onSelect={() => void exportFile()}
              >
                <ArrowUpFromLine aria-hidden="true" />
                Export
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={showDeleted}>
                <Trash2 aria-hidden="true" />
                Recently deleted
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={snapshot.saving > 0 || connection !== "online"}
                onSelect={() => void store?.load()}
              >
                <RefreshCw aria-hidden="true" />
                Refresh
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </header>
        <QuickAdd
          input={linkInput}
          recover={recoverLink}
          onEdit={edit}
          onShow={(item) =>
            filter({
              view: "all",
              tags: [],
              site: undefined,
              search: item.data.url.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, ""),
            })
          }
        />
        {recovered.map((draft) => (
          <div className="bkm-notice" key={draft.id}>
            <span>
              Unfinished changes to <bdi>{draft.opening.title || draft.opening.url}</bdi>. Kept
              until you close this tab or sign out.
            </span>
            <Button
              variant="outline"
              disabled={snapshot.status === "loading"}
              onClick={() => resume(draft)}
            >
              Continue editing
            </Button>
          </div>
        ))}
        {connection !== "online" && (
          <p className="bkm-notice" role="status">
            You're offline. You can browse and export the bookmarks shown here. Reconnect to save
            changes.
          </p>
        )}
        {unreadable > 0 && (
          <p className="bkm-notice">
            {snapshot.skipped.some(({ reason }) => reason === "forbidden") && `${NO_ACCESS} `}
            {rateLimited
              ? "Some bookmarks are missing. The pod is receiving too many requests. Try refreshing later."
              : `${unreadable} ${unreadable === 1 ? "item couldn't" : "items couldn't"} be read.`}
          </p>
        )}
        {snapshot.progress && (
          <div className="bkm-notice">
            <span>
              Saved {snapshot.progress.done.toLocaleString("en-GB")} of{" "}
              {plural(snapshot.progress.total)}. Keep this page open.
            </span>
            <progress
              className="bkm-progress"
              aria-label="Saving bookmarks"
              value={snapshot.progress.done}
              max={snapshot.progress.total}
            />
          </div>
        )}
        {snapshot.importRemaining > 0 && snapshot.saving === 0 && (
          <div className="bkm-notice" role="status">
            <span>
              {snapshot.importRemaining}{" "}
              {snapshot.importRemaining === 1 ? "bookmark still needs" : "bookmarks still need"}{" "}
              importing.
            </span>
            <Button
              variant="ghost"
              size="sm"
              disabled={!editable}
              onClick={() => void store?.retryImport()}
            >
              Retry remaining bookmarks
            </Button>
          </div>
        )}
        {snapshot.registration === "failed" && !registrationHintDismissed && (
          <div className="bkm-notice">
            <span>Your bookmarks are available here. Other apps may not find them yet.</span>
            <Button variant="ghost" size="sm" onClick={() => setRegistrationHintDismissed(true)}>
              Dismiss hint
            </Button>
          </div>
        )}
        <fieldset className="bkm-views" aria-label="Show">
          {views.map(({ key, label, count }) => (
            <button
              key={key}
              type="button"
              className="bkm-chip"
              aria-pressed={view === key}
              onClick={() => filter({ view: key })}
            >
              {key === "all" ? "All" : label}{" "}
              {snapshot.status !== "loading" && <span className="bkm-count">{count}</span>}
            </button>
          ))}
        </fieldset>
        {(search || site || chosen.length > 0) && (
          <fieldset className="bkm-active-tags" aria-label="Filters">
            {search && (
              <button
                type="button"
                className="bkm-chip"
                aria-label={`Clear search: ${search}`}
                onClick={() => filter({ search: "" }, "replace")}
              >
                “{search}”
                <X size={14} aria-hidden="true" />
              </button>
            )}
            {site && (
              <button
                type="button"
                className="bkm-chip"
                aria-label={`Stop showing only ${site}`}
                onClick={() => filter({ site: undefined })}
              >
                {site}
                <X size={14} aria-hidden="true" />
              </button>
            )}
            {chosen.map((tag) => (
              <button
                key={tag}
                type="button"
                className="bkm-chip"
                aria-label={`Stop filtering by ${tag}`}
                onClick={() => toggleTag(tag)}
              >
                #{tag}
                <X size={14} aria-hidden="true" />
              </button>
            ))}
            {chosen.length > 1 && (
              <Button variant="ghost" size="sm" onClick={() => filter({ tags: [] })}>
                Clear tags
              </Button>
            )}
          </fieldset>
        )}
        {selecting || selection.length > 0 ? (
          <section className="bkm-selection" aria-label="Selected bookmarks">
            <strong>{selection.length} selected</strong>
            <Button
              variant="ghost"
              size="sm"
              disabled={!matching.length}
              onClick={() =>
                setSelected(
                  selection.length === matching.length ? [] : matching.map((item) => item.id),
                )
              }
            >
              {selection.length > 0 && selection.length === matching.length
                ? "Select none"
                : "Select all"}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={!editable || !selection.length}
              onClick={() => setRead(selection, view !== "archived")}
            >
              {view === "archived" ? "Mark as unread" : "Mark as read"}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={!editable || !selection.length}
              onClick={() => setDialog("tag")}
            >
              Add tags
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={!editable || !selection.length}
              onClick={() => remove(selection)}
            >
              Delete
            </Button>
            <Button variant="outline" size="sm" onClick={stopSelecting}>
              Done
            </Button>
          </section>
        ) : (
          (search || site || chosen.length > 0) &&
          matching.length > 0 && <p className="bkm-muted">{plural(matching.length)}</p>
        )}
        <span className="sr-only bkm-filter-notice" role="status" aria-atomic="true">
          {filterNotice}
        </span>
        {snapshot.status === "loading" ? (
          matching.length ? (
            <p className="bkm-muted" role="status">
              Loading more bookmarks…
            </p>
          ) : (
            <LoadingSkeleton preset="list" label="Loading your bookmarks" />
          )
        ) : snapshot.status === "error" ? (
          <ErrorState
            error={accessDenied(snapshot.error) ? "forbidden" : "unreachable"}
            actions={{ retry: () => void store?.load() }}
          >
            {accessDenied(snapshot.error) ? (
              <Button variant="outline" onClick={() => void store?.load()}>
                Try again
              </Button>
            ) : (
              <p>Couldn't refresh your bookmarks. Check your connection and try again.</p>
            )}
          </ErrorState>
        ) : (
          !matching.length &&
          (filtered && snapshot.items.length ? (
            <EmptyState
              variant="filtered-empty"
              headingLevel={2}
              title="No bookmarks match"
              body={
                view === "unread" && !chosen.length && !search && !site
                  ? "You've read everything you saved."
                  : "Try another search, tag or view."
              }
              primaryAction={
                <Button
                  variant="outline"
                  onClick={() => filter({ view: "all", tags: [], search: "", site: undefined })}
                >
                  Clear filters
                </Button>
              }
            />
          ) : (
            <EmptyState
              headingLevel={2}
              title="No bookmarks yet"
              body="Paste a link above, or bring your bookmarks from another browser or app."
              icon={<Bookmark size={24} aria-hidden="true" />}
              primaryAction={
                <Button disabled={!editable} onClick={() => setDialog("import")}>
                  Import bookmarks
                </Button>
              }
            />
          ))
        )}
        <ul
          ref={list}
          className={`bkm-collection bkm-${layout}`}
          data-selecting={selecting || selection.length > 0 || undefined}
          aria-label="Bookmarks"
          onFocus={(event) => {
            cursor.current = rows().findIndex((row) => row.contains(event.target));
          }}
        >
          {matching.slice(0, limit).map((item) => (
            <BookmarkRow
              key={item.id}
              item={item}
              terms={terms}
              selected={selectedIds.has(item.id)}
              activeTags={chosen}
              siteActive={site !== undefined}
              editable={editable}
              actions={actions}
            />
          ))}
        </ul>
        {hasMore && (
          <Button
            ref={more}
            variant="outline"
            className="bkm-more"
            onClick={() => setLimit((value) => value + PAGE)}
          >
            Show {Math.min(PAGE, matching.length - limit)} more
          </Button>
        )}
        <p className="bkm-save-status" role="status">
          {snapshot.saving ? "Saving to your pod…" : ""}
        </p>
        <button
          type="button"
          className="bkm-fab suite-in-sidebar"
          aria-label="New bookmark"
          onClick={() => linkInput.current?.focus()}
        >
          <Plus size={24} aria-hidden="true" />
        </button>
      </div>
      {editor && (
        <Editor
          key={editor.key}
          draftId={editor.key}
          storageKey={storageKey}
          item={editor.item}
          initial={editor.initial}
          onKeep={(draft) => setRecovered((all) => [...all, draft])}
          onClose={() => setEditors((open) => open.filter(({ key }) => key !== editor.key))}
          onFailed={resume}
        />
      )}
      {dialog === "import" && (
        <ImportDialog
          file={handed}
          onClose={() => {
            setHanded(undefined);
            setDialog(undefined);
          }}
        />
      )}
      {dialog === "button" && <SaveButtonDialog onClose={() => setDialog(undefined)} />}
      {dialog === "tags" && (
        <TagManager
          onClose={() => setDialog(undefined)}
          onRetag={(from, to) => {
            if (!chosen.includes(from)) return () => {};
            const rest = chosen.filter((tag) => tag !== from && tag !== to);
            const moved = { view, tags: to ? [...rest, to] : rest };
            filter(moved, "replace");
            return () => {
              const now = latest.current;
              if (now.query === writeFilters(moved)) now.filter({ tags: chosen }, "replace");
            };
          }}
        />
      )}
      <Dialog open={dialog === "tag"} onOpenChange={(open) => !open && closeBulkTags()}>
        <DialogContent className="bkm-dialog" onEscapeKeyDown={escapeSuggestionsFirst}>
          <DialogHeader>
            <DialogTitle>Add tags</DialogTitle>
            <DialogDescription>These go on {plural(selection.length)}.</DialogDescription>
          </DialogHeader>
          <form
            className="bkm-form"
            onSubmit={(event) => {
              event.preventDefault();
              if (!editable || !bulkTags.length) return;
              void store?.tag(selection, bulkTags);
              closeBulkTags();
              stopSelecting();
            }}
          >
            <TagField
              label="Tags"
              value={bulkTags}
              suggestions={allTags.map(([name]) => name)}
              onChange={setBulkTags}
            />
            <DialogFooter data-form-actions="">
              <Button type="button" variant="outline" onClick={closeBulkTags}>
                Cancel
              </Button>
              <Button type="submit" disabled={!editable}>
                Add tags
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </AppFrame>
  );
}
