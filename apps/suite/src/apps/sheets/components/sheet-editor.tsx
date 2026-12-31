// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AppIcon,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  EditableText,
  IconButton,
  Textarea,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  toast,
} from "@jeswr/suite-ui";
import { ArrowLeft, BarChart3, Check, Share2, Star } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTheme } from "next-themes";
import {
  type ComponentProps,
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { OpenWithAccount } from "@/components/open-with-account";
import { SaveTemplateDialog } from "@/components/templates/save-template-dialog";
import { TemplatePicker } from "@/components/templates/template-picker";
import { PrivateContainerError } from "@/lib/private-container-error";
import { usePodSessionState } from "@/lib/session/pod-session";
import { AppFrame } from "@/shell/app-frame";
import { AskForAccess } from "@/shell/share/ask-for-access";
import { setDocumentTitle } from "../../../shell/lib/document-title";
import { useConnectionState } from "../../../shell/sync/connection-state";
import { useNeedsConnection } from "../../../shell/sync/requires-online";
import { useForeignOwner } from "../../drive/state/foreign-owner";
import { useDrivePreferences } from "../../drive/state/prefs";
import { useKeepTyping } from "../hooks/use-keep-typing";
import { useMedia } from "../hooks/use-media";
import { useWorkbook } from "../hooks/use-workbook";
import { formatAge } from "../lib/age";
import { answerSource } from "../lib/answer-source";
import type { SaveStatus } from "../lib/autosave";
import { copiedVersion, type PrivateVersion } from "../lib/collaboration/device-copies";
import type { WorkbookCollaboration } from "../lib/collaboration/persistence";
import type { CellAnchor } from "../lib/comments/selector";
import {
  PrivateWorkbookError,
  type SheetEngine,
  type Snapshot,
  type SnapshotSaved,
  WorkbookLinkError,
  WorkbookNotFoundError,
} from "../lib/contract";
import { fileDelimiter, importTitle, readDelimitedText } from "../lib/csv/import";
import { downloadAsExcel, saveFile } from "../lib/download";
import { loadEngine } from "../lib/engine";
import { easeLists } from "../lib/engine/lists";
import { GRID_CELL, GRID_NOTE, nameButtons } from "../lib/engine/names";
import { respoken } from "../lib/engine/speech";
import { rememberWorkbook } from "../lib/opened-shared";
import { painted } from "../lib/pause";
import { pendingSaves } from "../lib/pending-saves";
import { COMMENT_KEYS } from "../lib/shortcuts";
import { shownList } from "../lib/shown-list";
import { csvImportFailure } from "../lib/univer-spike/csv";
import { cellIn } from "../lib/versions/cell-history";
import { LIMITS, XlsxImportError } from "../lib/xlsx/common";
import { useWorkbookService } from "../state/service";
import { type CommentActions, WorkbookComments } from "./cell-comments";
import type { ChartActions } from "./chart-workspace";
import { type DataPanel, useDataTools } from "./data-tools";
import { FilterViews, type ViewActions } from "./filter-views";
import { tellLeftOut } from "./left-out";
import { Preparing } from "./preparing";
import type { PrintActions } from "./print-workbook";
import { ShareWorkbook } from "./share-workbook";
import { DataMenus, type MenuEntry } from "./sheet-data-menus";
import { SheetPresence } from "./sheet-presence";
import { SheetToolbar } from "./sheet-toolbar";
import { SheetsSidebar, workbookHref } from "./sheets-sidebar";
import {
  SheetNotFound,
  SheetsAccessNotice,
  SheetsLoadError,
  type ViewOnlyReason,
  workbookLoadCategory,
} from "./sheets-states";
import { SheetsShortcutHelp } from "./shortcut-help";
import { trashWithUndo } from "./trash-actions";
import "@univerjs/preset-sheets-sort/lib/index.css";
import "@univerjs/preset-sheets-filter/lib/index.css";
import "@univerjs/preset-sheets-find-replace/lib/index.css";
import "@univerjs/preset-sheets-hyper-link/lib/index.css";
import "@univerjs/preset-sheets-core/lib/index.css";
import "@univerjs/preset-sheets-conditional-formatting/lib/index.css";
import "@univerjs/preset-sheets-data-validation/lib/index.css";

const ChartWorkspace = lazy(() =>
  import("./chart-workspace").then((module) => ({ default: module.ChartWorkspace })),
);

const FormAnswersDialog = lazy(() =>
  import("./form-answers-dialog").then((module) => ({ default: module.FormAnswersDialog })),
);

const PrintWorkbook = lazy(() =>
  import("./print-workbook").then((module) => ({ default: module.PrintWorkbook })),
);

const CellHistory = lazy(() =>
  import("./cell-history").then((module) => ({ default: module.CellHistory })),
);

const SheetVersionHistory = lazy(() =>
  import("./version-history").then((module) => ({ default: module.SheetVersionHistory })),
);

declare global {
  interface Window {
    // biome-ignore lint/style/useNamingConvention: explicitly contracted development fixture
    __sheetsEngine?: SheetEngine;
  }
}

/** While a cell holds text that is not in the workbook yet. */
const TYPING = "Not saved yet";
const statusText: Record<SaveStatus, string> = {
  saved: "Saved to your pod",
  saving: "Saving…",
  unsaved: "Unsaved changes",
  offline: "Offline. Changes will save when you reconnect",
  conflict: "Unsaved changes",
  error: "Couldn't save",
};

/** The time can change without a new save. Do not announce it again every minute. */
function SavedAge({ modified }: { modified: Date }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  const age = formatAge(modified, Math.max(now, modified.getTime()));
  return (
    <time
      className="sht-save-age"
      dateTime={modified.toISOString()}
      title={modified.toLocaleString()}
    >
      · {age === "Just now" ? "just now" : age}
    </time>
  );
}

export { SheetNotFound } from "./sheets-states";

/** Too narrow for the menu bar, or for a panel beside the grid without being asked. */
const NARROW = "(max-width: 1023px)";

/** Whether a key would change a cell, rather than move around or reach the browser. */
function editsCell({ key, ctrlKey, metaKey }: KeyboardEvent): boolean {
  if (ctrlKey || metaKey) return /^[vxzybiu]$/i.test(key);
  return key.length === 1 || ["Enter", "Backspace", "Delete", "F2", "Process"].includes(key);
}

/** Access read-only locks the engine and collaboration; a history lock locks only the engine. */
function applyLock(engine: SheetEngine, readOnly: boolean, locked: boolean) {
  if (locked && !readOnly) engine.setReadOnly(true, false);
  else engine.setReadOnly(readOnly);
}

/** What opening the edit log found. */
interface LogAccess {
  /** The owner's pod refused the first write. */
  refused: boolean;
  /** Edits from an earlier visit that it refused too. */
  unsent: boolean;
  /** Someone else's workbook that has no log until it is saved. */
  unlogged: boolean;
}

function Grid({
  container,
  snapshot,
  revision,
  onChange,
  onFollow,
  onSaved,
  engineRef,
  onReady,
  readOnly,
  collaborative,
  locked,
  preparing,
  offlineCopy,
  onMounted,
  onStale,
  onStored,
  onAccess,
}: {
  container: string;
  snapshot: Snapshot;
  revision: string;
  onChange: (read: () => Snapshot) => void;
  /** How to read what the grid shows, before anything here has changed it. */
  onFollow: (read: () => Snapshot, beforeLock: () => void) => void;
  onSaved: (listener: SnapshotSaved) => (() => void) | undefined;
  engineRef: { current: SheetEngine | null };
  onReady: (engine: SheetEngine | null, log?: WorkbookCollaboration) => void;
  /** The workbook's real access. Only this decides how collaboration is built. */
  readOnly: boolean;
  /** False when the edit log can't be used: unsaved edits kept after losing access. */
  collaborative: boolean;
  /** A UI-only editing lock (version history). It never changes collaboration access. */
  locked: boolean;
  /** Comments are still being placed on their cells, and the engine refuses edits until they are. */
  preparing: boolean;
  /** This device's stored copy, shown without a connection: no collaboration log is opened. */
  offlineCopy: boolean;
  /** The workbook instance id this grid opened for, and whether it is bound to a cell log. */
  onMounted: (instanceId: string | undefined, logged: boolean) => void;
  /** This grid's collaboration was retired: the workbook was restored or deleted elsewhere. */
  onStale: () => void;
  /** The workbook file changed on the pod; `revision` identifies the new one. */
  onStored: (revision: string) => void;
  onAccess: (found: LogAccess) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  // Written to directly: drawing this component again for every cell would slow the arrow keys.
  const spoken = useRef<HTMLDivElement>(null);
  const here = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!host.current) return;
    const { current } = host;
    const eased = [nameButtons, easeLists].map((ease) => ease(current));
    return () => {
      for (const each of eased) each.dispose();
    };
  }, []);
  const service = useWorkbookService();
  const latestSnapshot = useRef({ snapshot, revision });
  latestSnapshot.current = { snapshot, revision };
  const { resolvedTheme } = useTheme();
  const dark = useRef(resolvedTheme === "dark");
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState<string>();
  const [localMirrorUnavailable, setLocalMirrorUnavailable] = useState(false);
  const [skippedUpdates, setSkippedUpdates] = useState(0);
  const [attempt, setAttempt] = useState(0);
  // Set when members of the update log could not be read: the grid may show older cells
  // than workbook.json, so it stays read-only until the user chooses to continue.
  const [held, setHeld] = useState(false);
  const heldRef = useRef(false);
  const staleRef = useRef(onStale);
  staleRef.current = onStale;
  const mountedRef = useRef(onMounted);
  mountedRef.current = onMounted;
  const access = useRef(readOnly);
  access.current = readOnly;
  const stored = useRef(offlineCopy);
  stored.current = offlineCopy;
  const viewOnly = useRef(readOnly || locked || held);
  viewOnly.current = readOnly || locked || heldRef.current;
  const hold = (value: boolean) => {
    heldRef.current = value;
    viewOnly.current = access.current || locked || value;
    setHeld(value);
  };
  useEffect(() => {
    if (engineRef.current) applyLock(engineRef.current, readOnly, locked || held);
  }, [readOnly, locked, held, engineRef]);
  // A collaboration built for a viewer never seeded an empty log nor opened the local mirror.
  // If Write arrives while it is mounted, remount: the new collaboration takes the writable
  // open path (create-only seed, offline mirror) instead of unlocking the viewer's (sst-bp7e F6).
  const builtReadOnly = useRef<boolean | undefined>(undefined);
  useEffect(() => {
    if (!readOnly && builtReadOnly.current === true) {
      builtReadOnly.current = undefined;
      setAttempt((value) => value + 1);
    }
  }, [readOnly]);
  useEffect(() => {
    dark.current = resolvedTheme === "dark";
    engineRef.current?.setDark(dark.current);
  }, [resolvedTheme, engineRef]);
  // The engine's own editor sits outside the grid's element and takes focus as it mounts, so keys
  // are held back at the document. (Making the grid `inert` stops the engine typing for good.)
  useEffect(() => {
    if (!preparing) return;
    const hold = (event: KeyboardEvent) => {
      const target = event.target instanceof Element ? event.target : undefined;
      if (!target?.closest('[data-u-comp="editor"], .sht-univer') || !editsCell(event)) return;
      event.preventDefault();
      event.stopPropagation();
    };
    document.addEventListener("keydown", hold, true);
    return () => document.removeEventListener("keydown", hold, true);
  }, [preparing]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt explicitly retries the engine mount
  useEffect(() => {
    let live = true;
    let engine: SheetEngine | undefined;
    let unsubscribe: (() => void) | undefined;
    let unsubscribeSaved: (() => void) | undefined;
    let collaboration: Awaited<ReturnType<NonNullable<typeof service.collaborate>>> | undefined;
    setFailed(undefined);
    setReady(false);
    setLocalMirrorUnavailable(false);
    setSkippedUpdates(0);
    heldRef.current = false;
    setHeld(false);
    let unsubscribeStored: (() => void) | undefined;
    let unsubscribeStale: (() => void) | undefined;
    let unsubscribeSkipped: (() => void) | undefined;
    let unsubscribeRefused: (() => void) | undefined;
    void (async () => {
      const mount = await loadEngine();
      if (!live || !host.current) return;
      const viewer = access.current;
      collaboration =
        collaborative && !stored.current
          ? await service.collaborate?.(container, latestSnapshot.current.snapshot, viewer, true)
          : undefined;
      // A superseded mount that resolves late must not overwrite the live mount's value.
      const unlogged = collaborative && !viewer && !stored.current && !collaboration;
      if (live) {
        builtReadOnly.current = collaboration ? viewer || collaboration.readOnly : undefined;
        if (!viewer && collaboration?.readOnly) {
          // The mount may finish before React commits the access change.
          access.current = true;
          viewOnly.current = true;
        }
        onAccess({
          refused: !viewer && collaboration?.readOnly === true,
          unsent: collaboration?.unsent === true,
          unlogged,
        });
      }
      // Write arrived while the viewer's collaboration was opening.
      if (live && viewer && collaboration && !access.current) {
        builtReadOnly.current = undefined;
        setAttempt((value) => value + 1);
      }
      if (!live) {
        await collaboration?.destroy();
        return;
      }
      // Without a log, edits have no copy on this device either.
      setLocalMirrorUnavailable(unlogged || collaboration?.localMirrorUnavailable === true);
      const skipped = collaboration?.skippedUpdates ?? 0;
      setSkippedUpdates(skipped);
      if (skipped > 0 && !access.current) {
        heldRef.current = true;
        viewOnly.current = true;
        setHeld(true);
      }
      mountedRef.current(
        latestSnapshot.current.snapshot.id as string | undefined,
        collaboration !== undefined,
      );
      unsubscribeStored = collaboration?.onStored?.(onStored);
      unsubscribeStale = collaboration?.onRetired?.(() => {
        if (live) staleRef.current();
      });
      unsubscribeRefused = collaboration?.onRefused?.(() => {
        if (!live || access.current) return;
        onAccess({ refused: true, unsent: collaboration?.unsent === true, unlogged: false });
      });
      unsubscribeSkipped = collaboration?.onSkipped?.((total) => {
        if (!live) return;
        // Once editing is paused, nothing typed can be saved.
        engine?.commitEdit?.();
        setSkippedUpdates(total);
        if (!access.current) {
          heldRef.current = true;
          viewOnly.current = true;
          setHeld(true);
        }
      });
      engine = await mount(host.current, {
        collaboration,
        snapshot: collaboration?.recoveredSnapshot ?? latestSnapshot.current.snapshot,
        workbookRevision: latestSnapshot.current.revision,
        dark: dark.current,
        compact: matchMedia("(max-width: 639px)").matches,
        readOnly: viewOnly.current,
        commentsLoading: true,
        speech: {
          say: (text) => {
            if (spoken.current)
              spoken.current.textContent = respoken(spoken.current.textContent, text);
          },
          here: (text) => {
            if (here.current) here.current.textContent = `${text}.`;
          },
        },
        onLinkRefused: () =>
          toast.error("That link can't be used. Enter a web address or an email address."),
      });
      if (!live) {
        engine.dispose();
        return;
      }
      engineRef.current = engine;
      onReady(engine, collaboration);
      engine.setDark(dark.current);
      applyLock(engine, access.current, viewOnly.current && !access.current);
      const active = engine;
      unsubscribeSaved = onSaved((data, savedRevision) =>
        active.setWorkbookRevision?.(savedRevision, data),
      );
      onFollow(
        () => active.snapshot(),
        () => {
          if (!live) return;
          // Block appends before finishing the cell, while the writer can
          // still take a snapshot for this device.
          if (collaboration) collaboration.readOnly = true;
          if (active.commitEdit?.()) onChange(() => active.snapshot());
        },
      );
      unsubscribe = engine.onChange((origin) => {
        if (!viewOnly.current && origin !== "elsewhere") onChange(() => active.snapshot());
      });
      if (process.env.NEXT_PUBLIC_DEV_FIXTURES === "1") window.__sheetsEngine = engine;
      await engine.drawn?.();
      if (live) setReady(true);
    })().catch((error: unknown) => {
      void collaboration?.destroy().catch(() => {});
      if (!live) return;
      const status = error instanceof Error && "status" in error ? error.status : undefined;
      setFailed(
        status === 403 || status === 401
          ? "This account doesn’t have access to the edits for this spreadsheet. Check your access and try again."
          : "Couldn't load the spreadsheet engine",
      );
    });
    return () => {
      live = false;
      unsubscribe?.();
      unsubscribeSaved?.();
      unsubscribeStale?.();
      unsubscribeStored?.();
      unsubscribeSkipped?.();
      unsubscribeRefused?.();
      if (window.__sheetsEngine === engine) delete window.__sheetsEngine;
      onReady(null);
      engineRef.current = null;
      engine?.dispose();
      void collaboration?.destroy().catch(() => {});
    };
  }, [
    container,
    service,
    engineRef,
    onChange,
    onSaved,
    onReady,
    onFollow,
    onStored,
    onAccess,
    attempt,
    collaborative,
  ]);
  return (
    <section
      className="sht-grid-region"
      data-undo-scope="native"
      data-editable={ready && !preparing && !(readOnly || locked || held)}
      aria-label="Spreadsheet grid"
    >
      {/* Assertive, so that each move replaces the last: polite would read out every cell passed. */}
      <div ref={spoken} className="sr-only" aria-live="assertive" aria-atomic="true" />
      <p className="sr-only">
        <span id={GRID_CELL} ref={here} />{" "}
        <span id={GRID_NOTE}>
          Use the arrow keys, Tab and Enter to move between cells. The value and address of each
          cell are read out.{" "}
          {readOnly || locked || held
            ? "You can read this spreadsheet but not change it."
            : "Type to edit a cell."}{" "}
          To leave the grid, press Escape and then Tab, or Shift and Tab to go back.
        </span>
      </p>
      {localMirrorUnavailable && <p role="status">Offline edits won't be kept on this device.</p>}
      {skippedUpdates > 0 && (
        <p role="status">
          Some earlier edits couldn't be read and were skipped. The rest of this spreadsheet loaded.
          {held && (
            <>
              {" "}
              Some cells may show older values, so editing is paused to keep your saved copy safe.{" "}
              <Button variant="outline" onClick={() => hold(false)}>
                Edit anyway
              </Button>
            </>
          )}
        </p>
      )}
      {!ready && (
        <div className="sht-grid-loading">
          {failed ? (
            <div role="alert">
              <p>{failed}</p>
              <Button onClick={() => setAttempt((value) => value + 1)}>Retry</Button>
            </div>
          ) : (
            <p role="status">Opening this spreadsheet…</p>
          )}
        </div>
      )}
      {/* Without this, words typed now were thrown away, under an alert about protected ranges. */}
      {ready && preparing && <Preparing scroll={(by) => engineRef.current?.view?.().wheel(by)} />}
      <div className="sht-univer" ref={host} data-testid="univer-container" />
    </section>
  );
}

export function SheetEditor({ container }: { container: string }) {
  const templateState = usePodSessionState();
  const templateSession = templateState.status === "ready" ? templateState.session : undefined;
  const offline = useConnectionState() === "offline";
  const state = useWorkbook(container);
  const sharingConnection = useNeedsConnection();
  const service = useWorkbookService();
  const router = useRouter();
  const engine = useRef<SheetEngine | null>(null);
  const [commentsLoading, setCommentsLoading] = useState(true);
  const [cellHistory, setCellHistory] =
    useState<Pick<ComponentProps<typeof CellHistory>, "place" | "sheetName" | "now">>();
  const [chartEngine, setChartEngine] = useState<SheetEngine | null>(null);
  const [collaboration, setCollaboration] = useState<WorkbookCollaboration>();
  const [currentReads, setCurrentReads] = useState(true);
  useEffect(() => {
    setCurrentReads(true);
    return collaboration?.onReadStatus?.(setCurrentReads);
  }, [collaboration]);
  const presence = collaboration?.presenceLog;
  const mountedId = useRef<string | undefined>(undefined);
  const place = useRef<
    | { service: typeof service; container: string; id: string | undefined; cell: CellAnchor }
    | undefined
  >(undefined);
  const onReady = useCallback(
    (ready: SheetEngine | null, log?: WorkbookCollaboration) => {
      if (!ready) {
        const cell = engine.current?.selectedCell?.();
        if (cell) place.current = { service, container, id: mountedId.current, cell };
      } else {
        const last = place.current;
        if (
          last?.service === service &&
          last.container === container &&
          last.id === mountedId.current
        )
          ready.selectCell?.(last.cell);
        place.current = undefined;
      }
      setChartEngine(ready);
      setCollaboration(log);
    },
    [service, container],
  );
  const [answers, setAnswers] =
    useState<
      Pick<ComponentProps<typeof FormAnswersDialog>, "session" | "engine" | "initialFile">
    >();
  const [chartRevision, setChartRevision] = useState(0);
  const fileTrigger = useRef<HTMLButtonElement>(null);
  const loadTheirVersion = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const excelInput = useRef<HTMLInputElement>(null);
  const [dialog, setDialog] = useState<
    "import" | "share" | "template" | "fromTemplate" | "history" | "name-version" | "account"
  >();
  // One side panel at a time: the grid keeps most of the window.
  const [panel, setPanel] = useState<"comments" | "charts" | DataPanel>();
  const [commentTools, setCommentTools] = useState<HTMLElement | null>(null);
  const comments = useRef<CommentActions>(null);
  /** Why nobody can comment from here now. */
  const [cannotComment, setCannotComment] = useState<string>();
  const charts = useRef<ChartActions>(null);
  const printing = useRef<PrintActions>(null);
  const filterViews = useRef<ViewActions>(null);
  /** For the File menu and the toolbar. */
  const openPrint = () => printing.current?.open();
  const chartsToggle = useRef<HTMLButtonElement>(null);
  const narrow = useMedia(NARROW);
  const phone = useMedia("(max-width: 639px)");
  const [mode, setMode] = useState<"new-sheet" | "replace-active">("new-sheet");
  const [csvFile, setCsvFile] = useState<File>();
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [returnConflictFocus, setReturnConflictFocus] = useState(false);
  const [grid, setGrid] = useState<{ container: string; revision: number }>();
  const mountedLog = useRef(false);
  const [storedId, setStoredId] = useState<string>();
  // Edits from an earlier visit are on screen, and this workbook no longer takes them.
  const [unsent, setUnsent] = useState(false);
  const refuse = useRef(state.refuse);
  refuse.current = state.refuse;
  // Someone else's workbook that has no edit log yet, by the version it was opened at.
  const savedAs = state.version?.snapshotEtag;
  const revision = useRef(savedAs);
  revision.current = savedAs;
  const [unlogged, setUnlogged] = useState<string>();
  const onAccess = useCallback((found: LogAccess) => {
    setUnsent(found.unsent);
    setUnlogged(found.unlogged ? revision.current : undefined);
    if (found.refused) refuse.current();
  }, []);
  const history = useMemo(
    () => (state.workbook?.container === container ? service.versions?.(container) : undefined),
    [service, container, state.workbook?.container],
  );
  const viewingHistory = dialog === "history" || dialog === "name-version";
  const dataTools = useDataTools({
    engine: chartEngine,
    locked: state.readOnly || commentsLoading || viewingHistory,
    panel,
    onPanel: setPanel,
  });
  if (state.workbook?.container === container && grid?.container !== container)
    setGrid({ container, revision: 0 });
  useEffect(() => {
    if (returnConflictFocus && !busy && state.status !== "conflict" && fileTrigger.current) {
      if (fileTrigger.current.disabled) return;
      fileTrigger.current.focus();
      setReturnConflictFocus(false);
    }
  }, [returnConflictFocus, busy, state.status]);
  const title =
    state.metadata?.title ??
    shownList.title(container, `${service.webId} ${service.root}`) ??
    "Untitled spreadsheet";
  const loadedTitle = state.metadata?.title;
  useEffect(() => {
    if (loadedTitle) setDocumentTitle(`${loadedTitle} · Sheets · Solid Suite`);
  }, [loadedTitle]);
  const account = service.webId;
  const earlier = collaboration?.earlierCopy;
  const [prefs, updatePrefs] = useDrivePreferences(account ?? "");
  const canStar = !!account && !state.shared && state.workbook?.container === container;
  const starred = prefs.starred.includes(container);
  const starLabel = starred ? "Unstar spreadsheet" : "Star spreadsheet";
  const toggleStar = () => {
    if (!canStar) return;
    updatePrefs((current) => {
      const next = new Set(current.starred);
      if (starred) next.delete(container);
      else next.add(container);
      return { ...current, starred: [...next] };
    });
  };
  const owner = useForeignOwner(templateSession, container, state.shared && !!state.workbook);
  useEffect(() => {
    if (state.shared && account && loadedTitle) rememberWorkbook(account, container, loadedTitle);
  }, [state.shared, account, container, loadedTitle]);
  const action = async (work: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await work();
    } catch (error) {
      toast.error(
        error instanceof PrivateContainerError
          ? error.message
          : "Couldn't complete this action. Please try again.",
      );
    } finally {
      setBusy(false);
    }
  };
  const reloadGrid = async (restored?: Snapshot) => {
    if (restored) {
      // The collaboration log is authoritative for cells, so loading an old snapshot
      // into an engine bound to the current log would be reverted by reconcile. Save the
      // version under a fresh instance id (as "Make a copy" does) and remount the grid,
      // which tears the old collaboration down and seeds a new log from the version.
      await state.restore({ ...restored, id: crypto.randomUUID() });
      setChartRevision((revision) => revision + 1);
      setGrid((current) => ({ container, revision: (current?.revision ?? 0) + 1 }));
      return;
    }
    // A grid bound to a cell log never loads a snapshot in place: the log is authoritative
    // for cells, and a reconcile against a local log that has not yet pulled the other
    // side's updates would revert (or shift metadata against) their changes. A snapshot
    // under another instance id belongs to a different log altogether (restored elsewhere).
    // Remount instead: the old collaboration flushes, and the new one reads the whole log
    // before the grid mounts on their snapshot (sst-a4v3). Only a log-free grid loads.
    let replaced = false;
    const loaded: SnapshotSaved = (snapshot, revision) => {
      if (mountedLog.current) replaced = true;
      else if (mountedId.current !== undefined && snapshot.id !== mountedId.current)
        replaced = true;
      else engine.current?.load(snapshot, revision);
    };
    await state.reload(loaded);
    setChartRevision((revision) => revision + 1);
    setStoredId(undefined);
    if (replaced || !engine.current)
      setGrid((current) => ({ container, revision: (current?.revision ?? 0) + 1 }));
  };
  // The grid's collaboration was retired by a restore (or delete) from another client.
  // With nothing unsaved, reload and remount onto the new instance. With unsaved edits,
  // keep them: their save conflicts and the conflict dialog lets the user choose.
  const typing = useKeepTyping(engine, chartEngine, state);
  // The grid stays locked while it reloads: a cell typed meanwhile would be scheduled on
  // the retired log and then dropped by the reload's reset (sst-yb8x D2).
  const [refreshing, setRefreshing] = useState(false);
  const onStale = () => {
    engine.current?.commitEdit?.();
    // A shared reader can follow a restore even while a refused file is
    // waiting here. Reopening via the access check preserves that file.
    if (state.shared && state.readOnly) {
      if (busy || state.needsAccount) return;
      setRefreshing(true);
      void state
        .checkAccess()
        .catch(() => {})
        .finally(() => setRefreshing(false));
      return;
    }
    if (state.isUnsaved()) return;
    setRefreshing(true);
    void state
      .reload()
      .then(() => {
        setChartRevision((revision) => revision + 1);
        setGrid((current) => ({ container, revision: (current?.revision ?? 0) + 1 }));
      })
      .catch(() => {})
      .finally(() => setRefreshing(false));
  };
  const onMounted = useCallback((id: string | undefined, logged: boolean) => {
    mountedId.current = id;
    mountedLog.current = logged;
  }, []);
  // Show someone else's sizes, sheets and formats once nothing here is half done.
  const { behind, catchUp } = state;
  useEffect(() => {
    if (!behind || (!state.readOnly && state.status !== "saved") || !chartEngine?.adopt) return;
    const show = () => {
      if (chartEngine.isEditing?.()) return;
      catchUpRef.current((snapshot, revision) => {
        chartEngine.adopt?.(snapshot, revision);
        return chartEngine.snapshot();
      });
    };
    show();
    const timer = setInterval(show, 1000);
    return () => clearInterval(timer);
  }, [behind, state.status, state.readOnly, chartEngine]);
  // The first save here gave it a log. Open the grid on that log before anything more is typed:
  // someone else's grid would take the log's cells over a later save that is not in it.
  useEffect(() => {
    if (!state.shared || !unlogged || savedAs === unlogged || state.status !== "saved") return;
    const reopen = () => {
      if (engine.current?.isEditing?.()) return;
      setUnlogged(undefined);
      setGrid((current) => ({ container, revision: (current?.revision ?? 0) + 1 }));
    };
    reopen();
    const timer = setInterval(reopen, 1000);
    return () => clearInterval(timer);
  }, [unlogged, savedAs, state.shared, state.status, container]);
  const catchUpRef = useRef(catchUp);
  catchUpRef.current = catchUp;
  const conflicted = state.status === "conflict" && !state.readOnly;
  useEffect(() => {
    if (!conflicted) return;
    let live = true;
    void (service.latest ?? service.open)(container)
      .then((latest) => live && setStoredId(latest.snapshot.id as string | undefined))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [conflicted, service, container]);
  const restoredElsewhere =
    storedId !== undefined && mountedId.current !== undefined && storedId !== mountedId.current;
  const download = () => {
    if (!engine.current) return;
    void saveFile(
      `${title} - ${engine.current.activeSheet().name}.csv`,
      [engine.current.exportCsv(undefined, { download: true })],
      "text/csv;charset=utf-8",
    );
  };
  const downloadAllCsv = () =>
    action(async () => {
      const current = engine.current;
      if (!current) return;
      const { csvArchive } = await import("../lib/csv/archive");
      const book = current.snapshot() as {
        sheetOrder: string[];
        sheets: Record<string, { name?: string }>;
      };
      const data = csvArchive(
        book.sheetOrder.map((id) => ({
          name: book.sheets[id]?.name ?? "Sheet",
          csv: current.exportCsv(id, { download: true }),
        })),
      );
      await saveFile(`${title}.zip`, [new Uint8Array(data)], "application/zip");
    });
  const versions = state.privateVersions ?? [];
  const [volatile, setVolatile] = useState<PrivateVersion>();
  const last = versions[0];
  const onlyHere = !!last && volatile === last;
  const privateVersion = state.readOnly && (!unsent || onlyHere) ? last : undefined;
  const otherVersions = privateVersion ? versions.slice(1) : versions;
  useEffect(() => {
    let live = true;
    void last?.saved.then((saved) => {
      if (live) setVolatile(saved ? undefined : last);
    });
    return () => {
      live = false;
    };
  }, [last]);
  const forCopy = (grid: Snapshot) => collaboration?.snapshotForCopy?.(grid) ?? grid;
  const downloadExcel = () =>
    action(async () => {
      if (!engine.current) return;
      const grid = engine.current.exportSnapshot?.() ?? engine.current.snapshot();
      await downloadAsExcel(title, forCopy(grid));
    });
  const importExcel = async (file: File) => {
    setBusy(true);
    const progress = toast.loading(`Importing ${file.name}…`);
    try {
      await painted();
      if (/\.xlsm$/i.test(file.name))
        throw new XlsxImportError("Macro-enabled Excel files are not supported");
      if (file.size > LIMITS.compressedBytes)
        throw new XlsxImportError("Excel files must be 50 MiB or smaller");
      const { readXlsx } = await import("../lib/xlsx");
      const leftOut: string[] = [];
      const book = readXlsx(new Uint8Array(await file.arrayBuffer()), { title, leftOut });
      const result = engine.current?.importSheets?.(book);
      if (result?.status === "imported") {
        toast.success(
          result.sheets === 1 ? "Imported 1 sheet" : `Imported ${result.sheets} sheets`,
        );
        tellLeftOut([...leftOut, ...(result.leftOut ?? [])]);
      } else
        toast.error(
          result?.reason === "read-only"
            ? "You need Write access to import an Excel file."
            : result?.reason === "too-many-sheets"
              ? `A workbook can have at most ${LIMITS.sheets} sheets. Import a smaller file.`
              : result?.reason === "too-many-cells"
                ? `A workbook can have at most ${LIMITS.cells.toLocaleString("en-US")} filled cells. Import a smaller file.`
                : result
                  ? "Comments are loading. Try importing again when they finish."
                  : "Couldn't import this Excel file",
        );
    } catch (error) {
      // An Excel file's own problem (too large, macros, 1904 dates) says what's wrong.
      toast.error(
        error instanceof XlsxImportError ? error.message : "Couldn't import this Excel file",
      );
    } finally {
      toast.dismiss(progress);
      setBusy(false);
    }
  };
  const importCsv = async (file: File) => {
    if (importing) return;
    setImporting(true);
    try {
      await painted();
      const delimiter = fileDelimiter(file.name, file.type);
      const result = engine.current?.importCsv(await readDelimitedText(file), {
        mode,
        name: importTitle(file.name),
        ...(delimiter ? { delimiter } : {}),
      });
      if (result?.status !== "imported") {
        setImportError(
          result?.status === "blocked" && result.reason === "read-only"
            ? "You need Write access to import a CSV."
            : "Comments are loading. Try importing again when they finish.",
        );
        return;
      }
      if (input.current) input.current.value = "";
      setCsvFile(undefined);
      setImportError(undefined);
      setDialog(undefined);
    } catch (error) {
      setImportError(csvImportFailure(error) ?? "Couldn't import this CSV. Try again.");
    } finally {
      setImporting(false);
    }
  };
  if (state.error instanceof WorkbookNotFoundError && state.error.reason === "missing")
    return (
      <AppFrame app="sheets" sidebar={<SheetsSidebar />}>
        <SheetNotFound />
      </AppFrame>
    );
  if (state.error)
    return (
      <AppFrame app="sheets" sidebar={<SheetsSidebar />}>
        <SheetsLoadError
          onRetry={state.retryOpen}
          offline={offline}
          category={workbookLoadCategory(state.error, offline)}
          message={
            state.error instanceof WorkbookLinkError
              ? state.error.message
              : state.error instanceof WorkbookNotFoundError
                ? "Couldn't open this spreadsheet because your account doesn't have access to it. Ask its owner to share it with you, then retry."
                : "Couldn't open this spreadsheet. Check your connection and try again."
          }
        >
          {state.error instanceof PrivateWorkbookError &&
            state.error.reason === "private" &&
            state.openWithAccount && (
              <OpenWithAccount url={container} kind="spreadsheet" open={state.openWithAccount} />
            )}
          {((state.error instanceof WorkbookNotFoundError && state.error.reason === "forbidden") ||
            (state.error instanceof PrivateWorkbookError && state.error.reason === "denied")) && (
            <AskForAccess session={templateSession} url={container} />
          )}
        </SheetsLoadError>
      </AppFrame>
    );
  const { checkAccess } = state;
  const outdated = state.readOnly && !state.offlineCopy && (state.outdated || !currentReads);
  const saveCopy = (name: string, leaving = false, resume = false, version?: PrivateVersion) =>
    action(async () => {
      if (!engine.current) return;
      const current = engine.current;
      // If the layout could not be kept on this device, taking the words alone
      // would leave the only copy of a chart or tab in the departing editor.
      // This also covers clicks while the device write is still in progress.
      let held = version ?? (leaving ? privateVersion : undefined);
      if (!held && leaving && last && !(await last.saved)) held = last;
      if (engine.current !== current) return;
      const snapshot =
        held && !leaving ? held.snapshot : forCopy(held?.snapshot ?? current.snapshot());
      const finish = leaving || held ? state.discardAfterCopy(held?.key) : undefined;
      const copying = service.create({ title: name, snapshot, copy: true });
      // Capture the local state before awaiting the pod. Later edits need their own copy.
      const release =
        leaving && (unsent || (!held && state.shared)) && state.readOnly
          ? service.dropUnsent?.(container, copying).catch(() => false)
          : undefined;
      const copy = await copying;
      if (held && account)
        await copiedVersion(account, container, held)
          .then(() => state.copiedVersion(held.key))
          .catch(() => toast.info("Copy saved. The original version is still on this device."));
      const cleared = await release;
      if (engine.current !== current) return;
      if (cleared === false) {
        // The file itself is safe. A newer log value or an unmatched sheet
        // still needs a copy against the current shared grid.
        if (held) finish?.();
        toast.info(
          "Copy saved. Some edits could not be confirmed in the copy and are still on this device.",
        );
        return;
      }
      if (finish && !finish()) {
        toast.success("Copy saved. Further changes are still here.");
        return;
      }
      if (resume) {
        toast.success(`Saved as ${name} in your spreadsheets.`);
        await checkAccess();
      } else router.push(workbookHref(copy.container));
    });
  const versionsDialog = otherVersions.length > 0 && (
    <Dialog>
      <DialogTrigger asChild>
        <Button size="sm" variant="outline">
          View unsaved versions
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Unsaved versions</DialogTitle>
          <DialogDescription>
            This device keeps the sheets and charts as you left them. Saving a copy leaves the
            shared spreadsheet unchanged.
          </DialogDescription>
        </DialogHeader>
        <ul className="max-h-[50dvh] space-y-4 overflow-y-auto">
          {otherVersions.map((item) => (
            <li key={item.key} className="space-y-2">
              <p className="break-words">
                <bdi>{item.title}</bdi>
              </p>
              <p>
                {new Date(item.savedAt).toLocaleString("en-GB", {
                  dateStyle: "medium",
                  timeStyle: "short",
                })}
              </p>
              <div className="sht-access-actions">
                <Button
                  size="sm"
                  disabled={busy || offline || !chartEngine}
                  onClick={() => void saveCopy(`${item.title} (my copy)`, false, false, item)}
                >
                  Save as a copy
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => void action(() => downloadAsExcel(item.title, item.snapshot))}
                >
                  Download
                </Button>
              </div>
            </li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  );
  const locked = state.readOnly || commentsLoading;
  const file: MenuEntry[] = [
    { label: "New spreadsheet", href: "/sheets/new" },
    { label: "From template…", run: () => setDialog("fromTemplate") },
    ...(phone && canStar ? [{ label: starLabel, run: toggleStar }] : []),
    { label: "Make a copy", run: () => saveCopy(`${title} (copy)`) },
    null,
    { label: "Import CSV", run: () => setDialog("import"), disabled: locked },
    {
      label: "Import Excel sheets (.xlsx)",
      run: () => excelInput.current?.click(),
      disabled: locked,
    },
    { label: "Download as Excel (.xlsx)", run: downloadExcel },
    { label: "Download current sheet as CSV", run: download },
    { label: "Download all sheets as CSV (.zip)", run: downloadAllCsv },
    { label: "Print…", run: openPrint, keys: "Mod+P", after: true, disabled: !chartEngine },
    null,
    { label: "Version history", run: () => setDialog("history"), disabled: !history },
    {
      label: "Name current version",
      run: () => setDialog("name-version"),
      disabled: !history || state.readOnly || state.shared,
    },
    { label: "Save as template", run: () => setDialog("template"), disabled: !chartEngine },
    null,
    {
      label: "Delete",
      run: () =>
        void action(async () => {
          const book = { container, title };
          if (await trashWithUndo(service, book, (restored) => router.push(workbookHref(restored))))
            router.push("/sheets");
          // Its edit log was closed, unless edits still had to be saved: open the grid on it again.
          else if (!state.isUnsaved())
            setGrid((current) => ({ container, revision: (current?.revision ?? 0) + 1 }));
        }),
      disabled: state.readOnly || state.shared,
    },
  ];
  const view: MenuEntry[] = [
    {
      label: panel === "comments" ? "Hide comments" : "Show comments",
      run: () => setPanel(panel === "comments" ? undefined : "comments"),
      disabled: state.offlineCopy !== undefined,
    },
    {
      label: panel === "charts" ? "Hide charts" : "Show charts",
      run: () => setPanel(panel === "charts" ? undefined : "charts"),
    },
    {
      label: "Show edit history",
      after: true,
      disabled: !history || !chartEngine,
      run: () => {
        const grid = engine.current;
        const place = grid?.selectedCell?.();
        if (!grid || !place) return;
        const now = cellIn(grid.snapshot(), place);
        setCellHistory({ place, sheetName: grid.activeSheet().name, now });
      },
    },
  ];
  const commentsOff = commentsLoading ? "Comments are still loading." : cannotComment;
  const insert: MenuEntry[] = [
    {
      label: "Chart",
      after: true,
      disabled: locked || viewingHistory,
      run: () => {
        setPanel("charts");
        charts.current?.start();
      },
    },
    {
      label: "Comment",
      after: true,
      disabled: state.offlineCopy !== undefined || commentsOff !== undefined,
      reason: commentsOff,
      keys: COMMENT_KEYS,
      run: () => comments.current?.start(),
    },
    {
      label: "Link",
      disabled: locked,
      keys: "Mod+K",
      inGrid: true,
      run: () => engine.current?.editLink?.(),
    },
    ...dataTools.insert,
  ];
  const viewOnly: ViewOnlyReason =
    state.readOnly && (state.isUnsaved() || unsent || privateVersion)
      ? state.openWithAccount
        ? "unsent"
        : "lost"
      : !state.shared
        ? "own"
        : state.openWithAccount
          ? "maybe-editor"
          : "viewer";
  const keeping = viewOnly === "lost" || viewOnly === "unsent";
  const resumeAfterCopy =
    keeping && !state.needsAccount && (collaboration?.canEditAfterCopy || state.canEditAfterCopy);
  const shareDisabled =
    !state.workbook || state.readOnly || state.shared || sharingConnection.disabled;
  const saved =
    !!state.workbook &&
    !state.offlineCopy &&
    !state.readOnly &&
    !typing &&
    state.status === "saved";
  // A public link is anonymous. Only join the log this grid actually read.
  const selections = presence &&
    chartEngine &&
    templateSession &&
    templateSession.webId === account &&
    state.workbook?.container === container &&
    presence.container.startsWith(container) &&
    (!state.shared || state.workbook.account) &&
    !offline &&
    !state.offlineCopy &&
    !state.stranded &&
    !unsent &&
    !state.lostEditing &&
    !viewingHistory &&
    !refreshing && (
      <SheetPresence
        key={presence.container}
        session={templateSession}
        {...presence}
        engine={chartEngine}
        editing={!state.readOnly}
      />
    );
  const save = (
    <div className="sht-save" aria-live="polite">
      {saved && !phone && <Check size={16} aria-hidden="true" />}
      <span>
        {state.offlineCopy
          ? "Offline copy"
          : state.readOnly
            ? "View only"
            : typing && (state.status === "saved" || state.status === "saving")
              ? TYPING
              : statusText[state.status]}
      </span>
      {state.status === "error" && !state.readOnly && (
        <Button variant="ghost" size="sm" onClick={() => void state.retry()}>
          Retry
        </Button>
      )}
    </div>
  );
  const answersBlocked =
    !templateSession ||
    !chartEngine?.importSheets ||
    locked ||
    busy ||
    !state.workbook ||
    state.workbook.container !== container ||
    templateSession.webId !== account ||
    state.shared ||
    state.stranded ||
    !!state.offlineCopy ||
    conflicted ||
    viewingHistory ||
    sharingConnection.disabled;
  const displayed = state.sharedView ?? state.workbook;
  const instance = displayed?.snapshot.id;
  const linked = displayed && answerSource(displayed.snapshot, "");
  const menus = (
    <DataMenus
      engine={chartEngine}
      locked={locked || viewingHistory}
      viewOnly={state.readOnly}
      comments={state.offlineCopy === undefined && commentsOff === undefined}
      file={file}
      view={view}
      insert={insert}
      data={[
        {
          label: "Filter views…",
          after: true,
          run: () => filterViews.current?.open(),
          disabled: !chartEngine?.filterView,
        },
        {
          label: linked ? "Refresh form answers…" : "Form answers…",
          after: true,
          disabled: answersBlocked,
          reason: state.shared
            ? "Only available in your own spreadsheets"
            : sharingConnection.disabled
              ? sharingConnection.reason
              : undefined,
          run() {
            if (answersBlocked) return;
            chartEngine.commitEdit?.();
            const snapshot = chartEngine.peek?.() ?? chartEngine.snapshot();
            setAnswers({
              engine: chartEngine,
              session: templateSession,
              initialFile: answerSource(snapshot, chartEngine.activeSheet().id),
            });
          },
        },
        ...dataTools.data,
      ]}
      compact={narrow}
      fileDisabled={!state.workbook || busy}
      fileTrigger={fileTrigger}
    />
  );
  const shareReason = sharingConnection.disabled
    ? sharingConnection.reason
    : state.shared
      ? "Only the owner can change who has access"
      : state.readOnly
        ? "Your account can't change who has access"
        : "Share this spreadsheet and all its sheets";
  return (
    <AppFrame
      app="sheets"
      editor
      sidebar={null}
      context={
        <div className="sht-context" data-undo-scope="native">
          <Link className="sht-back" href="/sheets" aria-label="Back to spreadsheets">
            <ArrowLeft size={20} className="suite-rtl-mirror" aria-hidden="true" />
          </Link>
          <span className="sht-title-icon">
            <AppIcon app="sheets" size={32} decorative />
          </span>
          <div className="sht-title">
            <EditableText
              label="Spreadsheet title"
              value={title}
              onCommit={state.rename}
              disabled={!state.workbook || state.readOnly}
              validate={(value) => (value.trim() ? undefined : "Enter a name")}
            />
            {phone && (
              <div className="sht-save-row">
                {save}
                {selections}
              </div>
            )}
          </div>
          {!phone && canStar && (
            <IconButton
              variant="ghost"
              label={starLabel}
              aria-pressed={starred}
              className="sht-star"
              onClick={toggleStar}
            >
              <Star aria-hidden="true" fill={starred ? "currentColor" : "none"} />
            </IconButton>
          )}
        </div>
      }
      actions={
        <div className="sht-actions">
          {!phone && save}
          {!narrow && saved && state.metadata?.modified instanceof Date && (
            <SavedAge modified={state.metadata.modified} />
          )}
          {narrow && menus}
          <div className="sht-comment-slot" ref={setCommentTools} />
          {!phone && (
            <IconButton
              ref={chartsToggle}
              label={panel === "charts" ? "Hide charts" : "Show charts"}
              variant="ghost"
              aria-expanded={panel === "charts"}
              onClick={() => setPanel(panel === "charts" ? undefined : "charts")}
            >
              <BarChart3 aria-hidden="true" />
            </IconButton>
          )}
          {!phone && selections}
          <TooltipProvider>
            <Tooltip>
              <TooltipTrigger asChild>
                <span tabIndex={shareDisabled ? 0 : undefined}>
                  <Button
                    className="sht-share"
                    disabled={shareDisabled}
                    aria-haspopup="dialog"
                    onClick={() => setDialog("share")}
                  >
                    <Share2 aria-hidden="true" />
                    <span>Share</span>
                  </Button>
                </span>
              </TooltipTrigger>
              <TooltipContent>{shareReason}</TooltipContent>
            </Tooltip>
          </TooltipProvider>
        </div>
      }
    >
      {/* The whole editor, not just the grid, keeps Ctrl/Cmd+Z for the spreadsheet's own
          undo (sst-vl7p): focus on the toolbar or a side panel no longer hands the key to the
          shell's undo tray. */}
      <div className="sht-editor" data-undo-scope="native">
        {!narrow && menus}
        {templateSession && (
          <TemplatePicker
            session={templateSession}
            app="sheets"
            open={dialog === "fromTemplate"}
            onOpenChange={(open) => {
              if (!open) setDialog(undefined);
            }}
          />
        )}
        {templateSession && dialog === "template" && (
          <SaveTemplateDialog
            session={templateSession}
            app="sheets"
            title={title}
            open
            onOpenChange={(open) => {
              if (!open) setDialog(undefined);
            }}
            content={async () => {
              if (!engine.current) throw new Error("The spreadsheet is still loading");
              const { serializeSnapshot } = await import("../lib/model/snapshot");
              return {
                body: serializeSnapshot(engine.current.snapshot()),
                contentType: "application/json",
              };
            }}
          />
        )}

        <input
          ref={excelInput}
          className="sr-only"
          tabIndex={-1}
          type="file"
          aria-label="Excel file to import as new sheets"
          accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (file && !state.readOnly) void importExcel(file);
          }}
        />
        <h1 className="sr-only">{title}</h1>
        <SheetsShortcutHelp />
        <SheetsAccessNotice
          offline={offline}
          readOnly={state.readOnly}
          reason={resumeAfterCopy ? "returning" : privateVersion ? "version" : viewOnly}
          offlineCopy={state.offlineCopy}
          from={
            state.shared && state.workbook ? { host: new URL(container).host, owner } : undefined
          }
        >
          {state.needsAccount ? (
            <p>This view may be out of date. Open with your account to reload.</p>
          ) : (
            outdated && (
              <div className="sht-access-actions">
                <p>This view may be out of date. Some changes couldn’t be loaded.</p>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy || offline || refreshing}
                  onClick={() => void action(checkAccess)}
                >
                  Reload
                </Button>
              </div>
            )
          )}
          {unsent && state.shared && (
            <p>
              In a copy, unsent cell values appear on <strong>On this device</strong>.
            </p>
          )}
          {onlyHere && <p>Only this tab has your changes. Keep a copy before you close it.</p>}
          {viewOnly !== "own" && (
            <div className="sht-access-actions">
              {(viewOnly === "maybe-editor" || viewOnly === "unsent") && (
                <Button
                  size="sm"
                  variant={keeping ? "outline" : "default"}
                  onClick={() => setDialog("account")}
                >
                  Open with your account
                </Button>
              )}
              <Button
                size="sm"
                variant={keeping && !resumeAfterCopy ? "default" : "outline"}
                disabled={busy || !chartEngine}
                onClick={() =>
                  void saveCopy(
                    keeping ? `${privateVersion?.title ?? title} (my copy)` : `${title} (copy)`,
                    keeping,
                  )
                }
              >
                {keeping ? "Keep my changes as a copy" : "Make a copy"}
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={busy || !chartEngine}
                onClick={() =>
                  privateVersion
                    ? void action(() =>
                        downloadAsExcel(privateVersion.title, forCopy(privateVersion.snapshot)),
                      )
                    : void downloadExcel()
                }
              >
                Download
              </Button>
              {state.shared &&
                state.workbook?.account &&
                !state.needsAccount &&
                (!outdated || resumeAfterCopy) && (
                  <Button
                    size="sm"
                    variant={resumeAfterCopy ? "default" : "outline"}
                    disabled={offline || busy || refreshing || !chartEngine}
                    onClick={() => {
                      if (resumeAfterCopy) void saveCopy(`${title} (my copy)`, true, true);
                      else void action(checkAccess);
                    }}
                  >
                    {resumeAfterCopy ? "Keep a copy and edit here" : "Check access"}
                  </Button>
                )}
              {versionsDialog}
            </div>
          )}
        </SheetsAccessNotice>
        {!state.readOnly && versionsDialog && (
          <div className="sht-access-notice">
            <p role="status">
              Earlier changes stay on this device. They won’t be sent to the shared spreadsheet.
            </p>
            {versionsDialog}
          </div>
        )}
        {earlier &&
          earlier.webId === account &&
          earlier.webId === templateSession?.webId &&
          earlier.workbook === container && (
            <div className="sht-access-notice">
              <p role="status">This device has edits from an earlier version.</p>
              <Dialog>
                <DialogTrigger asChild>
                  <Button size="sm" variant="outline">
                    View earlier copy
                  </Button>
                </DialogTrigger>
                <DialogContent>
                  <DialogHeader>
                    <DialogTitle>Earlier copy on this device</DialogTitle>
                    <DialogDescription>
                      Select and copy any words you need. The current spreadsheet stays unchanged.
                    </DialogDescription>
                  </DialogHeader>
                  <Textarea
                    aria-label="Earlier cells"
                    className="max-h-[50dvh] min-h-40"
                    readOnly
                    value={earlier.text}
                  />
                </DialogContent>
              </Dialog>
            </div>
          )}
        {state.workbook && (
          <SheetToolbar
            engine={chartEngine}
            locked={locked || viewingHistory}
            viewOnly={state.readOnly}
            phone={phone}
            print={openPrint}
            // Wider screens have this button in the header.
            {...(phone &&
              state.offlineCopy === undefined && {
                comment: () => comments.current?.start(),
                commentOff: commentsOff,
              })}
            chart={() => {
              setPanel("charts");
              charts.current?.start();
            }}
          />
        )}
        <FilterViews
          key={JSON.stringify([account, container, instance])}
          instance={typeof instance === "string" ? instance : ""}
          engine={chartEngine}
          account={account ?? ""}
          book={container}
          actions={filterViews}
        />
        <div className="sht-editor-content">
          {state.workbook && !state.offlineCopy && (
            <WorkbookComments
              container={container}
              account={state.workbook.account === true}
              engine={chartEngine}
              onLoadingChange={setCommentsLoading}
              toolbar={commentTools}
              open={panel === "comments"}
              onOpenChange={(open) => setPanel(open ? "comments" : undefined)}
              onBlocked={setCannotComment}
              actions={comments}
            />
          )}
          {state.workbook ? (
            <>
              <Grid
                container={container}
                key={`${grid?.revision ?? 0}:${!!state.sharedView}:${state.accessRevision}`}
                snapshot={(state.sharedView ?? state.workbook).snapshot}
                revision={(state.sharedView ?? state.workbook).version.snapshotEtag}
                onChange={state.scheduleSave}
                onFollow={state.follow}
                onSaved={state.onSaved}
                engineRef={engine}
                onReady={onReady}
                readOnly={state.readOnly}
                collaborative={!state.stranded}
                locked={viewingHistory || refreshing}
                preparing={commentsLoading && !state.readOnly && !state.offlineCopy}
                offlineCopy={state.offlineCopy !== undefined}
                onMounted={onMounted}
                onStale={onStale}
                onStored={state.refresh}
                onAccess={onAccess}
              />
              <Suspense fallback={null}>
                <PrintWorkbook engine={chartEngine} title={title} actions={printing} />
              </Suspense>
              <Suspense fallback={null}>
                <ChartWorkspace
                  key={chartRevision}
                  engine={chartEngine}
                  snapshot={(state.sharedView ?? state.workbook).snapshot}
                  readOnly={locked || viewingHistory}
                  open={panel === "charts"}
                  onClose={() => {
                    setPanel(undefined);
                    chartsToggle.current?.focus();
                  }}
                  onOpen={() => setPanel("charts")}
                  actions={charts}
                />
              </Suspense>
              {dataTools.tools}
            </>
          ) : (
            <div className="sht-skeleton" role="status" aria-label="Opening spreadsheet">
              <span />
              <span />
            </div>
          )}
        </div>
      </div>
      {answers && answers.engine === chartEngine && answers.session === templateSession && (
        <Suspense fallback={<p role="status">Opening Forms…</p>}>
          <FormAnswersDialog
            {...answers}
            blocked={answersBlocked}
            close={() => setAnswers(undefined)}
          />
        </Suspense>
      )}
      {viewingHistory && history && (
        <Suspense fallback={<p role="status">Loading version history…</p>}>
          <SheetVersionHistory
            history={history}
            readOnly={state.readOnly || state.shared}
            namingCurrent={dialog === "name-version"}
            close={() => setDialog(undefined)}
            prepare={async () => {
              await state.flush();
              const pending = pendingSaves.get(container, service.webId);
              if (pending && pending.status !== "saved") throw new Error("Save changes first");
            }}
            restore={reloadGrid}
            current={() => engine.current?.snapshot()}
            copy={async (snapshot) => {
              const copy = await service.create({ title: `${title} (copy)`, snapshot, copy: true });
              router.push(workbookHref(copy.container));
            }}
          />
        </Suspense>
      )}
      {cellHistory && history && (
        <Suspense fallback={null}>
          <CellHistory history={history} {...cellHistory} close={() => setCellHistory(undefined)} />
        </Suspense>
      )}
      {dialog === "share" && (
        <ShareWorkbook container={container} title={title} onClose={() => setDialog(undefined)} />
      )}
      <Dialog
        open={dialog === "account" && state.openWithAccount !== undefined}
        onOpenChange={(open) => {
          if (!open) setDialog(undefined);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Open with your account</DialogTitle>
            <DialogDescription>
              You can edit this spreadsheet if its owner made you an editor.
            </DialogDescription>
          </DialogHeader>
          {state.openWithAccount && (
            <OpenWithAccount
              url={container}
              kind="spreadsheet"
              open={async () => {
                await state.openWithAccount?.();
                setDialog(undefined);
              }}
            />
          )}
        </DialogContent>
      </Dialog>
      <Dialog
        open={dialog === "import"}
        onOpenChange={(open) => {
          if (!open) setDialog(undefined);
        }}
      >
        <DialogContent
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            fileTrigger.current?.focus();
          }}
        >
          <DialogHeader>
            <DialogTitle>Import CSV</DialogTitle>
            <DialogDescription>
              Comma, semicolon and tab separated files are supported. Values that start with an
              equals sign are imported as text.
            </DialogDescription>
          </DialogHeader>
          <fieldset className="sht-import-options" disabled={state.readOnly || commentsLoading}>
            <legend>Where should the data go?</legend>
            <label>
              <input
                type="radio"
                name="csv-mode"
                checked={mode === "new-sheet"}
                onChange={() => setMode("new-sheet")}
              />
              Insert as new sheet
            </label>
            <label>
              <input
                type="radio"
                name="csv-mode"
                checked={mode === "replace-active"}
                onChange={() => setMode("replace-active")}
              />
              Replace current sheet
            </label>
          </fieldset>
          {commentsLoading && (
            <p role="status">Comments are loading. Try importing again when they finish.</p>
          )}
          {importError && !commentsLoading && !importing && <p role="alert">{importError}</p>}
          {csvFile && !importing && <p>{csvFile.name}</p>}
          {/* Always there, so a screen reader hears the text arrive. */}
          <p role="status" className="empty:sr-only">
            {importing && csvFile ? `Importing ${csvFile.name}…` : ""}
          </p>
          <Button
            disabled={state.readOnly || commentsLoading}
            onClick={() => input.current?.click()}
          >
            Choose CSV file
          </Button>
          <input
            ref={input}
            className="sr-only"
            tabIndex={-1}
            type="file"
            aria-label="CSV file to import"
            accept=".csv,.tsv,.tab,text/csv,text/tab-separated-values"
            disabled={state.readOnly || commentsLoading}
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              if (!file || state.readOnly) return;
              setCsvFile(file);
              setImportError(undefined);
              void importCsv(file);
            }}
          />
          {csvFile && importError && (
            <Button
              disabled={state.readOnly || commentsLoading}
              onClick={() => void importCsv(csvFile)}
            >
              Retry import
            </Button>
          )}
        </DialogContent>
      </Dialog>
      <AlertDialog open={state.status === "conflict" && !state.readOnly}>
        <AlertDialogContent
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            loadTheirVersion.current?.focus();
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            setReturnConflictFocus(true);
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>This spreadsheet changed somewhere else</AlertDialogTitle>
            <AlertDialogDescription>
              {restoredElsewhere
                ? "An earlier version was restored somewhere else. Load the restored version, or save your changes as a copy. Your local changes stay here until you choose."
                : "Choose which version to keep. Your local changes stay here until you choose."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="sm:flex-wrap">
            <AlertDialogCancel
              ref={loadTheirVersion}
              disabled={busy}
              onClick={(event) => {
                event.preventDefault();
                void action(async () => {
                  await reloadGrid();
                });
              }}
            >
              Load their version
            </AlertDialogCancel>
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => void saveCopy(`${title} (my copy)`, true)}
            >
              Save mine as a copy
            </Button>
            {!restoredElsewhere && (
              <AlertDialogAction
                disabled={busy}
                onClick={(event) => {
                  event.preventDefault();
                  void action(async () => {
                    // Forcing a save over a restore elsewhere would undo it for everyone.
                    const latest = await (service.latest ?? service.open)(container);
                    if (
                      mountedId.current !== undefined &&
                      latest.snapshot.id !== mountedId.current
                    ) {
                      setStoredId(latest.snapshot.id as string | undefined);
                      return;
                    }
                    if (engine.current)
                      state.scheduleSave(() => {
                        if (!engine.current) throw new Error("Grid closed");
                        return engine.current.snapshot();
                      });
                    await state.retry(true);
                  });
                }}
              >
                Keep mine
              </AlertDialogAction>
            )}
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </AppFrame>
  );
}
