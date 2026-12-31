// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  absolutePoints,
  addElement,
  alignElements,
  arrow,
  attachArrow,
  attachTarget,
  type Bounds,
  canAttach,
  canHoldLabel,
  createElement,
  deleteElements,
  distributeElements,
  dropDeleted,
  duplicateElements,
  elementBounds,
  elementsInBox,
  fitLabels,
  followArrows,
  type Guide,
  groupElements,
  hitElement,
  insertPoint,
  isColour,
  isFull,
  isPolygonKind,
  isRenderable,
  labelOf,
  labelTarget,
  localBounds,
  moveElements,
  movePoint,
  newId,
  type Point,
  type PolygonKind,
  parseScene,
  pathThrough,
  polygon,
  polygonOf,
  reorderElements,
  resizeElement,
  resizeFromHandle,
  rotateElements,
  type Scene,
  type SceneElement,
  scaleElements,
  sceneBounds,
  sceneToSvg,
  serializeScene,
  settleFrames,
  shapeArrow,
  snapBox,
  snapGuides,
  tidyElements,
  updateElements,
  withLabels,
  withMembers,
  withoutLabels,
  wrapText,
  writtenIn,
} from "@jeswr/excalidraw-scene";
import { StorageError } from "@jeswr/storage-client";
import {
  Button,
  ContextMenu,
  ContextMenuTrigger,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
  IconButton,
  toast,
} from "@jeswr/suite-ui";
import { Map as MapIcon, Maximize, Minus, Plus, Redo2, Undo2 } from "lucide-react";
import {
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
  type PointerEvent,
  type MouseEvent as ReactMouseEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import type { PodSession } from "@/lib/session/pod-session";
import { warnBeforeLeaving } from "@/shell/lib/leave-warning";
import { arrivedShapes } from "../lib/arrivals";
import { PASTED_TEXT, pickShapes, shapesFromText, shapesToText } from "../lib/clipboard";
import {
  type BoardThread,
  hear,
  isRemoval,
  pinOf,
  placeAt,
  type Remark,
  resolveThread,
  saidSince,
  threadsOf,
  withoutComments,
} from "../lib/comments";
import { type DrawnArea, drawnArea } from "../lib/cull";
import { fillPictures, type KeepReply, type ResumeReplies } from "../lib/drafts";
import { BoardCanvasError } from "../lib/drawing-io";
import { copyPicture, downloadBoard, scenePng } from "../lib/export";
import { centreOn } from "../lib/find";
import { readImage } from "../lib/images";
import { lookOften } from "../lib/look";
import { mergeScenes } from "../lib/merge";
import {
  addNotes,
  afterNote,
  isNote,
  linesForNotes,
  MOST_NOTES,
  makeNote,
  NOTE_SIZE,
} from "../lib/notes";
import { CANVAS_VARIABLES, INK, NOTE_FILL, WHITE } from "../lib/palette";
import { type CanvasPreferences, readPreferences, writePreferences } from "../lib/preferences";
import type { BoardRemarks, Waiting } from "../lib/remarks";
import type { Board, BoardAccess } from "../lib/repository";
import { carryStickers, isSticker, STICKER_DATA, withStickers } from "../lib/stickers";
import { measureRow } from "../lib/text-metrics";
import {
  canvasPoint,
  dragBox,
  fitView,
  INITIAL_VIEW,
  squareOff,
  straighten,
  type Viewport,
  zoomAt,
} from "../lib/viewport";
import {
  arrangeByVotes,
  choicesOf,
  removeRound,
  roundsOf,
  startRound,
  withRounds,
} from "../lib/votes";
import { type Arrival, BoardAutosave, type SaveState } from "../state/autosave";
import {
  applyText,
  comment,
  commit,
  type History,
  history,
  isSameScene,
  pasteScene,
  redo,
  restored,
  type TextEntry,
  undo,
} from "../state/history";
import { type LocalRevision, LocalRevisions, RemarkPost } from "../state/outbox";
import {
  DEFAULT_DRAW_STYLE,
  type DrawStyle,
  elementStyle,
  HIGHLIGHTER_DATA,
  hasText,
  isPen,
  kindOf,
  NOTE_DATA,
  PEN_STYLES,
  restyle,
  type StyleKey,
  styleOf,
  stylesFor,
} from "../state/style";
import { ArrivalMarks } from "./arrival-marks";
import { BoardMap } from "./board-map";
import { BoardMarks } from "./board-marks";
import { BoardMenu } from "./board-menu";
import { BoardPresence } from "./board-presence";
import { BoardComments, type OpenComment } from "./comments";
import { EditorHeader, type ExportFormat } from "./editor-header";
import { FindBar } from "./find-bar";
import { Presenter, PrintPages } from "./presenter";
import { nameOfShape, SceneLayer, ShapeList } from "./scene-layer";
import { canGrow, SelectionFrame, type Side } from "./selection-frame";
import { ShortcutsDialog } from "./shortcuts-dialog";
import { type PanelActions, StylePanel } from "./style-panel";
import { TextBox } from "./text-box";
import { ToolBar } from "./tool-bar";
import { isDrawing, nameOfPolygon, SHAPES, STICKERS, TOOLS, type Tool } from "./tools";
import { usePhone } from "./use-phone";
import { type BoardHistory, VersionHistory } from "./version-history";
import { BoardVotes, StartVote } from "./vote";

const PREVIEW = { preview: true };
/** What still works on a board a person may only look at. */
const VIEW_KEYS = new Set([
  "+",
  "=",
  "-",
  "0",
  "!",
  "1",
  "?",
  " ",
  "escape",
  "arrowleft",
  "arrowright",
  "arrowup",
  "arrowdown",
]);
/** For someone who may comment on a board and no more. */
const COMMENT_KEYS = new Set(["c", "h"]);
const SIDE_KEYS: Record<string, Side | undefined> = {
  arrowup: "n",
  arrowright: "e",
  arrowdown: "s",
  arrowleft: "w",
};
/** A shape's look, with the size and colour of the words in it. */
function styleWithLabel(scene: Scene, e: SceneElement): DrawStyle {
  const style = styleOf(e);
  const label = labelOf(scene, e.id);
  if (label?.fontSize) style.fontSize = label.fontSize;
  if (kindOf(e) === "note") style.strokeColor = label?.strokeColor ?? INK;
  return style;
}
const STICKER_SIZE = 48;
type BoxKind = "rectangle" | "ellipse" | "diamond" | PolygonKind;
const isBoxKind = (kind: string): kind is BoxKind =>
  ["rectangle", "ellipse", "diamond"].includes(kind) || isPolygonKind(kind);
/** What the style panel covers at the left, and how wide a canvas has room to leave it clear. */
const PANEL = 256;
const WIDE = 900;
/** Includes the phone's bottom inset and the extra row that appears with a selection. */
function drawingMargins(canvas: HTMLElement) {
  if (canvas.clientWidth >= 768)
    return { top: 84, right: 40, bottom: 72, left: canvas.clientWidth > WIDE ? PANEL : 40 };
  const stage = canvas.parentElement;
  const zoom = stage?.querySelector<HTMLElement>(".wb-view");
  const tools =
    stage?.querySelector<HTMLElement>(".wb-quick") ??
    stage?.querySelector<HTMLElement>(".wb-toolbar");
  return {
    top: zoom ? zoom.offsetTop + zoom.offsetHeight + 8 : 16,
    right: 16,
    bottom: tools ? canvas.clientHeight - tools.offsetTop + 8 : 16,
    left: 16,
  };
}
/** Others' changes are mentioned once, not each time while they draw. */
const MENTION_AGAIN = 60_000;
const COMMENT_NOTICE = "whiteboard-comment";
const LATE_NOTICE = "whiteboard-comment-late";
const REFUSED_NOTICE = "whiteboard-comment-refused";
/** How long a finger rests on the board before its menu opens. */
const LONG_PRESS = 550;
/** As wide as the menu is, with a margin. */
const MENU_WIDTH = 250;
/** Moves by the arrow keys are said once they stop. */
const SAY_AFTER = 600;
const countOf = (count: number) => `${count} ${count === 1 ? "shape" : "shapes"}`;
/** How far a pointer moves, on screen, before a press becomes a drag. */
const SLOP = 4;
/** After a closing dialog has given its focus back. */
const CANVAS_FOCUS_MS = 50;
const LIMIT_NOTICE = "Couldn’t draw this shape. Check the board limits.";
const FULL_NOTICE = "This board is full. Delete some shapes to add more.";
interface Gesture {
  kind: "draw" | "move" | "box" | "pan" | "resize" | "turn" | "point" | "erase" | "place";
  start: Point;
  screen: Point;
  scene: Scene;
  /** What letting go keeps; unset until something has changed. */
  next?: Scene;
  view: Viewport;
  ids: string[];
  element?: SceneElement;
  points: Point[];
  handle?: string;
  index?: number;
  bounds?: Bounds;
  guides?: Guide[];
  moved?: boolean;
  pen?: boolean;
  copied?: boolean;
  /** The side of the chosen shape an arrow is being drawn from. */
  side?: Side | undefined;
  /** How hard a pen was pressed at each point. */
  pressures?: number[];
  /** A locked shape under the press, chosen if the press was not a drag. */
  locked?: string | undefined;
}
/** The shape a label is in, or the shape itself. */
function holderOf(scene: Scene, e: SceneElement): SceneElement | undefined {
  const [id] = withoutLabels(scene, [e.id]);
  return scene.elements.find((other) => other.id === id);
}
/** Every shape in the groups these belong to, without locked ones unless asked for directly. */
function wholeGroups(scene: Scene, ids: readonly string[]): string[] {
  const chosen = new Set(ids);
  const groups = new Set(
    scene.elements.filter((e) => chosen.has(e.id)).flatMap((e) => e.groupIds?.at(-1) ?? []),
  );
  return groups.size
    ? withoutLabels(
        scene,
        scene.elements
          .filter(
            (e) =>
              chosen.has(e.id) ||
              (isRenderable(e) &&
                !e.locked &&
                Array.isArray(e.groupIds) &&
                e.groupIds.some((g) => groups.has(g))),
          )
          .map((e) => e.id),
      )
    : withoutLabels(scene, ids);
}
/** Settles labels and arrows after shapes changed size. */
const settle = (scene: Scene, ids: readonly string[]) =>
  followArrows(fitLabels(scene, ids, measureRow, PREVIEW), ids, PREVIEW);

export function BoardEditor({
  board,
  repository,
  onBack,
  onChange,
  onRename,
  retain,
  onCopy,
  onDeleted,
  onFailed,
  hasDraft,
  onWriter,
  pictures,
  headerSlot,
  readOnly = false,
  onShare,
  watch,
  liveSession,
  joined,
  made,
  me,
  owner = true,
  versions,
  remarks,
  keepReply,
  resumeReplies,
}: {
  /** The editor stays open when a new board's address in the pod replaces its first id. */
  board: Board;
  repository: BoardAccess;
  onBack: () => void;
  onChange: (b: Board, replace?: boolean) => void;
  /** Absent while the board has no address in the pod to rename. */
  onRename?: ((title: string) => void) | undefined;
  retain: (b: Board, pending: boolean) => void;
  onCopy: (scene: Scene) => void;
  /** Saving found that the board is no longer in the pod. */
  onDeleted?: (() => void) | undefined;
  /** Told why the pod could not be asked for changes, or would not take any. */
  onFailed?: ((error: unknown) => void) | undefined;
  hasDraft: boolean;
  onWriter?: (id: string, writer: BoardAutosave) => () => void;
  /** The pod's copies of pictures this browser's draft leaves out, once they have been read. */
  pictures?: Scene["files"] | undefined;
  /** The app's top bar. The name and menus sit above the canvas without one. */
  headerSlot?: HTMLElement | null;
  /** Someone else's board that this person may look at and no more. */
  readOnly?: boolean;
  /** Absent where no earlier versions are kept: a new board, or one in someone else's pod. */
  versions?: BoardHistory | undefined;
  onShare?: (() => void) | undefined;
  /** What another tab had saved for this new board before it got here. */
  joined?: Arrival | undefined;
  /** The drawing a new board was made with in the pod. */
  made?: Scene | undefined;
  /** Calls back when the board may have changed in the pod. */
  watch?: ((check: () => void) => () => void) | undefined;
  /** Only after reading this drawing with the active account. */
  liveSession?: PodSession | undefined;
  /** The WebID that comments are written as. Without one they can only be read. */
  me?: string | undefined;
  /** Whether the board is this person's own. */
  owner?: boolean;
  /** Where people who may not draw on the board leave their comments. */
  remarks?: BoardRemarks | undefined;
  keepReply?: KeepReply | undefined;
  resumeReplies?: ResumeReplies | undefined;
}) {
  const [state, setState] = useState(() => history(board.scene)),
    [preview, setPreview] = useState<Scene | null>(null),
    [selection, setSelection] = useState<string[]>([]),
    [tool, setTool] = useState<Tool>(readOnly ? "hand" : "select"),
    [keep, setKeep] = useState(false),
    [view, setView] = useState(INITIAL_VIEW),
    [saveStatus, setSaveStatus] = useState<SaveState>("saved"),
    // The board names a canvas it can't be saved to: only a new board can hold the drawing.
    [foreign, setForeign] = useState(false),
    [remote, setRemote] = useState<Board | null>(null),
    [conflict, setConflict] = useState<Scene | null>(null),
    [marquee, setMarquee] = useState<Bounds | null>(null),
    [guides, setGuides] = useState<Guide[]>([]),
    [targets, setTargets] = useState<string[]>([]),
    [busy, setBusy] = useState(false),
    [panning, setPanning] = useState(false),
    [help, setHelp] = useState(false),
    [finding, setFinding] = useState(false),
    [startingVote, setStartingVote] = useState(false),
    [looking, setLooking] = useState(false),
    /** The vote whose result is on show. */
    [result, setResult] = useState<string | null>(null),
    [talk, setTalk] = useState<OpenComment | null>(null),
    [listing, setListing] = useState(false),
    [polygonKind, setPolygonKind] = useState<PolygonKind>(SHAPES[0]?.kind as PolygonKind),
    [sticker, setSticker] = useState<string>(STICKERS[0].emoji),
    /** The last thing done, for people who can't see the board. */
    [said, setSaid] = useState(""),
    /** Whether the open menu is for shapes, or for the board. */
    [menuFor, setMenuFor] = useState<"shapes" | "board">("board"),
    [showing, setShowing] = useState(false),
    [printing, setPrinting] = useState(false),
    [onlySelected, setOnlySelected] = useState(false),
    [penStyles, setPenStyles] = useState(PEN_STYLES),
    [copiedStyle, setCopiedStyle] = useState<DrawStyle | null>(null),
    [preferences, setPreferences] = useState(readPreferences),
    [textEntry, setTextEntry] = useState<TextEntry | null>(null),
    [style, setStyle] = useState<DrawStyle>(DEFAULT_DRAW_STYLE);
  const phone = usePhone();
  const touch = typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
  const [size, setSize] = useState({ width: 0, height: 0 });
  const root = useRef<HTMLDivElement>(null),
    picker = useRef<HTMLInputElement>(null),
    gesture = useRef<Gesture | null>(null),
    held = useRef<(() => void)[]>([]),
    /** A finger resting on the board, about to open the menu. */
    resting = useRef<ReturnType<typeof setTimeout> | undefined>(undefined),
    /** Where a long press was. Its menu may open further left, to fit on a phone. */
    pressed = useRef<Point | null>(null),
    touched = useRef(false),
    /** When others' changes last came in. */
    mentioned = useRef(0),
    /** What was chosen in the menu, done once it has closed and let go of the focus. */
    chosenInMenu = useRef<(() => void) | null>(null),
    saying = useRef<ReturnType<typeof setTimeout> | undefined>(undefined),
    lastTap = useRef<{ at: number; screen: Point } | null>(null),
    pointer = useRef<Point | null>(null),
    clipboard = useRef<Scene | null>(null),
    pointers = useRef(new Map<number, Point>()),
    pinch = useRef<{ distance: number; point: Point; view: Viewport } | null>(null);
  /** A pen has been used, so fingers and palms move the board instead of drawing on it. */
  const penOnly = useRef(preferences.pen);
  penOnly.current = preferences.pen;
  /** Others' changes that the editor's own drawing does not have yet. */
  const arrivals = useRef<Arrival[]>([]);
  const withArrivals = (mine: Scene) =>
    arrivals.current.reduce((now, { base, theirs }) => mergeScenes(base, now, theirs), mine);
  const arrive = useRef(() => {});
  const typing = useRef(textEntry);
  typing.current = textEntry;
  const current = useRef(state);
  current.current = state;
  // Text still being typed is part of the board for saving, but one step for undo.
  const typed = useMemo(() => {
    try {
      return textEntry ? applyText(state.present, textEntry) : state.present;
    } catch {
      return state.present;
    }
  }, [state.present, textEntry]);
  /** The board as it leaves the editor. */
  const latest = useRef(typed);
  const lasting = useMemo(() => dropDeleted(typed), [typed]);
  latest.current = lasting;
  const scene = preview ?? typed;

  const fitTo = (to: Scene) => {
    const canvas = root.current;
    if (!canvas?.clientWidth) return setView(INITIAL_VIEW);
    setView(
      to.elements.some(isRenderable)
        ? fitView(
            sceneBounds(to),
            { width: canvas.clientWidth, height: canvas.clientHeight },
            drawingMargins(canvas),
          )
        : INITIAL_VIEW,
    );
  };
  const opening = useRef(() => {});
  opening.current = () => fitTo(board.scene);
  useLayoutEffect(() => opening.current(), []);
  useLayoutEffect(() => {
    const canvas = root.current;
    if (!canvas) return;
    const measure = () =>
      setSize((last) =>
        last.width === canvas.clientWidth && last.height === canvas.clientHeight
          ? last
          : { width: canvas.clientWidth, height: canvas.clientHeight },
      );
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const watcher = new ResizeObserver(measure);
    watcher.observe(canvas);
    return () => watcher.disconnect();
  }, []);
  const lastArea = useRef<DrawnArea | null>(null);
  const area = drawnArea(view, size, lastArea.current);
  lastArea.current = area;
  // The tool keys work from the canvas, so it takes the focus once whatever opened the board has
  // let go of it: a dialog that closes gives it back to a button that may be gone.
  useEffect(() => {
    const timer = setTimeout(() => {
      const { activeElement } = document;
      if (!activeElement || activeElement === document.body)
        root.current?.focus({ preventScroll: true });
    }, CANVAS_FOCUS_MS);
    return () => clearTimeout(timer);
  }, []);

  const [saves, setSaves] = useState(0);
  const [accessLost, setAccessLost] = useState(false);
  const failed = (error: unknown) => {
    if (
      (error instanceof StorageError &&
        ["forbidden", "unauthenticated", "not-found"].includes(error.code)) ||
      (error instanceof Error &&
        "status" in error &&
        (error.status === 401 || error.status === 403))
    )
      setAccessLost(true);
    onFailed?.(error);
  };
  const callbacks = useRef({ onChange, retain, onCopy, onDeleted, onFailed: failed });
  callbacks.current = { onChange, retain, onCopy, onDeleted, onFailed: failed };
  // The pod may open while the board is already being drawn on.
  const pod = useRef(repository);
  pod.current = repository;
  const [writer] = useState(() => {
    const access: BoardAccess = {
      read: (url) => pod.current.read(url),
      version: async (board) => (await pod.current.version?.(board)) ?? board.etag,
      save: async (...args) => {
        const saved = await pod.current.save(...args);
        // A refresh can also report "saved". Only an actual write should ask others to look.
        setSaves((count) => count + 1);
        return saved;
      },
      replaced: (...args) => pod.current.replaced?.(...args),
    };
    return new BoardAutosave(
      access,
      board,
      (status, saved, error) => {
        setSaveStatus(status);
        const pending = status !== "saved";
        const kept = pending ? latest.current : saved.scene;
        callbacks.current.retain({ ...saved, scene: kept }, pending);
        callbacks.current.onChange({ ...saved, scene: kept });
        setForeign(status === "error" && error instanceof BoardCanvasError);
        if (error) callbacks.current.onFailed?.(error);
        if (status === "error")
          toast.error(
            error instanceof BoardCanvasError
              ? `${error.message} Save it as a new board to go on. Your changes are kept in this browser.`
              : "Couldn't save. Your board is kept in this browser; retry or export a copy.",
            { id: "whiteboard-save" },
          );
        if (status === "conflict") {
          setConflict(latest.current);
          void access.read(saved.descriptor).then(setRemote, (error) => {
            const { onDeleted } = callbacks.current;
            if (onDeleted && error instanceof StorageError && error.code === "not-found") {
              setConflict(null);
              onDeleted();
            } else toast.error("Couldn't load the other version. Your drawing is still safe here.");
          });
        }
      },
      undefined,
      (arrival) => {
        arrivals.current.push(arrival);
        arrive.current();
      },
      !hasDraft && !!board.descriptor,
    );
  });
  const publish = useRef<(next: Scene) => void>(() => {});
  publish.current = (drawn) => {
    if (readOnly) return;
    const next = withArrivals(drawn);
    if (board.descriptor) {
      writer.adopt(board, made ?? null);
      return writer.update(next);
    }
    const draft = { ...board, scene: next };
    callbacks.current.retain(draft, true);
    callbacks.current.onChange(draft);
  };
  const pause = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  /** Hands over text typed in the last moment, before the page or the editor goes away. */
  const flushTyping = useRef(() => {});
  flushTyping.current = () => {
    if (pause.current === undefined) return;
    clearTimeout(pause.current);
    pause.current = undefined;
    publish.current(latest.current);
  };
  const releaseWriter = useRef<() => void>(() => {});
  useEffect(() => {
    const release = onWriter?.(board.id, writer) ?? (() => {});
    releaseWriter.current = release;
    return () => {
      flushTyping.current();
      void writer.dispose().finally(release);
    };
  }, [board.id, writer, onWriter]);
  const retireWriter = () => {
    void writer.finish().finally(() => releaseWriter.current());
  };
  // Whether the board opened with unsaved work. Saving itself changes `hasDraft`, so following
  // it would send the same drawing again after every save, without end.
  const openedWithDraft = useRef(hasDraft);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      if (!openedWithDraft.current) return;
    }
    clearTimeout(pause.current);
    pause.current = undefined;
    if (!typing.current) publish.current(lasting);
    // Each save keeps a copy of the board in this browser, so typing waits for a pause.
    else pause.current = setTimeout(() => flushTyping.current(), 300);
  }, [lasting]);
  // Another person's or tab's version of the board, when nothing here is waiting to be saved.
  useEffect(
    () => watch?.(() => writer.refresh().catch((e) => callbacks.current.onFailed(e))),
    [watch, writer],
  );
  // A check already on its way back may predate the save that prompted this one.
  const checkAfterSave = useCallback(
    () => writer.confirm().catch((e) => callbacks.current.onFailed(e)),
    [writer],
  );
  useLayoutEffect(() => {
    if (!joined) return;
    arrivals.current.push(joined);
    arrive.current();
  }, [joined]);
  // A new board now has its address: what was drawn since it was sent goes after it.
  const settled = useRef(() => {});
  settled.current = () => {
    if (!board.descriptor) return;
    // From here on others may draw on it too, even if nothing more is drawn here.
    writer.adopt(board, made ?? null);
    if (hasDraft || latest.current !== board.scene) publish.current(latest.current);
  };
  const address = useRef(board.descriptor);
  useLayoutEffect(() => {
    if (address.current === board.descriptor) return;
    address.current = board.descriptor;
    settled.current();
  }, [board.descriptor]);
  // Nothing is sent before the pod is open, so what waited goes now.
  const opened = useRef(repository);
  useEffect(() => {
    if (opened.current === repository) return;
    opened.current = repository;
    void writer.retry();
  }, [repository, writer]);
  useLayoutEffect(() => {
    if (!pictures) return;
    const fill = (scene: Scene) => fillPictures(scene, pictures);
    setState((value) => ({
      ...value,
      past: value.past.map(fill),
      present: fill(value.present),
      future: value.future.map(fill),
    }));
  }, [pictures]);
  useEffect(() => {
    const flush = () => {
      flushTyping.current();
      void writer.flush(true);
    };
    const hidden = () => {
      if (document.visibilityState === "hidden") flush();
    };
    const retry = () => {
      void writer.retry();
    };
    addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", hidden);
    addEventListener("online", retry);
    return () => {
      removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", hidden);
      removeEventListener("online", retry);
    };
  }, [writer]);
  useEffect(() => {
    const canvas = root.current;
    if (!canvas) return;
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const point: Point = [event.clientX - rect.left, event.clientY - rect.top];
      if (event.ctrlKey || event.metaKey)
        setView((value) => zoomAt(value, Math.exp(-event.deltaY * 0.01), point));
      else setView((value) => ({ ...value, x: value.x - event.deltaX, y: value.y - event.deltaY }));
    };
    canvas.addEventListener("wheel", wheel, { passive: false });
    return () => canvas.removeEventListener("wheel", wheel);
  }, []);

  const edit = (makeScene: () => Scene) => {
    if (readOnly) return;
    try {
      const made = makeScene();
      const before = new Set(current.current.present.elements);
      // A shape belongs to the section it is over, wherever the edit came from.
      const settled = made.elements.some((e) => e.type === "frame" && !e.isDeleted)
        ? settleFrames(
            made,
            made.elements.filter((e) => !before.has(e)).map((e) => e.id),
            PREVIEW,
          )
        : made;
      const next = commit(current.current, settled);
      current.current = next;
      latest.current = next.present;
      setState(next);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't edit this board");
    }
    setPreview(null);
  };
  const say = (words: string) => {
    clearTimeout(saying.current);
    setSaid(words);
  };
  useEffect(
    () => () => {
      clearTimeout(resting.current);
      clearTimeout(saying.current);
      // Its Undo works on this board only while it is open.
      toast.dismiss(COMMENT_NOTICE);
    },
    [],
  );
  const post = useRef<RemarkPost | null>(null);
  const [amendments] = useState(() => new LocalRevisions());
  const [sending, setSending] = useState(() => new Set<string>());
  const finishPost = (id: string) =>
    setSending((items) => {
      const next = new Set(items);
      next.delete(id);
      return next;
    });
  const forget = (remark: Remark) => {
    finishPost(remark.message.id);
    try {
      const next = amendments.refused(current.current.present, remark);
      current.current = comment(current.current, next);
      latest.current = next;
      setState(current.current);
    } catch {
      // A newer message arrived meanwhile. Leave it alone.
    }
    if (isRemoval(remark)) {
      toast.dismiss(COMMENT_NOTICE);
      toast.error("The comment couldn’t be deleted. Check your access to the board.");
      return;
    }
    toast.error("Your comment wasn't sent. You can copy it from All boards.", {
      id: REFUSED_NOTICE,
      duration: Number.POSITIVE_INFINITY,
      action: { label: "All boards", onClick: onBack },
    });
  };
  const listen = useRef<(waiting: Waiting) => void>(() => {});
  listen.current = ({ remarks: found, whole, verified }) =>
    whenStill(() => {
      const now = current.current.present;
      let next = now;
      try {
        next = amendments.apply(hear(now, found, whole, verified));
        if (next === now) return;
        current.current = comment(current.current, next);
      } catch {
        // A full board takes no more. The comments stay where they are.
        return;
      }
      latest.current = next;
      setState(current.current);
      const fresh = saidSince(now, next).filter(({ message }) => message.by !== me).length;
      if (fresh) say(fresh === 1 ? "New comment" : `${fresh} new comments`);
    });
  const refused = useRef(forget);
  refused.current = forget;
  useEffect(() => {
    if (!remarks) return;
    /** Whether the look under way found a comment that the board doesn't have. */
    let news = false;
    const sender = new RemarkPost(
      remarks,
      {
        found: (found) => {
          news = true;
          listen.current(found);
        },
        late: () =>
          toast.warning("Your change hasn’t been sent. Keep the board open to try again.", {
            id: LATE_NOTICE,
          }),
        refused: (remark) => {
          if (post.current === sender) refused.current(remark);
        },
      },
      {
        now: () => current.current.present,
        current: () => writer.confirm(),
        stored: owner ? () => writer.stored : undefined,
      },
    );
    post.current = sender;
    const look = async () => {
      news = false;
      await sender.look().catch(() => {});
      return news;
    };
    void look();
    const stop = lookOften(look);
    const stopWarning = warnBeforeLeaving(() => sender.unsent, { save: () => sender.settle() });
    return () => {
      stop();
      stopWarning();
      toast.dismiss(LATE_NOTICE);
      toast.dismiss(REFUSED_NOTICE);
      post.current = null;
    };
  }, [remarks, owner, writer]);
  /** Changes what is said about the board, which is saved with it but is no step to undo. */
  const discuss = (make: (scene: Scene) => Scene, revision?: LocalRevision): boolean => {
    if (!me) return false;
    try {
      const before = current.current.present;
      const next = comment(current.current, make(before));
      if (readOnly) {
        // The board isn't this person's to change: what they say goes beside it.
        if (!post.current) return false;
        if (revision) amendments.remember(revision);
        for (const remark of revision ? [revision.remark] : saidSince(before, next.present)) {
          const id = remark.message.id;
          const received =
            !isRemoval(remark) &&
            keepReply?.({
              id: board.id,
              title: board.title,
              messageId: remark.message.id,
              text: remark.message.text,
            });
          setSending((items) => new Set(items).add(id));
          void post.current.send(remark, () => {
            finishPost(id);
            if (received) received();
            if (root.current)
              say(
                isRemoval(remark) ? "Deletion sent" : revision ? "Correction sent" : "Comment sent",
              );
          });
        }
      }
      current.current = next;
      latest.current = next.present;
      setState(next);
      return true;
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't add this comment");
      return false;
    }
  };
  /**
   * Makes an edit once nothing is being dragged. Letting go keeps the drag's own copy of the
   * board, which would leave the edit out.
   */
  const whenStill = (run: () => void) => {
    if (gesture.current) held.current.push(run);
    else run();
  };
  const [arrived, setArrived] = useState<readonly string[]>([]);
  arrive.current = () =>
    whenStill(() => {
      const waiting = arrivals.current.splice(0);
      if (!waiting.length) return;
      const bring = (scene: Scene) =>
        waiting.reduce((now, { base, theirs }) => mergeScenes(base, now, theirs), scene);
      // Undo takes back what was done here, and leaves what others did.
      const { past, present, future } = current.current;
      const near = present.elements.length > 1000 ? 5 : 50;
      const next = {
        past: past.slice(-near).map(bring),
        present: amendments.apply(bring(present)),
        future: future.slice(0, near).map(bring),
      };
      current.current = next;
      latest.current = next.present;
      setState(next);
      const live = new Set(next.present.elements.map((e) => e.id));
      setSelection((chosen) => chosen.filter((id) => live.has(id)));
      const marks = arrivedShapes(waiting);
      if (marks.length) setArrived(marks);
      // An answer shows in the open conversation, whose box the message would cover on a phone.
      const drawn = waiting.some(
        ({ base, theirs }) => !isSameScene(withoutComments(base), withoutComments(theirs)),
      );
      if (talk && !drawn) return;
      if (Date.now() - mentioned.current > MENTION_AGAIN)
        toast("New changes were added to this board.", { id: "whiteboard-arrived" });
      mentioned.current = Date.now();
    });
  const step = (move: (state: History) => History) =>
    whenStill(() => {
      const next = move(current.current);
      if (next !== current.current) say(move === undo ? "Undone" : "Done again");
      current.current = next;
      latest.current = dropDeleted(next.present);
      setState(next);
      const live = new Set(latest.current.elements.map((e) => e.id));
      setSelection((chosen) => chosen.filter((id) => live.has(id)));
    });
  const selected = useMemo(() => {
      const chosen = new Set(selection);
      return chosen.size ? scene.elements.filter((e) => chosen.has(e.id) && !e.isDeleted) : [];
    }, [scene.elements, selection]),
    only = selected.length === 1 ? selected[0] : undefined;
  /** Chosen shapes that may change: a locked one only unlocks. */
  const free = () => {
    const open = new Set(
      current.current.present.elements.filter((e) => !e.locked && !e.isDeleted).map((e) => e.id),
    );
    return selection.filter((id) => open.has(id));
  };
  /** The look of what a tool draws next. */
  const styleFor = (kind: string): DrawStyle =>
    isPen(kind) ? { ...style, ...penStyles[kind] } : style;
  const change = (make: (scene: Scene, ids: string[]) => Scene) => {
    const ids = free();
    if (ids.length) edit(() => make(current.current.present, ids));
  };
  const middle = (): Point =>
    canvasPoint(
      view,
      (root.current?.clientWidth ?? 600) / 2,
      (root.current?.clientHeight ?? 400) / 2,
    );

  const finishText = () => {
    const entry = typing.current;
    if (!entry) return;
    typing.current = null;
    setTextEntry(null);
    edit(() => applyText(current.current.present, entry));
    const chosen = entry.containerId ?? entry.id;
    if (current.current.present.elements.some((e) => e.id === chosen && !e.isDeleted))
      setSelection([chosen]);
  };
  const startText = (entry: TextEntry) => {
    finishText();
    const now = current.current.present;
    if (isFull(now) && !now.elements.some((e) => e.id === entry.id))
      return void toast.error(FULL_NOTICE);
    typing.current = entry;
    setTextEntry(entry);
    setSelection([]);
    if (!keep) setTool("select");
  };
  const textAt = (point: Point) =>
    startText({ id: newId(), point, value: "", style: elementStyle(style, "text") });
  /** Edits a text, or the label of a shape that can hold one. */
  const writeIn = (e: SceneElement | undefined) => {
    if (!e || e.locked) return;
    if (e.type === "text")
      return startText({
        id: e.id,
        point: [e.x, e.y],
        value: writtenIn(e),
      });
    if (!canHoldLabel(e)) return;
    const label = labelOf(current.current.present, e.id);
    startText({
      id: label?.id ?? newId(),
      containerId: e.id,
      point: [e.x, e.y],
      value: label ? writtenIn(label) : "",
      style: { fontSize: style.fontSize, strokeColor: kindOf(e) === "note" ? INK : e.strokeColor },
    });
  };
  const addNote = (centre: Point) => {
    const note = makeNote([centre[0] - NOTE_SIZE / 2, centre[1] - NOTE_SIZE / 2], {
      backgroundColor: style.backgroundColor === "transparent" ? NOTE_FILL : style.backgroundColor,
    });
    edit(() => addElement(current.current.present, note, PREVIEW));
    if (current.current.present.elements.includes(note)) writeIn(note);
  };
  const covered = size.width > WIDE ? PANEL : 0;
  /** Brings a shape just added into view, when it landed off the screen. */
  const reveal = (e: Bounds) => {
    const { width, height } = size;
    const [left, top] = [e.x * view.zoom + view.x, e.y * view.zoom + view.y];
    const [w, h] = [e.width * view.zoom, e.height * view.zoom];
    if (phone && width && root.current) {
      // The branching handles extend 22 px beyond the shape, with a 14 px touch target radius.
      const margin = drawingMargins(root.current);
      const gap = 36;
      const room = {
        width: width - margin.left - margin.right,
        height: height - margin.top - margin.bottom,
      };
      if (
        left < margin.left + gap ||
        top < margin.top + gap ||
        left + w + gap > width - margin.right ||
        top + h + gap > height - margin.bottom
      )
        setView((v) => {
          const next = centreOn(v, e, room);
          return { ...next, x: next.x + margin.left, y: next.y + margin.top };
        });
      return;
    }
    if (width && (left < covered || top < 0 || left + w > width || top + h > height))
      setView((v) => centreOn(v, e, size, covered));
  };
  /** From one sticky note straight to the next, as they come to mind. */
  const nextNote = () => {
    const id = typing.current?.containerId;
    finishText();
    const now = current.current.present;
    const from = now.elements.find((e) => e.id === id && !e.isDeleted);
    if (!from) return;
    const { backgroundColor, width, height } = from;
    const note = { ...makeNote(afterNote(now, from), { backgroundColor }), width, height };
    edit(() => addElement(current.current.present, note, PREVIEW));
    if (!current.current.present.elements.some((e) => e.id === note.id)) return;
    reveal(note);
    writeIn(note);
  };
  /** Makes a sticky note of each line in a text on the board, in its place. */
  const splitIntoNotes = (id: string, text?: string) =>
    whenStill(() => {
      const now = current.current.present;
      const words = now.elements.find((e) => e.id === id && !e.isDeleted);
      if (!words) return;
      const lines = linesForNotes(text ?? writtenIn(words));
      if (lines.length > MOST_NOTES)
        return void toast.error(`That's too many notes at once. Try up to ${MOST_NOTES} lines.`);
      if (!lines.length || isFull(now, lines.length * 2)) return void toast.error(FULL_NOTICE);
      let ids: string[] = [];
      edit(() => {
        const made = addNotes(deleteElements(now, [id], PREVIEW), lines, [words.x, words.y]);
        ids = made.ids;
        return made.scene;
      });
      setTool("select");
      setSelection(ids);
      if (ids.length) reveal(sceneBounds(current.current.present, ids));
      say(`Added ${ids.length} sticky notes`);
    });
  const addSticker = (at: Point) => {
    const id = newId();
    const look = { fontSize: STICKER_SIZE, strokeColor: INK };
    const wide = measureRow(sticker, look);
    const point: Point = [at[0] - wide / 2, at[1] - (STICKER_SIZE * 1.25) / 2];
    if (isFull(current.current.present)) return void toast.error(FULL_NOTICE);
    edit(() =>
      updateElements(
        applyText(current.current.present, { id, point, value: sticker, style: look }),
        [id],
        { customData: STICKER_DATA },
        PREVIEW,
      ),
    );
    say(`Added ${STICKERS.find(({ emoji }) => emoji === sticker)?.name ?? "sticker"}`);
  };
  /** On a phone the conversation covers the foot of the board, so its pin moves up out of the way. */
  const aboveCard = ([, y]: Point) => {
    const low = y * view.zoom + view.y - size.height * 0.35;
    if (phone && low > 0) setView((v) => ({ ...v, y: v.y - low }));
  };
  /** Starts a comment on the shape there, or on the board itself. */
  const commentAt = (at: Point, on?: string) => {
    if (!me) return;
    const now = current.current.present;
    const found = on ? undefined : hitElement(now, at, 6 / view.zoom);
    setTalk({ place: placeAt(now, at, on ?? (found && holderOf(now, found)?.id)) });
    aboveCard(at);
    setTool(readOnly ? "hand" : "select");
  };
  /** On the corner of the chosen shape, or in the middle of the screen. */
  const commentHere = () => {
    const shape = selected[0];
    if (!shape) return commentAt(middle());
    const box = sceneBounds(current.current.present, [shape.id]);
    commentAt([box.x + box.width, box.y], shape.id);
  };
  const addSection = (x: number, y: number) => {
    const section = createElement("frame", x, y, 480, 360, { name: "Section" });
    edit(() => addElement(current.current.present, section, PREVIEW));
    setSelection([section.id]);
    say("Added a section");
    if (!keep) setTool("select");
  };
  const addBox = (type: BoxKind, x: number, y: number) => {
    const element = isPolygonKind(type)
      ? polygon(type, x, y, 140, 110, elementStyle(style, type))
      : createElement(type, x, y, 140, 80, elementStyle(style, type));
    edit(() => addElement(current.current.present, element, PREVIEW));
    setSelection([element.id]);
    say(`Added ${isPolygonKind(type) ? nameOfPolygon(type) : type}`);
    if (!keep) setTool("select");
  };
  /** Adds the next step of a diagram beside the chosen shape, joined to it, and writes in it. */
  const grow = (side: Side) => {
    const from = only;
    if (!from || from.locked || !canGrow(from)) return;
    const { width, height, ...place } = localBounds(from);
    const [left, top] = [from.x + place.x, from.y + place.y];
    const now = current.current.present;
    const [dx, dy] = { n: [0, -1], e: [1, 0], s: [0, 1], w: [-1, 0] }[side] as [number, number];
    let [x, y] = [left + dx * (width + 100), top + dy * (height + 80)];
    const taken = () =>
      now.elements.some((e) => {
        const box = elementBounds(e);
        return (
          canAttach(e) &&
          box.x < x + width &&
          box.y < y + height &&
          box.x + box.width > x &&
          box.y + box.height > y
        );
      });
    // Another branch goes beside the last one.
    for (let i = 0; i < 50 && taken(); i++) {
      if (dx) y += height + 30;
      else x += width + 30;
    }
    const kind = kindOf(from);
    const look = elementStyle(styleOf(from), kind);
    const next = isPolygonKind(kind)
      ? polygon(kind, x, y, width, height, look)
      : createElement(from.type as "rectangle", x, y, width, height, {
          ...look,
          ...(kind === "note" ? { strokeColor: "transparent", customData: NOTE_DATA } : {}),
        });
    const line = arrow(
      from.x,
      from.y,
      [
        [0, 0],
        [1, 1],
      ],
      elementStyle(style, "arrow"),
    );
    edit(() => {
      let made = addElement(addElement(now, next, PREVIEW), line, PREVIEW);
      made = attachArrow(made, line.id, "startBinding", from.id, PREVIEW);
      made = attachArrow(made, line.id, "endBinding", next.id, PREVIEW);
      made = followArrows(made, [line.id], PREVIEW);
      return style.path === "straight" ? made : shapeArrow(made, [line.id], style.path, PREVIEW);
    });
    const added = current.current.present.elements.find((e) => e.id === next.id);
    if (!added) return;
    reveal(next);
    writeIn(added);
  };
  const connect = () => {
    const [from, to] = selected.map((e) => e.id);
    if (!from || !to) return;
    const line = arrow(
      0,
      0,
      [
        [0, 0],
        [1, 1],
      ],
      elementStyle(style, "arrow"),
    );
    edit(() => {
      let next = addElement(current.current.present, line, PREVIEW);
      next = attachArrow(next, line.id, "startBinding", from, PREVIEW);
      next = attachArrow(next, line.id, "endBinding", to, PREVIEW);
      next = followArrows(next, [line.id], PREVIEW);
      return style.path === "straight" ? next : shapeArrow(next, [line.id], style.path, PREVIEW);
    });
    setSelection([line.id]);
  };

  const place = (copied: Scene, centre?: Point) => {
    const box = sceneBounds(copied);
    edit(() => {
      const added = pasteScene(
        current.current.present,
        copied,
        centre
          ? [centre[0] - box.x - box.width / 2, centre[1] - box.y - box.height / 2]
          : undefined,
      );
      setSelection(withoutLabels(added.scene, added.ids));
      return added.scene;
    });
  };
  const addImages = async (files: readonly Blob[], at: Point) => {
    for (const [i, source] of files.entries())
      try {
        const { id, file, width, height } = await readImage(source);
        const element = createElement(
          "image",
          at[0] - width / 2 + i * 24,
          at[1] - height / 2 + i * 24,
          width,
          height,
          { fileId: id, strokeColor: "transparent", backgroundColor: "transparent" },
        );
        whenStill(() => {
          edit(() => {
            const present = current.current.present;
            return addElement(
              { ...present, files: { ...present.files, [id]: { ...file } } },
              element,
              PREVIEW,
            );
          });
          setSelection([element.id]);
        });
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Couldn't add this picture");
      }
  };
  const copyTo = (event: ClipboardEvent, cut: boolean) => {
    if ((event.target as Element).closest("input, textarea") || !selection.length) return;
    event.preventDefault();
    const picked = pickShapes(
      current.current.present,
      withStickers(current.current.present, selection),
    );
    clipboard.current = picked;
    event.clipboardData.setData("text/plain", shapesToText(picked));
    if (cut) whenStill(remove);
  };
  const pasteFrom = (event: ClipboardEvent) => {
    if (readOnly || (event.target as Element).closest("input, textarea")) return;
    event.preventDefault();
    const at = pointer.current ?? middle();
    const images = [...event.clipboardData.files].filter((f) => f.type.startsWith("image/"));
    if (images.length) return void addImages(images, at);
    const words = event.clipboardData.getData("text/plain").replace(/\r\n?/g, "\n");
    const shapes = shapesFromText(words);
    if (shapes === "refused")
      return void toast.error("These shapes can't be pasted. They are damaged or too large.");
    if (shapes) return whenStill(() => place(shapes, at));
    const copied = clipboard.current;
    if (!words.trim()) return copied ? whenStill(() => place(copied)) : undefined;
    if (words.length > PASTED_TEXT)
      return void toast.error("That's too much text for a board. Paste up to 20,000 characters.");
    const look = elementStyle(style, "text");
    const entry = { id: newId(), point: at, style: look };
    const value = wrapText(words.trim(), 600, (row) => measureRow(row, look));
    whenStill(() => {
      edit(() => applyText(current.current.present, { ...entry, value }));
      setSelection([entry.id]);
      if (current.current.present.elements.some((e) => e.id === entry.id))
        reveal(sceneBounds(current.current.present, [entry.id]));
      const lines = linesForNotes(words).length;
      if (lines > 1 && lines <= MOST_NOTES)
        toast(`Pasted ${lines} lines as one text.`, {
          id: "whiteboard-lines",
          action: { label: "Make sticky notes", onClick: () => splitIntoNotes(entry.id, words) },
        });
    });
  };
  const remove = () => {
    const ids = free();
    change((next) => deleteElements(next, withStickers(next, ids), PREVIEW));
    // Locked shapes stay, and stay chosen, so Unlock is still at hand.
    setSelection((chosen) => chosen.filter((id) => !ids.includes(id)));
    if (ids.length) say(`Deleted ${countOf(ids.length)}`);
    // The button that was pressed has gone with the panel.
    root.current?.focus({ preventScroll: true });
  };
  /** Cut and copy from a menu, where there is no clipboard event to write to. */
  const copyChosen = () => {
    const picked = pickShapes(
      current.current.present,
      withStickers(current.current.present, selection),
    );
    clipboard.current = picked;
    // Refused by some browsers: it can still be pasted on this board.
    void navigator.clipboard?.writeText(shapesToText(picked)).catch(() => {});
  };
  const duplicate = () =>
    change((next, ids) => {
      const copy = duplicateElements(next, withStickers(next, ids), 24, PREVIEW);
      setSelection(withoutLabels(copy.scene, copy.ids));
      return copy.scene;
    });
  const lock = (locked: boolean) =>
    edit(() =>
      updateElements(
        current.current.present,
        withLabels(current.current.present, selection),
        { locked },
        PREVIEW,
      ),
    );
  const actions: PanelActions = {
    duplicate,
    remove,
    lock,
    connect,
    write: () => writeIn(only),
    group: () =>
      change((next, ids) => groupElements(next, withStickers(next, ids), newId(), PREVIEW)),
    ungroup: () => change((next, ids) => groupElements(next, ids, null, PREVIEW)),
    front: () =>
      change((next, ids) => reorderElements(next, withStickers(next, ids), "front", PREVIEW)),
    back: () =>
      change((next, ids) => reorderElements(next, withStickers(next, ids), "back", PREVIEW)),
    tidy: () =>
      change((next, ids) =>
        carryStickers(next, ids, (now, own) => tidyElements(now, own, PREVIEW)),
      ),
    copyStyle: () => {
      const from = selected[0];
      if (!from) return;
      setCopiedStyle(styleWithLabel(scene, from));
      toast("Style copied. Choose other shapes and paste it.", { id: "whiteboard-style" });
    },
    pasteStyle: copiedStyle
      ? () => change((next, ids) => restyle(next, ids, copiedStyle))
      : undefined,
    link: (link) => change((next, ids) => updateElements(next, ids, { link }, PREVIEW)),
    name: (name) => change((next, ids) => updateElements(next, ids, { name }, PREVIEW)),
    align: (to) =>
      change((next, ids) =>
        carryStickers(next, ids, (now, own) => alignElements(now, own, to, PREVIEW)),
      ),
    distribute: (axis) =>
      change((next, ids) =>
        carryStickers(next, ids, (now, own) => distributeElements(now, own, axis, PREVIEW)),
      ),
    resize: (width, height) =>
      change((next, ids) =>
        settle(resizeElement(next, ids[0] as string, width, height, PREVIEW), ids),
      ),
    turn: (degrees) =>
      change((next, ids) => {
        const e = next.elements.find(({ id }) => id === ids[0]) as SceneElement;
        const box = sceneBounds(next, ids);
        return rotateElements(
          next,
          ids,
          [box.x + box.width / 2, box.y + box.height / 2],
          (degrees * Math.PI) / 180 - e.angle,
          PREVIEW,
        );
      }),
  };

  const screen = (event: { clientX: number; clientY: number }): Point => {
    const box = root.current?.getBoundingClientRect();
    return [event.clientX - (box?.left ?? 0), event.clientY - (box?.top ?? 0)];
  };
  const drop = () => {
    clearTimeout(resting.current);
    gesture.current = null;
    setPreview(null);
    setMarquee(null);
    setGuides([]);
    setTargets([]);
    setBusy(false);
    // After letting go has put its own change on the board.
    if (held.current.length)
      queueMicrotask(() => {
        for (const run of held.current.splice(0)) run();
      });
  };
  const begin = (event: PointerEvent<HTMLDivElement>) => {
    touched.current = event.pointerType === "touch";
    if (event.button !== 0 && event.button !== 1) return;
    event.preventDefault();
    // Leaving the text box keeps what was typed, so this comes before reading the board.
    root.current?.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture(event.pointerId);
    const s = screen(event);
    if (event.pointerType === "pen" && !penOnly.current) {
      penOnly.current = true;
      stable.onPreferences({ ...preferences, pen: true });
      toast("Your pen draws, and your fingers move the board. Change this in the board menu.", {
        id: "whiteboard-pen",
      });
    }
    // A palm resting on the screen while the pen draws is no second finger.
    if (event.pointerType === "touch" && gesture.current?.pen) return;
    // Nor is one that was there before the pen came down.
    if (event.pointerType === "pen") {
      pointers.current.clear();
      pinch.current = null;
      drop();
    }
    pointers.current.set(event.pointerId, s);
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      if (a && b)
        pinch.current = {
          distance: Math.max(1, Math.hypot(a[0] - b[0], a[1] - b[1])),
          point: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2],
          view,
        };
      drop();
      return;
    }
    if (touched.current && !isDrawing(tool) && tool !== "eraser") {
      const { currentTarget: canvas, clientY } = event;
      const clientX = Math.max(0, Math.min(event.clientX, innerWidth - MENU_WIDTH));
      const at = { bubbles: true, cancelable: true, clientX, clientY };
      clearTimeout(resting.current);
      resting.current = setTimeout(() => {
        pressed.current = s;
        canvas.dispatchEvent(new MouseEvent("contextmenu", at));
        pressed.current = null;
      }, LONG_PRESS);
    }
    const p = canvasPoint(view, ...s);
    pointer.current = p;
    const now = current.current.present;
    const mine = free();
    const base: Gesture = {
      kind: "draw",
      start: p,
      screen: s,
      scene: now,
      view,
      ids: mine,
      points: [[0, 0]],
    };
    const target = event.target as Element;
    const attribute = (name: string) => target.closest(`[${name}]`)?.getAttribute(name);
    const chosen = now.elements.find((e) => e.id === mine[0]);
    const pen = event.pointerType === "pen";
    if (event.pointerType === "touch" && penOnly.current && isDrawing(tool)) {
      gesture.current = { ...base, kind: "pan" };
      return;
    }
    const handle = attribute("data-resize"),
      index = attribute("data-point");
    if (tool === "hand" || panning || event.button === 1) {
      gesture.current = { ...base, kind: "pan" };
      return;
    }
    if (chosen && tool === "select") {
      const side = attribute("data-grow") as Side | undefined;
      if (side) {
        const line = createElement("arrow", p[0], p[1], 1, 1, elementStyle(style, "arrow"));
        gesture.current = { ...base, kind: "draw", side, element: line };
        return;
      }
      const middle = attribute("data-middle");
      if (middle) {
        const after = Number(middle);
        gesture.current = {
          ...base,
          kind: "point",
          index: after + 1,
          scene: insertPoint(now, chosen.id, after, p, PREVIEW),
        };
        return;
      }
      const bounds = sceneBounds(now, mine);
      if (handle) gesture.current = { ...base, kind: "resize", handle, bounds };
      else if (index) gesture.current = { ...base, kind: "point", index: Number(index) };
      else if (typeof attribute("data-rotate") === "string")
        gesture.current = { ...base, kind: "turn", bounds };
      if (gesture.current) return;
    }
    if (tool === "text" || tool === "note" || tool === "sticker" || tool === "comment") {
      gesture.current = { ...base, kind: "place" };
      return;
    }
    const named = attribute("data-frame");
    const found = named
      ? now.elements.find((e) => e.id === named)
      : hitElement(now, p, 6 / view.zoom);
    const hit = found && holderOf(now, found);
    if (tool === "eraser") {
      gesture.current = { ...base, kind: "erase" };
      rub(p);
      return;
    }
    if (tool === "select") {
      if (hit && !hit.locked) {
        const hitIds = wholeGroups(now, [hit.id]);
        const ids = event.shiftKey
          ? selection.includes(hit.id)
            ? selection.filter((id) => !hitIds.includes(id))
            : [...new Set([...selection, ...hitIds])]
          : selection.includes(hit.id)
            ? selection
            : hitIds;
        setSelection(ids);
        const locked = new Set(now.elements.filter((e) => e.locked).map((e) => e.id));
        gesture.current = {
          ...base,
          kind: "move",
          ids: withStickers(
            now,
            ids.filter((id) => !locked.has(id)),
          ),
        };
      } else {
        if (!event.shiftKey) setSelection([]);
        gesture.current = {
          ...base,
          kind: "box",
          ids: event.shiftKey ? selection : [],
          locked: hit?.id,
        };
      }
      return;
    }
    const stroke = isPen(tool);
    gesture.current = {
      ...base,
      pen,
      ...(pen && tool === "freedraw" ? { pressures: [event.pressure] } : {}),
      element: isPolygonKind(tool)
        ? polygon(tool, p[0], p[1], 1, 1, elementStyle(style, tool))
        : createElement(stroke ? "freedraw" : tool, p[0], p[1], 1, 1, {
            ...elementStyle(styleFor(tool), tool),
            // Drawn as ink, wider where the hand slows, as Excalidraw draws its own strokes.
            ...(stroke ? { roughness: 1, simulatePressure: tool === "freedraw" && !pen } : {}),
            ...(tool === "highlighter" ? { customData: HIGHLIGHTER_DATA } : {}),
          }),
    };
    if (tool === "arrow") {
      const from = attachTarget(now, p, 10 / view.zoom);
      if (from) setTargets([from.id]);
    }
  };
  const show = (g: Gesture, next: Scene) => {
    g.next = next;
    setPreview(next);
  };
  const rub = (p: Point) => {
    const g = gesture.current;
    if (!g) return;
    const from = g.next ?? g.scene;
    const hit = hitElement(from, p, 6 / view.zoom);
    if (hit && !hit.locked)
      show(g, deleteElements(from, withStickers(from, withoutLabels(from, [hit.id])), PREVIEW));
  };
  /** Attaches an arrow's ends to the shapes beneath them. */
  const attach = (
    next: Scene,
    id: string,
    ends: Partial<Record<"startBinding" | "endBinding", string | null>>,
  ) => {
    let linked = next;
    for (const [end, shape] of Object.entries(ends))
      linked = attachArrow(linked, id, end as "startBinding", shape, PREVIEW);
    setTargets(Object.values(ends).filter((shape) => shape !== null));
    return followArrows(linked, [id], PREVIEW);
  };
  const motion = (event: PointerEvent<HTMLDivElement>) => {
    const s = screen(event);
    // A palm the pen has shut out.
    if (event.buttons && !pointers.current.has(event.pointerId)) return;
    if (pointers.current.has(event.pointerId)) pointers.current.set(event.pointerId, s);
    if (pinch.current && pointers.current.size >= 2) {
      const [a, b] = [...pointers.current.values()];
      if (a && b) {
        const pi = pinch.current;
        const mid: Point = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        const zoomed = zoomAt(
          pi.view,
          Math.hypot(a[0] - b[0], a[1] - b[1]) / pi.distance,
          pi.point,
        );
        setView({
          ...zoomed,
          x: zoomed.x + mid[0] - pi.point[0],
          y: zoomed.y + mid[1] - pi.point[1],
        });
      }
      return;
    }
    const g = gesture.current;
    if (!g) {
      pointer.current = canvasPoint(view, ...s);
      return;
    }
    const far = Math.hypot(s[0] - g.screen[0], s[1] - g.screen[1]) >= SLOP;
    if (!g.moved && !far && g.element?.type !== "freedraw") return;
    g.moved ||= far;
    clearTimeout(resting.current);
    let p = canvasPoint(g.view, ...s);
    pointer.current = p;
    const exact = event.ctrlKey || event.metaKey;
    const near = 6 / g.view.zoom;
    const visible = (): Bounds => {
      const [x, y] = canvasPoint(g.view, 0, 0);
      const { clientWidth = 0, clientHeight = 0 } = root.current ?? {};
      return { x, y, width: clientWidth / g.view.zoom, height: clientHeight / g.view.zoom };
    };
    const lineUp = (box: Bounds) => {
      if (exact || !preferences.snap) {
        setGuides([]);
        return { dx: 0, dy: 0 };
      }
      g.guides ??= snapGuides(g.scene, g.ids, visible());
      const snapped = snapBox(box, g.guides, near);
      setGuides(snapped.lines);
      return snapped;
    };
    if (g.kind === "pan") {
      setView({ ...g.view, x: g.view.x + s[0] - g.screen[0], y: g.view.y + s[1] - g.screen[1] });
      return;
    }
    if (g.kind === "box") {
      const box = dragBox(g.start, p);
      setMarquee(box);
      const caught = new Set(elementsInBox(g.scene, box));
      const open = g.scene.elements.filter((e) => caught.has(e.id) && !e.locked).map((e) => e.id);
      setSelection([...new Set([...g.ids, ...wholeGroups(g.scene, open)])]);
      return;
    }
    if (g.kind === "erase") return rub(p);
    if (g.kind === "place") return;
    if (g.kind === "move") {
      if (event.altKey && !g.copied) {
        const copy = duplicateElements(g.scene, g.ids, 0, PREVIEW);
        g.scene = copy.scene;
        g.ids = withoutLabels(copy.scene, copy.ids);
        g.copied = true;
        setSelection(g.ids);
      }
      setBusy(true);
      let [dx, dy] = [p[0] - g.start[0], p[1] - g.start[1]];
      if (event.shiftKey) {
        if (Math.abs(dx) > Math.abs(dy)) dy = 0;
        else dx = 0;
      }
      // A sticker over a note's edge has no say in what the note lines up with.
      if (!g.bounds) {
        const stickers = new Set(g.scene.elements.filter(isSticker).map((e) => e.id));
        const others = g.ids.filter((id) => !stickers.has(id));
        g.bounds = sceneBounds(g.scene, others.length ? others : g.ids);
      }
      const snapped = lineUp({ ...g.bounds, x: g.bounds.x + dx, y: g.bounds.y + dy });
      if (!event.shiftKey || dx) dx += snapped.dx;
      if (!event.shiftKey || dy) dy += snapped.dy;
      return show(g, moveElements(g.scene, g.ids, dx, dy, PREVIEW));
    }
    const first = g.scene.elements.find((e) => e.id === g.ids[0]);
    if (g.kind === "resize" && first && g.bounds && g.handle) {
      const { bounds, handle } = g;
      if (g.ids.length > 1) {
        const anchor: Point = [
          bounds.x + (handle.includes("w") ? bounds.width : 0),
          bounds.y + (handle.includes("n") ? bounds.height : 0),
        ];
        const scale = Math.max(
          Math.abs(p[0] - anchor[0]) / Math.max(1, bounds.width),
          Math.abs(p[1] - anchor[1]) / Math.max(1, bounds.height),
        );
        return show(g, scaleElements(g.scene, g.ids, anchor, Math.max(0.05, scale), PREVIEW));
      }
      const ratio = event.shiftKey || first.type === "text" || first.type === "image";
      if (!ratio && !first.angle) {
        const snapped = lineUp({ x: p[0], y: p[1], width: 0, height: 0 });
        p = [p[0] + snapped.dx, p[1] + snapped.dy];
      }
      const resized = resizeFromHandle(g.scene, first.id, handle, p, { preview: true, ratio });
      return show(g, settle(resized, g.ids));
    }
    if (g.kind === "turn" && first && g.bounds) {
      const about: Point = [g.bounds.x + g.bounds.width / 2, g.bounds.y + g.bounds.height / 2];
      const heading = (to: Point) => Math.atan2(to[1] - about[1], to[0] - about[0]);
      const from = g.ids.length > 1 ? 0 : first.angle;
      let by = heading(p) - heading(g.start);
      const quarter = Math.PI / 12;
      if (event.shiftKey) by = Math.round((from + by) / quarter) * quarter - from;
      return show(g, rotateElements(g.scene, g.ids, about, by, PREVIEW));
    }
    if (g.kind === "point" && first && g.index !== undefined) {
      const points = absolutePoints(first);
      const last = points.length - 1;
      const other = points[g.index === 0 ? last : 0] as Point;
      if (event.shiftKey) p = straighten(points[g.index ? g.index - 1 : 1] ?? other, p);
      let next = g.scene;
      if (first.type === "arrow" && (g.index === 0 || g.index === last)) {
        const shape = exact ? undefined : attachTarget(g.scene, p, 10 / g.view.zoom, other);
        const end = g.index === 0 ? "startBinding" : "endBinding";
        // Let go first, so the point goes where the pointer is when no shape is there.
        next = attachArrow(next, first.id, end, null, PREVIEW);
        next = movePoint(next, first.id, g.index, p, measureRow, PREVIEW);
        return show(g, attach(next, first.id, { [end]: shape?.id ?? null }));
      }
      next = movePoint(next, first.id, g.index, p, measureRow, PREVIEW);
      return show(g, followArrows(next, [first.id], PREVIEW));
    }
    if (!g.element) return;
    const { type } = g.element;
    if (type === "freedraw") {
      // Browsers join moves within a frame; a quick curve needs every one of them.
      const joined = event.nativeEvent.getCoalescedEvents?.() ?? [];
      const before = g.points.length;
      for (const move of joined.length ? joined : [event]) {
        const at = canvasPoint(g.view, ...screen(move));
        const next: Point = [
          Math.round((at[0] - g.start[0]) * 100) / 100,
          Math.round((at[1] - g.start[1]) * 100) / 100,
        ];
        const previous = g.points.at(-1) as Point;
        if (Math.hypot(next[0] - previous[0], next[1] - previous[1]) * g.view.zoom < 1) continue;
        if (g.points.length > 19000) break;
        g.points.push(next);
        g.pressures?.push(Math.round(move.pressure * 100) / 100);
      }
      if (g.points.length === before) return;
    }
    let e = g.element;
    const kind = polygonOf(e);
    if (!kind && (type === "line" || type === "arrow")) {
      if (event.shiftKey) p = straighten(g.start, p);
      e = { ...e, ...pathThrough([g.start, p]) };
    } else if (type === "freedraw") {
      e = {
        ...e,
        ...pathThrough(g.points),
        x: g.start[0],
        y: g.start[1],
        ...(g.pressures ? { pressures: [...g.pressures] } : {}),
      };
    } else {
      const snapped = event.shiftKey
        ? { dx: 0, dy: 0 }
        : lineUp({ x: p[0], y: p[1], width: 0, height: 0 });
      p = event.shiftKey ? squareOff(g.start, p) : [p[0] + snapped.dx, p[1] + snapped.dy];
      const box = dragBox(g.start, p);
      if (kind) {
        const { x, y, width, height, points } = polygon(
          kind,
          box.x,
          box.y,
          Math.max(1, box.width),
          Math.max(1, box.height),
        );
        e = { ...e, x, y, width, height, points: points as Point[] };
      } else e = { ...e, ...box };
    }
    let next = addElement(g.scene, e, PREVIEW);
    if (type === "arrow" && !exact) {
      const reach = 10 / g.view.zoom;
      const from = g.side ? g.ids[0] : attachTarget(g.scene, g.start, reach, p)?.id;
      const to = attachTarget(g.scene, p, reach, g.side ? undefined : g.start)?.id;
      next = attach(next, e.id, {
        startBinding: from ?? null,
        endBinding: to === from ? null : (to ?? null),
      });
    } else if (type === "arrow") setTargets([]);
    if (!kind && (type === "arrow" || type === "line") && style.path !== "straight")
      next = shapeArrow(next, [e.id], style.path, PREVIEW);
    show(g, next);
  };
  const tap = (g: Gesture, s: Point) => {
    const p = canvasPoint(view, ...s);
    // A press on the board puts the open conversation away; its words are kept.
    setTalk(null);
    if (g.side) return grow(g.side);
    if (g.kind === "place") {
      if (tool === "sticker") return addSticker(p);
      if (tool === "comment") return commentAt(p);
      return tool === "note" ? addNote(p) : textAt(p);
    }
    if (g.kind === "draw" && g.element) {
      const { type } = g.element;
      const kind = polygonOf(g.element) ?? type;
      if (isBoxKind(kind)) return addBox(kind, p[0], p[1]);
      if (type === "frame") return addSection(p[0], p[1]);
      if (type === "freedraw") {
        const dot = { ...g.element, ...pathThrough([p, [p[0] + 0.1, p[1] + 0.1]]) };
        edit(() => addElement(current.current.present, dot, PREVIEW));
      }
      return;
    }
    if (g.locked) setSelection([g.locked]);
    if (tool !== "select") return;
    const previous = lastTap.current;
    lastTap.current = { at: Date.now(), screen: s };
    if (
      !previous ||
      Date.now() - previous.at > 450 ||
      Math.hypot(previous.screen[0] - s[0], previous.screen[1] - s[1]) > 24
    )
      return;
    lastTap.current = null;
    // Pressed twice: write in the shape there, or on the board itself.
    const now = current.current.present;
    // Pressed twice on a corner of a line: take the corner out.
    const corner = g.kind === "point" && !g.next && g.index;
    const bent = corner && now.elements.find((e) => e.id === g.ids[0]);
    if (bent && corner < (bent.points?.length ?? 0) - 1) {
      const points = absolutePoints(bent).filter((_, i) => i !== corner);
      return edit(() =>
        followArrows(
          updateElements(now, [bent.id], pathThrough(points), PREVIEW),
          [bent.id],
          PREVIEW,
        ),
      );
    }
    const found = hitElement(now, p, 6 / view.zoom);
    const hit = found && holderOf(now, found);
    const shape = hit && !canHoldLabel(hit) && hit.type !== "text" ? undefined : hit;
    const holder = shape ?? labelTarget(now, p);
    if (holder) writeIn(holder);
    else if (!hit) textAt(p);
  };
  const finish = (event: PointerEvent<HTMLDivElement>) => {
    if (!pointers.current.has(event.pointerId) && gesture.current?.pen) return;
    pointers.current.delete(event.pointerId);
    if (pinch.current) {
      if (pointers.current.size < 2) pinch.current = null;
      gesture.current = null;
      return;
    }
    const g = gesture.current;
    drop();
    if (!g) return;
    if (g.next) {
      const next = g.next;
      edit(() => next);
      if (g.kind === "draw" && g.element) {
        // A pen is for writing more than one stroke.
        if (g.element.type === "freedraw") return;
        setSelection([g.element.id]);
        if (!keep) setTool("select");
      }
    } else if (!g.moved) tap(g, screen(event));
  };
  const openMenu = (event: ReactMouseEvent<HTMLDivElement>) => {
    // A long press is timed here, so the browser's own would open the menu twice.
    if (event.nativeEvent.isTrusted && touched.current) return event.preventDefault();
    const byKey = chosenInMenu.current !== null;
    chosenInMenu.current = null;
    pointers.current.clear();
    pinch.current = null;
    drop();
    finishText();
    setTalk(null);
    const now = current.current.present;
    let ids = byKey ? selection : [];
    const p = canvasPoint(view, ...(pressed.current ?? screen(event)));
    pointer.current = p;
    if (!byKey) {
      const named = (event.target as Element).closest("[data-frame]")?.getAttribute("data-frame");
      const found = named
        ? now.elements.find((e) => e.id === named)
        : hitElement(now, p, 6 / view.zoom);
      const hit = found && holderOf(now, found);
      if (hit) ids = selection.includes(hit.id) ? selection : wholeGroups(now, [hit.id]);
      setSelection(ids);
    }
    if (tool !== "hand") setTool("select");
    setMenuFor(ids.length ? "shapes" : "board");
  };
  /** The keyboard's menu key opens the menu beside what is chosen. */
  const menuKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget) return;
    if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
    event.preventDefault();
    const canvas = event.currentTarget.getBoundingClientRect();
    const box = selection.length ? sceneBounds(current.current.present, selection) : undefined;
    const x = box ? (box.x + box.width / 2) * view.zoom + view.x : canvas.width / 2;
    const y = box ? (box.y + box.height / 2) * view.zoom + view.y : canvas.height / 2;
    chosenInMenu.current = () => {};
    event.currentTarget.dispatchEvent(
      new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        clientX: Math.max(
          canvas.left,
          Math.min(canvas.left + Math.min(x, canvas.width), innerWidth - MENU_WIDTH),
        ),
        clientY: canvas.top + Math.max(0, Math.min(y, canvas.height)),
      }),
    );
  };
  const guarded = (run: (event: PointerEvent<HTMLDivElement>) => void) => {
    return (event: PointerEvent<HTMLDivElement>) => {
      try {
        run(event);
      } catch {
        drop();
        toast.error(LIMIT_NOTICE);
      }
    };
  };

  // On a phone the keyboard covers half the board: what is being typed moves up out of its way.
  const typingId = textEntry?.id;
  const typingRows = textEntry?.value.split("\n").length;
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new row makes the box taller.
  useEffect(() => {
    const seen = globalThis.visualViewport;
    if (!typingId || !seen) return;
    const reveal = () => {
      const box = root.current?.querySelector(".wb-text-box")?.getBoundingClientRect();
      if (!box) return;
      const low = box.bottom - (seen.offsetTop + seen.height - 24);
      const high = seen.offsetTop + 64 - box.top;
      const by = low > 0 ? -Math.min(low, Math.max(0, -high)) : 0;
      if (by) setView((v) => ({ ...v, y: v.y + by }));
    };
    reveal();
    seen.addEventListener("resize", reveal);
    return () => seen.removeEventListener("resize", reveal);
  }, [typingId, typingRows]);
  const zoom = (factor: number) =>
    setView((v) =>
      zoomAt(v, factor, [
        (root.current?.clientWidth ?? 600) / 2,
        (root.current?.clientHeight ?? 500) / 2,
      ]),
    );
  /** Colours and widths are then chosen for what will be drawn, not for what was selected. */
  const chooseTool = (next: Tool) => {
    setTool(next);
    const shape = SHAPES.find(({ kind }) => kind === next);
    say(`${shape?.name ?? TOOLS.find(({ id }) => id === next)?.label} tool`);
    // Two shapes stay chosen for the arrow, which can join them.
    if (isDrawing(next) && next !== "arrow") setSelection([]);
  };
  const selectAll = () => {
    const now = current.current.present;
    setTool("select");
    setSelection(
      withoutLabels(
        now,
        now.elements.filter((e) => isRenderable(e) && !e.locked).map((e) => e.id),
      ),
    );
  };
  const keys = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as Element;
    // Menus and dialogs opened from here report their keys here too, and have their own.
    if (!event.currentTarget.contains(target) || target.closest("input, textarea")) return;
    const key = event.key.toLowerCase(),
      mod = event.metaKey || event.ctrlKey,
      onCanvas = target === root.current;
    const does = (run: () => void) => {
      event.preventDefault();
      event.stopPropagation();
      run();
    };
    if (gesture.current && key !== "escape") {
      // Letting go comes first: a drag works on the board as it was when it began.
      if (mod) event.preventDefault();
      return;
    }
    if (mod && key === "f" && !event.shiftKey) return does(() => setFinding(true));
    const commenting = !!me && (COMMENT_KEYS.has(key) || (key === "enter" && tool === "comment"));
    if (readOnly && (mod || !(VIEW_KEYS.has(key) || commenting))) return;
    if (mod) {
      if (event.altKey && event.code === "KeyC") return does(actions.copyStyle);
      if (event.altKey && event.code === "KeyV") return does(() => actions.pasteStyle?.());
      const side = SIDE_KEYS[key];
      if (side && onCanvas) return does(() => grow(side));
      if (key === "z") return does(() => step(event.shiftKey ? redo : undo));
      if (key === "y") return does(() => step(redo));
      if (key === "a") return does(selectAll);
      if (key === "d") return does(duplicate);
      if (key === "g") return does(event.shiftKey ? actions.ungroup : actions.group);
      if (key === "l" && event.shiftKey) return does(() => lock(!selected.some((e) => e.locked)));
      if (event.shiftKey && event.code === "BracketRight") return does(actions.front);
      if (event.shiftKey && event.code === "BracketLeft") return does(actions.back);
      return;
    }
    if (event.altKey) return;
    if (key === "delete" || key === "backspace") return does(remove);
    if (key === "escape") {
      drop();
      setTalk(null);
      setSelection([]);
      setTool(readOnly ? "hand" : "select");
      setKeep(false);
      // The panel that held the focus may have gone with the selection.
      root.current?.focus({ preventScroll: true });
      return;
    }
    if (key === "+" || key === "=") return does(() => zoom(1.2));
    if (key === "-") return does(() => zoom(1 / 1.2));
    if (event.shiftKey && event.code === "Digit1") return does(() => fitTo(scene));
    if (event.shiftKey && event.code === "Digit2") return does(fitChosen);
    if (key === "0") return does(actualSize);
    if (key === "?") return does(() => setHelp(true));
    if (key === "q") return does(() => setKeep((value) => !value));
    if (key === "i") return does(() => picker.current?.click());
    // A focused button keeps the keys that work it.
    if (onCanvas) {
      if (key === " ") return does(() => setPanning(true));
      if (key === "enter")
        return does(() => {
          const [x, y] = middle();
          if (tool === "text") textAt([x, y]);
          else if (tool === "note") addNote([x, y]);
          else if (tool === "sticker") addSticker(selected[0] ? cornerOf(selected[0]) : [x, y]);
          else if (tool === "comment") commentHere();
          else if (isBoxKind(tool)) addBox(tool, x, y);
          else if (tool === "arrow" && canConnect) {
            connect();
            setTool("select");
          } else if (isDrawing(tool)) {
            const element = createElement(tool as "line", x, y, 140, 80, elementStyle(style, tool));
            edit(() => addElement(current.current.present, element, PREVIEW));
            setSelection([element.id]);
            say(`Added ${tool}`);
            if (!keep) setTool("select");
          } else writeIn(only);
        });
      const arrows: Record<string, Point> = {
        arrowleft: [-1, 0],
        arrowright: [1, 0],
        arrowup: [0, -1],
        arrowdown: [0, 1],
      };
      const delta = arrows[key];
      if (delta)
        return does(() => {
          const by = event.shiftKey ? 10 : 1;
          if (selection.length) {
            change((next, ids) =>
              moveElements(next, withStickers(next, ids), delta[0] * by, delta[1] * by, PREVIEW),
            );
            clearTimeout(saying.current);
            saying.current = setTimeout(() => {
              const box = sceneBounds(current.current.present, selection);
              setSaid(`Moved to ${Math.round(box.x)}, ${Math.round(box.y)}`);
            }, SAY_AFTER);
          } else setView((v) => ({ ...v, x: v.x - delta[0] * 40, y: v.y - delta[1] * 40 }));
        });
    }
    const chosen = event.shiftKey ? undefined : TOOLS.find((t) => t.key.toLowerCase() === key);
    if (chosen?.id === "comment" && !me) return;
    if (chosen && chosen.id !== "image")
      does(() => chooseTool(chosen.id === "shape" ? polygonKind : chosen.id));
  };
  const cornerOf = (e: SceneElement): Point => {
    const box = sceneBounds(current.current.present, [e.id]);
    return [box.x + box.width, box.y];
  };
  const fitChosen = () => {
    if (!selection.length) return fitTo(scene);
    setView((v) => centreOn({ ...v, zoom: 1 }, sceneBounds(scene, selection), size, covered));
  };
  const actualSize = () => zoom(1 / view.zoom);
  /** The drawing to hand over: all of it, or the chosen shapes when that is asked for. */
  const handed = () => {
    const now = latest.current;
    if (!onlySelected || !selection.length) return now;
    const { elements, files } = pickShapes(now, withMembers(now, selection));
    return { ...now, elements, files };
  };
  const exportFile = (format: ExportFormat) => {
    // What people said stays with the board, not with a copy given to someone else.
    const now = withoutComments(handed());
    void (async () => {
      const blob =
        format === "png"
          ? await scenePng(now)
          : new Blob(
              [format === "svg" ? sceneToSvg(now, { background: true }) : serializeScene(now)],
              { type: format === "svg" ? "image/svg+xml" : "application/json" },
            );
      await downloadBoard(blob, board.title, format);
    })().catch(() => toast.error("Couldn't export this board. Try another format."));
  };
  const copyAsPicture = () =>
    void copyPicture(scenePng(handed())).then(
      () => toast("Picture copied. Paste it in a message or a document."),
      () => toast.error("Couldn't copy the picture. Export it as a PNG instead."),
    );
  const dropFiles = (event: DragEvent) => {
    event.preventDefault();
    if (readOnly) return;
    const files = [...event.dataTransfer.files];
    const at = canvasPoint(view, ...screen(event));
    const images = files.filter((f) => f.type.startsWith("image/"));
    if (images.length) void addImages(images, at);
    const drawing = files.find((f) => f.name.endsWith(".excalidraw"));
    if (drawing)
      void drawing
        .text()
        .then(
          (json) => {
            const added = parseScene(json);
            whenStill(() => place(added, at));
          },
          () => toast.error("Couldn't read this file."),
        )
        .catch(() => toast.error("This isn't a supported Excalidraw scene."));
  };

  const canConnect = selected.length === 2 && selected.every((e) => canAttach(e) && !e.locked);
  const shownStyle = selected[0] ? styleWithLabel(scene, selected[0]) : styleFor(tool);
  const styleKeys = useMemo(() => {
    const kinds = selected.length ? selected.map(kindOf) : isDrawing(tool) ? [tool] : [];
    const all = new Set<StyleKey>(kinds.flatMap(stylesFor));
    if (
      hasText(
        scene,
        selected.map((e) => e.id),
      )
    )
      all.add("fontSize");
    return all;
  }, [selected, tool, scene]);
  const changeStyle = (patch: Partial<DrawStyle>) => {
    const kind = only ? kindOf(only) : selected.length ? "" : tool;
    // A pen's colour and width are its own, so writing in red doesn't turn the next shape red.
    if (isPen(kind)) setPenStyles((value) => ({ ...value, [kind]: { ...value[kind], ...patch } }));
    else setStyle((value) => ({ ...value, ...patch }));
    if (selection.length) change((next, ids) => restyle(next, ids, patch));
  };

  // The rows of buttons redraw only when what they show changes, so drawing stays smooth.
  const live = useRef({} as Record<string, (...args: never[]) => void>);
  const handlers = {
    onTool: (next: Tool, byPointer: boolean) => {
      chooseTool(next);
      if (byPointer) root.current?.focus({ preventScroll: true });
    },
    onKeep: () => setKeep((value) => !value),
    onImage: () => picker.current?.click(),
    onSelect: (id: string, more: boolean) => {
      setTool("select");
      const shape = current.current.present.elements.find((e) => e.id === id);
      const name = shape ? nameOfShape(current.current.present, shape) : "shape";
      if (more) {
        // The list keeps the focus, for the next one.
        const taken = selection.includes(id);
        const next = taken ? selection.filter((other) => other !== id) : [...selection, id];
        setSelection(next);
        return say(`${taken ? "Left out" : "Selected"} ${name}. ${countOf(next.length)} selected`);
      }
      setSelection([id]);
      say(`Selected ${name}`);
      root.current?.focus();
    },
    onBack,
    onRename: (title: string) => onRename?.(title),
    onRetry: () => void writer.retry(),
    onExport: exportFile,
    onPaste: () => {
      if (clipboard.current) place(clipboard.current, middle());
      else toast("Copy or cut some shapes first, then paste them here.");
    },
    onSelectAll: selectAll,
    onShape: (kind: PolygonKind) => {
      setPolygonKind(kind);
      chooseTool(kind);
      root.current?.focus({ preventScroll: true });
    },
    onSticker: (emoji: string) => {
      setSticker(emoji);
      chooseTool("sticker");
      root.current?.focus({ preventScroll: true });
    },
    onTalk: (next: OpenComment | null) => {
      setTalk(next);
      if (next && phone) setListing(false);
      const thread = next && "id" in next && threadsOf(typed).find((other) => other.id === next.id);
      if (thread) aboveCard(pinOf(typed, thread));
    },
    onListing: (next: boolean) => {
      setListing(next);
      // A phone has room for one of them.
      if (next && phone) setTalk(null);
      if (!next) root.current?.focus({ preventScroll: true });
    },
    onVote: () => setStartingVote(true),
    onVersions: () => setLooking(true),
    onResult: (id: string | null) => {
      setResult(id);
      if (!id) root.current?.focus({ preventScroll: true });
    },
    onFind: () => setFinding(true),
    onShow: () => setShowing(true),
    onPrint: () => setPrinting(true),
    onCopyPicture: copyAsPicture,
    onOnlySelected: setOnlySelected,
    onShare: () => onShare?.(),
    onPreferences: (next: CanvasPreferences) => {
      setPreferences(next);
      writePreferences(next);
    },
    onBackground: (viewBackgroundColor: string) =>
      edit(() => {
        const now = current.current.present;
        return { ...now, appState: { ...now.appState, viewBackgroundColor } };
      }),
    onHelp: () => setHelp(true),
    onShowEnd: () => setShowing(false),
    onPrintEnd: () => setPrinting(false),
  };
  live.current = handlers as typeof live.current;
  const [stable] = useState(
    () =>
      Object.fromEntries(
        Object.keys(handlers).map((name) => [
          name,
          (...args: never[]) => live.current[name]?.(...args),
        ]),
      ) as typeof handlers,
  );
  const background = isColour(scene.appState.viewBackgroundColor)
    ? scene.appState.viewBackgroundColor
    : WHITE;
  const header = (
    <EditorHeader
      title={board.title}
      // Until a new board has its address, nothing of it is in the pod.
      status={board.descriptor ? saveStatus : "pending"}
      preferences={preferences}
      background={background}
      {...stable}
      onRename={onRename ? stable.onRename : undefined}
      onShare={onShare ? stable.onShare : undefined}
      readOnly={readOnly}
      canComment={me !== undefined}
      comments={threadsOf(scene).filter(({ resolved }) => !resolved).length}
      listing={listing}
      hasVersions={versions !== undefined}
      canVote={!readOnly && me !== undefined && !roundsOf(scene).some(({ closed }) => !closed)}
      lastVote={roundsOf(scene).findLast(({ closed }) => closed)?.id}
      selected={selection.length > 0}
      onlySelected={onlySelected}
    />
  );
  const hiddenText = textEntry?.id ?? null;
  const container = textEntry?.containerId
    ? scene.elements.find((e) => e.id === textEntry.containerId)
    : undefined;
  const chosenText = only?.type === "text" && !only.locked ? only : undefined;
  const anyLocked = selected.some((e) => e.locked);
  const menu =
    menuFor === "shapes" && !readOnly
      ? [
          [
            !anyLocked &&
              only &&
              (only.type === "text" || canHoldLabel(only)) && {
                label: "Edit text",
                keys: "Enter",
                run: () => writeIn(only),
              },
            chosenText &&
              linesForNotes(writtenIn(chosenText)).length > 1 && {
                label: "Turn lines into sticky notes",
                run: () => splitIntoNotes(chosenText.id),
              },
            !!me && {
              label: "Comment",
              keys: "C",
              run: () => commentAt(pointer.current ?? middle(), selected[0]?.id),
            },
            !!me &&
              selected.length > 1 &&
              !roundsOf(typed).some(({ closed }) => !closed) && {
                label: "Vote on these…",
                run: () => setStartingVote(true),
              },
          ],
          [
            !anyLocked && {
              label: "Cut",
              keys: "Ctrl X",
              run: () => {
                copyChosen();
                remove();
              },
            },
            { label: "Copy", keys: "Ctrl C", run: copyChosen },
            !anyLocked && { label: "Duplicate", keys: "Ctrl D", run: duplicate },
            !anyLocked && { label: "Delete", keys: "Delete", run: remove },
          ],
          anyLocked
            ? [{ label: "Unlock", keys: "Ctrl Shift L", run: () => lock(false) }]
            : [
                canConnect && { label: "Connect with an arrow", run: connect },
                selected.length > 1 && { label: "Group", keys: "Ctrl G", run: actions.group },
                selected.some((e) => e.groupIds.length > 0) && {
                  label: "Ungroup",
                  keys: "Ctrl Shift G",
                  run: actions.ungroup,
                },
                { label: "Bring to front", keys: "Ctrl Shift ]", run: actions.front },
                { label: "Send to back", keys: "Ctrl Shift [", run: actions.back },
                { label: "Lock", keys: "Ctrl Shift L", run: () => lock(true) },
              ],
          [
            { label: "Copy style", keys: "Ctrl Alt C", run: actions.copyStyle },
            !anyLocked &&
              actions.pasteStyle && {
                label: "Paste style",
                keys: "Ctrl Alt V",
                run: actions.pasteStyle,
              },
            { label: "Zoom to selection", keys: "Shift 2", run: fitChosen },
          ],
        ]
      : [
          readOnly
            ? [
                !!me && {
                  label: "Comment",
                  keys: "C",
                  run: () => commentAt(pointer.current ?? middle()),
                },
              ]
            : [
                {
                  label: "Paste here",
                  keys: "Ctrl V",
                  run: () => {
                    if (clipboard.current) place(clipboard.current, pointer.current ?? middle());
                    else toast("Copy or cut some shapes first, then paste them here.");
                  },
                },
                {
                  label: "Add a sticky note",
                  keys: "N",
                  run: () => addNote(pointer.current ?? middle()),
                },
                { label: "Write here", keys: "T", run: () => textAt(pointer.current ?? middle()) },
                !!me && {
                  label: "Comment",
                  keys: "C",
                  run: () => commentAt(pointer.current ?? middle()),
                },
              ],
          [
            !readOnly && { label: "Select all", keys: "Ctrl A", run: selectAll },
            { label: "Find on this board", keys: "Ctrl F", run: () => setFinding(true) },
            { label: "Fit the drawing", keys: "Shift 1", run: () => fitTo(scene) },
          ],
        ];
  const missing = scene.elements.some((e) => !e.isDeleted && !isRenderable(e));
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: shortcuts work from the canvas and the controls over it.
    <div
      className="wb-editor"
      style={CANVAS_VARIABLES}
      data-undo-scope="native"
      onKeyDown={keys}
      onKeyUp={(event) => event.key === " " && setPanning(false)}
      onCopy={(event) => copyTo(event, false)}
      onCut={(event) => copyTo(event, true)}
      onPaste={pasteFrom}
    >
      {headerSlot ? createPortal(header, headerSlot) : header}
      <div className="wb-stage">
        <ContextMenu>
          <ContextMenuTrigger asChild>
            <div
              ref={root}
              role="application"
              aria-label="Whiteboard canvas"
              aria-describedby="wb-help"
              // biome-ignore lint/a11y/noNoninteractiveTabindex: the application canvas receives drawing shortcuts and has an accessible shape list.
              tabIndex={0}
              className="wb-canvas"
              data-tool={panning ? "hand" : tool}
              data-polygon={!panning && isPolygonKind(tool) ? "" : undefined}
              data-grid={preferences.grid ? "" : undefined}
              style={{
                backgroundColor: background,
                backgroundPosition: `${view.x}px ${view.y}px`,
                backgroundSize: `${gridStep(view.zoom)}px ${gridStep(view.zoom)}px`,
              }}
              onPointerDown={guarded(begin)}
              onPointerMove={guarded(motion)}
              onPointerUp={guarded(finish)}
              onContextMenu={openMenu}
              onKeyDown={menuKey}
              onPointerCancel={() => {
                pointers.current.clear();
                pinch.current = null;
                drop();
              }}
              onBlur={() => setPanning(false)}
              onDragOver={(event) => event.preventDefault()}
              onDrop={dropFiles}
            >
              <svg
                className="wb-svg"
                role="img"
                aria-label="Drawing and selected shapes"
                width="100%"
                height="100%"
              >
                <title>{board.title}</title>
                <g transform={`translate(${view.x} ${view.y}) scale(${view.zoom})`}>
                  <SceneLayer
                    elements={scene.elements}
                    files={scene.files}
                    background={background}
                    hidden={hiddenText}
                    area={area}
                  />
                  <BoardMarks elements={scene.elements} area={area} zoom={view.zoom} />
                  <ArrivalMarks
                    arrived={arrived}
                    elements={scene.elements}
                    area={area}
                    zoom={view.zoom}
                  />
                  <SelectionFrame
                    scene={scene}
                    selected={selected}
                    targets={targets}
                    zoom={view.zoom}
                    marquee={marquee}
                    guides={guides}
                    busy={busy}
                  />
                </g>
              </svg>
              {liveSession &&
                liveSession.mode !== "demo" &&
                board.blob &&
                !accessLost &&
                !foreign && (
                  <BoardPresence
                    session={liveSession}
                    drawing={board.blob}
                    canvas={root}
                    view={view}
                    size={size}
                    selection={marquee ?? (selected.length ? sceneBounds(scene, selection) : null)}
                    saved={saves}
                    check={checkAfterSave}
                  />
                )}
              {!readOnly && !scene.elements.some(isRenderable) && !textEntry && (
                <p className="wb-canvas-hint" aria-hidden="true">
                  Choose a tool and drag to draw, or {touch ? "tap twice" : "double-click"} to
                  write.
                </p>
              )}
              {textEntry && (
                <TextBox
                  key={textEntry.id}
                  entry={textEntry}
                  element={scene.elements.find((e) => e.id === textEntry.id && !e.isDeleted)}
                  container={container}
                  view={view}
                  onNext={isNote(container) ? nextNote : undefined}
                  onChange={(value, caret) =>
                    setTextEntry((entry) => entry && { ...entry, value, caret })
                  }
                  onDone={() => {
                    finishText();
                    if (document.activeElement?.closest(".wb-text-box"))
                      root.current?.focus({ preventScroll: true });
                  }}
                />
              )}
              {saveStatus === "error" && foreign && (
                <Button
                  size="sm"
                  onClick={() => {
                    retireWriter();
                    // The new board holds the drawing; this one goes back to what the pod has.
                    callbacks.current.onCopy(current.current.present);
                    callbacks.current.retain(board, false);
                    void repository.read(board.descriptor).then(
                      (stored) => callbacks.current.onChange(stored, true),
                      () => {},
                    );
                    onBack();
                  }}
                >
                  Save as a new board
                </Button>
              )}
            </div>
          </ContextMenuTrigger>
          <BoardMenu
            groups={menu}
            onChoose={(run) => {
              chosenInMenu.current = run;
            }}
            onClosed={(event) => {
              event.preventDefault();
              root.current?.focus({ preventScroll: true });
              const run = chosenInMenu.current;
              chosenInMenu.current = null;
              run?.();
            }}
          />
        </ContextMenu>
        <BoardVotes
          scene={typed}
          view={view}
          size={size}
          me={readOnly ? undefined : me}
          owner={owner}
          shown={result}
          onShown={stable.onResult}
          onChange={discuss}
          onArrange={(round) => {
            edit(() => arrangeByVotes(current.current.present, round));
            say("Arranged by votes");
          }}
          onRemove={(round) => {
            const before = roundsOf(current.current.present);
            if (!discuss((now) => removeRound(now, round.id))) return;
            setResult(null);
            root.current?.focus({ preventScroll: true });
            toast("Deleted the vote", {
              id: COMMENT_NOTICE,
              action: {
                label: "Undo",
                onClick: () =>
                  discuss((now) => {
                    const others = roundsOf(now).filter(({ id }) => id !== round.id);
                    const after = before
                      .slice(before.findIndex(({ id }) => id === round.id) + 1)
                      .map(({ id }) => id);
                    const at = others.findIndex(({ id }) => after.includes(id));
                    return withRounds(now, others.toSpliced(at < 0 ? others.length : at, 0, round));
                  }),
              },
            });
          }}
          onGoTo={(shape) => {
            setSelection([shape]);
            setView((v) => centreOn(v, sceneBounds(typed, [shape]), size, covered));
          }}
        />
        {startingVote && (
          <StartVote
            scene={typed}
            selected={selection}
            onStart={(vote) => {
              if (!me || !discuss((now) => startRound(now, vote, me))) return;
              setStartingVote(false);
              setSelection([]);
              // Everything there is to choose from comes into view.
              const now = current.current.present;
              const choices = new Set(choicesOf(now, vote.on));
              const seen = (e: SceneElement) => {
                const box = elementBounds(e);
                const [left, top] = [box.x * view.zoom + view.x, box.y * view.zoom + view.y];
                return (
                  left >= 0 &&
                  top >= 0 &&
                  left + box.width * view.zoom <= size.width &&
                  top + box.height * view.zoom <= size.height
                );
              };
              const among = now.elements.filter((e) => choices.has(e.id));
              if (!among.every(seen)) fitTo({ ...now, elements: among });
              setTool("select");
            }}
            onClose={() => setStartingVote(false)}
          />
        )}
        <BoardComments
          board={board.id}
          scene={typed}
          view={view}
          size={size}
          me={me}
          owner={owner}
          mayChange={!readOnly}
          author={readOnly ? remarks?.author : null}
          sending={sending}
          pins={preferences.comments}
          open={talk}
          listing={listing}
          onOpen={stable.onTalk}
          onListing={stable.onListing}
          onChange={discuss}
          resumeReplies={resumeReplies}
          keepDraft={
            keepReply &&
            ((text, field) =>
              keepReply(
                {
                  id: board.id,
                  title: board.title,
                  messageId: newId(),
                  text,
                  draft: true,
                },
                field,
              ))
          }
          onStranded={
            keepReply &&
            ((text) => {
              keepReply({
                id: board.id,
                title: board.title,
                text,
                messageId: newId(),
                draft: true,
              });
              toast.warning(
                "The comment changed or was removed. You can copy your text from All boards.",
                {
                  id: REFUSED_NOTICE,
                  duration: Number.POSITIVE_INFINITY,
                  action: { label: "All boards", onClick: onBack },
                },
              );
            })
          }
          onRemoved={(restore) =>
            toast("Deleted the comment", {
              id: COMMENT_NOTICE,
              action: {
                label: "Undo",
                onClick: () =>
                  whenStill(() => {
                    if (root.current) restore();
                  }),
              },
            })
          }
          onResolved={(id) =>
            toast("Resolved the comment", {
              id: COMMENT_NOTICE,
              action: {
                label: "Undo",
                onClick: () => discuss((now) => resolveThread(now, id, false)),
              },
            })
          }
          onGoTo={(thread: BoardThread) => {
            const [x, y] = pinOf(typed, thread);
            // On a phone, in the part that the conversation leaves uncovered.
            const room = phone ? { ...size, height: size.height * 0.4 } : size;
            setView((v) => centreOn(v, { x: x - 1, y: y - 1, width: 2, height: 2 }, room));
            setTalk({ id: thread.id });
            if (phone) setListing(false);
          }}
        />
        {missing && (
          <p className="wb-import-note" role="status">
            Some shapes in this board can't be shown here. They stay in the file.
          </p>
        )}
        {(!readOnly || me) && (
          <ToolBar
            tool={tool}
            keep={keep}
            onTool={stable.onTool}
            onKeep={stable.onKeep}
            onImage={stable.onImage}
            sticker={sticker}
            onSticker={stable.onSticker}
            onShape={stable.onShape}
            canComment={me !== undefined}
            mayDraw={!readOnly}
          />
        )}
        {finding && (
          <FindBar
            scene={typed}
            onShow={(id, box) => {
              setSelection([id]);
              setView((v) => centreOn(v, box, size, covered));
            }}
            onClose={() => {
              setFinding(false);
              root.current?.focus({ preventScroll: true });
            }}
          />
        )}
        {!readOnly && (selected.length > 0 || isDrawing(tool)) && !busy && !textEntry && (
          <StylePanel
            style={shownStyle}
            kind={only ? kindOf(only) : selected.length ? "" : tool}
            keys={styleKeys}
            selected={selected}
            canConnect={canConnect}
            onStyle={changeStyle}
            actions={actions}
          />
        )}
        {preferences.map && !phone && (
          <BoardMap
            scene={scene}
            view={view}
            size={size}
            onCentre={(x, y) =>
              setView((v) => ({
                ...v,
                x: size.width / 2 - x * v.zoom,
                y: size.height / 2 - y * v.zoom,
              }))
            }
          />
        )}
        <fieldset className="wb-view" aria-label="Undo and zoom">
          {!readOnly && (
            <>
              <IconButton
                label="Undo"
                variant="ghost"
                disabled={!state.past.length}
                onClick={() => step(undo)}
              >
                <Undo2 className="suite-rtl-mirror" size={17} aria-hidden="true" />
              </IconButton>
              <IconButton
                label="Redo"
                variant="ghost"
                disabled={!state.future.length}
                onClick={() => step(redo)}
              >
                <Redo2 className="suite-rtl-mirror" size={17} aria-hidden="true" />
              </IconButton>
              <span className="wb-divider" />
            </>
          )}
          <span className="wb-zoom-step">
            <IconButton label="Zoom out" variant="ghost" onClick={() => zoom(1 / 1.2)}>
              <Minus size={16} aria-hidden="true" />
            </IconButton>
          </span>
          <Button
            size="sm"
            variant="ghost"
            aria-label={`Reset zoom, ${Math.round(view.zoom * 100)}%`}
            onClick={actualSize}
          >
            {Math.round(view.zoom * 100)}%
          </Button>
          <span className="wb-zoom-step">
            <IconButton label="Zoom in" variant="ghost" onClick={() => zoom(1.2)}>
              <Plus size={16} aria-hidden="true" />
            </IconButton>
          </span>
          <IconButton label="Fit drawing" variant="ghost" onClick={() => fitTo(scene)}>
            <Maximize size={16} aria-hidden="true" />
          </IconButton>
          {!phone && (
            <IconButton
              label="Map of the board"
              aria-pressed={preferences.map}
              variant="ghost"
              onClick={() => stable.onPreferences({ ...preferences, map: !preferences.map })}
            >
              <MapIcon size={16} aria-hidden="true" />
            </IconButton>
          )}
        </fieldset>
      </div>
      <p id="wb-help" className="wb-hidden">
        Choose a tool by its letter, then press Enter to add the shape, or drag. Arrow keys move the
        selected shapes. Shift to select multiple shapes. Press question mark for every shortcut.
      </p>
      <p id="wb-text-help" className="wb-hidden">
        Press Escape when you finish typing.
      </p>
      <p id="wb-note-help" className="wb-hidden">
        Press Tab to start the next sticky note, or Escape when you finish typing.
      </p>
      <p className="wb-hidden" role="status">
        {said}
      </p>
      <input
        ref={picker}
        hidden
        type="file"
        multiple
        accept="image/png,image/jpeg,image/gif,image/webp"
        aria-label="Choose images"
        onChange={(event) => {
          const files = [...(event.target.files ?? [])];
          event.target.value = "";
          void addImages(files, middle());
        }}
      />
      <ShapeList elements={typed.elements} selected={selection} onSelect={stable.onSelect} />
      {showing && <Presenter scene={lasting} title={board.title} onClose={stable.onShowEnd} />}
      {printing && <PrintPages scene={lasting} title={board.title} onDone={stable.onPrintEnd} />}
      {looking && versions && (
        <VersionHistory
          history={versions}
          current={state.present}
          latest={() => current.current.present}
          readOnly={readOnly}
          onClose={() => setLooking(false)}
          onRestore={(scene) => {
            const previous = current.current;
            edit(() => restored(current.current.present, scene));
            if (previous === current.current) return;
            setLooking(false);
            setSelection([]);
            fitTo(current.current.present);
            const past = current.current.past;
            toast("Restored the earlier version", {
              id: "whiteboard-restored",
              action: {
                label: "Undo",
                onClick: () =>
                  whenStill(() => {
                    if (!root.current) return;
                    if (current.current.past !== past || typing.current) {
                      toast("The board has changed. Use version history to go back.");
                      return;
                    }
                    step(undo);
                    fitTo(current.current.present);
                  }),
              },
            });
          }}
        />
      )}
      <ShortcutsDialog open={help} onClose={() => setHelp(false)} />
      <Dialog
        open={conflict !== null}
        onOpenChange={(open) => {
          if (!open) setConflict(null);
        }}
      >
        <DialogContent
          showCloseButton={false}
          onEscapeKeyDown={(event) => event.preventDefault()}
          onInteractOutside={(event) => event.preventDefault()}
        >
          <DialogTitle>This board changed elsewhere</DialogTitle>
          <DialogDescription>
            We loaded the other version. Keep your drawing as a separate board, or reload the
            version from your pod.
          </DialogDescription>
          <DialogFooter>
            <Button
              variant="outline"
              disabled={!remote}
              onClick={() => {
                if (remote) {
                  retireWriter();
                  callbacks.current.retain(board, false);
                  callbacks.current.onChange(remote, true);
                  setConflict(null);
                  onBack();
                }
              }}
            >
              Reload board
            </Button>
            <Button
              onClick={() => {
                if (conflict) {
                  retireWriter();
                  callbacks.current.retain(board, false);
                  if (remote) callbacks.current.onChange(remote, true);
                  callbacks.current.onCopy(conflict);
                  setConflict(null);
                  onBack();
                }
              }}
            >
              Keep my copy
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
/** Dots about 20 pixels apart at any zoom. */
function gridStep(zoom: number): number {
  let step = 20 * zoom;
  while (step < 14) step *= 2;
  while (step > 40) step /= 2;
  return step;
}
