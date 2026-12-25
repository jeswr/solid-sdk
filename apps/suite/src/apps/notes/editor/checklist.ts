// AUTHORED-BY Claude Opus 5.6
import { TaskItem } from "@tiptap/extension-list";
import { Fragment, type Node } from "@tiptap/pm/model";
import { type EditorState, Plugin, PluginKey, Selection, TextSelection } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { type Editor, Extension, isiOS, isMacOS } from "@tiptap/react";
import { findKey } from "../../docs/editor/find-plugin";
import { itemName } from "../../docs/lib/editor/item-name";
import { blockEnd, moveRows, type RowStep, stepRows } from "../lib/ui/task-tree";

/** Width of one level of nesting, matching the list's padding in notes.css. */
const INDENT = 28;
const DRAG_START = 4;

const tickedKey = new PluginKey<{ shown: boolean; decorations: DecorationSet }>("notesTicked");

interface TaskRow {
  node: Node;
  /** Position in front of the item; after a rebuild, where it was. */
  pos: number;
  depth: number;
}

const nestedLists = (item: Node) => {
  const own: Node[] = [];
  const lists: Node[] = [];
  item.forEach((child) => {
    (child.type.name === "taskList" ? lists : own).push(child);
  });
  return { own, lists };
};

/** Every item of the list at `pos`, nested ones included, as a flat list with depths. */
export function taskRows(list: Node, pos: number, depth = 0): TaskRow[] {
  const rows: TaskRow[] = [];
  list.forEach((item, offset) => {
    const at = pos + 1 + offset;
    rows.push({ node: item, pos: at, depth });
    item.forEach((child, inner) => {
      if (child.type.name === "taskList") rows.push(...taskRows(child, at + 1 + inner, depth + 1));
    });
  });
  return rows;
}

/** The nested list that `rows` describe; each item keeps its own content and ticked state. */
export function buildTaskList(list: Node, rows: readonly TaskRow[], depth = 0): Node {
  const items: Node[] = [];
  for (let index = 0; index < rows.length; index = blockEnd(rows, index)) {
    const { node } = rows[index] as TaskRow;
    const nested = rows.slice(index + 1, blockEnd(rows, index));
    items.push(
      node.type.create(
        node.attrs,
        Fragment.from([
          ...nestedLists(node).own,
          ...(nested.length ? [buildTaskList(list, nested, depth + 1)] : []),
        ]),
      ),
    );
  }
  return list.type.create(depth ? null : list.attrs, items);
}

/** The outermost checklist around a position, and the item closest to that position. */
function checklistAt(doc: Node, pos: number) {
  const $pos = doc.resolve(pos);
  let item = $pos.depth;
  while (item > 0 && $pos.node(item).type.name !== "taskItem") item -= 1;
  if (item === 0) return undefined;
  let root = item - 1;
  while (root >= 2 && $pos.node(root - 1).type.name === "taskItem") root -= 2;
  const list = $pos.node(root);
  const listPos = $pos.before(root);
  const rows = taskRows(list, listPos);
  return { list, listPos, rows, index: rows.findIndex((row) => row.pos === $pos.before(item)) };
}

const itemText = (node: Node) => itemName(node.firstChild ?? node) || "Item";

const rowElement = (view: EditorView, row: TaskRow) => view.nodeDOM(row.pos) as HTMLElement;

/** Whether a row is folded out of view, by itself or with the item it is nested in. */
const isHidden = (view: EditorView) => (row: TaskRow) =>
  !tickedKey.getState(view.state)?.shown && !!rowElement(view, row).closest("li[data-folded]");

/**
 * Replace a checklist by its rearranged rows, as one step of the editor's own undo history. The
 * caret stays in the item it was in, and folded items stay folded.
 */
function applyRows(
  view: EditorView,
  found: { list: Node; listPos: number; rows: readonly TaskRow[] },
  rows: readonly TaskRow[],
) {
  const list = buildTaskList(found.list, rows);
  const { from } = view.state.selection;
  const holder = found.rows.findLast((row) => row.pos < from && from < row.pos + row.node.nodeSize);
  const folded = rows.map((row) => rowElement(view, row).dataset.folded);
  const tr = view.state.tr.replaceWith(found.listPos, found.listPos + found.list.nodeSize, list);
  const placed = taskRows(list, found.listPos);
  if (holder) {
    const row = placed[rows.findIndex(({ pos }) => pos === holder.pos)] as TaskRow;
    const caret = Math.min(from - holder.pos, Math.max(2, row.node.nodeSize - 2));
    tr.setSelection(TextSelection.near(tr.doc.resolve(row.pos + caret)));
  }
  view.dispatch(tr);
  // The editor reuses the elements of one item for another.
  for (const [index, row] of placed.entries()) {
    const { dataset } = rowElement(view, row);
    if (folded[index] && allTicked(row.node)) dataset.folded = "true";
    else delete dataset.folded;
  }
}

