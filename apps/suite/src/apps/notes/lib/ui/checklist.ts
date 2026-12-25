// AUTHORED-BY Codex GPT-6.1-Sol
import sanitizeHtml from "sanitize-html";
import type { ChecklistItem } from "../capture";
import { noteText, rememberText } from "../model/text";

/** Every checklist item in document order, nested ones with their depth. */
export const checklistItems: (html: string) => readonly ChecklistItem[] = rememberText(readItems);

function readItems(html: string): ChecklistItem[] {
  const rows: { text: string; checked: boolean; indent: number }[] = [];
  const stack: (number | undefined)[] = [];
  sanitizeHtml(html, {
    allowedTags: [],
    allowedAttributes: {},
    onOpenTag: (tag, attrs) => {
      if (tag !== "li") return;
      const index = attrs["data-type"] === "taskItem" ? rows.length : undefined;
      if (index !== undefined)
        rows.push({
          text: "",
          checked: attrs["data-checked"] === "true",
          indent: stack.filter((parent) => parent !== undefined).length,
        });
      stack.push(index);
    },
    onCloseTag: (tag) => {
      if (tag === "li") stack.pop();
    },
    textFilter: (text) => {
      const index = stack.at(-1);
      if (index !== undefined) (rows[index] as { text: string }).text += text;
      return "";
    },
  });
  return rows.map(({ indent, ...row }) => ({
    ...row,
    text: noteText(row.text),
    ...(indent ? { indent } : {}),
  }));
}

/** The note's text outside its checklists, for a card that lists the items themselves. */
export const textBesideChecklist: (html: string) => string = rememberText((html) => {
  let depth = 0;
  return noteText(
    sanitizeHtml(html, {
      allowedTags: ["p", "li", "h1", "h2", "h3", "br", "div"],
      // A heading without what it heads says little on a card.
      exclusiveFilter: (frame) => /^h[1-3]$/.test(frame.tag),
      allowedAttributes: { li: ["data-type"] },
      onOpenTag: (tag, attrs) => {
        if (tag === "li" && (depth > 0 || attrs["data-type"] === "taskItem")) depth += 1;
      },
      onCloseTag: (tag) => {
        if (tag === "li" && depth > 0) depth -= 1;
      },
      textFilter: (text) => (depth > 0 ? "" : text),
    }),
  );
});

/** Change only the selected task's opening tag. The rest of the rich body stays byte intact. */
export function toggleChecklistItem(html: string, index: number): string {
  if (!Number.isSafeInteger(index) || index < 0) throw new RangeError("Invalid task index");
  let current = 0;
  let found = false;
  const result = html.replace(/<li\b[^>]*>/gi, (tag) => {
    if (!/\bdata-type\s*=\s*(["'])taskItem\1/i.test(tag) || current++ !== index) return tag;
    found = true;
    if (/\bdata-checked\s*=\s*(["'])true\1/i.test(tag))
      return tag.replace(/\bdata-checked\s*=\s*(["'])true\1/i, 'data-checked="false"');
    if (/\bdata-checked\s*=\s*(["'])[^"']*\1/i.test(tag))
      return tag.replace(/\bdata-checked\s*=\s*(["'])[^"']*\1/i, 'data-checked="true"');
    return tag.replace(/>$/, ' data-checked="true">');
  });
  if (!found) throw new RangeError("Task no longer exists");
  return result;
}

/** Most items a card lists. */
export const CARD_ITEMS = 6;

/**
 * The items a card shows: open ones first, in their order, then ticked ones while there is room.
 * `keep` holds items ticked just now, which stay in place.
 */
export function cardChecklist(
  items: readonly ChecklistItem[],
  keep: ReadonlySet<number>,
  found: ReadonlySet<number> = new Set(),
) {
  const rows = items.map((item, index) => ({ item, index }));
  const settled = ({ item, index }: { item: ChecklistItem; index: number }) =>
    item.checked && !keep.has(index);
  const byState = [...rows.filter((row) => !settled(row)), ...rows.filter(settled)];
  // What a search was about is shown even when a card would leave it out.
  const seen = new Set(byState.slice(0, CARD_ITEMS).map((row) => row.index));
  const ordered = byState.some((row) => found.has(row.index) && !seen.has(row.index))
    ? [
        ...byState.filter((row) => found.has(row.index)),
        ...byState.filter((row) => !found.has(row.index)),
      ]
    : byState;
  const hidden = ordered.slice(CARD_ITEMS);
  const ticked = hidden.filter(settled).length;
  return { shown: ordered.slice(0, CARD_ITEMS), more: hidden.length - ticked, ticked };
}
