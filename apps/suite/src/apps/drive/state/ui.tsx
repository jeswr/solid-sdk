// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.1-Sol
"use client";

import { downloadBlobUrl } from "@jeswr/suite-ui/blob-url";
/**
 * Drive's UI state shared across routes: the open dialog, the preview, the
 * details pane, and the item actions (04-drive §4) with their toasts and
 * undo. Every mutation goes through the operations layer; listings refresh
 * through the demo pod's change events (or an explicit invalidate).
 */

import { toast } from "@jeswr/suite-ui";
import { OFFLINE_REASON } from "@jeswr/suite-ui/sync";
import { useRouter } from "next/navigation";
import {
  createContext,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { NATIVE_SAVE_LIMIT, saveNatively } from "@/lib/native/save-file";
import { mapConcurrent } from "@/lib/parallel";
import { DriveAccessError } from "../lib/client/access";
import {
  type DriveClient,
  DriveError,
  type DriveItem,
  DrivePartialFailureError,
  isMissingItem,
  type MoveResult,
  nameOf,
  parentOf,
  type TransferWatch,
} from "../lib/client/client";
import { unconfirmedIdentityMessage } from "../lib/client/commit";
import { DriveDeletePendingError } from "../lib/client/deletion";
import { DriveDescriptionError } from "../lib/client/file-description";
import { isOwnStorage } from "../lib/client/ownership";
import { isCheckedTag } from "../lib/client/server-gaps";
import { DriveOperationInProgressError, until, whenMade } from "../lib/client/source-operations";
import type { FolderDocument } from "../lib/documents/document-access";
import { documentApp, documentHref, documentNoun } from "../lib/documents/documents";
import { type ManagedApp, managedBy } from "../lib/documents/rules";
import {
  appOfDocument,
  isAnswer,
  placeDocument,
  readShortcut,
  removePlacement,
  subjectOf,
} from "../lib/documents/shortcuts";
import { wholesIn } from "../lib/documents/trashed";
import { isShortcut } from "../lib/files/paths";
import { foreignHrefFor, hrefFor, shareLink } from "../lib/files/urls";
import type { FolderColour } from "../lib/model/prefs";
import {
  type BatchResult,
  BoardFilesKeptError,
  childUrl,
  copyItem,
  createFolder,
  deleteForever,
  isNameTaken,
  moveItems,
  renameItem,
  restoreItems,
  TrashMovingError,
  TrashRestorePartialError,
  TrashTraversalChangedError,
  trashFolderOf,
  trashItems,
} from "../lib/operations/operations";
import {
  mergeBatches,
  purgeOnServer,
  restoreOnServer,
  splitTrashEntries,
  trashOnServer,
  unavailable,
} from "../lib/operations/server-trash";
import type { TrashEntry } from "../lib/operations/trash-index";
import { loadSharing } from "../lib/sharing/adapter";
import { isPrivate } from "../lib/view/sharing-summary";
import { accessSummary } from "./access";
import { copyDriveItems } from "./clipboard";
import { isUnplaced, noteTitle, placedRows } from "./documents";
import { useDrive } from "./drive-context";
import { hold, leavingOf } from "./leaving";
import { claimNativeSave, releaseNativeSave } from "./native-save";
import { useOfferUndo } from "./offer-undo";
import { useDriveOutbox } from "./outbox";
import { offerPlacement } from "./placement-offers";
import { type DrivePreferences, pruneDeleted, withFolderColour } from "./prefs";
import { useDriveRules } from "./rules";
import { discoverStorageServices } from "./storage-services";
import { moveWithValidator } from "./undo";
import { carryHistory, dropHistory } from "./versions";
import { startZipDownload } from "./zip-downloads";

export type DriveDialog =
  | { kind: "share"; item: DriveItem }
  | { kind: "new-folder"; parent: string }
  /** With a `name`, that name was typed in the listing and changes the file's type: ask. */
  | { kind: "rename"; item: DriveItem; name?: string }
  | { kind: "move"; items: DriveItem[] }
  /** Choose a folder for a document that stays in its app: a shortcut goes there. */
  | { kind: "place"; items: DriveItem[] }
  | { kind: "delete-source"; items: DriveItem[] }
  | {
      kind: "delete-forever" | "empty-trash";
      entries: readonly TrashEntry[];
      onRemoved?: (urls: readonly string[]) => void;
    };

export interface PreviewState {
  readonly items: readonly DriveItem[];
  readonly index: number;
  readonly activationId?: string;
}

interface DriveUiValue {
  readonly dialog: (DriveDialog & { readonly id: number }) | undefined;
  readonly openDialog: (dialog: DriveDialog) => void;
  readonly closeDialog: () => void;
  readonly restoreDialogFocus: (event: Event) => void;
  /** Edit the name in the listing where that is possible, otherwise in a dialog. */
  readonly startRename: (item: DriveItem) => void;
  /** A listing takes on renaming the items it shows; it answers false for the others. */
  readonly registerRename: (inPlace: (item: DriveItem) => boolean) => () => void;
  readonly preview: PreviewState | undefined;
  readonly setPreview: (preview: PreviewState | undefined) => void;
  /** Editors register their dismissal check for dialog and page navigation. */
  readonly registerPreviewGuard: (guard: () => boolean) => () => void;
  readonly mayLeavePreview: () => boolean;
  /** For a link inside the preview: closes it, after its question. False when the person stays. */
  readonly leavePreview: () => boolean;
  readonly detailsOpen: boolean;
  readonly setDetailsOpen: (open: boolean | ((open: boolean) => boolean)) => void;
  /** Current Details targets, chosen by selection or explicitly opened. */
  readonly detailsItems: readonly DriveItem[];
  readonly setDetailsItems: Dispatch<SetStateAction<readonly DriveItem[]>>;
  /** Ask the current folder view to open the file picker (`folder` = directory picker). */
  readonly requestUpload: (folder?: boolean) => void;
  readonly uploadRequest: { id: number; folder: boolean } | undefined;
  /** The folder new items go into from the New menu. */
  readonly currentFolder: string | undefined;
  readonly setCurrentFolder: (url: string | undefined) => void;
}

const DriveUiContext = createContext<DriveUiValue | undefined>(undefined);

// Radix's modal Sheet/Dialog content does not itself emit aria-modal. Popovers
// also use role=dialog, so recognize the supported modal components explicitly.
export const DRIVE_MODAL =
  '[aria-modal="true"][role="dialog"], [aria-modal="true"][role="alertdialog"], [data-slot="sheet-content"], [data-slot="dialog-content"], [data-slot="alert-dialog-content"], dialog[open]';

/** Return targets must remain exposed, including when a different modal survives. */
export function isDriveFocusTarget(element: Element | null | undefined): element is HTMLElement {
  if (
    !(element instanceof HTMLElement) ||
    !element.isConnected ||
    element.matches(":disabled") ||
    element.closest('[hidden], [inert], [aria-hidden="true"]')
  )
    return false;
  for (let current: HTMLElement | null = element; current; current = current.parentElement) {
    const style = getComputedStyle(current);
    if (style.display === "none" || ["hidden", "collapse"].includes(style.visibility)) return false;
  }
  return true;
}

/** Return focus to an item, listing, preview or main region after a control is removed. */
export function focusDriveListing(
  url?: string,
  preferred?: HTMLElement | null,
  listing = document.querySelector<HTMLElement>("[data-drive-listing]"),
  scope: ParentNode = document,
) {
  const modal = [...document.querySelectorAll<HTMLElement>(DRIVE_MODAL)]
    .reverse()
    .find((element) => element.dataset.state !== "closed" && isDriveFocusTarget(element));
  const row = url ? listing?.querySelector<HTMLElement>(`[data-url="${CSS.escape(url)}"]`) : null;
  for (const target of [
    preferred,
    row,
    listing,
    scope.querySelector<HTMLElement>("[data-drive-preview]"),
    scope.querySelector<HTMLElement>('main, [role="main"]'),
    ...(modal
      ? [
          ...modal.querySelectorAll<HTMLElement>(
            "button, [href], input, select, textarea, [tabindex]",
          ),
          modal,
        ]
      : []),
  ]) {
    if (
      !isDriveFocusTarget(target) ||
      target === document.body ||
      (modal && !modal.contains(target))
    )
      continue;
    target.focus();
    // A connected element may have become disabled or hidden during the mutation.
    if (document.activeElement === target) return;
  }
}

/** Capture focus before removal; preserve any surviving control the user moves to. */
export function captureDriveFocusRemoval(subtree?: Element | null) {
  const focused = document.activeElement;
  const inside = subtree?.contains(focused);
  return (url?: string, preferred?: HTMLElement | null, listing?: HTMLElement | null) => {
    const active = document.activeElement;
    if (
      active &&
      active !== document.body &&
      isDriveFocusTarget(active) &&
      !(inside && active === focused)
    )
      return;
    focusDriveListing(url, preferred, listing);
  };
}

export function DriveUiProvider({ children }: { children: ReactNode }) {
  const [dialog, setDialog] = useState<DriveUiValue["dialog"]>();
  const [preview, setPreviewState] = useState<PreviewState>();
  const activePreview = useRef<PreviewState | undefined>(undefined);
  const previewGuards = useRef(new Set<() => boolean>());
  const registerPreviewGuard = useCallback((guard: () => boolean) => {
    previewGuards.current.add(guard);
    return () => {
      previewGuards.current.delete(guard);
    };
  }, []);
  const mayLeavePreview = useCallback(
    () => [...previewGuards.current].every((guard) => guard()),
    [],
  );
  const setPreview = useCallback(
    (next: PreviewState | undefined) => {
      const current = activePreview.current;
      const replacing =
        current !== undefined &&
        (next === undefined ||
          current.items[current.index]?.url !== next.items[next.index]?.url ||
          current.activationId !== next.activationId);
      if (replacing && !mayLeavePreview()) return;
      activePreview.current = next;
      setPreviewState(next);
    },
    [mayLeavePreview],
  );
  const leavePreview = useCallback(() => {
    if (!mayLeavePreview()) return false;
    activePreview.current = undefined;
    setPreviewState(undefined);
    return true;
  }, [mayLeavePreview]);
  const [detailsOpen, setDetailsOpenState] = useState(false);
  const [detailsItems, setDetailsItems] = useState<readonly DriveItem[]>([]);
  const detailsFocus = useRef<HTMLElement | null>(null);
  const detailsVisible = useRef(false);
  const restoreDetailsFocus = useRef<ReturnType<typeof captureDriveFocusRemoval> | undefined>(
    undefined,
  );
  const setDetailsOpen = useCallback((next: boolean | ((open: boolean) => boolean)) => {
    const open = typeof next === "function" ? next(detailsVisible.current) : next;
    if (open === detailsVisible.current) return;
    if (open) {
      detailsFocus.current =
        document.activeElement instanceof HTMLElement && document.activeElement !== document.body
          ? document.activeElement
          : null;
    } else {
      restoreDetailsFocus.current = captureDriveFocusRemoval(
        document.querySelector(
          ".ish-details, .ish-details-sheet, .suite-details-slot, .suite-sheet-right",
        ),
      );
    }
    detailsVisible.current = open;
    setDetailsOpenState(open);
  }, []);
  useLayoutEffect(() => {
    if (detailsOpen || !restoreDetailsFocus.current) return;
    const restore = restoreDetailsFocus.current;
    restoreDetailsFocus.current = undefined;
    const listing = document.querySelector<HTMLElement>("[data-drive-listing]");
    const row =
      listing?.querySelector<HTMLElement>('[data-url][tabindex="0"]') ??
      (detailsItems[0]
        ? listing?.querySelector<HTMLElement>(`[data-url="${CSS.escape(detailsItems[0].url)}"]`)
        : null);
    restore(detailsItems[0]?.url, row ?? detailsFocus.current, listing);
  }, [detailsOpen, detailsItems]);
  const [uploadRequest, setUploadRequest] = useState<{ id: number; folder: boolean }>();
  const [currentFolder, setCurrentFolder] = useState<string>();
  const dialogFocus = useRef<
    | {
        element: HTMLElement | null;
        url: string | undefined;
        restore: ReturnType<typeof captureDriveFocusRemoval>;
      }
    | undefined
  >(undefined);
  const dialogOpen = useRef<number | undefined>(undefined);
  const nextDialog = useRef(0);
  const openDialog = useCallback((next: DriveDialog) => {
    const item = "item" in next ? next.item : "items" in next ? next.items[0] : undefined;
    const url = item?.url ?? ("entries" in next ? next.entries[0]?.url : undefined);
    dialogFocus.current = {
      element:
        document.activeElement instanceof HTMLElement && document.activeElement !== document.body
          ? document.activeElement
          : null,
      url,
      restore: captureDriveFocusRemoval(),
    };
    const id = ++nextDialog.current;
    dialogOpen.current = id;
    setDialog({ ...next, id });
  }, []);
  const renameInPlace = useRef<((item: DriveItem) => boolean) | undefined>(undefined);
  const registerRename = useCallback((inPlace: (item: DriveItem) => boolean) => {
    renameInPlace.current = inPlace;
    return () => {
      if (renameInPlace.current === inPlace) renameInPlace.current = undefined;
    };
  }, []);
  const startRename = useCallback(
    (item: DriveItem) => {
      // A preview covers the listing.
      if (activePreview.current || !renameInPlace.current?.(item))
        openDialog({ kind: "rename", item });
    },
    [openDialog],
  );
  const closeDialog = useCallback(() => {
    // Async submissions retain the close callback of their own opening.
    if (dialogOpen.current !== dialog?.id) return;
    dialogOpen.current = undefined;
    setDialog(undefined);
  }, [dialog?.id]);
  const restoreDialogFocus = useCallback((event: Event) => {
    event.preventDefault();
    // Name -> extension confirmation replaces one dialog with another.
    if (dialogOpen.current !== undefined) return;
    const saved = dialogFocus.current;
    saved?.restore(saved.url, saved.element);
  }, []);
  const value = useMemo<DriveUiValue>(
    () => ({
      dialog,
      openDialog,
      closeDialog,
      restoreDialogFocus,
      startRename,
      registerRename,
      preview,
      setPreview,
      registerPreviewGuard,
      mayLeavePreview,
      leavePreview,
      detailsOpen,
      setDetailsOpen,
      detailsItems,
      setDetailsItems,
      uploadRequest,
      requestUpload: (folder = false) =>
        setUploadRequest((current) => ({ id: (current?.id ?? 0) + 1, folder })),
      currentFolder,
      setCurrentFolder,
    }),
    [
      dialog,
      preview,
      setPreview,
      registerPreviewGuard,
      mayLeavePreview,
      leavePreview,
      detailsOpen,
      detailsItems,
      uploadRequest,
      currentFolder,
      openDialog,
      closeDialog,
      restoreDialogFocus,
      startRename,
      registerRename,
      setDetailsOpen,
    ],
  );
  return <DriveUiContext value={value}>{children}</DriveUiContext>;
}

export function useDriveUi(): DriveUiValue {
  const value = useContext(DriveUiContext);
  if (!value) throw new Error("useDriveUi outside DriveUiProvider");
  return value;
}

/** User-facing message for a failed operation. */
function deletionPending(error: unknown): boolean {
  return (
    error instanceof DriveDeletePendingError ||
    (error instanceof DriveAccessError && deletionPending(error.cause)) ||
    (error instanceof DrivePartialFailureError && deletionPending(error.cause)) ||
    (error instanceof TrashRestorePartialError &&
      error.remaining.some(({ error }) => deletionPending(error)))
  );
}

/** Explicit actions and background housekeeping surface the same refusal and Retry guidance. */
/** When nothing went through, the failure itself says so, and a second message only confuses. */
function tellWarnings({ done, failed, warnings = [] }: BatchResult<unknown>) {
  if (done.length === 0 && failed.length > 0) return;
  for (const warning of warnings) toast.error(errorMessage(warning, warning.message));
}

export function reportFailure(
  error: unknown,
  fallback: string,
  client: DriveClient,
  invalidate: (url: string) => void,
) {
  const message = errorMessage(error, fallback);
  if (deletionPending(error))
    toast.error(message, {
      action: {
        label: "Retry",
        onClick: async () => {
          try {
            const unresolved = await client.recheckDeletions?.();
            invalidate(client.storageUrl);
            if (unresolved?.length) reportFailure(error, fallback, client, invalidate);
          } catch (cause) {
            toast.error(errorMessage(cause));
          }
        },
      },
    });
  else toast.error(message);
}

function recoveryLocations(error: unknown): string[] {
  if (error instanceof DrivePartialFailureError) {
    return [
      ...error.retainedDestinations.filter((url) => url.includes("/.drive-recovery-")),
      ...recoveryLocations(error.cause),
    ];
  }
  if (error instanceof TrashRestorePartialError)
    return error.remaining.flatMap(({ error }) => recoveryLocations(error));
  if (error instanceof Error) return recoveryLocations(error.cause);
  return [];
}

export function errorMessage(error: unknown, fallback = "Something went wrong"): string {
  const recovery = [...new Set(recoveryLocations(error))];
  const message = failureMessage(error, fallback);
  return recovery.length ? `${message} Private recovery copies: ${recovery.join(", ")}` : message;
}

function failureMessage(error: unknown, fallback: string): string {
  if (deletionPending(error)) return "Still deleting on the server";
  if (error instanceof DrivePartialFailureError) {
    const cancelled = wasCancelled(error.cause);
    const cause = cancelled ? "" : failureMessage(error.cause, fallback);
    if (
      !cancelled &&
      !(error.url.endsWith("/") && error.deletedSources.length && error.retainedDestinations.length)
    )
      return cause;
    const recovery = error.url.includes("/.trash/")
      ? "Restore stopped. Choose Restore again in Trash to finish."
      : error.retainedDestinations.some((url) => url.includes("/.trash/"))
        ? "Deletion stopped. Choose Restore in Trash to put the folder back together."
        : "Move stopped. Check both folders. Some originals may still be in the old folder.";
    return cause ? `${recovery} ${cause}` : recovery;
  }
  if (
    error instanceof DriveOperationInProgressError ||
    error instanceof DriveDescriptionError ||
    error instanceof DriveAccessError ||
    error instanceof BoardFilesKeptError ||
    error instanceof TrashMovingError ||
    error instanceof TrashRestorePartialError ||
    error instanceof TrashTraversalChangedError
  )
    return error.message;
  if (error instanceof DriveError) {
    switch (error.kind) {
      case "missing-validator":
        return unconfirmedIdentityMessage;
      case "conflict":
        return error.status === 412
          ? "This item changed. Refresh and try again."
          : "An item with that name already exists";
      case "forbidden":
        return "You don't have permission to do that";
      case "not-found":
        return "That item no longer exists";
      case "unauthenticated":
        return "Sign in again to continue";
      case "failed":
        if (error.status === 507)
          return "Your pod is full. Empty the Trash, or ask your provider for more space.";
        return fallback;
      default:
        return fallback;
    }
  }
  return fallback;
}

export { hrefFor } from "../lib/files/urls";

/** Follow stars to an item's new URL, including the descendants of a moved folder. */
export function repointStarred(
  starred: readonly string[],
  moves: readonly { from: string; to: string }[],
): string[] {
  const repointed = starred.map((entry) => {
    for (const { from, to } of moves) {
      if (entry === from) return to;
      if (from.endsWith("/") && to.endsWith("/") && entry.startsWith(from))
        return to + entry.slice(from.length);
    }
    return entry;
  });
  // A stale star (for example on a trashed item) may already name the destination.
  return [...new Set(repointed)];
}

/** Stars and folder colours both follow an item to its new address. */
function repointPrefs(
  current: DrivePreferences,
  moves: readonly { from: string; to: string }[],
): DrivePreferences {
  const colours = Object.entries(current.colours ?? {});
  return {
    ...current,
    starred: repointStarred(current.starred, moves),
    ...(colours.length > 0
      ? {
          colours: Object.fromEntries(
            colours.map(([url, colour]) => [repointStarred([url], moves)[0] as string, colour]),
          ),
        }
      : {}),
  };
}

function folderLabel(url: string, driveRoot: string | undefined): string {
  return url === driveRoot ? "My Drive" : nameOf(url);
}

/** Record actual endpoints; refresh after the whole operation, including index writes. */
async function refreshAfter<T>(
  client: DriveClient,
  invalidate: (url: string) => void,
  urls: Iterable<string>,
  operation: (client: DriveClient) => Promise<T>,
  onSuccess?: (result: T) => void,
  watch?: TransferWatch,
): Promise<T> {
  const touched = new Set(urls);
  const tracked: DriveClient = {
    ...client,
    copy(from, to, policy, options) {
      touched.add(from);
      touched.add(to);
      return client.copy.call(this, from, to, policy, watch ? { ...options, watch } : options);
    },
    move(from, to, policy, options) {
      touched.add(from);
      touched.add(to);
      return client.move.call(this, from, to, policy, watch ? { ...options, watch } : options);
    },
    mergeContainer(from, to, policy, options) {
      touched.add(from);
      touched.add(to);
      return client.mergeContainer.call(this, from, to, policy, options);
    },
    remove(url, options) {
      touched.add(url);
      return client.remove.call(this, url, options);
    },
  };
  try {
    const result = await operation(tracked);
    onSuccess?.(result);
    return result;
  } finally {
    for (const url of touched) invalidate(url);
  }
}

interface CompletedMove {
  readonly from: string;
  readonly to: string;
  readonly identity: MoveResult;
}

/** An unreadable or absent validator makes Undo fail closed: it is not offered. */
const canReverse = (identity: MoveResult) =>
  Boolean(identity.etag) &&
  !identity.etag?.startsWith("W/") &&
  (!identity.url.endsWith("/") || identity.tree !== undefined);

interface TransferProgress {
  readonly watch: TransferWatch;
  /** Stopped by the person: what isn't done yet is no failure. */
  readonly cancelled: () => boolean;
  readonly end: () => void;
}
/**
 * One message that counts as items are copied or moved, with a way to stop it. A single file is
 * usually done before anybody needs to be told, so its message waits.
 */
function showTransfer(
  label: string,
  wait = 0,
  { stoppable = true }: { stoppable?: boolean } = {},
): TransferProgress {
  const stop = new AbortController();
  const canCancel = stoppable;
  let id: string | number | undefined;
  let text = `${label}…`;
  const show = () => {
    id = toast.loading(text, {
      ...(id === undefined ? {} : { id }),
      action: stoppable ? { label: "Cancel", onClick: cancel } : undefined,
    });
  };
  const say = (next: string, canStop: boolean) => {
    if (text === next && stoppable === canStop) return;
    text = next;
    stoppable = canStop;
    if (id !== undefined) show();
  };
  const cancel = (event: { preventDefault: () => void }) => {
    // Keep the message through rollback or securing a partial transfer.
    event.preventDefault();
    stop.abort();
    say(`${label}: stopping…`, false);
  };
  const timer = wait > 0 ? setTimeout(show, wait) : undefined;
  if (!timer) show();
  return {
    watch: {
      signal: stop.signal,
      onStage: ({ stage, done, total }) => {
        const cleanup = stage === "securing" || stage === "undoing";
        if (stop.signal.aborted && !cleanup) return;
        const step = {
          storage: "Checking items in storage",
          listing: "Counting files",
          reading: "Reading items",
          preparing: "Preparing sharing rules",
          checking: "Checking copies",
          sharing: "Checking sharing rules",
          confirming: "Checking the result",
          "confirming-sharing": "Confirming sharing rules",
          recovering: "Restoring items",
          undoing: "Checking unfinished copies",
          securing: "Securing copies",
        }[stage];
        const amount = total === undefined ? done : `${done} of ${total}`;
        say(
          `${stop.signal.aborted ? "Stopping" : label}… ${step} ${amount}`,
          canCancel && stage !== "confirming" && stage !== "confirming-sharing" && !cleanup,
        );
      },
      onProgress: ({ done, total, removing, removed, item }) => {
        if (stop.signal.aborted) return;
        if (removing && removed !== undefined && total > 1)
          say(`${label}… ${removed} of ${total} originals removed`, canCancel && removed < total);
        else if (removing) say(`${label}: finishing…`, false);
        else if (item && total > 1) say(`${label}… ${done + 1} of ${total} · ${item}`, canCancel);
        else if (total > 1) say(`${label}… ${done} of ${total}`, canCancel);
      },
    },
    cancelled: () => stop.signal.aborted,
    end: () => {
      clearTimeout(timer);
      if (id !== undefined) toast.dismiss(id);
      id = undefined;
    },
  };
}
const QUIET_MS = 1000;
/** What the person stopped before its turn came. */
const countWasnt = (count: number) => (count === 1 ? "1 item wasn't" : `${count} items weren't`);
const wasCancelled = (error: unknown) => error instanceof Error && error.name === "AbortError";

let checkedMoveExplained = false;
/** Said the first time: what is, and what can't be, promised on a server with weak ETags. */
function explainCheckedMove(): string | undefined {
  if (checkedMoveExplained) return undefined;
  checkedMoveExplained = true;
  return "Your storage can't hold a file still while it is moved. Drive compared the copy with the original before removing it, but could miss a change made at that very moment.";
}

export function useDriveActions() {
  const { openDialog, setDetailsItems, mayLeavePreview } = useDriveUi();
  const retargetDetails = useCallback(
    (moves: readonly { from: string; to: string }[]) => {
      setDetailsItems((current) => {
        const next = current.map((item) => {
          const move = moves.find(
            ({ from, to }) =>
              from !== to &&
              (item.url === from || (from.endsWith("/") && item.url.startsWith(from))),
          );
          if (!move) return item;
          const url = `${move.to}${item.url.slice(move.from.length)}`;
          // The old validator belongs to the removed source. The listing/live
          // metadata stream will hydrate the destination's own write receipt.
          const { etag: _etag, verifyHeaders: _discovery, ...metadata } = item;
          return { ...metadata, url, name: nameOf(url) };
        });
        return next.every((item, index) => item === current[index]) ? current : next;
      });
    },
    [setDetailsItems],
  );
  const { client, driveRoot, session, updatePrefs, prefs, invalidate } = useDrive();
  const storage = useDriveOutbox(session);
  const router = useRouter();
  const rules = useDriveRules();

  const starred = useMemo(() => new Set(prefs.starred), [prefs.starred]);
  const isStarred = useCallback(
    (item: DriveItem) => starred.has(item.target ?? item.url),
    [starred],
  );

  /** App-managed version history follows its file, or goes when the file goes (DRV-13). */
  const offerUndo = useOfferUndo();
  const followHistory = useCallback(
    async (moves: readonly { from: string; to: string }[]) => {
      const failed = await carryHistory({ client, driveRoot, webId: session.webId }, moves);
      if (failed.length)
        toast.error(`Couldn't keep the version history of ${nameOf(failed[0] as string)}`);
    },
    [client, driveRoot, session.webId],
  );
  const forgetHistory = useCallback(
    async (urls: readonly string[]) => {
      const failed = await dropHistory({ client, driveRoot }, urls);
      if (failed.length)
        toast.error(`Couldn't delete the version history of ${nameOf(failed[0] as string)}`, {
          description: "Old versions may still use space in your pod.",
        });
    },
    [client, driveRoot],
  );

  const open = useCallback(
    (item: DriveItem, siblings?: readonly DriveItem[], setPreview?: DriveUiValue["setPreview"]) => {
      // An inbox announcement (DRV-12) opens only as Drive's own page, marked so that page keeps
      // it preview-only and records where it came from. That page hands on only what
      // an app of the suite made, to that app, which reads it as cautiously: no account, no other
      // site's address unasked, and nothing of the sender's written.
      const app = item.app ?? documentApp(item, session.storageUrl);
      const foreign = !isOwnStorage(item.url, session.storageUrl);
      const { announced } = item as { announced?: boolean };
      if (!foreign && !announced && isShortcut(item.url) && !item.target) {
        // It isn't known yet which document this stands for.
        const go = (target?: string) => {
          if (!mayLeavePreview()) return;
          const own = target && appOfDocument(target, session.storageUrl);
          router.push(own ? documentHref(own, target) : hrefFor(item));
        };
        void readShortcut(client, item.url).then(go, (error) => {
          if (isAnswer(error)) go();
          else toast.error(`Couldn't read ${item.name}. Try again in a moment.`);
        });
        return;
      }
      if (announced || (foreign && app)) {
        if (!mayLeavePreview()) return;
        router.push(foreignHrefFor(announced ? item : subjectOf(item)));
        return;
      }
      if (item.kind === "folder") {
        if (!mayLeavePreview()) return;
        router.push(hrefFor(item));
        return;
      }
      // Documents from other suite apps open in their editor, not the generic preview.
      if (app) {
        if (!mayLeavePreview()) return;
        router.push(documentHref(app, item.target ?? item.url));
        return;
      }
      if (setPreview && process.env.NEXT_PUBLIC_SUITE_TARGET !== "native") {
        const files = (siblings ?? [item]).filter((entry) => entry.kind === "file" && !entry.app);
        setPreview({
          activationId: crypto.randomUUID(),
          items: files,
          index: Math.max(
            0,
            files.findIndex((f) => f.url === item.url),
          ),
        });
      } else if (mayLeavePreview()) router.push(hrefFor(item));
    },
    [client, router, session.storageUrl, mayLeavePreview],
  );

  const download = useCallback(
    async (item: DriveItem) => {
      try {
        await whenMade(item.url);
        if (process.env.NEXT_PUBLIC_SUITE_TARGET === "native") {
          // No blob: download in the shells: stage the file and open the share sheet instead.
          // One save at a time: a second staging could evict the file the open sheet points at.
          if (!claimNativeSave()) return;
          const progress = toast.loading(`Preparing ${item.name}…`);
          try {
            const bounded = await client.readLimited(item.url, NATIVE_SAVE_LIMIT);
            if (!bounded) {
              toast.error("Too large to save on this device");
              return;
            }
            await saveNatively(bounded, item.name, item.contentType);
          } finally {
            toast.dismiss(progress);
            releaseNativeSave();
          }
          return;
        }
        const blob = await client.read(item.url);
        const href = downloadBlobUrl(blob);
        const anchor = document.createElement("a");
        anchor.href = href;
        anchor.download = item.app ? nameOf(item.url) : item.name;
        anchor.click();
        setTimeout(() => URL.revokeObjectURL(href), 1000);
      } catch (error) {
        toast.error(errorMessage(error, "Download failed"));
      }
    },
    [client],
  );

  /** Several items, or a folder with its contents, as one ZIP (04-drive §4.12). */
  const downloadZip = useCallback(
    async (items: readonly DriveItem[]) => {
      const job = await startZipDownload(client, items);
      if (job.status === "failed") toast.error(job.error ?? "Download failed");
      else if (job.status === "done" && job.skipped)
        toast.error(
          job.skipped === 1
            ? "1 file couldn't be added to the download"
            : `${job.skipped} files couldn't be added to the download`,
        );
      if (job.status === "done" && job.documents)
        toast(
          job.documents === 1
            ? "1 document isn't in this download"
            : `${job.documents} documents aren't in this download`,
          {
            description: "Documents, spreadsheets and presentations are downloaded in their apps.",
            duration: 8000,
          },
        );
      return job;
    },
    [client],
  );

  /**
   * Do something to rows as what they are. For a moment after a folder opens, a document in it is
   * only known as the file that points to it: renaming that file would lose the document's place.
   */
  const whenKnown = useCallback(
    <R,>(rows: readonly DriveItem[], act: (rows: readonly DriveItem[]) => R) => {
      const first = rows.find((row) => isUnplaced(row, session.storageUrl));
      if (!first) return act(rows);
      const transfer = showTransfer(`Looking up ${first.name}`, QUIET_MS, { stoppable: false });
      return placedRows(client, rows)
        .finally(transfer.end)
        .then(act, () => {
          toast.error(`Couldn't read ${first.name}. Try again in a moment.`);
          // By then the listing knows more, such as that this is only a file.
          for (const row of rows) if (isUnplaced(row, session.storageUrl)) invalidate(row.url);
          return undefined;
        });
    },
    [client, session.storageUrl, invalidate],
  );
  const whenItemKnown = useCallback(
    <R,>(row: DriveItem, act: (item: DriveItem) => R) =>
      whenKnown([row], (rows) => act(rows[0] as DriveItem)),
    [whenKnown],
  );

  /** Open Share for an item whose access Drive may change (04-drive §6: only while online). */
  const shareKnown = useCallback(
    (item: DriveItem) => {
      if (!rules.canShare(item)) toast(rules.whyNotShare(item));
      else if (navigator.onLine === false) toast(OFFLINE_REASON);
      else openDialog({ kind: "share", item: subjectOf(item) });
    },
    [rules, openDialog],
  );
  const share = useCallback(
    (item: DriveItem) => void whenItemKnown(item, shareKnown),
    [whenItemKnown, shareKnown],
  );

  const copyLinkKnown = useCallback(
    async (row: DriveItem) => {
      const item = subjectOf(row);
      // Only Drive's page can tell what another person's file is.
      const page = isOwnStorage(item.url, session.storageUrl)
        ? hrefFor(item)
        : foreignHrefFor({ url: item.url, kind: item.kind });
      const link = shareLink(page);
      try {
        await navigator.clipboard.writeText(link);
        const snapshot = await loadSharing(session, item.url).catch(() => undefined);
        // 04-drive §4.13: a link nobody else can open offers Share straight away.
        // Sharing is requiresOnline (04-drive §6): offline, the toast offers no Share.
        if (
          snapshot &&
          rules.canShare(item) &&
          !snapshot.contentsDiffer &&
          isPrivate(snapshot.state, session.webId) &&
          navigator.onLine !== false
        )
          toast("Link copied", {
            description: "Only you can open this link",
            action: {
              label: "Share",
              onClick: () => {
                if (navigator.onLine === false) toast.error("Sharing needs a connection");
                else openDialog({ kind: "share", item });
              },
            },
          });
        else
          toast("Link copied", {
            description: snapshot ? accessSummary(snapshot, session.webId) : "Access unknown",
          });
      } catch {
        toast.error("Couldn't copy the link");
      }
    },
    [session, openDialog, rules],
  );
  const copyLink = useCallback(
    async (item: DriveItem) => whenItemKnown(item, copyLinkKnown),
    [whenItemKnown, copyLinkKnown],
  );

  const toggleStarKnown = useCallback(
    (rows: readonly DriveItem[]) => {
      const items = rows.map(subjectOf);
      const allStarred = items.every((item) => starred.has(item.url));
      updatePrefs((current) => {
        const next = new Set(current.starred);
        for (const item of items) {
          if (allStarred) next.delete(item.url);
          else next.add(item.url);
        }
        return { ...current, starred: [...next] };
      });
      const [first] = items;
      if (allStarred) toast("Removed star");
      else
        toast(
          items.length === 1 && first ? `Starred ${first.name}` : `Starred ${items.length} items`,
        );
    },
    [starred, updatePrefs],
  );
  const toggleStar = useCallback(
    (rows: readonly DriveItem[]) => void whenKnown(rows, toggleStarKnown),
    [whenKnown, toggleStarKnown],
  );

  const colours = prefs.colours;
  const setFolderColour = useCallback(
    (items: readonly DriveItem[], colour: FolderColour | undefined) =>
      updatePrefs((current) =>
        withFolderColour(
          current,
          items.map((item) => item.url),
          colour,
        ),
      ),
    [updatePrefs],
  );

  /** Put moved or renamed items back, each only while it is still the version that was moved. */
  const undoMoves = useCallback(
    async (moved: readonly CompletedMove[], what: "move" | "rename") => {
      const failed: string[] = [];
      let accessError: DriveAccessError | undefined;
      const restored: { from: string; to: string }[] = [];
      leavingOf(client).back(moved.map(({ from }) => from));
      for (const { from, to, identity } of moved) {
        try {
          if (!identity?.etag) throw new Error("No validator for Undo");
          await moveWithValidator(
            {
              storageUrl: session.storageUrl,
              fetch: session.fetch,
              webId: session.webId,
              onProtectionChange: invalidate,
              onPrivateFolder: (url) =>
                toast(`${nameOf(url)} was restored as private`, {
                  description:
                    "Its original access was unknown. Only you can access this folder and new files in it.",
                }),
              ...(client.confirmAccess ? { confirmAccess: client.confirmAccess } : {}),
            },
            to,
            from,
            identity.etag,
            identity.tree,
            identity.verifyHeaders,
          );
          restored.push({ from: to, to: from });
          retargetDetails([{ from: to, to: from }]);
        } catch (error) {
          if (error instanceof DriveAccessError) accessError = error;
          if (recoveryLocations(error).length)
            reportFailure(error, `Couldn't undo ${what}`, client, invalidate);
          failed.push(nameOf(from));
        } finally {
          invalidate(to);
          invalidate(from);
        }
      }
      if (restored.length > 0) {
        updatePrefs((current) => repointPrefs(current, restored));
        await followHistory(restored);
      }
      if (failed.length > 0)
        toast.error(
          accessError
            ? accessError.message
            : `This ${what} cannot be safely undone: ${failed.join(", ")}`,
        );
      return failed.length === 0;
    },
    [client, invalidate, session, updatePrefs, retargetDetails, followHistory],
  );

  const moveListed = useCallback(
    async (
      items: readonly DriveItem[],
      target: string,
      { undoable, keepBoth, filed }: { undoable: boolean; keepBoth: boolean; filed: () => void },
    ) => {
      const transfer = showTransfer(
        items.length === 1 ? `Moving ${items[0]?.name}` : `Moving ${items.length} items`,
      );
      const urls = items.map((item) => item.url);
      const result = await refreshAfter(
        client,
        invalidate,
        [
          ...urls,
          ...items.map((item) => childUrl(target, nameOf(item.url), item.kind === "folder")),
        ],
        (tracked) => moveItems(tracked, items, target, { keepBoth, signal: transfer.watch.signal }),
        (result) => {
          leavingOf(client).back(result.done.map(({ to }) => to));
          retargetDetails(result.done);
        },
        transfer.watch,
      ).finally(transfer.end);
      const failures = result.failed.filter(({ error }) => !wasCancelled(error));
      if (transfer.cancelled() && result.done.length === 0 && failures.length === 0)
        toast("Nothing was moved");
      await followHistory(result.done);
      // A star follows the item; leaving it on the old URL would star a replacement.
      updatePrefs((current) => repointPrefs(current, result.done));
      const label = folderLabel(target, driveRoot);
      if (failures.length > 0) {
        if (result.done.length > 0)
          toast.error(`Moved ${result.done.length} of ${items.length} items`);
        const taken = failures.filter(({ url, error }) =>
          isNameTaken(error, childUrl(target, nameOf(url), url.endsWith("/"))),
        );
        for (const failure of failures)
          if (!taken.includes(failure))
            reportFailure(failure.error, "Couldn't move", client, invalidate);
        // Nothing was moved or replaced: the person chooses whether to keep both.
        const waiting = items.filter((item) => taken.some(({ url }) => url === item.url));
        const [only] = waiting;
        if (only)
          toast.error(
            waiting.length === 1
              ? `${label} already has ${nameOf(only.url)}`
              : `${label} already has ${waiting.length} of these names`,
            {
              action: {
                label: "Keep both",
                onClick: () =>
                  void moveRef.current?.(waiting, target, { undoable, keepBoth: true }),
              },
            },
          );
      }
      if (result.done.length === 0) return result;
      const undo = result.done;
      const canUndo = undoable && undo.every(({ identity }) => canReverse(identity));
      // A bookmark can enter a shared folder through Move to or drag and drop.
      // Include only completed moves, using the actual destination after Keep both.
      const pointers = new Map(items.filter((item) => item.target).map((item) => [item.url, item]));
      const added: FolderDocument[] = [];
      for (const { from, to } of result.done) {
        const item = pointers.get(from);
        if (!item?.target || !isShortcut(to)) continue;
        const app = appOfDocument(item.target, session.storageUrl);
        if (app) added.push({ url: item.target, app, name: item.name, shortcut: to });
      }
      if (added.length) await offerPlacement(session, target, added, { moved: true });
      const first = result.done[0];
      const message =
        result.done.length === 1 && first
          ? `Moved ${pointers.get(first.from)?.name ?? nameOf(first.from)} to ${label}`
          : `Moved ${result.done.length} items to ${label}`;
      const stopped = result.failed.length - failures.length;
      offerUndo(
        stopped ? `${message}. ${countWasnt(stopped)} moved` : message,
        canUndo ? () => undoMoves(undo, "move") : undefined,
        {
          show: toast.success,
        },
      );
      if (canUndo) filed();
      return result;
    },
    [
      client,
      driveRoot,
      invalidate,
      updatePrefs,
      retargetDetails,
      followHistory,
      session,
      undoMoves,
      offerUndo,
    ],
  );
  const move = useCallback(
    async (
      items: readonly DriveItem[],
      target: string,
      { undoable = true, keepBoth = false } = {},
    ) => {
      if (!rules.canMove(items)) return void toast.error(rules.whyNotMove(items));
      if (!rules.canAddTo(target)) return void toast.error("Items can't be moved here from Drive");
      return leavingOf(client).run(
        items,
        (filed) => moveListed(items, target, { undoable, keepBoth, filed }),
        (result) => result.done.map(({ from }) => from),
        { undoable },
      );
    },
    [client, rules, moveListed],
  );
  const moveRef = useRef<typeof move>(undefined);
  useLayoutEffect(() => {
    moveRef.current = move;
  }, [move]);

  /** A document's name is its title, which its app changes. */
  const retitle = useCallback(
    async (
      item: DriveItem,
      app: ManagedApp,
      title: string,
      { undoing = false } = {},
    ): Promise<boolean> => {
      const { url } = subjectOf(item);
      const transfer = showTransfer(`Renaming ${item.name}`, QUIET_MS, { stoppable: false });
      try {
        const { renameDocument } = await import("./document-work");
        await renameDocument(session, app, url, title);
        noteTitle(client, url, title);
        if (!undoing)
          offerUndo(
            `Renamed to ${title}`,
            () => retitle({ ...item, name: title }, app, item.name, { undoing: true }),
            { show: toast.success },
          );
        return true;
      } catch (error) {
        toast.error(errorMessage(error, "Couldn't rename"));
        return false;
      } finally {
        transfer.end();
        invalidate(url);
        if (item.url !== url) invalidate(item.url);
      }
    },
    [client, session, invalidate, offerUndo],
  );

  const renameKnown = useCallback(
    async (item: DriveItem, name: string, onRefused: (message: string) => void = toast.error) => {
      const app = managedBy(item, session.storageUrl);
      if (app) return (await retitle(item, app, name.trim())) ? item.url : undefined;
      if (!rules.canMove([item])) return void toast.error(rules.whyNotMove([item]));
      let transfer: TransferProgress | undefined;
      try {
        let identity: MoveResult | undefined;
        transfer = item.kind === "folder" ? showTransfer(`Renaming ${item.name}`) : undefined;
        const url = await refreshAfter(
          client,
          invalidate,
          [item.url],
          (tracked) =>
            renameItem(tracked, item, name, (moved) => {
              identity = moved;
            }),
          (url) => retargetDetails([{ from: item.url, to: url }]),
          transfer?.watch,
        );
        if (url !== item.url) {
          await followHistory([{ from: item.url, to: url }]);
          updatePrefs((current) => repointPrefs(current, [{ from: item.url, to: url }]));
          const undo = identity && canReverse(identity) ? identity : undefined;
          const message = `Renamed to ${nameOf(url)}`;
          if (undo)
            offerUndo(
              message,
              () => undoMoves([{ from: item.url, to: url, identity: undo }], "rename"),
              { show: toast.success },
            );
          else toast.success(message);
        }
        return url;
      } catch (error) {
        const parent = parentOf(item.url);
        if (wasCancelled(error)) toast(`${item.name} keeps its name`);
        else if (
          parent &&
          isNameTaken(error, childUrl(parent, name.trim(), item.kind === "folder"))
        )
          onRefused(`There is already an item named ${name.trim()} here`);
        else if (deletionPending(error) || error instanceof DrivePartialFailureError)
          reportFailure(error, "Couldn't rename", client, invalidate);
        else onRefused(errorMessage(error, "Couldn't rename"));
        return undefined;
      } finally {
        transfer?.end();
      }
    },
    [
      client,
      session.storageUrl,
      invalidate,
      updatePrefs,
      rules,
      retitle,
      retargetDetails,
      followHistory,
      undoMoves,
      offerUndo,
    ],
  );
  const rename = useCallback(
    async (row: DriveItem, name: string, onRefused?: (message: string) => void) =>
      whenItemKnown(row, (item) => renameKnown(item, name, onRefused)),
    [whenItemKnown, renameKnown],
  );

  /** Put documents into a folder. They stay in their apps; the folder shows them too. */
  const place = useCallback(
    async (items: readonly DriveItem[], folder: string, { quiet = false, undo = false } = {}) => {
      if (!rules.canAddTo(folder)) return void toast.error("Items can't be added here from Drive");
      const placed: string[] = [];
      const added: FolderDocument[] = [];
      let already = 0;
      let failure: unknown;
      for (const item of items) {
        try {
          const url = item.target ?? item.url;
          const made = await placeDocument(client, folder, { url, title: item.name });
          if (made.already) already += 1;
          else {
            placed.push(made.url);
            const app = appOfDocument(url, session.storageUrl);
            if (app) added.push({ url, app, name: item.name, shortcut: made.url });
          }
          leavingOf(client).back([made.url]);
          invalidate(made.url);
        } catch (error) {
          failure ??= error;
        }
      }
      if (failure !== undefined)
        toast.error(errorMessage(failure, `Couldn't add to ${folderLabel(folder, driveRoot)}`));
      if (failure !== undefined && placed.length + already === 0) return undefined;
      const [first] = items;
      const label = folderLabel(folder, driveRoot);
      // This also runs for a quiet copy or a new spreadsheet or presentation, before
      // navigation takes the person out of Drive. Existing shortcuts don't invite anyone.
      // Undo just restores the pointer. It must leave the previous sharing alone.
      if (!undo) await offerPlacement(session, folder, added);
      if (quiet || !first || placed.length + already === 0) return placed;
      if (placed.length === 0)
        toast(`${label} already has ${items.length === 1 ? first.name : "them"}`);
      else
        toast.success(
          placed.length === 1 && items.length === 1
            ? `Added ${first.name} to ${label}`
            : `Added ${placed.length} documents to ${label}`,
        );
      return placed;
    },
    [client, rules, driveRoot, invalidate, session],
  );

  /** A new spreadsheet or presentation, in this folder when there is one. Answers its page. */
  const createDocument = useCallback(
    async (app: Exclude<ManagedApp, "docs">, folder: string | undefined) => {
      const what = documentNoun(app).toLowerCase();
      const note = toast.loading(`Creating your ${what}…`);
      try {
        const work = await import("./document-work");
        const url = await work.createDocument(session, app);
        invalidate(url);
        toast.dismiss(note);
        if (folder)
          await place([{ url, name: `Untitled ${what}`, kind: "file", app }], folder, {
            quiet: true,
          });
        if (session.active?.() !== false && mayLeavePreview()) router.push(documentHref(app, url));
      } catch (error) {
        toast.error(errorMessage(error, `Couldn't create this ${what}`));
      } finally {
        toast.dismiss(note);
      }
    },
    [session, invalidate, place, mayLeavePreview, router],
  );

  const copyItems = useCallback(
    (items: readonly DriveItem[]) => {
      if (!rules.canMove(items)) return void toast.error(rules.whyNotMove(items));
      copyDriveItems(client, items);
      const [first] = items;
      toast(items.length === 1 && first ? `Copied ${first.name}` : `Copied ${items.length} items`, {
        description: "Paste in any of your folders to make a copy",
      });
    },
    [client, rules],
  );

  /** A copy keeps its source's access, wherever it lands, so say when others can open it. */
  const noteSharedCopies = useCallback(
    async (urls: readonly string[]) => {
      const shared = (
        await mapConcurrent(urls, async (url) => {
          try {
            const { state, contentsDiffer } = await loadSharing(session, url);
            return contentsDiffer || !isPrivate(state, session.webId) ? [url] : [];
          } catch {
            // The copy was made. Not knowing who can open it is no reason to report a failure.
            return [];
          }
        })
      ).flat();
      const [url] = shared;
      if (!url) return;
      const one = shared.length === 1;
      toast(one ? `${nameOf(url)} is shared` : `${shared.length} of the copies are shared`, {
        description: `People who can open the ${one ? "original" : "originals"} can open the ${one ? "copy" : "copies"} too.`,
        duration: 8000,
        ...(one
          ? {
              action: {
                label: "Change access",
                onClick: () =>
                  share({ url, name: nameOf(url), kind: url.endsWith("/") ? "folder" : "file" }),
              },
            }
          : {}),
      });
    },
    [session, share],
  );

  const copyManaged = useCallback(
    async (item: DriveItem, app: ManagedApp, into?: string, quiet = false) => {
      const transfer = showTransfer(`Copying ${item.name}`, 0, { stoppable: false });
      try {
        const work = await import("./document-work");
        const { url, title, missing } = await work.copyDocument(
          session,
          app,
          subjectOf(item).url,
          item.name,
        );
        invalidate(url);
        const folder = into ?? (item.target ? parentOf(item.url) : undefined);
        const row = folder
          ? (await place([{ url, name: title, kind: "file", app }], folder, { quiet: true }))?.[0]
          : undefined;
        const lost = folder !== undefined && row === undefined;
        const said = lost
          ? `Copied ${item.name}, but the copy isn't in ${folderLabel(folder, driveRoot)}`
          : `Copied ${item.name}`;
        if (quiet && !lost && !missing) return row ?? url;
        toast.success(said, {
          action: { label: "Open", onClick: () => router.push(documentHref(app, url)) },
          ...(missing
            ? {
                description: `${missing === 1 ? "1 picture" : `${missing} pictures`} couldn't be copied and may stop showing.`,
              }
            : {}),
        });
        return row ?? url;
      } catch (error) {
        toast.error(errorMessage(error, "Couldn't make a copy"));
        return undefined;
      } finally {
        transfer.end();
      }
    },
    [session, driveRoot, invalidate, place, router],
  );

  const makeCopyKnown = useCallback(
    async (item: DriveItem, folder?: string, { quiet = false } = {}) => {
      const app = managedBy(item, session.storageUrl);
      if (folder && !rules.canAddTo(folder))
        return void toast.error("Items can't be pasted here from Drive");
      if (app) return copyManaged(item, app, folder, quiet);
      // A note is copied in Notes. Here the other folder shows it too.
      if (item.target && folder) return (await place([item], folder, { quiet }))?.[0];
      if (!rules.canMove([item])) return void toast.error(rules.whyNotMove([item]));
      // A folder is copied file by file, which can take a while.
      const transfer = showTransfer(`Copying ${item.name}`, item.kind === "folder" ? 0 : QUIET_MS);
      try {
        const url = await refreshAfter(
          client,
          invalidate,
          [item.url],
          (tracked) => (folder ? copyItem(tracked, item, folder) : copyItem(tracked, item)),
          undefined,
          transfer.watch,
        );
        // It may have the name of something that was just deleted.
        leavingOf(client).back([url]);
        if (!quiet) {
          toast.success(`Created ${nameOf(url)}`);
          void noteSharedCopies([url]);
        }
        return url;
      } catch (error) {
        if (wasCancelled(error)) toast(`${item.name} wasn't copied`);
        else reportFailure(error, "Couldn't make a copy", client, invalidate);
        return undefined;
      } finally {
        transfer.end();
      }
    },
    [client, session.storageUrl, invalidate, rules, noteSharedCopies, copyManaged, place],
  );
  const makeCopy = useCallback(
    async (row: DriveItem, folder?: string, options?: { quiet?: boolean }) =>
      whenItemKnown(row, (item) => makeCopyKnown(item, folder, options)),
    [whenItemKnown, makeCopyKnown],
  );

  /**
   * Cmd/Ctrl+V after Cmd/Ctrl+C (04-drive §8): copy each copied file and folder into `folder`,
   * one at a time so every copy sees the names the earlier ones took.
   */
  const pasteCopies = useCallback(
    async (items: readonly DriveItem[], folder: string) => {
      const copyable = items.filter(
        (item) => rules.canMove([item]) && !(item.kind === "folder" && folder.startsWith(item.url)),
      );
      const created: string[] = [];
      for (const item of copyable) {
        const url = await makeCopy(item, folder, { quiet: copyable.length > 1 });
        if (url) created.push(url);
      }
      if (copyable.length > 1 && created.length > 0)
        toast.success(created.length === 1 ? "Pasted 1 item" : `Pasted ${created.length} items`);
      if (copyable.length > 1) void noteSharedCopies(created.filter((url) => !isShortcut(url)));
      const skipped = items.length - copyable.length;
      if (skipped > 0)
        toast(skipped === 1 ? "1 item wasn't pasted" : `${skipped} items weren't pasted`, {
          description:
            "Other people's items, documents from other apps and a folder into itself can't be pasted.",
        });
      return created;
    },
    [makeCopy, rules, noteSharedCopies],
  );

  const newFolder = useCallback(
    async (parent: string, name: string, onTaken: (message: string) => void = toast.error) => {
      if (!rules.canAddTo(parent))
        return void toast.error("A folder can't be made here from Drive");
      try {
        let queued = false;
        const url = await createFolder(
          client,
          parent,
          name,
          storage
            ? {
                storage,
                onQueued: () => {
                  queued = true;
                },
              }
            : undefined,
        );
        leavingOf(client).back([url]);
        if (queued) toast.success("Saved on this device. It will sync when you're back online.");
        else {
          invalidate(url);
          toast.success(`Created ${nameOf(url)}`);
        }
        return url;
      } catch (error) {
        // A create never overwrites, so the pod refuses a taken name as it does a changed item.
        if (isNameTaken(error, childUrl(parent, name.trim(), true)))
          onTaken(`There is already a folder named ${name.trim()} here`);
        else reportFailure(error, "Couldn't create the folder", client, invalidate);
        return undefined;
      }
    },
    [client, invalidate, rules, storage],
  );

  const restore = useCallback(
    async (entries: readonly TrashEntry[], quiet = false) => {
      if (!driveRoot) return;
      // What shows a document in the folders comes back with it.
      const shown = entries.flatMap(({ original }) => [
        ...(leavingOf(client).standIns.get(original) ?? []),
      ]);
      leavingOf(client).back([...entries.map((entry) => entry.original), ...shown]);
      const folder = entries.some(
        ({ url, original }) => url.startsWith(trashFolderOf(driveRoot)) && original.endsWith("/"),
      );
      const transfer = showTransfer(
        wholesIn(entries).length === 1
          ? `Restoring ${wholesIn(entries)[0]?.name}`
          : `Restoring ${wholesIn(entries).length} items`,
        folder ? 0 : QUIET_MS,
        { stoppable: folder },
      );
      const isDeck = ({ original }: TrashEntry) =>
        managedBy({ url: original }, session.storageUrl) === "slides";
      try {
        // Otherwise it could still be closing what is shared again as soon as it is back.
        if (entries.some(isDeck)) await leavingOf(client).closing;
        const result = await refreshAfter(
          client,
          invalidate,
          entries.flatMap((entry) => [entry.url, entry.original]),
          async (tracked) => {
            const { app, server } = splitTrashEntries(entries, trashFolderOf(driveRoot));
            const empty = { done: [], failed: [] };
            const fromServer = server.length
              ? await discoverStorageServices(session).then(({ trashBatch }) =>
                  trashBatch ? restoreOnServer(trashBatch(), server) : unavailable<never>(server),
                )
              : empty;
            const fromApp =
              app.length || !server.length
                ? folder
                  ? await restoreItems(tracked, driveRoot, app, transfer.watch)
                  : await restoreItems(tracked, driveRoot, app)
                : empty;
            return mergeBatches<{ entry: TrashEntry; url: string; renamed: boolean }>(
              fromApp,
              fromServer,
            );
          },
          (result) =>
            retargetDetails(result.done.map(({ entry, url }) => ({ from: entry.url, to: url }))),
        );
        // On LWS the server restores under a new identifier: refresh where it landed (L7).
        for (const { entry, url } of result.done) if (url !== entry.original) invalidate(url);
        for (const url of shown) invalidate(url);
        tellWarnings(result);
        await followHistory(result.done.map(({ entry, url }) => ({ from: entry.url, to: url })));
        // Restoring half of a document brings the other half, which is no second item.
        const wholes = new Set(wholesIn(result.done.map(({ entry }) => entry)));
        const back = result.done.filter(({ entry }) => wholes.has(entry));
        const first = back[0];
        for (const { error } of result.failed)
          if (wasCancelled(error))
            toast("Restore stopped. Choose Restore again in Trash to finish.");
          else reportFailure(error, "Couldn't restore. Try again in a moment.", client, invalidate);
        // Quiet: who asked says so itself, except that something has another name now.
        const said = quiet && !result.done.some(({ renamed }) => renamed);
        const decks = back.filter(({ entry }) => isDeck(entry)).length;
        // A presentation's pictures were made private with it, so it doesn't come back shared.
        if (decks > 0 && (said || back.length > 1))
          toast(
            decks === 1
              ? "The presentation is only yours now"
              : "The presentations are only yours now",
            {
              description: `Share ${decks === 1 ? "it" : "them"} again to let others in.`,
            },
          );
        if (said) return result;
        if (first && back.length === 1) {
          const name = entries.find(({ url }) => url === first.entry.url)?.name ?? first.entry.name;
          const message =
            first.renamed && !documentApp({ url: first.url, kind: "file" }, session.storageUrl)
              ? `Restored as ${nameOf(first.url)}`
              : `Restored ${name}`;
          if (isDeck(first.entry))
            toast.success(message, {
              description: "Only you can open it. Share it again to let others in.",
            });
          else toast.success(message);
        } else if (back.length > 1) toast.success(`Restored ${back.length} items`);
        return result;
      } catch (error) {
        reportFailure(error, "Couldn't restore. Try again in a moment.", client, invalidate);
        return undefined;
      } finally {
        transfer.end();
      }
    },
    [client, driveRoot, invalidate, retargetDetails, followHistory, session],
  );

  /** Lets nobody else open what belongs to deleted presentations. The page asks before it closes. */
  const closeDecks = useCallback(
    (decks: readonly { url: string; name: string }[]) => {
      if (decks.length === 0) return;
      const leaving = leavingOf(client);
      hold(1);
      leaving.closing = Promise.all([
        import("./document-work").then(({ closeDeleted }) => closeDeleted(session, decks)),
        leaving.closing,
      ])
        .then(() => undefined)
        .catch((error) =>
          reportFailure(
            error,
            "People you shared the presentation with may still be able to open its pictures and comments",
            client,
            invalidate,
          ),
        )
        .finally(() => hold(-1));
    },
    [client, session, invalidate],
  );

  /** Answers with the addresses that are gone. */
  const trashListed = useCallback(
    async (rows: readonly DriveItem[], filed: () => void): Promise<readonly string[]> => {
      if (!driveRoot) return [];
      let gone: readonly string[] = [];
      let items = rows;
      /** What goes along with a document, and isn't counted or named. */
      const along = new Set<string>();
      const transfer = showTransfer(
        items.length === 1 ? `Deleting ${items[0]?.name}` : `Deleting ${items.length} items`,
        QUIET_MS,
      );
      try {
        items = await until(
          Promise.all(
            items.map(async (item): Promise<DriveItem[]> => {
              const app = managedBy(item, session.storageUrl);
              if (app === "docs") {
                const { wholeDocument } = await import("./document-work");
                const whole = await wholeDocument(client, session, item);
                for (const { url } of whole.slice(1)) along.add(url);
                return whole;
              }
              if (item.etag !== undefined) return [item];
              const found = await client.stat(item.url);
              // The storage knows a document's file name, and the listing its title.
              return [{ ...item, ...found, ...(app ? { name: item.name } : {}) }];
            }),
          ).then((all) => all.flat()),
          transfer.watch.signal,
        );
        const result = await refreshAfter(
          client,
          invalidate,
          [...items.map((item) => item.url), trashFolderOf(driveRoot)],
          async (tracked) => {
            // The storage's own TrashService when it has one (04-drive §6 `trash`).
            const services = await discoverStorageServices(session);
            // Before keeping the item itself, Drive asks once more about a trash it couldn't reach.
            const { trash: server } = services.failed
              ? await discoverStorageServices(session)
              : services;
            return server
              ? trashOnServer(tracked, server, items, { webId: session.webId })
              : trashItems(tracked, driveRoot, items, {
                  webId: session.webId,
                  signal: transfer.watch.signal,
                  ...(items.some(({ kind }) => kind === "folder") ? { watch: transfer.watch } : {}),
                });
          },
          undefined,
          transfer.watch,
        );
        transfer.end();
        gone = result.done.map((entry) => entry.original);
        const done = result.done.filter((entry) => !along.has(entry.original));
        const decks = done.filter(
          ({ original }) => managedBy({ url: original }, session.storageUrl) === "slides",
        );
        closeDecks(decks.map(({ original, name }) => ({ url: original, name })));
        // A new file at the old URL must not inherit this history; it stays with the trashed copy.
        await followHistory(result.done.map((entry) => ({ from: entry.original, to: entry.url })));
        tellWarnings(result);
        const stopped = result.failed.filter(({ error }) => wasCancelled(error));
        const first = done[0] ?? result.done[0];
        if (!first && stopped[0])
          toast(
            `${stopped.length === 1 ? `${nameOf(stopped[0].url)} wasn't` : countWasnt(stopped.length)} deleted`,
          );
        for (const { url, error: failure } of result.failed) {
          if (wasCancelled(failure)) continue;
          if (failure instanceof DriveAccessError && !deletionPending(failure)) {
            toast.error(errorMessage(failure), {
              action: {
                label: "Delete forever",
                onClick: () =>
                  openDialog({
                    kind: "delete-source",
                    items: items.filter((item) => item.url === url),
                  }),
              },
            });
          } else
            reportFailure(failure, "Couldn't delete. Try again in a moment.", client, invalidate);
        }
        if (!first) return gone;
        const message =
          done.length <= 1 ? `Deleted '${first.name}'` : `Deleted ${done.length} items`;
        offerUndo(
          stopped.length ? `${message}. ${countWasnt(stopped.length)} deleted` : message,
          result.warnings?.length
            ? undefined
            : async ({ quiet }) => {
                const back = await restore(result.done, quiet);
                return back?.failed.length === 0;
              },
          {
            description: items.some((item) => isCheckedTag(item.etag))
              ? explainCheckedMove()
              : undefined,
          },
        );
        if (!result.warnings?.length) filed();
      } catch (error) {
        if (wasCancelled(error)) toast("Nothing was deleted");
        else toast.error(errorMessage(error, "Couldn't delete. Try again in a moment."));
      } finally {
        transfer.end();
      }
      return gone;
    },
    [
      client,
      driveRoot,
      invalidate,
      restore,
      session,
      openDialog,
      followHistory,
      offerUndo,
      closeDecks,
    ],
  );

  const trashKnown = useCallback(
    async (rows: readonly DriveItem[]) => {
      if (!driveRoot || rows.length === 0) return;
      if (!rules.canDelete(rows)) return void toast.error(rules.whyNotDelete(rows));
      // A document in a folder is the document itself. The file that put it there stays behind,
      // out of sight, so that the document is in the folder again when it comes back.
      const items = [
        ...new Map(
          rows
            .map((row) => (managedBy(row, session.storageUrl) ? subjectOf(row) : row))
            .map((item) => [item.url, item]),
        ).values(),
      ];
      const shortcuts = rows.filter((row) => !items.some(({ url }) => url === row.url));
      const { standIns } = leavingOf(client);
      for (const { url, target } of shortcuts)
        if (target) standIns.set(target, (standIns.get(target) ?? new Set()).add(url));
      await leavingOf(client).run(
        [...items, ...shortcuts],
        (filed) => trashListed(items, filed),
        (gone) => [
          ...gone,
          ...shortcuts.flatMap(({ url, target }) => (target && gone.includes(target) ? [url] : [])),
        ],
      );
      // Their folder has to notice that what they stand for is gone.
      for (const { url } of shortcuts) invalidate(url);
    },
    [client, driveRoot, session.storageUrl, rules, trashListed, invalidate],
  );
  const trash = useCallback(
    async (rows: readonly DriveItem[]) => whenKnown(rows, trashKnown),
    [whenKnown, trashKnown],
  );

  /** Take a document out of a folder. It stays in its app, and in any other folder. */
  const unplace = useCallback(
    async (items: readonly DriveItem[]) => {
      const placed = items.filter((item) => item.target);
      const [first] = placed;
      if (!first || !rules.canMove(placed)) return;
      const folder = folderLabel(parentOf(first.url) ?? first.url, driveRoot);
      const removed: DriveItem[] = [];
      const back = async () => {
        const results = await Promise.all(
          removed.map((item) =>
            place([item], parentOf(item.url) as string, { quiet: true, undo: true }),
          ),
        );
        return results.every((made) => made !== undefined);
      };
      await leavingOf(client).run(
        placed,
        async (filed) => {
          const gone: string[] = [];
          for (const item of placed) {
            try {
              await removePlacement(client, item);
              gone.push(item.url);
              removed.push(item);
            } catch (error) {
              reportFailure(error, `Couldn't remove ${item.name}`, client, invalidate);
            } finally {
              invalidate(item.url);
            }
          }
          if (gone.length > 0) {
            const what = removed.length === 1 ? removed[0]?.name : `${removed.length} documents`;
            offerUndo(`Removed ${what} from ${folder}`, back);
            filed();
          }
          return gone;
        },
        (gone) => gone,
      );
    },
    [client, driveRoot, invalidate, offerUndo, place, rules],
  );

  const removeForever = useCallback(
    async (entries: readonly TrashEntry[]) => {
      if (!driveRoot) return;
      const result = await refreshAfter(
        client,
        invalidate,
        entries.map((entry) => entry.url),
        async (tracked): Promise<BatchResult<TrashEntry>> => {
          const { app, server } = splitTrashEntries(entries, trashFolderOf(driveRoot));
          const empty = { done: [], failed: [] };
          const fromServer = server.length
            ? await discoverStorageServices(session).then(({ trashBatch }) =>
                trashBatch ? purgeOnServer(trashBatch(), server) : unavailable<TrashEntry>(server),
              )
            : empty;
          const fromApp =
            app.length || !server.length ? await deleteForever(tracked, driveRoot, app) : empty;
          return mergeBatches(fromApp, fromServer);
        },
      );
      tellWarnings(result);
      await forgetHistory(result.done.map((entry) => entry.url));
      if (result.done.length) {
        const absent = await confirmedAbsent(
          client,
          result.done.flatMap((entry) => [entry.original, entry.url]),
        );
        updatePrefs((prefs) => pruneDeleted(prefs, absent));
      }
      for (const { error } of result.failed)
        reportFailure(error, "Couldn't delete. Try again in a moment.", client, invalidate);
      if (result.done.length > 0) toast.success("Deleted for ever");
      return result;
    },
    [client, driveRoot, invalidate, updatePrefs, forgetHistory, session],
  );

  const removeSourcesForever = useCallback(
    async (items: readonly DriveItem[]) => {
      if (!rules.canDelete(items)) return void toast.error(rules.whyNotDelete(items));
      const done: DriveItem[] = [];
      for (const item of items) {
        try {
          if (!item.etag || item.etag.startsWith("W/"))
            throw new Error(
              "This item has no confirmed version. Refresh and confirm deletion again.",
            );
          await client.remove(item.url, {
            recursive: item.kind === "folder",
            ifMatch: item.etag,
            ...(item.verifyHeaders ? { verifyHeaders: item.verifyHeaders } : {}),
          });
          done.push(item);
        } catch (error) {
          reportFailure(error, "Couldn't delete. Try again in a moment.", client, invalidate);
        } finally {
          invalidate(item.url);
        }
      }
      closeDecks(done.filter((item) => managedBy(item, session.storageUrl) === "slides"));
      await forgetHistory(done.map(({ url }) => url));
      if (done.length) {
        const absent = await confirmedAbsent(
          client,
          done.map(({ url }) => url),
        );
        updatePrefs((prefs) => pruneDeleted(prefs, absent));
        toast.success("Deleted for ever");
      }
      return { done };
    },
    [client, session.storageUrl, invalidate, rules, updatePrefs, forgetHistory, closeDecks],
  );

  return {
    starred,
    isStarred,
    colours,
    setFolderColour,
    open,
    download,
    downloadZip,
    copyLink,
    share,
    toggleStar,
    move,
    rename,
    copyItems,
    makeCopy,
    pasteCopies,
    newFolder,
    place,
    unplace,
    createDocument,
    trash,
    restore,
    removeForever,
    removeSourcesForever,
  };
}

export type DriveActions = ReturnType<typeof useDriveActions>;

/** A deleted recovery copy says nothing about the resource at its original URL. */
async function confirmedAbsent(client: DriveClient, urls: readonly string[]): Promise<string[]> {
  const absent = await Promise.all(
    urls.map(async (url) => {
      try {
        await client.stat(url);
        return [];
      } catch (error) {
        // Unreadable resources and failed reads keep all of their preferences.
        return isMissingItem(error) ? [url] : [];
      }
    }),
  );
  return absent.flat();
}