/** Move or nest the checklist item that holds the caret. False when it can't go that way. */
export function stepTask(editor: Editor, step: RowStep): string | false {
  const { state, view } = editor;
  if (!editor.isEditable) return false;
  const found = checklistAt(state.doc, state.selection.from);
  if (!found) return false;
  const hidden = isHidden(view);
  const next = stepRows(found.rows, found.index, step, hidden);
  if (!next) return false;
  const row = found.rows[found.index] as TaskRow;
  const seen = next.rows.filter((item) => !hidden(item));
  const place =
    step === "indent" || step === "outdent"
      ? `level ${(next.rows[next.index] as TaskRow).depth + 1}`
      : `${seen.findIndex(({ pos }) => pos === row.pos) + 1} of ${seen.length}`;
  applyRows(view, found, next.rows);
  view.dispatch(view.state.tr.scrollIntoView());
  return `${itemText(row.node)}, ${place}`;
}

/**
 * Nest the list items at the caret or selection under the one above, or take them one level back.
 * An item at the first level stays in its list. False when nothing changed.
 */
export function nestItem(editor: Editor, step: "indent" | "outdent"): string | false {
  const { $from, $to } = editor.state.selection;
  const several = !$from.sameParent($to);
  const type = editor.isActive("taskItem") ? "taskItem" : "listItem";
  if (type === "taskItem" && !several) return stepTask(editor, step);
  if (!editor.isEditable || !editor.isActive(type)) return false;
  let level = 0;
  for (let depth = $from.depth; depth > 0; depth--)
    if ($from.node(depth).type.name === type) level++;
  if (step === "outdent" && level < 2) return false;
  const name = several ? "Selected items" : itemName($from.parent) || "Item";
  const done =
    step === "indent" ? editor.commands.sinkListItem(type) : editor.commands.liftListItem(type);
  return done && `${name}, level ${level + (step === "indent" ? 1 : -1)}`;
}

/** Whether Tab is about the list: several items are selected, or the caret starts one's text. */
function atItemStart({ selection }: EditorState): boolean {
  const { $from, $to, empty } = selection;
  if (!empty) return !$from.sameParent($to);
  return (
    $from.parentOffset === 0 &&
    $from.depth > 1 &&
    /^(?:task|list)Item$/.test($from.node(-1).type.name) &&
    $from.index(-1) === 0
  );
}

/** The browser moves the caret first and tells the editor a moment later: a quick key is ahead. */
function readCaret(view: EditorView) {
  const caret = view.dom.ownerDocument.getSelection();
  const { selection, doc, tr } = view.state;
  if (!caret?.anchorNode || !caret.isCollapsed || !(selection instanceof TextSelection)) return;
  if (!view.hasFocus() || !view.dom.contains(caret.anchorNode)) return;
  const at = TextSelection.near(doc.resolve(view.posAtDOM(caret.anchorNode, caret.anchorOffset)));
  if (!at.eq(selection)) view.dispatch(tr.setSelection(at));
}

/**
 * Tab leaves the note, as everywhere else on the page. It nests a list item only with the caret
 * at the start of one, and only once the person has clicked, typed or moved the caret here: a Tab
 * on the way through once nested whatever item it met, and there was no way on from a list.
 */
function tabKey(editor: Editor, announce: (message: string) => void) {
  let pressed = false;
  let working = false;
  return new Plugin({
    props: {
      handleDOMEvents: {
        mousedown: () => {
          pressed = true;
          working = true;
          return false;
        },
        focus: () => {
          working = pressed;
          return false;
        },
        keydown: (view, event) => {
          pressed = false;
          if (event.key !== "Tab") {
            if (!/^(?:Shift|Control|Alt|Meta)$/.test(event.key)) working = true;
            return false;
          }
          // A checkbox or link in the text has the focus, not the caret.
          const here = event.target === view.dom && !event.isComposing;
          if (here && working && !event.ctrlKey && !event.altKey && !event.metaKey) {
            readCaret(view);
            const message =
              atItemStart(view.state) && nestItem(editor, event.shiftKey ? "outdent" : "indent");
            if (message) {
              event.preventDefault();
              announce(message);
            }
          }
          // Keeps the list keymaps from it and leaves the rest to the browser.
          return true;
        },
      },
    },
  });
}

