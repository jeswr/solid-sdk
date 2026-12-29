// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex
"use client";

/**
 * The item menu (04-drive §4.5) as one model rendered two ways: the row's
 * `…` dropdown and the right-click context menu.
 */

import {
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  toast,
} from "@jeswr/suite-ui";
import { OFFLINE_REASON } from "@jeswr/suite-ui/sync";
import {
  AppWindow,
  Check,
  Circle,
  ClipboardCopy,
  CloudDownload,
  Copy,
  Download,
  FileText,
  FolderInput,
  FolderMinus,
  FolderOpen,
  FolderPlus,
  Info,
  Link,
  Link2,
  type LucideIcon,
  Music,
  Palette,
  Pencil,
  Presentation,
  RotateCcw,
  Share2,
  Star,
  StarOff,
  Table2,
  Trash2,
} from "lucide-react";
import { type MouseEvent, type PointerEvent, useRef } from "react";
import { useOnline } from "@/shell/lib/use-online";
import type { DriveItem } from "../lib/client/client";
import { isOwnStorage } from "../lib/client/ownership";
import { isWorkbookLike } from "../lib/client/workbook";
import { FOLDER_COLOURS, type FolderColour } from "../lib/model/prefs";
import { useDrive } from "../state/drive-context";
import { useOpenWithDocs } from "../state/open-with-docs";
import { useOpenWithMusic } from "../state/open-with-music";
import { useOpenWithSheets } from "../state/open-with-sheets";
import { useOpenWithSlides } from "../state/open-with-slides";
import { pinItem, unpin } from "../state/pins";
import { useDriveRules } from "../state/rules";
import { pinRoot, toggleShortcut, useSavedItems } from "../state/saved-items";
import type { DriveActions } from "../state/ui";
import { useDriveUi } from "../state/ui";

const COPY_SHORTCUT =
  typeof navigator !== "undefined" && /Mac|iP/.test(navigator.platform) ? "⌘C" : "Ctrl+C";

export interface MenuItemEntry {
  id: string;
  label: string;
  icon: LucideIcon;
  shortcut?: string;
  destructive?: boolean;
  disabled?: boolean;
  /** A note shown under the label, e.g. why a disabled item is unavailable. */
  hint?: string;
  /** Tint the icon with a folder colour token. */
  tone?: FolderColour;
  onSelect: () => void;
}

/** A nested menu, e.g. "Open with" › "Docs". */
export interface SubmenuEntry {
  id: string;
  label: string;
  icon: LucideIcon;
  submenu: readonly MenuItemEntry[];
}

export type MenuEntry = MenuItemEntry | SubmenuEntry | "separator";

