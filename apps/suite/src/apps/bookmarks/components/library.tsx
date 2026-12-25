// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
"use client";
import type { BookmarkData } from "@jeswr/solid-bookmark";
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
  Plus,
  RefreshCw,
  Tag,
  Tags,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useHandedFile } from "@/lib/handed-file";
import { saveNatively } from "@/lib/native/save-file";
import { AppFrame, AppHeading } from "@/shell/app-frame";
import { useConnectionState } from "@/shell/sync/connection-state";
import { searchTerms } from "../lib/highlight";
import {
  type BookmarkDraft,
  type BookmarkItem,
  type BookmarkSort,
  type BookmarkView,
  bookmarkTags,
  bookmarkTitle,
  rebaseDraft,
  visibleBookmarks,
} from "../lib/library";
import {
  type BookmarkLayout,
  type LibraryFilters,
  readFilters,
  readPreferences,
  writeFilters,
  writePreferences,
} from "../lib/view-state";
import { useBookmarkSnapshot, useBookmarks } from "../state/bookmarks-context";
import { UNDO_MS, undoHovered } from "../state/undo-window";
import { type AppShortcut, AppShortcuts } from "./app-shortcuts";
import { BookmarkRow, type RowActions } from "./bookmark-row";
import { Editor } from "./editor";
import { ImportDialog } from "./import-dialog";
import { QuickAdd } from "./quick-add";
import { fromSidebar, SideLink } from "./side-link";
import { escapeSuggestionsFirst, TagField } from "./tag-field";
import { TagManager } from "./tag-manager";
import { type AddressMode, useUrlQuery } from "./use-url-query";