/** Whether the item and everything nested in it is ticked, so hiding it hides nothing open. */
export function allTicked(item: Node): boolean {
  let ticked = item.attrs.checked === true;
  item.descendants((node) => {
    if (node.type.name === "taskItem" && !node.attrs.checked) ticked = false;
    return ticked;
  });
  return ticked;
}

function foldTicked(root: HTMLElement, keep: (item: HTMLElement) => boolean = () => false) {
  for (const item of root.querySelectorAll<HTMLElement>('li[data-checked="true"]'))
    if (!item.querySelector('li[data-checked="false"]') && !keep(item))
      item.dataset.folded = "true";
}

/** How long after the last tick, touch or key the ticked items move out of the way. */
export const FOLD_AFTER = 3000;

/**
 * Fold what was just ticked once the person has paused, so that a list used in a shop gets
 * shorter while nothing moves under a finger that is still ticking.
 */
function foldAfterPause(view: EditorView) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let held = false;
  const page = view.dom.ownerDocument;
  const fold = () => {
    if (held || tickedKey.getState(view.state)?.shown) return;
    const { node } = view.domAtPos(view.state.selection.from);
    foldTicked(
      view.dom,
      // Never take away the item that is being typed in or that the keyboard is on.
      (item) => (view.hasFocus() && item.contains(node)) || !!item.querySelector(":focus-visible"),
    );
  };
  const wait = () => {
    clearTimeout(timer);
    timer = setTimeout(fold, FOLD_AFTER);
  };
  const press = () => {
    held = true;
  };
  const release = () => {
    if (held) wait();
    held = false;
  };
  view.dom.addEventListener("pointerdown", press);
  view.dom.addEventListener("keydown", wait);
  page.addEventListener("pointerup", release);
  page.addEventListener("pointercancel", release);
  return {
    wait,
    stop() {
      clearTimeout(timer);
      view.dom.removeEventListener("pointerdown", press);
      view.dom.removeEventListener("keydown", wait);
      page.removeEventListener("pointerup", release);
      page.removeEventListener("pointercancel", release);
    },
  };
}

/** Bring the folded items around `pos` back into view. False when there are none. */
function unfold(view: EditorView, pos: number): boolean {
  if (tickedKey.getState(view.state)?.shown) return false;
  const { node } = view.domAtPos(pos);
  let item = (node instanceof Element ? node : node.parentElement)?.closest("li[data-folded]");
  const folded = !!item;
  while (item) {
    delete (item as HTMLElement).dataset.folded;
    item = item.closest("li[data-folded]");
  }
  return folded;
}

/** Bring the item that holds the caret back into view, so nobody types where they can't see. */
export const showCaret = (view: EditorView) => unfold(view, view.state.selection.from);

/**
 * Deleting across the edge of a text block joins it to its neighbour. When that one is folded
 * away, the first press only shows it: joining would hide the text and mark it done.
 */
function meetFolded(view: EditorView, step: -1 | 1): boolean {
  const { $from, empty } = view.state.selection;
  const edge = step < 0 ? 0 : $from.parent.content.size;
  if (!empty || !$from.parent.isTextblock || $from.parentOffset !== edge) return false;
  const next = Selection.findFrom(
    view.state.doc.resolve(step < 0 ? $from.before() : $from.after()),
    step,
    true,
  );
  return !!next && unfold(view, next.from);
}

const caretChanged = (now: EditorState, before: EditorState) =>
  now.selection.empty &&
  (!now.selection.eq(before.selection) ||
    now.selection.$from.parent !== before.selection.$from.parent);