export function useItemMenu(
  actions: DriveActions,
  targets: readonly DriveItem[],
  siblings: readonly DriveItem[],
  keepOpenWith: (work: Promise<void>) => void = () => {},
): MenuEntry[] {
  const ui = useDriveUi();
  const { session } = useDrive();
  const rules = useDriveRules();
  const saved = useSavedItems(session);
  const openWithDocs = useOpenWithDocs(targets.length === 1 ? targets[0] : undefined);
  const openWithSheets = useOpenWithSheets(targets.length === 1 ? targets[0] : undefined);
  const openWithSlides = useOpenWithSlides(targets.length === 1 ? targets[0] : undefined);
  const openWithMusic = useOpenWithMusic(targets.length === 1 ? targets[0] : undefined);
  const hasWorkbook = targets.some(isWorkbookLike);
  const movable = rules.canMove(targets);
  const deletable = rules.canDelete(targets);
  /** Documents of Docs, Sheets, Slides and Notes, here or in the folder that a shortcut is in. */
  const documents = targets.filter((item) => item.workbook || item.target || item.app);
  const allDocuments =
    documents.length === targets.length &&
    targets.every((item) => isOwnStorage(item.url, session.storageUrl));
  const allPlaced = movable && targets.every((item) => item.target);
  // Another app's files are moved, renamed and deleted in that app, and Drive's folder stays.
  const kept = targets.some(
    (item) => isOwnStorage(item.url, session.storageUrl) && !rules.canDelete([item]),
  );
  const personal = targets.every((item) => rules.canAddTo(item.url));
  const online = useOnline();
  const [first] = targets;
  if (!first) return [];
  const single = targets.length === 1;
  const allStarred = targets.every(actions.isStarred);
  const entries: MenuEntry[] = [];
  if (single) {
    entries.push({
      id: "open",
      label: "Open",
      icon: FolderOpen,
      shortcut: "Enter",
      onSelect: () => actions.open(first, siblings, ui.setPreview),
    });
    if (openWithDocs || openWithSheets || openWithSlides || openWithMusic) {
      const disabledReason =
        openWithDocs?.kind === "convert" ? openWithDocs.disabledReason : undefined;
      entries.push({
        id: "open-with",
        label: "Open with",
        icon: AppWindow,
        submenu: [
          ...(openWithDocs
            ? [
                {
                  id: "open-with-docs",
                  label: "Docs",
                  icon: FileText,
                  disabled: disabledReason !== undefined || openWithDocs.pending,
                  ...(disabledReason ? { hint: disabledReason } : {}),
                  onSelect: () => keepOpenWith(openWithDocs.run()),
                },
              ]
            : []),
          ...(openWithSheets
            ? [
                {
                  id: "open-with-sheets",
                  label: "Sheets",
                  icon: Table2,
                  disabled:
                    (openWithSheets.kind === "convert" &&
                      openWithSheets.disabledReason !== undefined) ||
                    openWithSheets.pending,
                  ...(openWithSheets.kind === "convert" && openWithSheets.disabledReason
                    ? { hint: openWithSheets.disabledReason }
                    : {}),
                  onSelect: () => keepOpenWith(openWithSheets.run()),
                },
              ]
            : []),
          ...(openWithSlides
            ? [
                {
                  id: "open-with-slides",
                  label: "Slides",
                  icon: Presentation,
                  disabled:
                    (openWithSlides.kind === "convert" &&
                      openWithSlides.disabledReason !== undefined) ||
                    openWithSlides.pending,
                  ...(openWithSlides.kind === "convert" && openWithSlides.disabledReason
                    ? { hint: openWithSlides.disabledReason }
                    : {}),
                  onSelect: () => keepOpenWith(openWithSlides.run()),
                },
              ]
            : []),
          ...(openWithMusic
            ? [
                {
                  id: "open-with-music",
                  label: "Music",
                  icon: Music,
                  disabled: openWithMusic.pending || !online,
                  ...(online ? {} : { hint: OFFLINE_REASON }),
                  onSelect: () => keepOpenWith(openWithMusic.run()),
                },
              ]
            : []),
        ],
      });
    }
    entries.push("separator");
    entries.push({
      id: "share",
      label: "Share",
      icon: Share2,
      // 04-drive §6: Share is requiresOnline.
      ...(online
        ? rules.canShare(first)
          ? {}
          : { disabled: true, hint: rules.whyNotShare(first) }
        : { disabled: true, hint: OFFLINE_REASON }),
      onSelect: () => actions.share(first),
    });
    entries.push({
      id: "copy-link",
      label: "Copy link",
      icon: Link2,
      onSelect: () => void actions.copyLink(first),
    });
    // The file that puts a document in a folder is of no use on its own.
    if (first.kind === "file" && !first.target) {
      entries.push({
        id: "download",
        label: "Download",
        icon: Download,
        onSelect: () => void actions.download(first),
      });
    }
    if (first.kind === "folder" && !hasWorkbook) {
      entries.push({
        id: "download",
        label: "Download",
        icon: Download,
        hint: "As a ZIP file",
        onSelect: () => void actions.downloadZip(targets),
      });
    }
    entries.push("separator");
    if (rules.canRename(first) || (!hasWorkbook && !kept))
      entries.push({
        id: "rename",
        disabled: !rules.canRename(first),
        label: "Rename",
        icon: Pencil,
        shortcut: "F2",
        onSelect: () => ui.startRename(first),
      });
  }
  // A workbook is a container of Sheets' internal files: as for one, never zipped.
  if (!single && !hasWorkbook && !allPlaced)
    entries.push({
      id: "download",
      label: "Download",
      icon: Download,
      hint: "As a ZIP file",
      onSelect: () => void actions.downloadZip(targets),
    });
  // A document stays in its app: it is added to folders, and only its place in one can move.
  if (allDocuments)
    entries.push({
      id: "place",
      label: "Add to folder…",
      icon: FolderPlus,
      onSelect: () => ui.openDialog({ kind: "place", items: [...targets] }),
    });
  if (movable || (!hasWorkbook && !kept && !allDocuments))
    entries.push({
      id: "move",
      disabled: !movable,
      label: "Move to…",
      icon: FolderInput,
      shortcut: "M",
      onSelect: () => ui.openDialog({ kind: "move", items: [...targets] }),
    });
  if (!allDocuments && !hasWorkbook && !kept)
    entries.push({
      id: "copy-items",
      disabled: !movable,
      label: "Copy",
      icon: ClipboardCopy,
      shortcut: COPY_SHORTCUT,
      onSelect: () => actions.copyItems(targets),
    });
  if (single && (rules.canRename(first) || (!hasWorkbook && !kept))) {
    entries.push({
      id: "copy",
      disabled: !rules.canRename(first),
      label: "Make a copy",
      icon: Copy,
      onSelect: () => void actions.makeCopy(first),
    });
  }
  entries.push({
    id: "star",
    label: allStarred ? "Remove star" : "Star",
    icon: allStarred ? StarOff : Star,
    shortcut: "S",
    onSelect: () => actions.toggleStar(targets),
  });
  if (
    single &&
    !hasWorkbook &&
    !first.target &&
    !first.protectionRequired &&
    !("announced" in first && first.announced) &&
    (personal || (first.kind === "file" && "publicFetch" in session)) &&
    pinRoot(first.url, session.storageUrl)
  ) {
    const pinned = saved.pins.some((pin) => pin.url === first.url);
    entries.push({
      id: "offline",
      label: pinned ? "Remove from offline" : "Make available offline",
      icon: CloudDownload,
      onSelect: async () => {
        const progress = toast.loading(pinned ? "Removing offline copy…" : "Saving offline copy…");
        try {
          if (pinned) {
            await unpin(session, first.url);
            toast.success("Removed from offline");
          } else {
            const result = await pinItem(session, first.url);
            if (result.partial)
              toast.error("Only some items were saved. Check Settings › Offline.");
            else toast.success("Available offline in Settings");
          }
        } catch {
          if (session.active?.() !== false)
            toast.error(
              pinned ? "Couldn't remove all offline copies." : "Couldn't save this item offline.",
            );
        } finally {
          toast.dismiss(progress);
        }
      },
    });
    if (personal)
      entries.push({
        id: "shortcut",
        label: saved.shortcuts.some((row) => row.item === first.url)
          ? "Remove shortcut"
          : "Add shortcut",
        icon: Link,
        onSelect: () => {
          try {
            toggleShortcut(session, first.url);
          } catch {
            toast.error("Couldn't save your shortcuts.");
          }
        },
      });
  }
  if (single && first.kind === "folder" && !hasWorkbook) {
    const current = actions.colours?.[first.url];
    entries.push({
      id: "colour",
      label: "Folder colour",
      icon: Palette,
      submenu: [
        {
          id: "colour-none",
          label: "No colour",
          icon: current ? Circle : Check,
          onSelect: () => actions.setFolderColour(targets, undefined),
        },
        ...FOLDER_COLOURS.map((colour) => ({
          id: `colour-${colour}`,
          label: `${colour[0]?.toUpperCase()}${colour.slice(1)}`,
          icon: current === colour ? Check : Circle,
          tone: colour,
          onSelect: () => actions.setFolderColour(targets, colour),
        })),
      ],
    });
  }
  entries.push("separator");
  entries.push({
    id: "details",
    label: "Details",
    icon: Info,
    shortcut: "D",
    onSelect: () => {
      ui.setDetailsItems(targets);
      ui.setDetailsOpen(true);
    },
  });
  if (allPlaced)
    entries.push({
      id: "unplace",
      label: "Remove from folder",
      icon: FolderMinus,
      onSelect: () => void actions.unplace(targets),
    });
  if (!kept && (deletable || !allDocuments))
    entries.push({
      id: "trash",
      disabled: !deletable,
      label: "Delete",
      icon: Trash2,
      shortcut: "Del",
      destructive: true,
      onSelect: () => void actions.trash(targets),
    });
  return entries;
}

