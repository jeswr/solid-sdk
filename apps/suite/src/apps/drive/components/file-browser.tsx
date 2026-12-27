// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex
"use client";

/**
 * The Drive listing (04-drive §2.2–2.4, §4): toolbar with filter chips, sort
 * and view toggle; list (grid-pattern table) or grid of cards; selection,
 * keyboard shortcuts, context and overflow menus, drag to move, drop to
 * upload. Folder, Recent, Starred and Search all render through it.
 *
 * Stand-in for DS-06 `DataTable` / DS-07 `FileGrid` until those support
 * controlled sorting, row menus and drag and drop (tracked as a bead).
 */

import {
  Avatar,
  AvatarFallback,
  Button,
  ContextMenu,
  ContextMenuTrigger,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  IconButton,
  Skeleton,
  toast,
} from "@jeswr/suite-ui";
import {
  ArrowDown,
  ArrowDownUp,
  ArrowUp,
  CheckSquare,
  ClipboardPaste,
  FolderPlus,
  FolderUp,
  Info,
  LayoutGrid,
  List,
  MoreHorizontal,
  RefreshCw,
  Star,
  Upload,
  X,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  type DragEvent,
  type KeyboardEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { encodeRef } from "@/lib/refs";
import { AppHeading } from "@/shell/app-frame";
import { AskForAccess } from "@/shell/share/ask-for-access";
import {
  type DocumentApp,
  DriveError,
  type DriveItem,
  nameOf,
  parentOf,
} from "../lib/client/client";
import { isOwnStorage } from "../lib/client/ownership";
import { isWorkbookLike } from "../lib/client/workbook";
import { appHref, appName, documentNoun } from "../lib/documents/documents";
import { isShortcut } from "../lib/files/paths";
import type { Excerpt } from "../lib/find/match";
import {
  createSelection,
  type SelectionState,
  selectionReducer,
  TYPE_FILTERS,
  type TypeFilter,
} from "../lib/list";
import { extensionChange, validateName } from "../lib/operations/operations";
import { type InboxShareFields, sharedRowTime } from "../lib/sharing/inbox-rows";
import { gridRowStep } from "../lib/view/grid-nav";
import {
  formatModified,
  formatSize,
  initials,
  MODIFIED_FILTERS,
  type ModifiedFilter,
  type ModifiedRange,
  modifiedRangeLabel,
  orderedRange,
  parseDay,
  TYPE_FILTER_LABELS,
  viewItems,
} from "../lib/view/view";
import { copiedDriveItems, pastableDriveItems } from "../state/clipboard";
import { isUnplaced } from "../state/documents";
import {
  captureDragItems,
  clearDragItems,
  DRIVE_ITEMS_TYPE,
  takeDragItems,
} from "../state/drag-items";
import { useDrive } from "../state/drive-context";
import { readDrop } from "../state/dropped-files";
import { useStaying } from "../state/leaving";
import { useDriveListingFocus } from "../state/listing-focus";
import { PHONE, TOUCH, useMedia } from "../state/media";
import { OwnerLabel } from "../state/ownership";
import { useDriveRules } from "../state/rules";
import { isUnreachable } from "../state/saved-listings";
import { useSharerNames } from "../state/sharers";
import { useSharedLabel } from "../state/sharing-summary";
import { errorMessage, focusDriveListing, useDriveActions, useDriveUi } from "../state/ui";
import { useUploadRows } from "../state/upload-rows";
import { useMarquee } from "../state/use-marquee";
import { ItemIcon } from "./item-icon";
import {
  ContextEntries,
  DropdownEntries,
  type MenuEntry,
  type MenuItemEntry,
  useItemMenu,
  useSheetTrigger,
} from "./item-menu";
import { ProtectionBanner } from "./protection-banner";
import { RenameField } from "./rename-field";
import { isTyping } from "./shortcut-targets";
import { Thumbnail } from "./thumbnail";

/** The line that a search found inside a file, with the words that matched. */
function MatchLine({ match }: { match: Excerpt }) {
  const parts: ReactNode[] = [];
  let at = 0;
  for (const [start, end] of match.marks) {
    parts.push(
      match.text.slice(at, start),
      <mark key={start}>{match.text.slice(start, end)}</mark>,
    );
    at = end;
  }
  return (
    <span className="drv-match">
      {parts}
      {match.text.slice(at)}
    </span>
  );
}

/** DRV-12: a share notification the user has not opened since it arrived. */
function UnreadMark({ item }: { item: BrowserItem }) {
  return item.unread ? (
    <span className="drv-unread" title="Shared with you since you last opened it">
      New
    </span>
  ) : null;
}

/** How long a new title stands in for a listing that is still being read again. */
const TITLE_WAIT_MS = 6000;

export type BrowserItem = DriveItem &
  InboxShareFields & {
    readonly folder?: string;
    readonly openedAt?: Date;
    /** The line inside the file that a search found. */
    readonly match?: Excerpt;
  };
export type BrowserColumn =
  | "owner"
  | "modified"
  | "size"
  | "location"
  | "shared-by"
  | "shared-on"
  | "role"
  | "opened"
  | "host"
  | "app"
  | "shared";

/** A run of rows under one header, e.g. Recent's "Today". */
export interface BrowserSection {
  readonly label: string;
  readonly items: readonly BrowserItem[];
}

export interface EmptyCopy {
  readonly title: string;
  readonly body?: string;
  readonly icon: ReactNode;
  readonly actions?: ReactNode;
}

export interface FileBrowserProps {
  readonly title: string;
  /** `undefined` while loading. */
  readonly items: readonly BrowserItem[] | undefined;
  readonly error?: unknown;
  readonly onRetry?: () => void;
  readonly refreshing?: boolean;
  /** The folder being shown: enables upload, drop, New folder and "go to parent". */
  readonly folder?: string;
  readonly columns: readonly BrowserColumn[];
  readonly empty: EmptyCopy;
  /** Keep the given order (Recent): no sort menu, no folders-first. */
  readonly fixedOrder?: boolean;
  readonly showModifiedFilter?: boolean;
  /**
   * Split the filtered rows into headed sections. Rows are shown, and reached with the
   * arrow keys, in section order.
   */
  readonly groupBy?: (items: readonly BrowserItem[]) => readonly BrowserSection[];
  readonly banner?: ReactNode;
  /** Shown above the listing's toolbar while nothing is filtered or selected. */
  readonly lead?: ReactNode;
  /** Documents from several apps: chips choose the app instead of the file type. */
  readonly showAppFilter?: boolean;
  readonly footer?: ReactNode;
}

const PLACEHOLDERS = Array.from({ length: 10 }, (_, n) => `placeholder-${n}`);

function locationLabel(item: BrowserItem, driveRoot: string | undefined): string {
  if (item.app) return appName(item.app);
  return item.folder ? folderLabel(item.folder, driveRoot) : "—";
}

function folderLabel(folder: string, driveRoot: string | undefined): string {
  return folder === driveRoot ? "My Drive" : nameOf(folder);
}

const DOCUMENT_APPS: readonly DocumentApp[] = ["docs", "sheets", "slides", "notes"];

function useFilters() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const types = useMemo(
    () =>
      (params.get("type") ?? "")
        .split(",")
        .filter((value): value is TypeFilter =>
          (TYPE_FILTERS as readonly string[]).includes(value),
        ),
    [params],
  );
  const modifiedParam = params.get("modified");
  const modified = MODIFIED_FILTERS.some((filter) => filter.id === modifiedParam)
    ? (modifiedParam as ModifiedFilter)
    : undefined;
  // The Custom chip's bounds are URL state too (`?modified=custom&from=…&to=…`).
  // A reversed range reads earlier day first, so the chip, the fields and the filter agree.
  const { from, to } =
    modified === "custom"
      ? orderedRange({ from: params.get("from") ?? undefined, to: params.get("to") ?? undefined })
      : {};
  const range = useMemo<ModifiedRange>(() => ({ from, to }), [from, to]);
  const appParam = params.get("app");
  const app = DOCUMENT_APPS.find((slug) => slug === appParam);
  const set = useCallback(
    (next: {
      app?: DocumentApp | undefined;
      types?: readonly TypeFilter[];
      modified?: ModifiedFilter | undefined;
      range?: ModifiedRange;
    }) => {
      const search = new URLSearchParams(params.toString());
      const nextTypes = next.types ?? types;
      const nextModified = "modified" in next ? next.modified : modified;
      const nextRange = nextModified === "custom" ? (next.range ?? range) : {};
      if (nextTypes.length > 0) search.set("type", nextTypes.join(","));
      else search.delete("type");
      if (nextModified) search.set("modified", nextModified);
      else search.delete("modified");
      for (const bound of ["from", "to"] as const) {
        const day = parseDay(nextRange[bound]);
        if (day) search.set(bound, day);
        else search.delete(bound);
      }
      if ("app" in next) {
        if (next.app) search.set("app", next.app);
        else search.delete("app");
      }
      const query = search.toString();
      const href = query ? `${pathname}?${query}` : pathname;
      // On a parameterised route a router navigation can reload the entire folder.
      // Filters only change the current listing. Let Next's history integration and Back
      // update useSearchParams without fetching a new page.
      if (pathname.startsWith("/drive/f/")) {
        if (href !== window.location.pathname + window.location.search)
          window.history.pushState(null, "", href + window.location.hash);
      } else router.replace(href, { scroll: false });
    },
    [params, pathname, router, types, modified, range],
  );
  return { app, types, modified, range, set };
}