function startDrag(editor: Editor, down: PointerEvent, item: HTMLElement, pos: number) {
  const { view } = editor;
  const doc = view.state.doc;
  const found = checklistAt(doc, pos + 1);
  if (!found) return;
  const { rows, index } = found;
  const end = blockEnd(rows, index);
  const { depth } = rows[index] as TaskRow;
  const elements = rows.map((row) => rowElement(view, row));
  const host = view.dom.parentElement as HTMLElement;
  const line = document.createElement("div");
  line.className = "notes-task-drop";
  let active = false;
  let target = { before: index, depth };
  const move = (event: PointerEvent) => {
    if (!active) {
      if (Math.hypot(event.clientX - down.clientX, event.clientY - down.clientY) < DRAG_START)
        return;
      active = true;
      item.dataset.moving = "true";
      host.append(line);
    }
    const scroller = host.closest<HTMLElement>(".notes-editor");
    if (scroller) {
      const box = scroller.getBoundingClientRect();
      if (event.clientY < box.top + 32) scroller.scrollTop -= 8;
      else if (event.clientY > box.bottom - 32) scroller.scrollTop += 8;
    }
    // Rows that can be a neighbour: shown, and not part of what is being moved.
    const others = rows.flatMap((row, at) => {
      if (at >= index && at < end) return [];
      const text = (elements[at] as HTMLElement).querySelector(":scope > div > *");
      const box = text?.getBoundingClientRect();
      return box?.height ? [{ at, depth: row.depth, top: box.top, bottom: box.bottom }] : [];
    });
    const below = others.find((row) => event.clientY < (row.top + row.bottom) / 2);
    const above = others.filter((row) => row !== below && (!below || row.at < below.at)).at(-1);
    const wanted = depth + Math.round((event.clientX - down.clientX) / INDENT);
    const level = Math.max(0, Math.min(wanted, above ? above.depth + 1 : 0));
    target = { before: below ? below.at : rows.length, depth: level };
    const box = host.getBoundingClientRect();
    const y = below ? below.top : (above?.bottom ?? box.top);
    line.style.top = `${y - box.top}px`;
    line.style.left = `${level * INDENT}px`;
  };
  const finish = () => {
    removeEventListener("pointermove", move);
    removeEventListener("pointerup", drop);
    removeEventListener("pointercancel", finish);
    removeEventListener("keydown", onEscape, true);
    line.remove();
    delete item.dataset.moving;
  };
  const drop = () => {
    finish();
    // Someone else's text may have arrived while the item was held.
    if (!active || editor.isDestroyed || !editor.isEditable || view.state.doc !== doc) return;
    const next = moveRows(rows, index, target.before, target.depth, isHidden(view));
    if (next.every((row, at) => row.pos === rows[at]?.pos && row.depth === rows[at]?.depth)) return;
    applyRows(view, found, next);
  };
  const onEscape = (event: KeyboardEvent) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    finish();
  };
  addEventListener("pointermove", move);
  addEventListener("pointerup", drop);
  addEventListener("pointercancel", finish);
  addEventListener("keydown", onEscape, true);
}

/** The shared task item, with a handle to drag it by and a mark on items that can fold away. */
export const NotesTaskItem = TaskItem.extend({
  addNodeView() {
    const base = this.parent?.();
    if (!base) return null;
    return (props) => {
      const { editor, getPos } = props;
      const view = base(props) as unknown as {
        dom: HTMLElement;
        contentDOM: HTMLElement;
        update: (...args: unknown[]) => boolean;
      };
      const { dom, contentDOM } = view;
      if (allTicked(props.node)) dom.dataset.folded = "true";
      // The keyboard and the More formatting menu reach the same moves, so the handle itself
      // stays out of the Tab order and out of what screen readers list for every item.
      const handle = document.createElement("span");
      handle.className = "notes-task-handle";
      handle.contentEditable = "false";
      handle.setAttribute("aria-hidden", "true");
      handle.addEventListener("pointerdown", (event) => {
        const pos = getPos();
        if (event.button !== 0 || !editor.isEditable || pos === undefined) return;
        event.preventDefault();
        startDrag(editor, event, dom, pos);
      });
      dom.append(handle);
      // The shared item puts the caret in the text at each tick, which opens a phone's keyboard
      // over the list and takes the box away from the keyboard. Here a tick is only a tick.
      dom.addEventListener(
        "change",
        (event) => {
          const box = event.target as HTMLInputElement;
          const pos = getPos();
          if (box.closest("li") !== dom || !editor.isEditable || pos === undefined) return;
          event.stopPropagation();
          editor.view.dispatch(editor.state.tr.setNodeAttribute(pos, "checked", box.checked));
        },
        true,
      );
      return {
        ...view,
        update: (node: Node, ...rest: unknown[]) => {
          if (!view.update(node, ...rest)) return false;
          if (!allTicked(node)) delete dom.dataset.folded;
          return true;
        },
        stopEvent: (event: Event) => handle.contains(event.target as globalThis.Node),
        ignoreMutation: (mutation: { type: string; target: globalThis.Node }) =>
          mutation.type !== "selection" &&
          (mutation.target === dom || !contentDOM.contains(mutation.target)),
      };
    };
  },
});

