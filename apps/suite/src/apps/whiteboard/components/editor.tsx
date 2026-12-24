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
  elementsInBox,
  fitLabels,
  followArrows,
  type Guide,
  groupElements,
  hitElement,
  isColour,
  isFull,
  isRenderable,
  labelOf,
  labelTarget,
  moveElements,
  movePoint,
  newId,
  type Point,
  parseScene,
  pathThrough,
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
  snapBox,
  snapGuides,
  updateElements,
  withLabels,
  withoutLabels,
  wrapText,
  writtenIn,
} from "@jeswr/excalidraw-scene";
import { StorageError } from "@jeswr/storage-client";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
  IconButton,
  toast,
} from "@jeswr/suite-ui";
import { Maximize, Minus, Plus, Redo2, Undo2 } from "lucide-react";
import {
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
  type PointerEvent,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { PASTED_TEXT, pickShapes, shapesFromText, shapesToText } from "../lib/clipboard";
import { fillPictures } from "../lib/drafts";
import { BoardCanvasError } from "../lib/drawing-io";
import { downloadBoard, scenePng } from "../lib/export";
import { readImage } from "../lib/images";
import { CANVAS_VARIABLES, INK, NOTE_FILL, WHITE } from "../lib/palette";
import { type CanvasPreferences, readPreferences, writePreferences } from "../lib/preferences";
import type { Board, BoardAccess } from "../lib/repository";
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
import { BoardAutosave, type SaveState } from "../state/autosave";
import {
  applyText,
  commit,
  type History,
  history,
  pasteScene,
  redo,
  type TextEntry,
  undo,
} from "../state/history";
import {
  DEFAULT_DRAW_STYLE,
  type DrawStyle,
  elementStyle,
  hasText,
  kindOf,
  NOTE_DATA,
  restyle,
  type StyleKey,
  styleOf,
  stylesFor,
} from "../state/style";
import { EditorHeader, type ExportFormat } from "./editor-header";
import { SceneLayer, ShapeList } from "./scene-layer";
import { SelectionFrame } from "./selection-frame";
import { ShortcutsDialog } from "./shortcuts-dialog";
import { type PanelActions, StylePanel } from "./style-panel";
import { TextBox } from "./text-box";
import { ToolBar } from "./tool-bar";
import { isDrawing, TOOLS, type Tool } from "./tools";

const PREVIEW = { preview: true };
const NOTE_SIZE = 180;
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
  copied?: boolean;
  /** A locked shape under the press, chosen if the press was not a drag. */
  locked?: string | undefined;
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
  hasDraft,
  onWriter,
  pictures,
  headerSlot,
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
  hasDraft: boolean;
  onWriter?: (id: string, writer: BoardAutosave) => () => void;
  /** The pod's copies of pictures this browser's draft leaves out, once they have been read. */
  pictures?: Scene["files"] | undefined;
  /** The app's top bar. The name and menus sit above the canvas without one. */
  headerSlot?: HTMLElement | null;
}) {
  const [state, setState] = useState(() => history(board.scene)),
    [preview, setPreview] = useState<Scene | null>(null),
    [selection, setSelection] = useState<string[]>([]),
    [tool, setTool] = useState<Tool>("select"),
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
    [preferences, setPreferences] = useState(readPreferences),
    [textEntry, setTextEntry] = useState<TextEntry | null>(null),
    [style, setStyle] = useState<DrawStyle>(DEFAULT_DRAW_STYLE);
  const root = useRef<HTMLDivElement>(null),
    picker = useRef<HTMLInputElement>(null),
    gesture = useRef<Gesture | null>(null),
    held = useRef<(() => void)[]>([]),
    lastTap = useRef<{ at: number; screen: Point } | null>(null),
    pointer = useRef<Point | null>(null),
    clipboard = useRef<Scene | null>(null),
    pointers = useRef(new Map<number, Point>()),
    pinch = useRef<{ distance: number; point: Point; view: Viewport } | null>(null);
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
    const phone = canvas.clientWidth < 600;
    setView(
      to.elements.some(isRenderable)
        ? fitView(
            sceneBounds(to),
            { width: canvas.clientWidth, height: canvas.clientHeight },
            phone
              ? { top: 24, right: 16, bottom: 116, left: 16 }
              : // The style panel opens on the left; a wide canvas has room to leave clear of it.
                { top: 84, right: 40, bottom: 72, left: canvas.clientWidth > 640 ? 256 : 40 },
          )
        : INITIAL_VIEW,
    );
  };
  const opening = useRef(() => {});
  opening.current = () => fitTo(board.scene);
  useLayoutEffect(() => opening.current(), []);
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

  const callbacks = useRef({ onChange, retain, onCopy, onDeleted });
  callbacks.current = { onChange, retain, onCopy, onDeleted };
  // The pod may open while the board is already being drawn on.
  const pod = useRef(repository);
  pod.current = repository;
  const [writer] = useState(() => {
    const access: BoardAccess = {
      read: (url) => pod.current.read(url),
      save: (...args) => pod.current.save(...args),
    };
    return new BoardAutosave(access, board, (status, saved, error) => {
      setSaveStatus(status);
      const pending = status !== "saved";
      const kept = pending ? latest.current : saved.scene;
      callbacks.current.retain({ ...saved, scene: kept }, pending);
      callbacks.current.onChange({ ...saved, scene: kept });
      setForeign(status === "error" && error instanceof BoardCanvasError);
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
    });
  });
  const publish = useRef<(next: Scene) => void>(() => {});
  publish.current = (next) => {
    if (board.descriptor) {
      writer.adopt(board);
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
  // A new board now has its address: what was drawn since it was sent goes after it.
  const settled = useRef(() => {});
  settled.current = () => {
    if (board.descriptor && (hasDraft || latest.current !== board.scene))
      publish.current(latest.current);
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
    try {
      const next = commit(current.current, makeScene());
      current.current = next;
      latest.current = next.present;
      setState(next);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't edit this board");
    }
    setPreview(null);
  };
  /**
   * Makes an edit once nothing is being dragged. Letting go keeps the drag's own copy of the
   * board, which would leave the edit out.
   */
  const whenStill = (run: () => void) => {
    if (gesture.current) held.current.push(run);
    else run();
  };
  const step = (move: (state: History) => History) =>
    whenStill(() => {
      const next = move(current.current);
      current.current = next;
      latest.current = dropDeleted(next.present);
      setState(next);
      const live = new Set(latest.current.elements.map((e) => e.id));
      setSelection((chosen) => chosen.filter((id) => live.has(id)));
    });
  const selected = scene.elements.filter((e) => selection.includes(e.id) && !e.isDeleted),
    only = selected.length === 1 ? selected[0] : undefined;
  /** Chosen shapes that may change: a locked one only unlocks. */
  const free = () => {
    const open = new Set(
      current.current.present.elements.filter((e) => !e.locked && !e.isDeleted).map((e) => e.id),
    );
    return selection.filter((id) => open.has(id));
  };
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
    const note = createElement(
      "rectangle",
      centre[0] - NOTE_SIZE / 2,
      centre[1] - NOTE_SIZE / 2,
      NOTE_SIZE,
      NOTE_SIZE,
      {
        backgroundColor:
          style.backgroundColor === "transparent" ? NOTE_FILL : style.backgroundColor,
        strokeColor: "transparent",
        customData: NOTE_DATA,
      },
    );
    edit(() => addElement(current.current.present, note, PREVIEW));
    if (current.current.present.elements.includes(note)) writeIn(note);
  };
  const addBox = (type: "rectangle" | "ellipse" | "diamond", x: number, y: number) => {
    const element = createElement(type, x, y, 140, 80, elementStyle(style, type));
    edit(() => addElement(current.current.present, element, PREVIEW));
    setSelection([element.id]);
    if (!keep) setTool("select");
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
      return followArrows(next, [line.id], PREVIEW);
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
    const picked = pickShapes(current.current.present, selection);
    clipboard.current = picked;
    event.clipboardData.setData("text/plain", shapesToText(picked));
    if (cut) whenStill(remove);
  };
  const pasteFrom = (event: ClipboardEvent) => {
    if ((event.target as Element).closest("input, textarea")) return;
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
    });
  };
  const remove = () => {
    const ids = free();
    change((next) => deleteElements(next, ids, PREVIEW));
    // Locked shapes stay, and stay chosen, so Unlock is still at hand.
    setSelection((chosen) => chosen.filter((id) => !ids.includes(id)));
  };
  const duplicate = () =>
    change((next, ids) => {
      const copy = duplicateElements(next, ids, 24, PREVIEW);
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
    group: () => change((next, ids) => groupElements(next, ids, newId(), PREVIEW)),
    ungroup: () => change((next, ids) => groupElements(next, ids, null, PREVIEW)),
    front: () => change((next, ids) => reorderElements(next, ids, "front", PREVIEW)),
    back: () => change((next, ids) => reorderElements(next, ids, "back", PREVIEW)),
    align: (to) => change((next, ids) => alignElements(next, ids, to, PREVIEW)),
    distribute: (axis) => change((next, ids) => distributeElements(next, ids, axis, PREVIEW)),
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
    if (event.button !== 0 && event.button !== 1) return;
    event.preventDefault();
    // Leaving the text box keeps what was typed, so this comes before reading the board.
    root.current?.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture(event.pointerId);
    const s = screen(event);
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
    const handle = attribute("data-resize"),
      index = attribute("data-point");
    if (tool === "hand" || panning || event.button === 1) {
      gesture.current = { ...base, kind: "pan" };
      return;
    }
    if (chosen && tool === "select") {
      const bounds = sceneBounds(now, mine);
      if (handle) gesture.current = { ...base, kind: "resize", handle, bounds };
      else if (index) gesture.current = { ...base, kind: "point", index: Number(index) };
      else if (typeof attribute("data-rotate") === "string")
        gesture.current = { ...base, kind: "turn", bounds };
      if (gesture.current) return;
    }
    if (tool === "text" || tool === "note") {
      gesture.current = { ...base, kind: "place" };
      return;
    }
    const found = hitElement(now, p, 6 / view.zoom);
    const hit = found && now.elements.find((e) => e.id === withoutLabels(now, [found.id])[0]);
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
        gesture.current = { ...base, kind: "move", ids: ids.filter((id) => !locked.has(id)) };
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
    gesture.current = {
      ...base,
      element: createElement(tool, p[0], p[1], 1, 1, elementStyle(style, tool)),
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
    if (hit && !hit.locked) show(g, deleteElements(from, withoutLabels(from, [hit.id]), PREVIEW));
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
      g.bounds ??= sceneBounds(g.scene, g.ids);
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
      const [dx, dy] = [p[0] - g.start[0], p[1] - g.start[1]];
      const previous = g.points.at(-1) as Point;
      if (Math.hypot(dx - previous[0], dy - previous[1]) * g.view.zoom < 1) return;
      if (g.points.length > 19000) return;
      g.points = [...g.points, [dx, dy]];
    }
    let e = g.element;
    if (type === "line" || type === "arrow") {
      if (event.shiftKey) p = straighten(g.start, p);
      e = { ...e, ...pathThrough([g.start, p]) };
    } else if (type === "freedraw") {
      e = { ...e, ...pathThrough(g.points.map(([x, y]) => [g.start[0] + x, g.start[1] + y])) };
    } else {
      const snapped = event.shiftKey
        ? { dx: 0, dy: 0 }
        : lineUp({ x: p[0], y: p[1], width: 0, height: 0 });
      p = event.shiftKey ? squareOff(g.start, p) : [p[0] + snapped.dx, p[1] + snapped.dy];
      e = { ...e, ...dragBox(g.start, p) };
    }
    let next = addElement(g.scene, e, PREVIEW);
    if (type === "arrow" && !exact) {
      const reach = 10 / g.view.zoom;
      next = attach(next, e.id, {
        startBinding: attachTarget(g.scene, g.start, reach, p)?.id ?? null,
        endBinding: attachTarget(g.scene, p, reach, g.start)?.id ?? null,
      });
    } else if (type === "arrow") setTargets([]);
    show(g, next);
  };
  const tap = (g: Gesture, s: Point) => {
    const p = canvasPoint(view, ...s);
    if (g.kind === "place") return tool === "note" ? addNote(p) : textAt(p);
    if (g.kind === "draw" && g.element) {
      const { type } = g.element;
      if (type === "rectangle" || type === "ellipse" || type === "diamond")
        return addBox(type, p[0], p[1]);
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
    const found = hitElement(now, p, 6 / view.zoom);
    const hit = found && now.elements.find((e) => e.id === withoutLabels(now, [found.id])[0]);
    const shape = hit && !canHoldLabel(hit) && hit.type !== "text" ? undefined : hit;
    const holder = shape ?? labelTarget(now, p);
    if (holder) writeIn(holder);
    else if (!hit) textAt(p);
  };
  const finish = (event: PointerEvent<HTMLDivElement>) => {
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

  const zoom = (factor: number) =>
    setView((v) =>
      zoomAt(v, factor, [
        (root.current?.clientWidth ?? 600) / 2,
        (root.current?.clientHeight ?? 500) / 2,
      ]),
    );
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
    if (mod) {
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
      setSelection([]);
      setTool("select");
      setKeep(false);
      return;
    }
    if (key === "+" || key === "=") return does(() => zoom(1.2));
    if (key === "-") return does(() => zoom(1 / 1.2));
    if (event.shiftKey && event.code === "Digit1") return does(() => fitTo(scene));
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
          else if (tool === "rectangle" || tool === "ellipse" || tool === "diamond")
            addBox(tool, x, y);
          else if (tool === "arrow" && canConnect) {
            connect();
            setTool("select");
          } else if (isDrawing(tool)) {
            const element = createElement(tool as "line", x, y, 140, 80, elementStyle(style, tool));
            edit(() => addElement(current.current.present, element, PREVIEW));
            setSelection([element.id]);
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
          if (selection.length)
            change((next, ids) => moveElements(next, ids, delta[0] * by, delta[1] * by, PREVIEW));
          else setView((v) => ({ ...v, x: v.x - delta[0] * 40, y: v.y - delta[1] * 40 }));
        });
    }
    const chosen = event.shiftKey ? undefined : TOOLS.find((t) => t.key.toLowerCase() === key);
    if (chosen && chosen.id !== "image") does(() => setTool(chosen.id));
  };
  const actualSize = () => zoom(1 / view.zoom);
  const exportFile = (format: ExportFormat) => {
    const now = latest.current;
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
  const dropFiles = (event: DragEvent) => {
    event.preventDefault();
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
  const shownStyle = selected[0] ? styleOf(selected[0]) : style;
  const label = only && labelOf(scene, only.id);
  if (label?.fontSize) shownStyle.fontSize = label.fontSize;
  if (label && only && kindOf(only) === "note") shownStyle.strokeColor = label.strokeColor;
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
    setStyle((value) => ({ ...value, ...patch }));
    if (selection.length) change((next, ids) => restyle(next, ids, patch));
  };

  // The rows of buttons redraw only when what they show changes, so drawing stays smooth.
  const live = useRef({} as Record<string, (...args: never[]) => void>);
  const handlers = {
    onTool: (next: Tool, byPointer: boolean) => {
      setTool(next);
      if (byPointer) root.current?.focus({ preventScroll: true });
    },
    onKeep: () => setKeep((value) => !value),
    onImage: () => picker.current?.click(),
    onSelect: (id: string) => {
      setTool("select");
      setSelection([id]);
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
      status={saveStatus}
      preferences={preferences}
      background={background}
      {...stable}
      onRename={onRename ? stable.onRename : undefined}
    />
  );
  const hiddenText = textEntry?.id ?? null;
  const container = textEntry?.containerId
    ? scene.elements.find((e) => e.id === textEntry.containerId)
    : undefined;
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
        <div
          ref={root}
          role="application"
          aria-label="Whiteboard canvas"
          aria-describedby="wb-help"
          // biome-ignore lint/a11y/noNoninteractiveTabindex: the application canvas receives drawing shortcuts and has an accessible shape list.
          tabIndex={0}
          className="wb-canvas"
          data-tool={panning ? "hand" : tool}
          data-grid={preferences.grid ? "" : undefined}
          style={{
            backgroundColor: background,
            backgroundPosition: `${view.x}px ${view.y}px`,
            backgroundSize: `${gridStep(view.zoom)}px ${gridStep(view.zoom)}px`,
          }}
          onPointerDown={guarded(begin)}
          onPointerMove={guarded(motion)}
          onPointerUp={guarded(finish)}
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
          {!scene.elements.some(isRenderable) && !textEntry && (
            <p className="wb-canvas-hint" aria-hidden="true">
              Choose a tool and drag to draw, or double-click to write.
            </p>
          )}
          {textEntry && (
            <TextBox
              key={textEntry.id}
              entry={textEntry}
              element={scene.elements.find((e) => e.id === textEntry.id && !e.isDeleted)}
              container={container}
              view={view}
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
        {missing && (
          <p className="wb-import-note" role="status">
            Some shapes in this board can't be shown here. They stay in the file.
          </p>
        )}
        <ToolBar
          tool={tool}
          keep={keep}
          onTool={stable.onTool}
          onKeep={stable.onKeep}
          onImage={stable.onImage}
        />
        {(selected.length > 0 || isDrawing(tool)) && !busy && !textEntry && (
          <StylePanel
            style={shownStyle}
            keys={styleKeys}
            selected={selected}
            canConnect={canConnect}
            onStyle={changeStyle}
            actions={actions}
          />
        )}
        <fieldset className="wb-view" aria-label="Undo and zoom">
          <IconButton
            label="Undo"
            variant="ghost"
            disabled={!state.past.length}
            onClick={() => step(undo)}
          >
            <Undo2 size={17} aria-hidden="true" />
          </IconButton>
          <IconButton
            label="Redo"
            variant="ghost"
            disabled={!state.future.length}
            onClick={() => step(redo)}
          >
            <Redo2 size={17} aria-hidden="true" />
          </IconButton>
          <span className="wb-divider" />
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
        </fieldset>
      </div>
      <p id="wb-help" className="wb-hidden">
        Choose a tool by its letter, then press Enter to add the shape, or drag. Arrow keys move the
        selected shapes. Shift to select multiple shapes. Press question mark for every shortcut.
      </p>
      <p id="wb-text-help" className="wb-hidden">
        Press Escape when you finish typing.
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
      <ShapeList elements={typed.elements} onSelect={stable.onSelect} />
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
