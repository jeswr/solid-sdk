// AUTHORED-BY Claude Opus 5.5
"use client";
import { Button, toast } from "@jeswr/suite-ui";
import type { Editor } from "@tiptap/react";
import {
  applyChecklistOperation,
  type ChecklistOperation,
  checklistOperationLabels,
  checklistSummary,
} from "../lib/ui/checklist-ops";

const operations: ChecklistOperation[] = ["untick-all", "move-ticked-down", "delete-ticked"];

/**
 * Whole-checklist actions for the "More note actions" menu. The change goes through the
 * editor, so autosave, conflict review and the editor's own undo history all apply.
 */
export function ChecklistActions({
  editor,
  disabled,
  onDone,
}: {
  editor: Editor | null;
  disabled: boolean;
  onDone: () => void;
}) {
  if (!editor) return null;
  const summary = checklistSummary(editor.getJSON());
  if (summary.total === 0) return null;
  const run = (operation: ChecklistOperation) => {
    onDone();
    const previous = editor.getJSON();
    editor.commands.setContent(applyChecklistOperation(previous, operation));
    // ProseMirror documents are immutable: any later edit replaces this object.
    const applied = editor.state.doc;
    toast.success(checklistOperationLabels[operation].done, {
      action: {
        label: "Undo",
        onClick: () => {
          if (editor.isDestroyed || !editor.isEditable) return;
          // Never overwrite typing that happened after the action.
          if (editor.state.doc !== applied) {
            toast.error("The note changed since then. Use Ctrl+Z in the note to undo.");
            return;
          }
          editor.commands.setContent(previous);
        },
      },
    });
  };
  return (
    <>
      {operations.map((operation) => (
        <Button
          key={operation}
          variant="ghost"
          disabled={
            disabled ||
            summary.ticked === 0 ||
            (operation === "move-ticked-down" && summary.ticked === summary.total)
          }
          onClick={() => run(operation)}
        >
          {checklistOperationLabels[operation].action}
        </Button>
      ))}
    </>
  );
}
