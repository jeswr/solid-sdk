// AUTHORED-BY Claude Opus 5.6
import { TaskItem } from "@tiptap/extension-list";
import { Fragment, type Node } from "@tiptap/pm/model";
import { Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { type Editor, Extension } from "@tiptap/react";
import { blockEnd, moveRows, type RowStep, stepRows } from "../lib/ui/task-tree";

/** Width of one level of nesting, matching the list's padding in notes.css. */
const INDENT = 28;
const DRAG_START = 4;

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

const itemText = (node: Node) => (node.firstChild?.textContent ?? "").trim() || "Item";

/** Replace a checklist by its rearranged rows, as one step of the editor's own undo history. */
function applyRows(
  view: EditorView,
  found: { list: Node; listPos: number },
  rows: readonly TaskRow[],
  index: number,
  caret?: number,
) {
  const list = buildTaskList(found.list, rows);
  const tr = view.state.tr.replaceWith(found.listPos, found.listPos + found.list.nodeSize, list);
  const moved = taskRows(list, found.listPos)[index] as TaskRow;
  if (caret !== undefined)
    tr.setSelection(
      TextSelection.near(
        tr.doc.resolve(moved.pos + Math.min(caret, Math.max(2, moved.node.nodeSize - 2))),
      ),
    );
  view.dispatch(tr.scrollIntoView());
}

/** Move or nest the checklist item that holds the caret. False when it can't go that way. */
export function stepTask(editor: Editor, step: RowStep): string | false {
  const { state, view } = editor;
  if (!editor.isEditable) return false;
  const found = checklistAt(state.doc, state.selection.from);
  if (!found) return false;
  const next = stepRows(found.rows, found.index, step);
  if (!next) return false;
  const row = found.rows[found.index] as TaskRow;
  applyRows(view, found, next.rows, next.index, state.selection.from - row.pos);
  const place =
    step === "indent" || step === "outdent"
      ? `level ${(next.rows[next.index] as TaskRow).depth + 1}`
      : `${next.index + 1} of ${next.rows.length}`;
  return `${itemText(row.node)}, ${place}`;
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

function foldTicked(root: HTMLElement) {
  for (const item of root.querySelectorAll<HTMLElement>('li[data-checked="true"]'))
    if (!item.querySelector('li[data-checked="false"]')) item.dataset.folded = "true";
}

function startDrag(editor: Editor, down: PointerEvent, item: HTMLElement, pos: number) {
  const { view } = editor;
  const doc = view.state.doc;
  const found = checklistAt(doc, pos + 1);
  if (!found) return;
  const { rows, index } = found;
  const end = blockEnd(rows, index);
  const { depth } = rows[index] as TaskRow;
  const elements = rows.map((row) => view.nodeDOM(row.pos) as HTMLElement);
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
    const next = moveRows(rows, index, target.before, target.depth);
    if (next.every((row, at) => row.pos === rows[at]?.pos && row.depth === rows[at]?.depth)) return;
    applyRows(view, found, next, 0);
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

const tickedKey = new PluginKey<{ shown: boolean; decorations: DecorationSet }>("notesTicked");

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
 * keyboard. Items ticked while the note is open stay in view until the list is folded again.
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
    const run = (step: RowStep) => () => {
      const message = stepTask(this.editor, step);
      if (message) this.options.announce(message);
      // Inside a checklist these keys never do anything else, even at its ends.
      return this.editor.isActive("taskItem");
    };
    return {
      "Alt-Shift-ArrowUp": run("up"),
      "Alt-Shift-ArrowDown": run("down"),
      "Mod-]": run("indent"),
      "Mod-[": run("outdent"),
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
      new Plugin({
        key: tickedKey,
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
