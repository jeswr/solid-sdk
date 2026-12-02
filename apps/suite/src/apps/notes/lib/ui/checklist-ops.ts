// AUTHORED-BY Claude Opus 5.5
import type { JSONContent } from "@tiptap/react";
import type { ChecklistItem } from "../capture";
import { moveCheckedToBottom, uncheckAll } from "../convert/checklist";

/** Whole-checklist actions offered in the note editor, as in Keep's checklist menu. */
export type ChecklistOperation = "untick-all" | "move-ticked-down" | "delete-ticked";
export interface ChecklistSummary {
  total: number;
  ticked: number;
}

const ticked = (node: JSONContent) => node.attrs?.checked === true;

/** Count every task item in the editor document, nested lists included. */
export function checklistSummary(node: JSONContent): ChecklistSummary {
  const own =
    node.type === "taskItem" ? { total: 1, ticked: ticked(node) ? 1 : 0 } : { total: 0, ticked: 0 };
  return (node.content ?? []).reduce((sum, child) => {
    const inner = checklistSummary(child);
    return { total: sum.total + inner.total, ticked: sum.ticked + inner.ticked };
  }, own);
}

/**
 * Reorder or untick one list's items through the Notes/Docs checklist library. Each item is
 * keyed by its position so the original editor nodes (with their rich content) are kept.
 */
function listItems(items: JSONContent[], operation: ChecklistOperation): JSONContent[] {
  if (operation === "delete-ticked") return items.filter((item) => !ticked(item));
  const keyed: ChecklistItem[] = items.map((item, index) => ({
    text: String(index),
    checked: ticked(item),
  }));
  const result = operation === "untick-all" ? uncheckAll(keyed) : moveCheckedToBottom(keyed);
  return result.map((entry) => {
    const item = items[Number(entry.text)] as JSONContent;
    return entry.checked === ticked(item)
      ? item
      : { ...item, attrs: { ...item.attrs, checked: entry.checked } };
  });
}

function transform(node: JSONContent, operation: ChecklistOperation): JSONContent {
  if (!node.content) return node;
  let content = node.content.map((child) => transform(child, operation));
  if (node.type === "taskList") content = listItems(content, operation);
  // A task list must hold at least one item: drop lists emptied by deletion.
  content = content.filter((child) => child.type !== "taskList" || child.content?.length);
  if (node.type === "doc" && content.length === 0) content = [{ type: "paragraph" }];
  return { ...node, content };
}

/** Apply a whole-checklist action to a TipTap document without mutating it. */
export function applyChecklistOperation(
  document: JSONContent,
  operation: ChecklistOperation,
): JSONContent {
  return transform(document, operation);
}

export const checklistOperationLabels: Record<ChecklistOperation, { action: string; done: string }> =
  {
    "untick-all": { action: "Untick all items", done: "All items unticked" },
    "move-ticked-down": {
      action: "Move ticked items to the bottom",
      done: "Ticked items moved to the bottom",
    },
    "delete-ticked": { action: "Delete ticked items", done: "Ticked items deleted" },
  };
