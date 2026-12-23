// AUTHORED-BY Codex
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
} from "@jeswr/suite-ui";
import { useDialogFocus } from "../hooks/use-dialog-focus";
export function DeleteDialog({
  open,
  count = 1,
  busy,
  onOpenChange,
  onConfirm,
  focusFallback,
}: {
  open: boolean;
  count?: number;
  busy: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
  focusFallback?: () => HTMLElement | null;
}) {
  const focus = useDialogFocus(focusFallback);
  return (
    <AlertDialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <AlertDialogContent {...focus}>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {count === 1 ? "Move this document to trash?" : `Move ${count} documents to trash?`}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {count === 1
              ? "The document, its versions and images will be kept in Trash and can be restored."
              : "The documents, their versions and images will be kept in Trash and can be restored."}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {busy && <p role="status">Moving to trash…</p>}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
          <AlertDialogAction
            disabled={busy}
            onClick={(event) => {
              event.preventDefault();
              onConfirm();
            }}
          >
            Move to trash
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