function hasFiles(event: DragEvent): boolean {
  return [...event.dataTransfer.types].includes("Files");
}

function reconcileSelection(
  current: SelectionState,
  ids: readonly string[],
  previous: readonly string[],
): SelectionState {
  const selected = current.selected.filter((id) => ids.includes(id));
  const focus =
    current.focus && ids.includes(current.focus)
      ? current.focus
      : (ids[Math.min(Math.max(0, previous.indexOf(current.focus ?? "")), ids.length - 1)] ?? null);
  const anchor = current.anchor && ids.includes(current.anchor) ? current.anchor : null;
  return selected.length === current.selected.length &&
    focus === current.focus &&
    anchor === current.anchor
    ? current
    : { selected, focus, anchor };
}

/** Reconcile metadata without discarding fields hydrated outside preference listings. */
function reconcileItem(item: DriveItem, row: DriveItem): DriveItem {
  const merged = row.etag !== undefined && row.etag !== item.etag ? row : { ...item, ...row };
  return item.name === merged.name &&
    item.kind === merged.kind &&
    item.contentType === merged.contentType &&
    item.size === merged.size &&
    item.etag === merged.etag &&
    item.protectionRequired === merged.protectionRequired &&
    item.modified?.getTime() === merged.modified?.getTime()
    ? item
    : merged;
}

/** How many rows a listing starts with, and adds each time its end comes near. */
const ROWS_AT_A_TIME = 200;

/** Asks for more rows once the end of those on the page is about to be seen. */
function NextRows({ count, onNear }: { count: number; onNear: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const near = useRef(onNear);
  near.current = onNear;
  // biome-ignore lint/correctness/useExhaustiveDependencies: the end may still be near after each addition
  useEffect(() => {
    if (!box.current) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) near.current();
    });
    observer.observe(box.current);
    return () => observer.disconnect();
  }, [count]);
  return <div ref={box} className="drv-next-rows" aria-hidden="true" />;
}

