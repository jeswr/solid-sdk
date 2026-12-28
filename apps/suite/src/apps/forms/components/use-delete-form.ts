// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
import { StorageError } from "@jeswr/storage-client";
import { toast } from "@jeswr/suite-ui";
import type { FormAccess } from "../lib/data/access";
import { restoreForm, TRASH_DAYS, trashForm } from "../lib/data/remove";
import type { StoredForm } from "../lib/data/store";
import { signalAnswers } from "../lib/seen";
import { type FormEntry, useForms } from "./forms-context";

const nameOf = ({ model }: StoredForm) => `“${model.label ?? "Untitled form"}”`;

/** Deleting puts a form in the trash with its answers, and can be undone at once or from there. */
export function useDeleteForm(done: () => void) {
  const { library, drop, restore } = useForms();
  /** `was`: who could answer it before. Undo opens it again to them. */
  const bring = async (form: FormEntry, was?: FormAccess | "unknown") => {
    if (!library) return;
    drop(form.url);
    try {
      const { stored, access } = await restoreForm(library, form, was);
      restore({ ...form, ...stored, access });
      signalAnswers();
      const name = nameOf(form);
      if (typeof access === "object" && access.status === "open")
        toast.success(`${name} is back`, { description: "People can answer it again." });
      else if (
        access === "unknown" ||
        was === "unknown" ||
        (typeof was === "object" && was.status === "custom")
      )
        toast(`${name} is back. Check in Share who can answer it.`);
      else if (typeof was === "object" && was.status === "open")
        toast.error(`${name} is back, but it isn't open. Use Share to open it again.`);
      else toast.success(`${name} is back`, { description: "Use Share to open it for answers." });
    } catch (error) {
      if (error instanceof StorageError && error.code === "not-found") {
        toast.error(`${nameOf(form)} has been deleted for good.`);
        return;
      }
      restore(form);
      toast.error("Couldn't bring the form back. Check your connection and try again.");
    }
  };
  return {
    /** Out of the trash, closed: who could answer it is chosen again in Share. */
    restore: (form: FormEntry) => bring(form),
    async remove(form: FormEntry) {
      if (!library) return;
      drop(form.url);
      try {
        const { was, ...moved } = await trashForm(library, form);
        // The save used this device’s clock. Wait for the listing to date the deletion.
        const gone = { ...form, ...moved.stored, modified: null, access: moved.access };
        restore(gone);
        signalAnswers();
        done();
        toast(`Deleted ${nameOf(form)}`, {
          description: `It stays in Trash with its answers for at least ${TRASH_DAYS} days.`,
          action: { label: "Undo", onClick: () => void bring(gone, was) },
        });
      } catch {
        const access = await library.access.read(form.model.shape).catch(() => "unknown" as const);
        restore({ ...form, access });
        toast.error("Couldn't delete the form. Check your connection and try again.");
      }
    },
  };
}