const PAGE = 100;
const plural = (count: number) => `${count} ${count === 1 ? "bookmark" : "bookmarks"}`;
export function Library() {
  const store = useBookmarks();
  const snapshot = useBookmarkSnapshot();
  const connection = useConnectionState();
  const [query, setQuery] = useUrlQuery();
  // Searched words are not in the address, which the browser's history keeps after sign-out.
  const [search, setSearch] = useState("");
  const filters = useMemo(() => ({ ...readFilters(query), search }), [query, search]);
  const { view, tags: chosen } = filters;
  const [preferences, setPreferences] = useState(() => readPreferences(() => localStorage));
  const { sort, layout } = preferences;
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  /** The first is open. A failed edit waits its turn behind it, so neither text is dropped. */
  const [editors, setEditors] = useState<
    { key: string; item: BookmarkItem; initial?: BookmarkDraft }[]
  >([]);
  const editor = editors[0];
  const [dialog, setDialog] = useState<"import" | "tag" | "tags">();
  const [handed, setHanded] = useState<File>();
  const [bulkTags, setBulkTags] = useState<string[]>([]);
  const [registrationHintDismissed, setRegistrationHintDismissed] = useState(false);
  const [filterNotice, setFilterNotice] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const announcementTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(announcementTimer.current), []);
  const linkInput = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  /** Where j and k carry on from once the row that had focus has left the list. */
  const cursor = useRef(-1);

  const matching = visibleBookmarks(snapshot.items, { ...filters, sort });
  const terms = searchTerms(search);
  const selection = selected.filter((id) => matching.some((item) => item.id === id));
  const allTags = bookmarkTags(snapshot.items);
  // Only tags that would still find something, counted within the current choice.
  const tagChoices = bookmarkTags(
    visibleBookmarks(snapshot.items, { ...filters, sort, search: "" }),
  );
  const filtered = view !== "all" || chosen.length > 0 || search !== "";
  const editable = snapshot.status === "ready" && connection === "online";
  useHandedFile("bookmarks", editable, (file) => {
    setHanded(file);
    setDialog("import");
  });
  const unreadable = snapshot.skipped.filter(
    ({ reason }) => reason !== "not-found" && reason !== "not-rdf",
  ).length;
  const rateLimited = snapshot.skipped.some(({ reason }) => reason === "rate-limited");
  const unread = snapshot.items.filter((item) => !item.data.archived).length;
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

  const filter = (
    patch: Partial<LibraryFilters & { search: string }>,
    mode: AddressMode = "push",
  ) => {
    const next = { ...filters, ...patch };
    const count = visibleBookmarks(snapshot.items, { ...next, sort }).length;
    if (count !== matching.length) {
      clearTimeout(announcementTimer.current);
      announcementTimer.current = setTimeout(() => setFilterNotice(plural(count)), 300);
    }
    setSearch(next.search);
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
  const closeBulkTags = () => {
    setDialog(undefined);
    setBulkTags([]);
  };
  const remove = (ids: string[]) => {
    if (!store) return;
    const [only] = snapshot.items.filter((item) => item.id === ids[0]);
    const toastId = crypto.randomUUID();
    const undo = store.remove(ids, () => toast.dismiss(toastId), undoHovered);
    stopSelecting();
    const what = ids.length === 1 && only ? `'${bookmarkTitle(only.data)}'` : plural(ids.length);
    toast(`Deleted ${what}`, {
      id: toastId,
      duration: UNDO_MS,
      action: { label: "Undo", onClick: undo },
    });
  };
  const setRead = (ids: string[], read: boolean) => {
    const changed = ids.filter(
      (id) => (snapshot.items.find((item) => item.id === id)?.data.archived ?? false) !== read,
    );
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
  /** The latest copy of an item, which may have been saved or changed since it was offered. */
  const edit = (item: BookmarkItem) => {
    const now = store?.getSnapshot().items.find(({ id }) => id === item.id);
    if (now) setEditors((open) => [...open, { key: crypto.randomUUID(), item: now }]);
  };
  /** After a failed save: the typed words again, over the version the pod has now. */
  const reopen = (item: BookmarkItem, draft: BookmarkDraft, opening: BookmarkData) => {
    const now = store?.getSnapshot().items.find(({ id }) => id === item.id) ?? item;
    const initial = rebaseDraft(draft, opening, now.data);
    setEditors((open) => [...open, { key: crypto.randomUUID(), item: now, initial }]);
  };
  const actions: RowActions = {
    edit,
    setRead,
    remove,
    toggleTag,
    select: (id, on) => {
      setSelecting(true);
      setSelected(on ? [...selection, id] : selection.filter((item) => item !== id));
    },
  };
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
    ["a", "New bookmark", () => linkInput.current?.focus()],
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
        if (item) actions.select(item.id, !selection.includes(item.id));
      },
    ],
  ];

  const sidebar = (
    <div className="bkm-sidebar">
      <Button onClick={() => fromSidebar(() => linkInput.current?.focus())}>
        <Plus size={18} aria-hidden="true" />
        New bookmark
      </Button>
      <nav aria-label="Bookmark views">
        {views.map(({ key, label, icon: Icon, count }) => {
          const next = { view: key, tags: key === "all" ? [] : chosen };
          return (
            <SideLink
              key={key}
              query={writeFilters(next)}
              current={view === key}
              onSelect={() => filter(next)}
            >
              <Icon size={18} aria-hidden="true" />
              <span>{label}</span>
              {snapshot.status !== "loading" && <span className="bkm-count">{count}</span>}
            </SideLink>
          );
        })}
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
          ? tagChoices.map(([name, count]) => (
              <SideLink
                key={name}
                query={writeFilters({ view, tags: withTag(name) })}
                current={chosen.includes(name)}
                onSelect={() => toggleTag(name)}
              >
                <Tag size={18} aria-hidden="true" />
                <span className="bkm-tag-name">{name}</span>
                <span className="bkm-count">{count}</span>
              </SideLink>
            ))
          : snapshot.status !== "loading" && (
              <p className="bkm-muted">
                {allTags.length ? "No tags in this view." : "No tags yet."}
              </p>
            )}
      </nav>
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
      <AppShortcuts group="Bookmarks" shortcuts={shortcuts} />
      <div className="bkm-page">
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
              <DropdownMenuItem
                disabled={!snapshot.items.length}
                onSelect={() => void exportFile()}
              >
                <ArrowUpFromLine aria-hidden="true" />
                Export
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
          onEdit={edit}
          onShow={(item) =>
            filter({
              view: "all",
              tags: [],
              search: item.data.url.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, ""),
            })
          }
        />
        {connection !== "online" && (
          <p className="bkm-notice" role="status">
            You're offline. You can browse and export the bookmarks shown here. Reconnect to save
            changes.
          </p>
        )}
        {unreadable > 0 && (
          <p className="bkm-notice">
            {rateLimited
              ? "Some bookmarks are missing. The pod is receiving too many requests. Try refreshing later."
              : `${unreadable} ${unreadable === 1 ? "item couldn't" : "items couldn't"} be read.`}
          </p>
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
        {(search || chosen.length > 0) && (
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
          (search || chosen.length > 0) &&
          matching.length > 0 && <p className="bkm-muted">{plural(matching.length)}</p>
        )}
        <span className="sr-only bkm-filter-notice" role="status" aria-atomic="true">
          {filterNotice}
        </span>
        {snapshot.status === "loading" ? (
          <LoadingSkeleton preset="list" label="Loading your bookmarks" />
        ) : snapshot.status === "error" ? (
          <ErrorState error="unreachable" actions={{ retry: () => void store?.load() }}>
            <p>Couldn't refresh your bookmarks. Check your connection and try again.</p>
          </ErrorState>
        ) : (
          !matching.length &&
          (filtered && snapshot.items.length ? (
            <EmptyState
              variant="filtered-empty"
              headingLevel={2}
              title="No bookmarks match"
              body={
                view === "unread" && !chosen.length && !search
                  ? "You've read everything you saved."
                  : "Try another search, tag or view."
              }
              primaryAction={
                <Button
                  variant="outline"
                  onClick={() => filter({ view: "all", tags: [], search: "" })}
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
              selected={selection.includes(item.id)}
              activeTags={chosen}
              editable={editable}
              actions={actions}
            />
          ))}
        </ul>
        {matching.length > limit && (
          <Button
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
          item={editor.item}
          initial={editor.initial}
          onClose={() => setEditors((open) => open.slice(1))}
          onFailed={(draft, opening) => reopen(editor.item, draft, opening)}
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
            <DialogFooter>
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
