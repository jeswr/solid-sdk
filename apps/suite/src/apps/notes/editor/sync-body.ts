// AUTHORED-BY Claude Opus 5.6
import { Fragment, type Node, Slice } from "@tiptap/pm/model";
import type { Transaction } from "@tiptap/pm/state";
import { createDocument, type Editor } from "@tiptap/react";

const alike = (old: Node, next: Node) => old.type === next.type && !old.isAtom;

/** The blocks or items that stay, in order: place by place, or by their text when some came or went. */
function pairs(before: Node, after: Node, head: number, tail: number): [number, number][] {
  if (before.isTextblock) return [];
  const found: [number, number][] = [];
  const even = before.childCount === after.childCount;
  for (let index = head, from = head; index < before.childCount - tail; index += 1) {
    const old = before.child(index);
    const end = even ? index + 1 : after.childCount - tail;
    for (let place = even ? index : from; place < end; place += 1) {
      const next = after.child(place);
      if (!alike(old, next) || (!even && old.textContent !== next.textContent)) continue;
      found.push([index, place]);
      from = place + 1;
      break;
    }
  }
  return found;
}

/** Rewrites only what differs between two nodes of one kind, last part first so places hold. */
function update(tr: Transaction, before: Node, after: Node, start: number) {
  const count = Math.min(before.childCount, after.childCount);
  let head = 0;
  while (head < count && before.child(head).eq(after.child(head))) head += 1;
  let tail = 0;
  while (
    tail < count - head &&
    before.child(before.childCount - 1 - tail).eq(after.child(after.childCount - 1 - tail))
  )
    tail += 1;
  const places: number[] = [];
  before.forEach((_child, offset) => {
    places.push(start + offset);
  });
  places.push(start + before.content.size);
  const kept = pairs(before, after, head, tail);
  let [oldEnd, newEnd] = [before.childCount - tail, after.childCount - tail];
  for (const [index, place] of [...kept.reverse(), [head - 1, head - 1] as const]) {
    if (index + 1 < oldEnd || place + 1 < newEnd) {
      const nodes: Node[] = [];
      for (let next = place + 1; next < newEnd; next += 1) nodes.push(after.child(next));
      tr.replace(
        places[index + 1] as number,
        places[oldEnd],
        new Slice(Fragment.from(nodes), 0, 0),
      );
    }
    [oldEnd, newEnd] = [index, place];
    if (index < head) continue;
    const [old, next] = [before.child(index), after.child(place)];
    const at = places[index] as number;
    update(tr, old, next, at + 1);
    if (!old.hasMarkup(next.type, next.attrs, next.marks))
      tr.setNodeMarkup(at, undefined, next.attrs, next.marks);
  }
}

/** The nearest part of the page around `element` that scrolls. */
function scroller(element: Element): Element | undefined {
  for (let at = element.parentElement; at; at = at.parentElement)
    if (at.scrollHeight > at.clientHeight && /auto|scroll/.test(getComputedStyle(at).overflowY))
      return at;
  return element.ownerDocument.scrollingElement ?? undefined;
}

/**
 * Runs `change` and leaves what the person reads where it is, although text came in above it:
 * the line of the caret when it is in view, else the first block in view. Not every browser does
 * this by itself, so the browser's own way is switched off meanwhile.
 */
function holdingView(editor: Editor, tr: Transaction, change: () => void) {
  const { view } = editor;
  const area = scroller(view.dom) as HTMLElement | undefined;
  if (!area) return change();
  const page = area === view.dom.ownerDocument.scrollingElement;
  const top = page ? 0 : area.getBoundingClientRect().top;
  const bottom = page ? window.innerHeight : area.getBoundingClientRect().bottom;
  const place = (at: number) => {
    const node = view.nodeDOM(at);
    return node instanceof HTMLElement ? node.getBoundingClientRect() : undefined;
  };
  const inView = (at: number) => {
    const box = place(at);
    return !!box && box.bottom > top && box.top < bottom;
  };
  const { $from } = tr.selection;
  let anchor = view.hasFocus() && $from.depth ? $from.before($from.depth) : -1;
  if (anchor < 0 || !inView(anchor)) {
    anchor = -1;
    view.state.doc.forEach((_node, offset) => {
      if (anchor < 0 && inView(offset)) anchor = offset;
    });
  }
  if (anchor < 0) return change();
  const before = (place(anchor) as DOMRect).top;
  area.style.setProperty("overflow-anchor", "none");
  change();
  const after = place(tr.mapping.map(anchor, 1));
  if (after && after.top !== before) area.scrollTop += after.top - before;
  requestAnimationFrame(() => area.style.removeProperty("overflow-anchor"));
}

/** The lines that a change wrote, tinted for a moment so that the eye finds them. */
function tint(editor: Editor, tr: Transaction) {
  const lines = new Set<HTMLElement>();
  for (const [index, map] of tr.mapping.maps.entries())
    map.forEach((_oldStart, _oldEnd, start, end) => {
      const later = tr.mapping.slice(index + 1);
      const [from, to] = [later.map(start, -1), later.map(end, 1)];
      if (from >= to) return;
      tr.doc.nodesBetween(from, to, (node, at) => {
        const line = editor.view.nodeDOM(at);
        if ((node.isTextblock || node.type.name === "taskItem") && line instanceof HTMLElement)
          lines.add(line);
      });
    });
  // An item is tinted for its tick, unless its own words are.
  for (const line of lines)
    if (![...lines].some((other) => other !== line && line.contains(other)))
      line.animate?.(
        [
          { backgroundColor: "color-mix(in srgb, var(--primary) 24%, transparent)" },
          { backgroundColor: "transparent" },
        ],
        { duration: 3000, easing: "ease-in" },
      );
}

/**
 * Show a body that did not come from this editor: another device's changes, or a restored
 * version. Only the parts that differ are replaced, so the caret stays where the person is
 * typing, what is in view stays in view, and the change is not theirs to undo.
 */
export function syncBody(editor: Editor, html: string): void {
  const { tr, doc } = editor.state;
  let next = createDocument(html, editor.schema, editor.options.parseOptions);
  // The editor keeps an empty line to write on under a list, which is no difference.
  const last = doc.lastChild as Node;
  if (next.childCount === doc.childCount - 1 && last.isTextblock && !last.content.size)
    next = next.copy(next.content.addToEnd(last));
  update(tr, doc, next, 0);
  if (!tr.docChanged) return;
  holdingView(editor, tr, () =>
    editor.view.dispatch(tr.setMeta("addToHistory", false).setMeta("preventUpdate", true)),
  );
  tint(editor, tr);
}
