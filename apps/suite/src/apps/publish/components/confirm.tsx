// AUTHORED-BY Claude Opus 5.6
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
import { useRef } from "react";

export interface Question {
  title: string;
  body: string;
  action: string;
  run: () => void;
}
/** Ask before something that can't be taken back. */
export function Confirm({
  question,
  close,
}: {
  question: Question | undefined;
  close: () => void;
}) {
  // The words stay while the dialog fades out.
  const last = useRef(question);
  if (question) last.current = question;
  const shown = last.current;
  return (
    <AlertDialog open={Boolean(question)} onOpenChange={(open) => !open && close()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{shown?.title}</AlertDialogTitle>
          <AlertDialogDescription>{shown?.body}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={shown?.run}>
            {shown?.action}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
/** What each one-way action does, in the same words wherever it is offered. */
export const questions = {
  unpublish: (title: string, run: () => void): Question => ({
    title: `Unpublish “${title}”?`,
    body: "It is taken off your public site, with its pictures, and its link stops working. Your writing stays here as a private draft. Copies people have already made can't be taken back.",
    action: "Unpublish",
    run,
  }),
  deletePage: (title: string, published: boolean, run: () => void): Question => ({
    title: `Delete “${title}”?`,
    body: published
      ? "It is taken off your public site and deleted for good. To keep the writing, unpublish it instead."
      : "This draft is deleted for good.",
    action: "Delete",
    run,
  }),
};
