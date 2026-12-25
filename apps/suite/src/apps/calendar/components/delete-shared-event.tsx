// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "@jeswr/suite-ui";

/**
 * Deleting from someone else's calendar can't be undone: only its owner can know, and give back,
 * who could see the event. So it asks first.
 */
export const NO_UNDO = "A deleted event can't be brought back here, for you or anyone else.";
export function DeleteSharedEvent({
  open,
  name,
  calendar,
  onDelete,
  onCancel,
}: {
  open: boolean;
  name: string;
  calendar: string;
  onDelete: () => void;
  onCancel: () => void;
}) {
  return (
    <AlertDialog open={open} onOpenChange={(next) => !next && onCancel()}>
      <AlertDialogContent>
        <AlertDialogTitle>
          Delete '{name}' from {calendar}?
        </AlertDialogTitle>
        <AlertDialogDescription>This is someone else's calendar. {NO_UNDO}</AlertDialogDescription>
        <AlertDialogCancel>Cancel</AlertDialogCancel>
        <AlertDialogAction onClick={onDelete}>Delete</AlertDialogAction>
      </AlertDialogContent>
    </AlertDialog>
  );
}