function tickedCounts(doc: Node, shown: boolean, toggle: (view: EditorView) => void) {
  const widgets: Decoration[] = [];
  doc.forEach((list, offset) => {
    if (list.type.name !== "taskList") return;
    const count = taskRows(list, offset).filter((row) => allTicked(row.node)).length;
    if (!count) return;
    widgets.push(
      Decoration.widget(
        offset + list.nodeSize,
        (view) => {
          const button = document.createElement("button");
          button.type = "button";
          button.className = "notes-ticked-toggle";
          button.contentEditable = "false";
          button.setAttribute("aria-expanded", String(shown));
          button.textContent = `${count} ticked`;
          button.addEventListener("mousedown", (event) => event.preventDefault());
          button.addEventListener("click", () => toggle(view));
          return button;
        },
        { side: -1, key: `ticked-${count}-${shown}`, stopEvent: () => true },
      ),
    );
  });
  return DecorationSet.create(doc, widgets);
}

/**
 * Folds ticked items into a count under their list, and moves the item at the caret from the
 * keyboard. Items ticked while the note is open stay in view for a moment, then fold too.
 */
export const ChecklistTools = Extension.create<{
  shown: () => boolean;
  onShow: (shown: boolean) => void;
  announce: (message: string) => void;
}>({
  name: "checklistTools",
  // Ahead of the text keymaps, which would otherwise extend the selection.
  priority: 1000,
  addOptions: () => ({ shown: () => true, onShow: () => {}, announce: () => {} }),
  addKeyboardShortcuts() {
    // Inside a list these keys never do anything else, even at its ends.
    const run = (step: RowStep) => () => {
      const message = stepTask(this.editor, step);
      if (message) this.options.announce(message);
      return this.editor.isActive("taskItem");
    };
    const nest = (step: "indent" | "outdent") => () => {
      const message = nestItem(this.editor, step);
      if (message) this.options.announce(message);
      return this.editor.isActive("taskItem") || this.editor.isActive("listItem");
    };
    const meet = (step: -1 | 1) => () => meetFolded(this.editor.view, step);
    return {
      Backspace: meet(-1),
      "Mod-Backspace": meet(-1),
      "Shift-Backspace": meet(-1),
      Delete: meet(1),
      "Mod-Delete": meet(1),
      // Apple keyboards' other names for the same two keys. Elsewhere they belong to the browser.
      ...((isMacOS() || isiOS()) && {
        "Alt-Backspace": meet(-1),
        "Ctrl-h": meet(-1),
        "Alt-Delete": meet(1),
        "Ctrl-Alt-Backspace": meet(1),
        "Ctrl-d": meet(1),
        "Alt-d": meet(1),
      }),
      "Alt-Shift-ArrowUp": run("up"),
      "Alt-Shift-ArrowDown": run("down"),
      "Mod-]": nest("indent"),
      "Mod-[": nest("outdent"),
    };
  },
  addProseMirrorPlugins() {
    const { options } = this;
    const toggle = (view: EditorView) => {
      const shown = !tickedKey.getState(view.state)?.shown;
      if (!shown) foldTicked(view.dom);
      view.dispatch(view.state.tr.setMeta(tickedKey, shown).setMeta("addToHistory", false));
      options.onShow(shown);
    };
    return [
      tabKey(this.editor, options.announce),
      new Plugin({
        key: tickedKey,
        // Whatever else puts the caret or its text in a folded item shows that item.
        view: (view) => {
          const pause = foldAfterPause(view);
          return {
            update: (view, before) => {
              if (view.hasFocus() && caretChanged(view.state, before)) showCaret(view);
              // What Find has found may be in an item that is folded away.
              const { query } = findKey.getState(view.state) ?? {};
              if (query && !view.state.selection.eq(before.selection)) {
                showCaret(view);
                // The editor scrolls to its selection only while it has the keyboard, which is in
                // the search box now.
                if (!view.hasFocus())
                  view.dom
                    .querySelector(".docs-find-active")
                    ?.scrollIntoView?.({ block: "center" });
              }
              if (view.state.doc !== before.doc) pause.wait();
            },
            destroy: pause.stop,
          };
        },
        state: {
          init: (_, state) => {
            const shown = options.shown();
            return { shown, decorations: tickedCounts(state.doc, shown, toggle) };
          },
          apply: (tr, value) => {
            const shown = (tr.getMeta(tickedKey) as boolean | undefined) ?? value.shown;
            if (!tr.docChanged && shown === value.shown) return value;
            return { shown, decorations: tickedCounts(tr.doc, shown, toggle) };
          },
        },
        props: {
          decorations: (state) => tickedKey.getState(state)?.decorations,
          attributes: (state) => ({
            "data-ticked": tickedKey.getState(state)?.shown ? "shown" : "folded",
          }),
        },
      }),
    ];
  },
});