export function trashMenu(onRestore: () => void, onDelete: () => void): MenuItemEntry[] {
  return [
    { id: "restore", label: "Restore", icon: RotateCcw, onSelect: onRestore },
    {
      id: "delete",
      label: "Delete for ever",
      icon: Trash2,
      destructive: true,
      onSelect: onDelete,
    },
  ];
}

function ItemLabel({ entry }: { entry: MenuItemEntry }) {
  return entry.hint ? (
    <span className="drv-menu-label">
      {entry.label}
      <span className="drv-menu-hint">{entry.hint}</span>
    </span>
  ) : (
    entry.label
  );
}

function DropdownItems({ entries }: { entries: readonly MenuEntry[] }) {
  return entries.map((entry, index) =>
    entry === "separator" ? (
      // biome-ignore lint/suspicious/noArrayIndexKey: separators have no identity
      <DropdownMenuSeparator key={`sep-${index}`} />
    ) : "submenu" in entry ? (
      <DropdownMenuSub key={entry.id}>
        <DropdownMenuSubTrigger className="gap-2">
          <entry.icon aria-hidden="true" size={16} />
          {entry.label}
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent className="drv-menu drv-menu-sheet">
          <DropdownMenuLabel className="drv-menu-title">{entry.label}</DropdownMenuLabel>
          <DropdownItems entries={entry.submenu} />
        </DropdownMenuSubContent>
      </DropdownMenuSub>
    ) : (
      <DropdownMenuItem
        key={entry.id}
        onSelect={entry.onSelect}
        disabled={entry.disabled ?? false}
        variant={entry.destructive ? "destructive" : "default"}
      >
        <entry.icon
          aria-hidden="true"
          size={16}
          {...(entry.tone ? { className: `drv-colour-${entry.tone}` } : {})}
        />
        <ItemLabel entry={entry} />
        {entry.shortcut ? <DropdownMenuShortcut>{entry.shortcut}</DropdownMenuShortcut> : null}
      </DropdownMenuItem>
    ),
  );
}

