// AUTHORED-BY Claude Opus 5.6
"use client";
import { toast } from "@jeswr/suite-ui";
import { useState } from "react";
import { deleteForm, restoreForm } from "../lib/data/remove";
import { type FormEntry, useForms } from "./forms-context";

/**
 * A form nobody has answered is deleted at once and can be brought back. Answers can't be, because
 * only the storage knows when each arrived, so a form that has any is `asking` first.
 */
export function useDeleteForm(done: () => void) {
  const { library, drop, restore } = useForms();
  const [asking, setAsking] = useState<FormEntry>();
  const undo = async (form: FormEntry) => {
    if (!library) return;
    try {
      const { stored, access } = await restoreForm(library, form);
      restore({ ...stored, access, answers: 0 });
      const open = typeof access === "object" && access.status === "open";
      const wasOpen = typeof form.access === "object" && form.access.status === "open";
      if (wasOpen && !open)
        toast.error("The form is back, but it isn't open. Use Share to open it again.");
      else toast.success(`“${form.model.label ?? "Untitled form"}” is back`);
    } catch {
      toast.error("Couldn't bring the form back. Check your connection and try again.");
    }
  };
  const erase = async (form: FormEntry, withAnswers: boolean) => {
    if (!library) return;
    drop(form.url);
    try {
      const answers = await deleteForm(library, form, { withAnswers });
      if (!answers) {
        done();
        toast(
          `Deleted “${form.model.label ?? "Untitled form"}”`,
          withAnswers ? {} : { action: { label: "Undo", onClick: () => void undo(form) } },
        );
        return;
      }
      const access = await library.access.read(form.model.shape).catch(() => "unknown" as const);
      const found = { ...form, access, answers };
      restore(found);
      setAsking(found);
    } catch {
      restore({ ...form, access: "unknown" });
      toast.error("Couldn't delete all of the form. Try again.");
    }
  };
  return {
    asking,
    cancel: () => setAsking(undefined),
    remove: (form: FormEntry) => (form.answers === 0 ? void erase(form, false) : setAsking(form)),
    confirm: () => {
      if (asking) void erase(asking, true);
    },
  };
}
