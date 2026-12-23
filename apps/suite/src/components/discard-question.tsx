// AUTHORED-BY Claude Opus 5.6
"use client";
/** Closing a form with unsaved work asks first; an untouched one closes at once. */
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
import { type ReactNode, useEffect, useState } from "react";

/**
 * Use `close` for Cancel, Escape and a dialog's `onOpenChange(false)`, and render `question`
 * inside that dialog's content. Leaving the page is `warnBeforeLeaving`'s part.
 */
export function useDiscardQuestion(
  unsaved: boolean,
  title: string,
  onClose: () => void,
): { close: () => void; question: ReactNode } {
  const [asking, setAsking] = useState(false);
  // Saved or closed in the meantime: the next form must not open with the question.
  useEffect(() => {
    if (!unsaved) setAsking(false);
  }, [unsaved]);
  return {
    // The form can still get the Escape that is meant for a question that has only just opened.
    close: () => (unsaved ? setAsking((asked) => !asked) : onClose()),
    question: (
      <AlertDialog open={asking} onOpenChange={setAsking}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{title}</AlertDialogTitle>
            <AlertDialogDescription>
              What you have entered here hasn't been saved.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep editing</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={onClose}>
              Discard
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    ),
  };
}