/** Where `.drv-menu-sheet` makes a menu a sheet. */
const SHEET = "(max-width: 767px) and (pointer: coarse)";
/**
 * For the button of a menu that comes up as a sheet. A menu opens as soon as it is pressed, and
 * here that puts an action under the finger that is still on the glass: letting go would choose it.
 * So a touch opens the menu once it has ended, and so does a pen or a mouse on such a screen.
 */
export function useSheetTrigger(open: () => void) {
  const touched = useRef(false);
  return {
    onPointerDown: (event: PointerEvent) => {
      touched.current =
        event.pointerType === "touch" || (event.button === 0 && window.matchMedia(SHEET).matches);
      if (touched.current) event.preventDefault();
    },
    onClick: (event: MouseEvent) => {
      event.stopPropagation();
      if (touched.current) open();
      touched.current = false;
    },
  };
}

interface ItemEntries {
  entries: readonly MenuEntry[];
  /** What the actions are for: on a phone the menu covers the row it came from. */
  title?: string;
}

export function DropdownEntries({ entries, title }: ItemEntries) {
  return (
    <DropdownMenuContent align="end" className="drv-menu drv-menu-sheet">
      {title ? <DropdownMenuLabel className="drv-menu-title">{title}</DropdownMenuLabel> : null}
      <DropdownItems entries={entries} />
    </DropdownMenuContent>
  );
}

function ContextItems({ entries }: { entries: readonly MenuEntry[] }) {
  return entries.map((entry, index) =>
    entry === "separator" ? (
      // biome-ignore lint/suspicious/noArrayIndexKey: separators have no identity
      <ContextMenuSeparator key={`sep-${index}`} />
    ) : "submenu" in entry ? (
      <ContextMenuSub key={entry.id}>
        <ContextMenuSubTrigger className="gap-2">
          <entry.icon aria-hidden="true" size={16} />
          {entry.label}
        </ContextMenuSubTrigger>
        <ContextMenuSubContent className="drv-menu drv-menu-sheet">
          <ContextMenuLabel className="drv-menu-title">{entry.label}</ContextMenuLabel>
          <ContextItems entries={entry.submenu} />
        </ContextMenuSubContent>
      </ContextMenuSub>
    ) : (
      <ContextMenuItem
        key={entry.id}
        onSelect={entry.onSelect}
        disabled={entry.disabled ?? false}
        variant={entry.destructive ? "destructive" : "default"}
      >
        <entry.icon
          aria-hidden="true"
          size={16}
          {...(entry.tone ? { className: `drv-colour-${entry.tone}` } : {})}
        />
        <ItemLabel entry={entry} />
        {entry.shortcut ? <ContextMenuShortcut>{entry.shortcut}</ContextMenuShortcut> : null}
      </ContextMenuItem>
    ),
  );
}

export function ContextEntries({ entries, title }: ItemEntries) {
  return (
    <ContextMenuContent className="drv-menu drv-menu-sheet">
      {title ? <ContextMenuLabel className="drv-menu-title">{title}</ContextMenuLabel> : null}
      <ContextItems entries={entries} />
    </ContextMenuContent>
  );
}