export function FileBrowser(props: FileBrowserProps) {
  const { title, error, onRetry, folder, columns, empty, fixedOrder, refreshing } = props;
  const { prefs, updatePrefs, uploads, driveRoot, session, client } = useDrive();
  const items = useStaying(client, props.items);
  const ui = useDriveUi();
  const actions = useDriveActions();
  const router = useRouter();
  const filters = useFilters();
  const [storedSelection, setSelection] = useState<SelectionState>(createSelection);
  const previousIds = useRef<readonly string[]>([]);
  const [menuFor, setMenuFor] = useState<string>();
  const [dropTarget, setDropTarget] = useState<string>();
  const [dropping, setDropping] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const container = useRef<HTMLDivElement>(null);
  const view = prefs.view;
  const shared = columns.includes("opened");
  const phone = useMedia(PHONE);
  const touch = useMedia(TOUCH);

  const rules = useDriveRules();
  const { groupBy } = props;
  const appFilter = props.showAppFilter ? filters.app : undefined;
  /** Names being saved, by the address the item still has. */
  const [saving, setSaving] = useState<ReadonlyMap<string, string>>(new Map());
  const arriving = useUploadRows(uploads.tasks, folder, items);
  const sections = useMemo<readonly BrowserSection[]>(() => {
    // Until the old address is gone, a renamed item can be listed under both: it is shown once.
    const twice = new Set(
      // A document keeps its address, and any number of them can have the same title.
      folder ? items?.flatMap((item) => (item.app ? [] : (saving.get(item.url) ?? []))) : undefined,
    );
    const listed = items?.filter(
      (item) =>
        !arriving.has(item.url) &&
        (!appFilter || item.app === appFilter) &&
        (saving.has(item.url) || !twice.has(item.name)),
    );
    const rows = listed
      ? viewItems<BrowserItem>([...listed, ...arriving.values()], {
          types: filters.types,
          modified: filters.modified,
          modifiedRange: filters.range,
          sort: fixedOrder ? { key: "modified", dir: "desc" } : prefs.sort,
          foldersFirst: !fixedOrder,
        }).sort((a, b) => (shared ? sharedRowTime(b) - sharedRowTime(a) : 0))
      : [];
    return groupBy ? groupBy(rows) : [{ label: "", items: rows }];
  }, [
    items,
    folder,
    arriving,
    saving,
    appFilter,
    filters.types,
    filters.modified,
    filters.range,
    prefs.sort,
    fixedOrder,
    shared,
    groupBy,
  ]);
  const rows = useMemo(() => sections.flatMap((section) => section.items), [sections]);
  // Section order is the row order for selection ranges and arrow keys. A file that is still being
  // uploaded can't be opened, selected or acted on, so it is shown but isn't one of these.
  // A document renamed a moment ago goes by the name that its row shows.
  const named = useCallback(
    (item: BrowserItem) => {
      const name = item.app || isShortcut(item.url) ? saving.get(item.url) : undefined;
      return name === undefined ? item : { ...item, name };
    },
    [saving],
  );
  const visible = useMemo(
    () => rows.filter((item) => !arriving.has(item.url)).map(named),
    [rows, arriving, named],
  );
  const ids = useMemo(() => visible.map((item) => item.url), [visible]);
  const selection = useMemo(
    () => reconcileSelection(storedSelection, ids, previousIds.current),
    [storedSelection, ids],
  );
  const selected = useMemo(
    () => visible.filter((item) => selection.selected.includes(item.url)),
    [visible, selection.selected],
  );

  // Clear the selection when the folder changes (04-drive §4.4).
  // biome-ignore lint/correctness/useExhaustiveDependencies: folder change is the event
  useEffect(() => setSelection(createSelection()), [folder]);
  useLayoutEffect(() => {
    setSelection(selection);
    previousIds.current = ids;
  }, [ids, selection]);
  const listingFocus = useDriveListingFocus(ids, container, title);
  const [renaming, setRenaming] = useState<{ url: string; value?: string; error?: string }>();
  /** Items this listing made or renamed: selected once they are all in it. */
  const [awaited, setAwaited] = useState<readonly string[]>();
  // biome-ignore lint/correctness/useExhaustiveDependencies: folder change is the event
  useEffect(() => {
    setRenaming(undefined);
    setAwaited(undefined);
  }, [folder]);

  const { setDetailsItems, setCurrentFolder, uploadRequest, registerRename } = ui;
  useEffect(
    () =>
      registerRename((item) => {
        // A phone's keyboard covers most of a listing: it keeps the dialog.
        if (phone || touch || !ids.includes(item.url)) return false;
        if (!saving.has(item.url)) setRenaming({ url: item.url });
        return true;
      }),
    [registerRename, phone, touch, ids, saving],
  );
  // Details lives above route bodies. Release this listing's targets when its
  // route unmounts, including navigation to views without another FileBrowser.
  useLayoutEffect(() => () => setDetailsItems([]), [setDetailsItems]);
  const selectionRequest = useRef(0);
  const detailsSelection = useRef({ folder, request: selectionRequest.current });
  useEffect(() => {
    const previous = detailsSelection.current;
    detailsSelection.current = { folder, request: selectionRequest.current };
    // Only a user selection or navigation takes ownership from explicit Details.
    // Listing reconciliation below updates the existing targets independently.
    if (folder !== previous.folder || selectionRequest.current !== previous.request)
      setDetailsItems(selected);
  }, [folder, selected, setDetailsItems]);
  // Items on their way out count here until they are gone: Details follows a moved one.
  const { items: listedItems } = props;
  const previousItems = useRef<readonly BrowserItem[]>([]);
  useEffect(() => {
    if (!listedItems || refreshing) return;
    const before = new Set(previousItems.current.map((item) => item.url));
    previousItems.current = listedItems;
    const byUrl = new Map(listedItems.map((item) => [item.url, item]));
    setDetailsItems((current) => {
      const next = current.flatMap((item) => {
        const row = byUrl.get(item.url);
        // Prune vanished listing targets; explicit targets outside this listing
        // (including a completed Move) retain their own live metadata stream.
        return row ? [reconcileItem(item, row)] : before.has(item.url) ? [] : [item];
      });
      return next.length === current.length && next.every((item, index) => item === current[index])
        ? current
        : next;
    });
  }, [listedItems, refreshing, setDetailsItems]);
  const folderToFill = folder && rules.canAddTo(folder) ? folder : undefined;
  const { preview, setPreview } = ui;
  useEffect(() => {
    if (!items || refreshing || !preview) return;
    // Keep hydrated fields when preference rows omit them, and preserve the
    // preview item itself when only a row's timestamp or object identity changed.
    const byUrl = new Map(items.map((item) => [item.url, item]));
    const next = preview.items.map((item) => {
      const row = byUrl.get(item.url);
      if (!row) return item;
      return reconcileItem(item, row);
    });
    if (next.some((item, index) => item !== preview.items[index]))
      setPreview({ ...preview, items: next });
  }, [items, refreshing, preview, setPreview]);
  useEffect(() => {
    setCurrentFolder(folderToFill);
    return () => setCurrentFolder(undefined);
  }, [folderToFill, setCurrentFolder]);
  const lastUpload = useRef(uploadRequest?.id ?? 0);
  useEffect(() => {
    if (!uploadRequest || uploadRequest.id === lastUpload.current || !folderToFill) return;
    lastUpload.current = uploadRequest.id;
    const input = uploadRequest.folder ? folderInput : fileInput;
    // A browser opens its file chooser only during a person's click or key press. A request that
    // arrives later (the launcher's Upload file once the folder has loaded, a reload) gets a
    // button to press instead of a click the browser would silently ignore.
    if (navigator.userActivation?.isActive === false)
      toast("Choose what to upload", {
        action: { label: "Choose", onClick: () => input.current?.click() },
      });
    else input.current?.click();
  }, [uploadRequest, folderToFill]);

  const dispatch = useCallback(
    (action: Parameters<typeof selectionReducer>[1]) => {
      selectionRequest.current += 1;
      setAwaited(undefined);
      setSelection((current) =>
        selectionReducer(reconcileSelection(current, ids, previousIds.current), action, ids),
      );
    },
    [ids],
  );

  /** Replace the selection with what a drawn box touches. */
  const select = useCallback((next: readonly string[]) => {
    selectionRequest.current += 1;
    setSelection((current) => ({
      selected: next,
      anchor: next[0] ?? null,
      focus: next.at(-1) ?? current.focus,
    }));
  }, []);
  const marquee = useMarquee({
    area: container,
    selected: selection.selected,
    onSelect: select,
    onClear: () => {
      if (selection.selected.length > 0) dispatch({ type: "clear" });
    },
  });

  const focusRow = useCallback((url: string) => {
    const row = container.current?.querySelector<HTMLElement>(`[data-url="${CSS.escape(url)}"]`);
    if (row) row.focus();
    else {
      // Far down a long listing: the row is added now that the keyboard is on it.
      requestAnimationFrame(() =>
        container.current?.querySelector<HTMLElement>(`[data-url="${CSS.escape(url)}"]`)?.focus(),
      );
    }
  }, []);

  useEffect(() => {
    const [first] = awaited ?? [];
    if (!awaited || !first || !awaited.every((url) => ids.includes(url))) return;
    setAwaited(undefined);
    select(awaited);
    // Typing or a control elsewhere keeps the keyboard.
    const active = document.activeElement;
    if (!active || active === document.body || container.current === active) focusRow(first);
    else if (container.current?.contains(active) && !isTyping(active)) focusRow(first);
  }, [awaited, ids, select, focusRow]);

  // Which listing is on screen. A name can be refused after the person has gone elsewhere.
  const place = JSON.stringify([title, folder]);
  const shown = useRef<string>(undefined);
  useLayoutEffect(() => {
    shown.current = place;
    return () => {
      shown.current = undefined;
    };
  }, [place]);

  // Thousands of rows, each with its menus, make every key press slow, so a long listing starts
  // with some and adds more as it is scrolled. The keyboard's row is always among them.
  const [reached, setReached] = useState({ place, count: ROWS_AT_A_TIME });
  const drawn =
    typeof IntersectionObserver === "undefined"
      ? rows.length
      : Math.max(
          reached.place === place ? reached.count : ROWS_AT_A_TIME,
          rows.findIndex((item) => item.url === selection.focus) + 1,
        );
  const drawnSections =
    drawn >= rows.length
      ? sections
      : sections.flatMap((section, n) => {
          const before = sections
            .slice(0, n)
            .reduce((sum, { items: earlier }) => sum + earlier.length, 0);
          const left = section.items.slice(0, Math.max(0, drawn - before));
          return left.length > 0 ? [{ ...section, items: left }] : [];
        });

  const latestItems = useRef(items);
  latestItems.current = items;
  /** Wait, a few seconds at most, until this listing shows an item under a name. */
  const listedAs = async (url: string, name: string) => {
    for (let waited = 0; waited < TITLE_WAIT_MS; waited += 100) {
      if (latestItems.current?.find((each) => each.url === url)?.name === name) return;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  };

  /** Take on a new name, or say what is wrong with it. */
  const submitName = (
    item: BrowserItem,
    typed: string,
    leaving: boolean,
    opened: string,
  ): string | undefined => {
    const name = typed.trim();
    // A document's title isn't a file's name, also before it is known which document this is.
    const titled = Boolean(item.app) || isUnplaced(item, session.storageUrl);
    const problem =
      (titled ? (name ? undefined : "Enter a name") : validateName(typed)) ??
      (folder && !titled && items?.some((other) => other.url !== item.url && other.name === name)
        ? `There is already an item named ${name} here`
        : undefined);
    if (problem && !leaving) return problem;
    setRenaming(undefined);
    if (problem || name === opened || name === item.name) {
      if (problem && name && name !== opened) toast.error(problem);
      return undefined;
    }
    if (item.kind === "file" && !titled && extensionChange(item.name, name)?.from) {
      ui.openDialog({ kind: "rename", item, name });
      return undefined;
    }
    setSaving((current) => new Map(current).set(item.url, name));
    void actions
      .rename(item, name, (error) => {
        if (shown.current === place) setRenaming({ url: item.url, value: name, error });
        else toast.error(error);
      })
      .then((url) => {
        if (url && folder) setAwaited([url]);
        return Boolean(url);
      })
      // The listing still says the old title until it has been read again.
      .then((done) =>
        done && (item.app || isShortcut(item.url)) ? listedAs(item.url, name) : undefined,
      )
      .finally(() =>
        setSaving((current) => new Map([...current].filter(([url]) => url !== item.url))),
      );
    return undefined;
  };
  const nameField = (item: BrowserItem) =>
    renaming?.url === item.url ? (
      <RenameField
        key={renaming.error}
        item={item}
        {...(renaming.value === undefined ? {} : { value: renaming.value })}
        {...(renaming.error === undefined ? {} : { error: renaming.error })}
        onSubmit={(name, leaving, opened) => submitName(item, name, leaving, opened)}
        onCancel={() => setRenaming(undefined)}
      />
    ) : undefined;

  // Switching view with `v` replaces every row element, so focus moves to the same item
  // in the new view (or the listing) instead of falling back to the document body.
  const refocusAfterView = useRef<string | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs once the new view's rows render
  useEffect(() => {
    const url = refocusAfterView.current;
    if (url === null) return;
    refocusAfterView.current = null;
    const find = () =>
      url
        ? container.current?.querySelector<HTMLElement>(`[data-url="${CSS.escape(url)}"]`)
        : undefined;
    const row = find();
    // A virtualised grid may only render the item after it has measured itself.
    if (row) row.focus();
    else requestAnimationFrame(() => (find() ?? container.current)?.focus());
  }, [view]);

  /** Folders are compact tiles above the files; a workbook is a document, so it has a card. */
  const isTile = (item: BrowserItem) =>
    !fixedOrder && !groupBy && item.kind === "folder" && !isWorkbookLike(item);
  const tiles = visible.filter(isTile).length;
  const firstFile = rows.some(isTile) ? rows.find((item) => !isTile(item)) : undefined;
  /** Read with the client this listing was read with, which is scoped to another's folder. */
  const scoped = (item: BrowserItem) => folder !== undefined && item.url.startsWith(folder);
  const writableFolder = folderToFill;

  const targetsFor = useCallback(
    (item: BrowserItem) => (selection.selected.includes(item.url) ? selected : [named(item)]),
    [selection.selected, selected, named],
  );

  // Menu content is portalled but React events still bubble through the row:
  // only clicks inside the row's own DOM select or open it.
  const fromRow = (event: React.MouseEvent) => event.currentTarget.contains(event.target as Node);

  const onItemClick = (event: React.MouseEvent, item: BrowserItem) => {
    if (!fromRow(event)) return;
    if (event.shiftKey)
      dispatch({ type: "range", id: item.url, additive: event.metaKey || event.ctrlKey });
    else if (event.metaKey || event.ctrlKey) dispatch({ type: "toggle", id: item.url });
    else if (
      phone ||
      (event.nativeEvent as globalThis.MouseEvent & { pointerType?: string }).pointerType ===
        "touch"
    ) {
      // A finger opens an item, and while some are selected it adds or removes one.
      if (selection.selected.length === 0) actions.open(item, visible, ui.setPreview);
      else dispatch({ type: "toggle", id: item.url });
    } else dispatch({ type: "click", id: item.url });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    // The roving item (or the listing itself, once its last item is gone) owns listing
    // shortcuts; descendants such as menus and inputs keep their native keys.
    if (event.defaultPrevented || (target !== event.currentTarget && !target.matches("[data-url]")))
      return;
    const focusUrl = target.dataset.url;
    const focused = visible.find((item) => item.url === focusUrl);
    const index = focused ? visible.indexOf(focused) : -1;
    const mod = event.metaKey || event.ctrlKey;
    const step = (delta: number) => {
      const next = visible[Math.min(visible.length - 1, Math.max(0, index + delta))];
      if (!next) return;
      event.preventDefault();
      dispatch({ type: "keyboard", id: next.url, extend: event.shiftKey });
      if (!event.shiftKey) dispatch({ type: "click", id: next.url });
      focusRow(next.url);
    };
    // Use the rendered track count: breakpoints change the grid template.
    const columnsOf = (grid: HTMLElement | null | undefined) =>
      Math.max(
        1,
        (grid ? getComputedStyle(grid).gridTemplateColumns.split(" ").filter(Boolean).length : 0) ||
          Math.round((container.current?.clientWidth ?? 800) / 200),
      );
    // Grouped grids: each section is its own grid, so a row step stays in the card's column.
    const rowStep = (direction: 1 | -1) => {
      if (view !== "grid") return step(direction);
      const grids = [...(container.current?.querySelectorAll<HTMLElement>(".drv-grid") ?? [])];
      if (index < 0) return step(direction);
      if (!groupBy) {
        // Folder tiles come first and the files after them start a new row.
        const columns = columnsOf(grids[0]);
        const layout = [
          { size: tiles, columns },
          { size: visible.length - tiles, columns },
        ];
        return step(gridRowStep(layout, index, direction) - index);
      }
      const layout = sections.map((section, n) => ({
        size: section.items.length,
        columns: columnsOf(grids[n]),
      }));
      return step(gridRowStep(layout, Math.max(0, index), direction) - index);
    };
    const targets = focused ? targetsFor(focused) : selected;
    switch (true) {
      case event.repeat && (event.key === "Delete" || event.key === "Backspace"):
        // The focus is on the next item by now, and one press deletes once.
        return event.preventDefault();
      case event.key === "ArrowDown":
        return rowStep(1);
      case event.key === "ArrowUp" && !event.altKey:
        return rowStep(-1);
      case event.key === "ArrowRight" && view === "grid":
        return step(1);
      case event.key === "ArrowLeft" && view === "grid":
        return step(-1);
      case event.key === "Home":
        return step(-visible.length);
      case event.key === "End":
        return step(visible.length);
      case event.key === "v" && !mod && !event.altKey:
        event.preventDefault();
        refocusAfterView.current = focusUrl ?? "";
        return updatePrefs((current) => ({
          ...current,
          view: current.view === "list" ? "grid" : "list",
        }));
      case mod && event.key.toLowerCase() === "a":
        event.preventDefault();
        return dispatch({ type: "select-all" });
      case event.key === "Escape" && selection.selected.length > 0:
        event.preventDefault();
        return dispatch({ type: "clear" });
      case event.key === " " && Boolean(focused):
        event.preventDefault();
        return dispatch({ type: "toggle", id: focused?.url as string });
      case (event.key === "Enter" && !event.altKey) || (event.key === "o" && !mod):
        if (focused) {
          event.preventDefault();
          actions.open(focused, visible, ui.setPreview);
        }
        return;
      case (event.key === "Enter" && event.altKey) ||
        ((event.key === "d" || event.key === "]") && !mod && !event.altKey):
        event.preventDefault();
        event.stopPropagation();
        ui.setDetailsItems(targets);
        return ui.setDetailsOpen((open) => !open);
      case (event.key === "F2" || (event.key === "n" && !mod)) &&
        targets.length === 1 &&
        rules.canRename(targets[0] as DriveItem):
        event.preventDefault();
        return ui.startRename(targets[0] as DriveItem);
      case event.key === "m" && !mod && targets.length > 0 && rules.canMove(targets):
        event.preventDefault();
        return ui.openDialog({ kind: "move", items: [...targets] });
      case event.key === "s" && !mod && targets.length > 0:
        event.preventDefault();
        return actions.toggleStar(targets);
      case mod && event.shiftKey && event.key.toLowerCase() === "c" && targets.length === 1:
        event.preventDefault();
        return void actions.copyLink(targets[0] as DriveItem);
      case mod &&
        !event.shiftKey &&
        !event.altKey &&
        event.key.toLowerCase() === "c" &&
        targets.length > 0: {
        // Selected text keeps the browser's own copy.
        if (window.getSelection()?.toString()) return;
        event.preventDefault();
        return actions.copyItems(targets);
      }
      case event.key === "." && !mod && !event.altKey && targets.length === 1:
        event.preventDefault();
        return actions.share(targets[0] as DriveItem);
      case event.key === "Delete" && targets.length > 0:
        // What the toolbar says is selected, or else the focused row. Backspace also goes up, so
        // it needs a selection.
        event.preventDefault();
        return void actions.trash(selected.length > 0 ? selected : targets);
      case event.key === "Backspace" && selected.length > 0:
        event.preventDefault();
        return void actions.trash(selected);
      case (event.key === "Backspace" || (event.key === "ArrowUp" && event.altKey)) &&
        Boolean(folder) &&
        folder !== driveRoot: {
        event.preventDefault();
        const parent = folder ? parentOf(folder) : undefined;
        if (parent)
          router.push(parent === driveRoot ? "/drive/my" : `/drive/f/${encodeRef(parent)}`);
        return;
      }
    }
  };

  const pasteHere = async (copied: readonly DriveItem[], target: string) => {
    const created = await actions.pasteCopies(copied, target);
    if (created.length > 0) setAwaited(created);
  };

  // Cmd/Ctrl+V (04-drive §4.1.1, §8): files on the clipboard upload here; otherwise items
  // copied with Cmd/Ctrl+C are pasted as copies. Text fields, dialogs and menus keep paste.
  const onPaste = useRef<(event: ClipboardEvent) => void>(() => {});
  useLayoutEffect(() => {
    onPaste.current = (event) => {
      const target = event.target as HTMLElement | null;
      if (
        !writableFolder ||
        event.defaultPrevented ||
        isTyping(target) ||
        target?.closest?.("[contenteditable]:not([contenteditable='false'])")
      )
        return;
      const files = [...(event.clipboardData?.files ?? [])];
      if (files.length > 0) {
        event.preventDefault();
        uploads.enqueue(writableFolder, files);
        return;
      }
      const copied = pastableDriveItems(client, event.clipboardData);
      if (copied.length === 0) return;
      event.preventDefault();
      void pasteHere(copied, writableFolder);
    };
  });
  useEffect(() => {
    const listener = (event: ClipboardEvent) => onPaste.current(event);
    document.addEventListener("paste", listener);
    return () => document.removeEventListener("paste", listener);
  }, []);

  const onDragStart = (event: DragEvent, item: BrowserItem) => {
    const targets = targetsFor(item);
    if (!rules.canMove(targets)) {
      event.preventDefault();
      return;
    }
    event.dataTransfer.setData(DRIVE_ITEMS_TYPE, captureDragItems(client, targets));
    event.dataTransfer.effectAllowed = "move";
    if (targets.length > 1) showDragCount(event.dataTransfer, targets.length);
  };

  const dropUpload = (target: string, data: DataTransfer) =>
    void readDrop(data).then(
      (files) => uploads.enqueue(target, files),
      () => toast.error("Couldn't read the dropped folder"),
    );

  const folderDropProps = (item: BrowserItem) =>
    item.kind === "folder" && !isWorkbookLike(item) && rules.canAddTo(item.url)
      ? {
          onDragOver: (event: DragEvent) => {
            const types = [...event.dataTransfer.types];
            if (!types.includes(DRIVE_ITEMS_TYPE) && !types.includes("Files")) return;
            event.preventDefault();
            event.stopPropagation();
            setDropTarget(item.url);
          },
          onDragLeave: () =>
            setDropTarget((current) => (current === item.url ? undefined : current)),
          onDrop: (event: DragEvent) => {
            event.preventDefault();
            event.stopPropagation();
            setDropTarget(undefined);
            setDropping(false);
            if (hasFiles(event)) dropUpload(item.url, event.dataTransfer);
            else {
              const moving = takeDragItems(
                client,
                event.dataTransfer.getData(DRIVE_ITEMS_TYPE),
              ).filter((entry) => entry.url !== item.url);
              if (moving.length > 0) void actions.move(moving, item.url);
            }
          },
        }
      : {};

  const contentDropProps = writableFolder
    ? {
        onDragOver: (event: DragEvent) => {
          if (!hasFiles(event)) return;
          event.preventDefault();
          setDropping(true);
        },
        onDragLeave: (event: DragEvent) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropping(false);
        },
        onDrop: (event: DragEvent) => {
          if (!hasFiles(event)) return;
          event.preventDefault();
          setDropping(false);
          dropUpload(writableFolder, event.dataTransfer);
        },
      }
    : {};

  const blankEntries = (): MenuEntry[] => {
    if (!writableFolder) return [];
    const copied = copiedDriveItems(client);
    return [
      {
        id: "new-folder",
        label: "New folder",
        icon: FolderPlus,
        shortcut: "⇧F",
        onSelect: () => ui.openDialog({ kind: "new-folder", parent: writableFolder }),
      },
      "separator",
      {
        id: "upload",
        label: "Upload files",
        icon: Upload,
        shortcut: "⇧U",
        onSelect: () => fileInput.current?.click(),
      },
      {
        id: "upload-folder",
        label: "Upload folder",
        icon: FolderUp,
        onSelect: () => folderInput.current?.click(),
      },
      "separator",
      {
        id: "paste",
        label: copied.length > 1 ? `Paste ${copied.length} items` : "Paste",
        icon: ClipboardPaste,
        disabled: copied.length === 0,
        onSelect: () => void pasteHere(copied, writableFolder),
      },
      {
        id: "select-all",
        label: "Select all",
        icon: CheckSquare,
        disabled: visible.length === 0,
        onSelect: () => dispatch({ type: "select-all" }),
      },
    ];
  };

  const sharers = useSharerNames(
    session,
    shared ? visible.flatMap((item) => (item.sharedBy ? [item.sharedBy] : [])) : NO_SHARERS,
  );

  const filtered =
    appFilter !== undefined || filters.types.length > 0 || filters.modified !== undefined;
  const sortLabel = { name: "Name", modified: "Modified", size: "Size" }[prefs.sort.key];
  const clearFilters = () => {
    filters.set({ app: undefined, types: [], modified: undefined });
    focusDriveListing(undefined, undefined, container.current);
  };

  const toolbar =
    selected.length > 0 ? (
      <SelectionBar
        selected={selected}
        visible={visible}
        onClear={() => {
          dispatch({ type: "clear" });
          focusDriveListing(selection.focus ?? selected[0]?.url, undefined, container.current);
        }}
        onFocusCapture={(event) =>
          listingFocus.onFocusCapture(
            event,
            selected.find((item) => item.url === selection.focus)?.url ?? selected[0]?.url,
          )
        }
        onBlurCapture={listingFocus.onBlurCapture}
      />
    ) : (
      <div className="drv-toolbar" role="toolbar" aria-label="Folder actions">
        {writableFolder ? (
          <>
            <Button size="sm" variant="outline" onClick={() => fileInput.current?.click()}>
              <Upload aria-hidden="true" size={16} /> Upload
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => ui.openDialog({ kind: "new-folder", parent: writableFolder })}
            >
              <FolderPlus aria-hidden="true" size={16} /> New folder
            </Button>
          </>
        ) : null}
        {/* biome-ignore lint/a11y/useSemanticElements: a chip row, not a form fieldset */}
        <div className="drv-chips" role="group" aria-label="Filters">
          {props.showAppFilter ? (
            DOCUMENT_APPS.filter((app) => items?.some((item) => item.app === app)).map((app) => (
              <button
                key={app}
                type="button"
                className="drv-chip"
                aria-pressed={filters.app === app}
                data-active={filters.app === app || undefined}
                onClick={() => filters.set({ app: filters.app === app ? undefined : app })}
              >
                {appName(app)}
              </button>
            ))
          ) : (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  className="drv-chip"
                  data-active={filters.types.length > 0 || undefined}
                >
                  {filters.types.length === 0
                    ? "Type"
                    : filters.types.map((type) => TYPE_FILTER_LABELS[type]).join(", ")}
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                {TYPE_FILTERS.map((type) => (
                  <DropdownMenuCheckboxItem
                    key={type}
                    checked={filters.types.includes(type)}
                    onSelect={(event) => event.preventDefault()}
                    onCheckedChange={(checked) =>
                      filters.set({
                        types: checked
                          ? [...filters.types, type]
                          : filters.types.filter((t) => t !== type),
                      })
                    }
                  >
                    {TYPE_FILTER_LABELS[type]}
                  </DropdownMenuCheckboxItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          {props.showModifiedFilter !== false ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  className="drv-chip"
                  data-active={filters.modified ? true : undefined}
                >
                  {filters.modified === "custom"
                    ? modifiedRangeLabel(filters.range)
                    : (MODIFIED_FILTERS.find((f) => f.id === filters.modified)?.label ??
                      "Modified")}
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                <DropdownMenuRadioGroup
                  value={filters.modified ?? ""}
                  onValueChange={(value) =>
                    filters.set({ modified: (value || undefined) as ModifiedFilter | undefined })
                  }
                >
                  <DropdownMenuRadioItem value="">Any time</DropdownMenuRadioItem>
                  {MODIFIED_FILTERS.map((filter) => (
                    <DropdownMenuRadioItem key={filter.id} value={filter.id}>
                      {filter.label}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
          {props.showModifiedFilter !== false && filters.modified === "custom" ? (
            <>
              <label className="drv-chip drv-chip-date">
                From
                <input
                  type="date"
                  aria-label="Modified from"
                  value={filters.range.from ?? ""}
                  {...(filters.range.to ? { max: filters.range.to } : {})}
                  onChange={(event) =>
                    filters.set({ range: { ...filters.range, from: event.target.value } })
                  }
                />
              </label>
              <label className="drv-chip drv-chip-date">
                To
                <input
                  type="date"
                  aria-label="Modified to"
                  value={filters.range.to ?? ""}
                  {...(filters.range.from ? { min: filters.range.from } : {})}
                  onChange={(event) =>
                    filters.set({ range: { ...filters.range, to: event.target.value } })
                  }
                />
              </label>
            </>
          ) : null}
          {filtered ? (
            <button type="button" className="drv-chip drv-chip-clear" onClick={clearFilters}>
              <X aria-hidden="true" size={14} /> Clear filters
            </button>
          ) : null}
        </div>
        <div className="drv-toolbar-end">
          {!fixedOrder ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="sm" variant="ghost" aria-label={`Sort by ${sortLabel}`}>
                  <ArrowDownUp aria-hidden="true" size={16} />
                  <span className="drv-hide-sm">{sortLabel}</span>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuLabel>Sort by</DropdownMenuLabel>
                <DropdownMenuRadioGroup
                  value={prefs.sort.key}
                  onValueChange={(key) =>
                    updatePrefs((current) => ({
                      ...current,
                      sort: { ...current.sort, key: key as typeof current.sort.key },
                    }))
                  }
                >
                  <DropdownMenuRadioItem value="name">Name</DropdownMenuRadioItem>
                  <DropdownMenuRadioItem value="modified">Modified</DropdownMenuRadioItem>
                  <DropdownMenuRadioItem value="size">Size</DropdownMenuRadioItem>
                </DropdownMenuRadioGroup>
                <DropdownMenuSeparator />
                <DropdownMenuRadioGroup
                  value={prefs.sort.dir}
                  onValueChange={(dir) =>
                    updatePrefs((current) => ({
                      ...current,
                      sort: { ...current.sort, dir: dir as typeof current.sort.dir },
                    }))
                  }
                >
                  <DropdownMenuRadioItem value="asc">Ascending</DropdownMenuRadioItem>
                  <DropdownMenuRadioItem value="desc">Descending</DropdownMenuRadioItem>
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
          <IconButton
            label={view === "list" ? "Grid view" : "List view"}
            variant="ghost"
            onClick={() =>
              updatePrefs((current) => ({
                ...current,
                view: current.view === "list" ? "grid" : "list",
              }))
            }
          >
            {view === "list" ? (
              <LayoutGrid aria-hidden="true" size={18} />
            ) : (
              <List aria-hidden="true" size={18} />
            )}
          </IconButton>
        </div>
      </div>
    );

  let body: ReactNode;
  if (error && !items) {
    body = (
      <div className="drv-state" role="alert">
        {isUnreachable(error) ? (
          <>
            <h2>You're offline</h2>
            <p>This isn't kept on your device yet. It opens once you're connected again.</p>
          </>
        ) : (
          <>
            <h2>Can't open this folder</h2>
            <p>{errorMessage(error, "The storage didn't respond")}</p>
            {folder && error instanceof DriveError && error.status === 403 && (
              <AskForAccess session={session} url={folder} />
            )}
          </>
        )}
        {onRetry ? (
          <Button variant="outline" onClick={onRetry}>
            <RefreshCw aria-hidden="true" size={16} /> Retry
          </Button>
        ) : null}
      </div>
    );
  } else if (!items) {
    body = <LoadingList view={view} />;
  } else if (rows.length === 0) {
    body = filtered ? (
      <div className="drv-state">
        <h2>No items match these filters</h2>
        <Button variant="outline" onClick={clearFilters}>
          Clear filters
        </Button>
      </div>
    ) : (
      <div className="drv-state">
        <div className="drv-state-icon" aria-hidden="true">
          {empty.icon}
        </div>
        <h2>{empty.title}</h2>
        {empty.body ? <p>{empty.body}</p> : null}
        {empty.actions ? <div className="drv-state-actions">{empty.actions}</div> : null}
      </div>
    );
  } else if (view === "grid") {
    const thumbnail = (item: BrowserItem) => (
      <Thumbnail
        item={item}
        place="card"
        scoped={scoped(item)}
        colour={actions.colours?.[item.url]}
      />
    );
    const card = (item: BrowserItem) =>
      arriving.has(item.url) ? (
        <li
          key={item.url}
          className="drv-card"
          data-kind={isTile(item) ? "folder" : "file"}
          data-uploading
          data-first-file={item === firstFile || undefined}
          aria-busy="true"
        >
          <div className="drv-card-main">
            <span className="drv-card-thumb">
              <ItemIcon item={item} size={isTile(item) ? 24 : 48} />
            </span>
            <span className="drv-card-name">{item.name}</span>
            <span className="drv-card-meta">Uploading…</span>
          </div>
        </li>
      ) : (
        <ItemShell
          key={item.url}
          actions={actions}
          item={item}
          targets={targetsFor(item)}
          visible={visible}
          menuOpen={menuFor === item.url}
          onMenuOpenChange={(open) => setMenuFor(open ? item.url : undefined)}
          selected={selection.selected.includes(item.url)}
          {...(touch ? { onSelect: () => dispatch({ type: "toggle", id: item.url }) } : {})}
        >
          {(menuButton) => (
            <li
              className="drv-card"
              data-kind={isTile(item) ? "folder" : "file"}
              // Files start a new row under the folders.
              data-first-file={item === firstFile || undefined}
              data-drive-row={item.url}
              data-selected={selection.selected.includes(item.url) || undefined}
              data-drop={dropTarget === item.url || undefined}
              {...folderDropProps(item)}
            >
              {/* A field can't be inside a button. */}
              {renaming?.url === item.url ? (
                <div className="drv-card-main" data-url={item.url}>
                  {thumbnail(item)}
                  {nameField(item)}
                </div>
              ) : (
                <button
                  type="button"
                  className="drv-card-main"
                  aria-busy={saving.has(item.url) || undefined}
                  data-url={item.url}
                  aria-pressed={selection.selected.includes(item.url)}
                  tabIndex={
                    selection.focus === item.url || (!selection.focus && item === visible[0])
                      ? 0
                      : -1
                  }
                  draggable={Boolean(folder) && !isWorkbookLike(item)}
                  onDragStart={(event) => onDragStart(event, item)}
                  onDragEnd={() => clearDragItems(client)}
                  onClick={(event) => onItemClick(event, item)}
                  onDoubleClick={(event) =>
                    fromRow(event) && actions.open(item, visible, ui.setPreview)
                  }
                >
                  {thumbnail(item)}
                  <span className="drv-card-name" data-saving={saving.has(item.url) || undefined}>
                    {actions.isStarred(item) ? (
                      <Star aria-label="Starred" className="drv-star-mark" size={14} />
                    ) : null}
                    {saving.get(item.url) ?? item.name}
                    <UnreadMark item={item} />
                  </span>
                  <span className="drv-card-meta">
                    {isTile(item)
                      ? null
                      : item.app
                        ? `${documentNoun(item.app)} · ${formatModified(item.modified)}`
                        : item.workbook
                          ? "Spreadsheet"
                          : item.kind === "folder"
                            ? "Folder"
                            : `Modified ${formatModified(item.modified)}`}
                  </span>
                  {item.match ? <MatchLine match={item.match} /> : null}
                </button>
              )}
              {menuButton}
            </li>
          )}
        </ItemShell>
      );
    body = groupBy ? (
      drawnSections.map((section) => (
        <section key={section.label} className="drv-group" aria-label={section.label}>
          <h2 className="drv-group-header">{section.label}</h2>
          <ul className="drv-grid" aria-label={`${title}: ${section.label}`}>
            {section.items.map(card)}
          </ul>
        </section>
      ))
    ) : (
      <ul className="drv-grid" aria-label={title}>
        {drawnSections.flatMap((section) => section.items).map(card)}
      </ul>
    );
  } else {
    const row = (item: BrowserItem) => {
      const isSelected = selection.selected.includes(item.url);
      const isActive = selection.focus === item.url || (!selection.focus && item === visible[0]);
      const starred = actions.isStarred(item);
      if (arriving.has(item.url))
        return (
          <tr key={item.url} data-uploading aria-busy="true">
            <td>
              <div className="drv-cell-name">
                <ItemIcon item={item} size={24} />
                <span className="drv-name-text">
                  <span className="drv-name">{item.name}</span>
                  <span className="drv-name-meta">Uploading…</span>
                </span>
              </div>
            </td>
            {columns.map((column) => (
              <td key={column} className={`drv-col-${column}`}>
                {column === "modified"
                  ? "Uploading…"
                  : column === "size" && item.kind === "file"
                    ? formatSize(item)
                    : "—"}
              </td>
            ))}
            <td className="drv-cell-menu" />
          </tr>
        );
      return (
        <ItemShell
          key={item.url}
          actions={actions}
          item={item}
          targets={targetsFor(item)}
          visible={visible}
          menuOpen={menuFor === item.url}
          onMenuOpenChange={(open) => setMenuFor(open ? item.url : undefined)}
          selected={selection.selected.includes(item.url)}
          {...(touch ? { onSelect: () => dispatch({ type: "toggle", id: item.url }) } : {})}
        >
          {(menuButton) => (
            <tr
              data-url={item.url}
              aria-selected={isSelected}
              aria-busy={saving.has(item.url) || undefined}
              data-drop={dropTarget === item.url || undefined}
              tabIndex={isActive ? 0 : -1}
              draggable={Boolean(folder) && !isWorkbookLike(item) && renaming?.url !== item.url}
              onDragStart={(event) => onDragStart(event, item)}
              onDragEnd={() => clearDragItems(client)}
              onClick={(event) => onItemClick(event, item)}
              onDoubleClick={(event) =>
                fromRow(event) && actions.open(item, visible, ui.setPreview)
              }
              {...folderDropProps(item)}
            >
              <td>
                <div className="drv-cell-name">
                  <Thumbnail
                    item={item}
                    place="row"
                    scoped={scoped(item)}
                    colour={actions.colours?.[item.url]}
                  />
                  <span className="drv-name-text">
                    {nameField(item) ?? (
                      <span className="drv-name" data-saving={saving.has(item.url) || undefined}>
                        {saving.get(item.url) ?? item.name}
                        <UnreadMark item={item} />
                      </span>
                    )}
                    <span className="drv-name-meta">
                      {shared
                        ? sharedMeta(item, sharers)
                        : item.app
                          ? `${documentNoun(item.app)} · ${formatModified(item.modified)}`
                          : item.kind === "folder"
                            ? formatModified(item.modified)
                            : `${formatModified(item.modified)} · ${formatSize(item)}`}
                    </span>
                    {item.match ? <MatchLine match={item.match} /> : null}
                  </span>
                  <button
                    type="button"
                    className="drv-star"
                    data-on={starred || undefined}
                    aria-label={starred ? `Remove star from ${item.name}` : `Star ${item.name}`}
                    tabIndex={-1}
                    onClick={(event) => {
                      event.stopPropagation();
                      actions.toggleStar([item]);
                    }}
                  >
                    <Star aria-hidden="true" size={16} />
                  </button>
                </div>
              </td>
              {columns.includes("app") ? (
                <td className="drv-col-app">{item.app ? appName(item.app) : "Drive"}</td>
              ) : null}
              {columns.includes("location") ? (
                <td className="drv-col-location">
                  {item.folder ? (
                    <Link
                      href={
                        item.app
                          ? appHref(item.app)
                          : item.folder === driveRoot
                            ? "/drive/my"
                            : `/drive/f/${encodeRef(item.folder)}`
                      }
                      onClick={(event) => event.stopPropagation()}
                      // The active row's location is the next Tab stop.
                      tabIndex={isActive ? 0 : -1}
                    >
                      {locationLabel(item, driveRoot)}
                    </Link>
                  ) : (
                    "—"
                  )}
                </td>
              ) : null}
              {columns.includes("owner") ? (
                <td className="drv-col-owner">
                  <OwnerLabel url={item.url} />
                </td>
              ) : null}
              {columns.includes("shared-by") ? (
                <td className="drv-col-wide">
                  {item.announced ? (
                    // An announced item is requested only when the user opens it (DRV-12):
                    // owner discovery would tell the sender's server the list was viewed. Opened
                    // once, it stays sticky like its hydration (views.tsx `announced`).
                    <Sharer item={item} names={sharers} />
                  ) : (
                    <OwnerLabel url={item.url} fallback={new URL(item.url).host} />
                  )}
                </td>
              ) : null}
              {columns.includes("shared-on") ? (
                <td className="drv-col-wide">{formatModified(item.sharedOn)}</td>
              ) : null}
              {columns.includes("role") ? (
                <td className="drv-col-wide">{item.role ?? "—"}</td>
              ) : null}
              {columns.includes("opened") ? (
                <td className="drv-col-wide">{formatModified(item.openedAt)}</td>
              ) : null}
              {columns.includes("host") ? (
                <td className="drv-col-wide">{new URL(item.url).host}</td>
              ) : null}
              {columns.includes("modified") ? (
                <td className="drv-col-modified">{formatModified(item.modified)}</td>
              ) : null}
              {columns.includes("size") ? (
                <td className="drv-col-size">{formatSize(item)}</td>
              ) : null}
              {columns.includes("shared") ? <SharedCell url={item.target ?? item.url} /> : null}
              <td className="drv-cell-menu">{menuButton}</td>
            </tr>
          )}
        </ItemShell>
      );
    };
    /** A press sorts by the column; another press reverses it. */
    const heading = (key: typeof prefs.sort.key, label: string, className?: string) => {
      const sorted = !fixedOrder && prefs.sort.key === key;
      return (
        <th
          scope="col"
          {...(className ? { className } : {})}
          {...(sorted
            ? { "aria-sort": prefs.sort.dir === "asc" ? "ascending" : "descending" }
            : {})}
        >
          {fixedOrder ? (
            label
          ) : (
            <button
              type="button"
              className="drv-sort"
              onClick={() =>
                updatePrefs((current) => ({
                  ...current,
                  sort: {
                    key,
                    dir:
                      current.sort.key === key
                        ? current.sort.dir === "asc"
                          ? "desc"
                          : "asc"
                        : // Names start at A; the newest and the largest are what people look for.
                          key === "name"
                          ? "asc"
                          : "desc",
                  },
                }))
              }
            >
              {label}
              {sorted ? (
                prefs.sort.dir === "asc" ? (
                  <ArrowUp aria-hidden="true" size={14} />
                ) : (
                  <ArrowDown aria-hidden="true" size={14} />
                )
              ) : null}
            </button>
          )}
        </th>
      );
    };
    body = (
      <div className="drv-table-box">
        <table
          className="drv-table"
          // biome-ignore lint/a11y/noNoninteractiveElementToInteractiveRole: ARIA grid pattern for a selectable listing
          role="grid"
          aria-label={title}
          aria-multiselectable="true"
          // The heading row counts too.
          aria-rowcount={
            drawn < rows.length ? rows.length + 1 + (groupBy ? sections.length : 0) : undefined
          }
        >
          <thead>
            <tr>
              {heading("name", "Name")}
              {columns.includes("app") ? (
                <th scope="col" className="drv-col-app">
                  App
                </th>
              ) : null}
              {columns.includes("location") ? (
                <th scope="col" className="drv-col-location">
                  Location
                </th>
              ) : null}
              {columns.includes("owner") ? (
                <th scope="col" className="drv-col-owner">
                  Owner
                </th>
              ) : null}
              {columns.includes("shared-by") ? <th scope="col">Shared by</th> : null}
              {columns.includes("shared-on") ? <th scope="col">Shared on</th> : null}
              {columns.includes("role") ? <th scope="col">Access</th> : null}
              {columns.includes("opened") ? <th scope="col">Opened</th> : null}
              {columns.includes("host") ? <th scope="col">Location</th> : null}
              {columns.includes("modified")
                ? heading("modified", "Modified", "drv-col-modified")
                : null}
              {columns.includes("size") ? heading("size", "Size", "drv-col-size") : null}
              {columns.includes("shared") ? (
                <th scope="col" className="drv-col-shared">
                  Shared
                </th>
              ) : null}
              <th scope="col">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          {drawnSections.map((section) => (
            <tbody key={section.label}>
              {groupBy ? (
                <tr className="drv-group-row">
                  <th scope="rowgroup" colSpan={columns.length + 2} className="drv-group-header">
                    {section.label}
                  </th>
                </tr>
              ) : null}
              {section.items.map(row)}
            </tbody>
          ))}
        </table>
      </div>
    );
  }

  return (
    <div className="drv-page">
      <div className="drv-heading">
        <AppHeading>{title}</AppHeading>
        {refreshing ? (
          <span className="drv-refreshing" role="status" aria-label="Refreshing" />
        ) : null}
        {phone ? (
          // On a phone the app bar has no room for this; the page does.
          <span className="drv-heading-end">
            <IconButton
              label={ui.detailsOpen ? "Hide details" : "Show details"}
              variant="ghost"
              onClick={() => ui.setDetailsOpen((open) => !open)}
            >
              <Info aria-hidden="true" size={20} />
            </IconButton>
          </span>
        ) : null}
      </div>
      {props.banner}
      {filtered ? null : props.lead}
      {items
        ?.filter((item) => item.protectionRequired)
        .map((item) => (
          <ProtectionBanner key={item.url} item={item} />
        ))}
      {toolbar}
      <ContextMenu>
        {/* Items have their own menu, so this one answers only on empty space. */}
        <ContextMenuTrigger asChild disabled={!writableFolder || touch}>
          {/* biome-ignore lint/a11y/noStaticElementInteractions: keyboard model for the listing lives on its wrapper */}
          <div
            ref={container}
            className="drv-content"
            data-drive-listing
            data-last={!props.footer || undefined}
            tabIndex={-1}
            onFocusCapture={(event) => {
              listingFocus.onFocusCapture(event);
              const row = (event.target as HTMLElement).closest<HTMLElement>("[data-url]");
              const url = row?.dataset.url;
              if (url)
                setSelection((current) =>
                  current.focus === url ? current : { ...current, focus: url },
                );
            }}
            onBlurCapture={listingFocus.onBlurCapture}
            onKeyDown={onKeyDown}
            onPointerDown={marquee.onPointerDown}
            {...contentDropProps}
          >
            {error && items ? (
              <div role="alert" className="drv-banner">
                <p>Some items couldn't be read.</p>
                {onRetry ? (
                  <Button variant="outline" onClick={onRetry}>
                    Retry
                  </Button>
                ) : null}
              </div>
            ) : null}
            {body}
            {drawn < rows.length ? (
              <NextRows
                count={drawn}
                onNear={() => setReached({ place, count: drawn + ROWS_AT_A_TIME })}
              />
            ) : null}
            {dropping && folder ? (
              <div className="drv-drop-overlay" aria-hidden="true">
                Drop to upload to {folderLabel(folder, driveRoot)}
              </div>
            ) : null}
            {marquee.box ? (
              <div
                className="drv-marquee"
                aria-hidden="true"
                style={{
                  left: marquee.box.left,
                  top: marquee.box.top,
                  width: marquee.box.right - marquee.box.left,
                  height: marquee.box.bottom - marquee.box.top,
                }}
              />
            ) : null}
          </div>
        </ContextMenuTrigger>
        <BlankMenu entries={blankEntries} />
      </ContextMenu>
      {props.footer}
      {writableFolder ? (
        <>
          <input
            ref={fileInput}
            type="file"
            multiple
            hidden
            data-testid="drive-upload-input"
            onChange={(event) => {
              if (event.target.files) uploads.enqueue(writableFolder, event.target.files);
              event.target.value = "";
            }}
          />
          <input
            ref={folderInput}
            type="file"
            hidden
            data-testid="drive-folder-upload-input"
            {...({ webkitdirectory: "" } as Record<string, string>)}
            onChange={(event) => {
              if (event.target.files) uploads.enqueue(writableFolder, event.target.files);
              event.target.value = "";
            }}
          />
        </>
      ) : null}
    </div>
  );
}

/** The "Shared" cell: read once the row is on screen (04-drive §5.5). */
function SharedCell({ url }: { url: string }) {
  const { session } = useDrive();
  const cell = useRef<HTMLTableCellElement>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    if (seen) return;
    if (typeof IntersectionObserver === "undefined" || !cell.current) {
      setSeen(true);
      return;
    }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) setSeen(true);
    });
    observer.observe(cell.current);
    return () => observer.disconnect();
  }, [seen]);
  // Access to another storage's item is the owner's to read, not this account's.
  const own = isOwnStorage(url, session.storageUrl);
  const label = useSharedLabel(url, seen && own);
  return (
    <td ref={cell} className="drv-col-shared" aria-busy={own && seen && label === undefined}>
      {own ? (label ?? "") : "—"}
    </td>
  );
}

const NO_SHARERS: readonly string[] = [];

/** The name to show for whoever a notification says shared an item. */
function sharerName(item: BrowserItem, names: ReadonlyMap<string, string>): string | undefined {
  return item.sharedBy ? names.get(item.sharedBy) : undefined;
}

function sharedMeta(item: BrowserItem, names: ReadonlyMap<string, string>): string {
  const by = sharerName(item, names) ?? new URL(item.url).host;
  const when = item.sharedOn ?? item.openedAt;
  return [
    item.senderElsewhere && sharerName(item, names) ? `${by} (unconfirmed)` : by,
    ...(when ? [formatModified(when)] : []),
  ].join(" · ");
}

/**
 * Who a notification says shared an item. The claim is the sender's own, so a name on an item
 * kept somewhere else says that nothing confirms it.
 */
function Sharer({ item, names }: { item: BrowserItem; names: ReadonlyMap<string, string> }) {
  const host = new URL(item.url).host;
  const name = sharerName(item, names);
  if (!name) return host;
  return (
    <span className="drv-sharer">
      <Avatar size="sm" aria-hidden="true">
        <AvatarFallback>{initials(name)}</AvatarFallback>
      </Avatar>
      <span className="drv-sharer-name">
        {name}
        {item.senderElsewhere ? (
          <span
            className="drv-sharer-note"
            title={`The message says it is from ${name}, but the item is kept at ${host}`}
          >
            Unconfirmed
          </span>
        ) : null}
      </span>
    </span>
  );
}

/** Dragging several items shows how many, not a picture of the one under the pointer. */
function showDragCount(data: DataTransfer, count: number) {
  if (!data.setDragImage) return;
  const badge = document.createElement("div");
  badge.className = "drv-drag-count";
  badge.textContent = `${count} items`;
  document.body.append(badge);
  data.setDragImage(badge, -8, -8);
  // The browser takes its picture as soon as this event ends.
  setTimeout(() => badge.remove());
}

/** The menu of empty space; what can be pasted is looked up when it opens. */
function BlankMenu({ entries }: { entries: () => readonly MenuEntry[] }) {
  return <ContextEntries entries={entries()} />;
}

interface ItemMenuProps {
  actions: ReturnType<typeof useDriveActions>;
  item: BrowserItem;
  targets: readonly DriveItem[];
  visible: readonly DriveItem[];
  /** Touch has no Ctrl key: the menu starts (or changes) a selection instead. */
  onSelect?: () => void;
  selected: boolean;
}

/** Only an open menu needs the saved items, app checks and action list. */
function ItemActions({
  actions,
  targets,
  visible,
  selected,
  onSelect,
  item,
  context,
  keep,
}: ItemMenuProps & { context: boolean; keep: (work: Promise<void>) => void }) {
  const own = useItemMenu(actions, targets, visible, keep);
  const entries: readonly MenuEntry[] = onSelect
    ? [
        {
          id: "select",
          label: selected ? "Deselect" : "Select",
          icon: CheckSquare,
          onSelect,
        },
        ...own,
      ]
    : own;
  const Entries = context ? ContextEntries : DropdownEntries;
  return <Entries entries={entries} title={item.name} />;
}

/** Wraps a row/card with its context menu and supplies the `…` menu button. */
function ItemShell({
  menuOpen,
  onMenuOpenChange,
  children,
  ...menu
}: ItemMenuProps & {
  menuOpen: boolean;
  onMenuOpenChange: (open: boolean) => void;
  children: (menuButton: ReactNode) => ReactNode;
}) {
  const [contextOpen, setContextOpen] = useState(false);
  // "Open with" navigates once conversion finishes, provided its controller is still
  // mounted. Keep that controller with this row while Radix closes the menu.
  const [converting, setConverting] = useState<Record<"context" | "more", number>>();
  const contents = (context: boolean) => {
    const kind = context ? "context" : "more";
    if (!(context ? contextOpen : menuOpen) && !converting?.[kind]) return null;
    return (
      <ItemActions
        {...menu}
        context={context}
        keep={(work) => {
          const change = (by: number) =>
            setConverting((before = { context: 0, more: 0 }) => ({
              ...before,
              [kind]: before[kind] + by,
            }));
          change(1);
          const settled = () => change(-1);
          void work.then(settled, settled);
        }}
      />
    );
  };
  const sheetTrigger = useSheetTrigger(() => onMenuOpenChange(true));
  const menuButton = (
    <DropdownMenu open={menuOpen} onOpenChange={onMenuOpenChange}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className="drv-more"
          aria-label={`More actions for ${menu.item.name}`}
          tabIndex={-1}
          onKeyDown={(event) => event.stopPropagation()}
          {...sheetTrigger}
          onDoubleClick={(event) => event.stopPropagation()}
        >
          <MoreHorizontal aria-hidden="true" size={18} />
        </button>
      </DropdownMenuTrigger>
      {contents(false)}
    </DropdownMenu>
  );
  return (
    <ContextMenu onOpenChange={setContextOpen}>
      <ContextMenuTrigger asChild>{children(menuButton)}</ContextMenuTrigger>
      {contents(true)}
    </ContextMenu>
  );
}

function SelectionBar({
  selected,
  visible,
  onClear,
  onFocusCapture,
  onBlurCapture,
}: {
  selected: readonly DriveItem[];
  visible: readonly DriveItem[];
  onClear: () => void;
  onFocusCapture: React.FocusEventHandler<HTMLDivElement>;
  onBlurCapture: React.FocusEventHandler<HTMLDivElement>;
}) {
  const actions = useDriveActions();
  const phone = useMedia(PHONE);
  const [menuOpen, setMenuOpen] = useState(false);
  const sheetTrigger = useSheetTrigger(() => setMenuOpen(true));
  const entries = useItemMenu(actions, selected, visible).filter(
    (entry) => entry === "separator" || entry.id !== "open",
  );
  const primary = entries.filter(
    (entry): entry is MenuItemEntry =>
      entry !== "separator" &&
      !("submenu" in entry) &&
      // A phone has room for three; the menu beside them has the rest.
      (phone
        ? ["share", "move", "trash"]
        : ["share", "download", "move", "star", "trash"]
      ).includes(entry.id),
  );
  return (
    <div
      className="drv-toolbar drv-selectionbar"
      role="toolbar"
      aria-label="Selection actions"
      onFocusCapture={onFocusCapture}
      onBlurCapture={onBlurCapture}
    >
      <IconButton label="Clear selection" variant="ghost" onClick={onClear}>
        <X aria-hidden="true" size={18} />
      </IconButton>
      <span className="drv-selection-count" aria-live="polite">
        {selected.length} selected
      </span>
      <div className="drv-toolbar-end">
        {primary.map((entry) => (
          <IconButton
            key={entry.id}
            label={entry.label}
            variant="ghost"
            disabled={entry.disabled ?? false}
            onClick={entry.onSelect}
          >
            <entry.icon aria-hidden="true" size={18} />
          </IconButton>
        ))}
        <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
          <DropdownMenuTrigger asChild>
            <IconButton label="More actions" variant="ghost" {...sheetTrigger}>
              <MoreHorizontal aria-hidden="true" size={18} />
            </IconButton>
          </DropdownMenuTrigger>
          <DropdownEntries entries={entries} />
        </DropdownMenu>
      </div>
    </div>
  );
}

function LoadingList({ view }: { view: "list" | "grid" }) {
  return (
    <div
      className={view === "grid" ? "drv-grid drv-loading" : "drv-loading"}
      role="status"
      aria-label="Loading"
    >
      {PLACEHOLDERS.slice(0, view === "grid" ? 8 : 10).map((key) => (
        <Skeleton
          key={key}
          className={view === "grid" ? "drv-skeleton-card" : "drv-skeleton-row"}
        />
      ))}
    </div>
  );
}
