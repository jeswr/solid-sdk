// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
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
  Button,
  EmptyState,
  ErrorState,
  LoadingSkeleton,
  toast,
} from "@jeswr/suite-ui";
import { useEffect, useRef, useState } from "react";
import { formatDay } from "@/lib/dates";
import { AppHeading } from "@/shell/app-frame";
import { erasedAfter, eraseForm, TRASH_DAYS } from "../lib/data/remove";
import { type FormEntry, reportKept, useForms } from "./forms-context";
import { useDeleteForm } from "./use-delete-form";

const nameOf = (form: FormEntry) => form.model.label ?? "Untitled form";
const answersOf = ({ answers }: FormEntry) =>
  answers === undefined
    ? "all its answers"
    : `its ${answers} ${answers === 1 ? "answer" : "answers"}`;

function deletionStatus({ model, modified, erasing }: FormEntry) {
  if (erasing) return "Deletion started. Finish deleting this form.";
  const deleted = new Date(model.deleted as string);
  // Only show a lower bound when the storage also supplied a start date.
  const earliest = modified && erasedAfter((modified > deleted ? modified : deleted).toISOString());
  return earliest && earliest > new Date()
    ? `Deleted for good on or after ${formatDay(earliest)}`
    : `Deleted ${formatDay(deleted)}`;
}

/** Deleted forms, which come back with their answers until their time is up. */
export function TrashView() {
  const { status, trash, library, reload, drop, restore } = useForms();
  const heading = useRef<HTMLHeadingElement>(null);
  const deleting = useDeleteForm(() => {});
  const [asking, setAsking] = useState<FormEntry>();
  useEffect(() => {
    document.title = "Trash · Forms · Solid Suite";
  }, []);
  if (status === "loading") return <LoadingSkeleton preset="grid" label="Loading Trash…" />;
  if (status === "error") return <ErrorState error="unreachable" actions={{ retry: reload }} />;
  const erase = async (form: FormEntry) => {
    if (!library) return;
    drop(form.url);
    try {
      let retained: string[] | undefined;
      const kept = await eraseForm(library, form, (urls) => {
        retained = urls;
      });
      if (kept) {
        const access = await library.access.read(kept.model.shape).catch(() => "unknown" as const);
        restore({ ...form, ...kept, access });
        toast(
          kept.model.deleted
            ? "This form changed in another tab. Check Trash before deleting it."
            : `“${nameOf(form)}” was restored somewhere else, so it was kept.`,
        );
      } else if (retained) reportKept(retained);
      else toast(`Deleted “${nameOf(form)}” for good`);
    } catch {
      // A reply can be lost after the storage reserved the form for deletion.
      const current = await library.store.read(form.url).catch(() => form);
      restore({ ...form, ...current });
      toast.error("Couldn't delete all of the form. Try again.");
    }
  };
  return (
    <section className="fm-stack">
      <AppHeading ref={heading} tabIndex={-1}>
        Trash
      </AppHeading>
      <p className="fm-muted">
        Deleted forms stay here with their answers for at least {TRASH_DAYS} days. Nobody can answer
        them.
      </p>
      {!trash.length ? (
        <EmptyState
          title="Trash is empty"
          body="A form you delete can be brought back from here."
        />
      ) : (
        <ul className="fm-grid">
          {trash.map((form) => {
            const { url, answers } = form;
            return (
              <li key={url} className="fm-card fm-form-card">
                <h2 dir="auto" className="fm-trash-name">
                  {nameOf(form)}
                </h2>
                <p className="fm-muted">
                  {answers === undefined
                    ? ""
                    : `${answers} ${answers === 1 ? "answer" : "answers"} · `}
                  {deletionStatus(form)}
                </p>
                <div className="fm-actions">
                  {!form.erasing && (
                    <Button
                      variant="outline"
                      aria-label={`Restore ${nameOf(form)}`}
                      size="sm"
                      onClick={() => {
                        heading.current?.focus();
                        void deleting.restore(form);
                      }}
                    >
                      Restore
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={
                      form.erasing
                        ? `Finish deleting ${nameOf(form)}`
                        : `Delete forever: ${nameOf(form)}`
                    }
                    onClick={() => setAsking(form)}
                  >
                    {form.erasing ? "Finish deleting" : "Delete forever"}
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <AlertDialog open={!!asking} onOpenChange={(open) => !open && setAsking(undefined)}>
        <AlertDialogContent
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            heading.current?.focus();
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>Delete “{asking && nameOf(asking)}” forever?</AlertDialogTitle>
            <AlertDialogDescription>
              The form and {asking && answersOf(asking)} are deleted. This can't be undone. Files
              added or changed since you moved the form to Trash stay in storage.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (asking) void erase(asking);
              }}
            >
              Delete forever
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
