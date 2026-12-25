// AUTHORED-BY Claude Opus 5.6
"use client";
import { toast } from "@jeswr/suite-ui";
import { type KnownForm, restoreForm, trashForm } from "../lib/data/remove";
import type { StoredForm } from "../lib/data/store";
import { type FormEntry, useForms } from "./forms-context";

const nameOf = ({ model }: StoredForm) => `“${model.label ?? "Untitled form"}”`;

/** Deleting puts a form in the trash with its answers, and can be undone at once or from there. */
export function useDeleteForm(done: () => void) {
  const { library, drop, restore } = useForms();
  const bring = async (form: FormEntry, was?: KnownForm["access"]) => {
    if (!library) return;
    drop(form.url);
    try {
      const { stored, access } = await restoreForm(library, form, was);
      restore({ ...form, ...stored, access });
      const open = typeof access === "object" && access.status === "open";
      if (was === "unknown" || (typeof was === "object" && was.status === "custom"))
        toast("The form is back. Check in Share who can answer it.");
      else if (typeof was === "object" && was.status === "open" && !open)
        toast.error("The form is back, but it isn't open. Use Share to open it again.");
      else toast.success(`${nameOf(form)} is back`);
    } catch {
      restore(form);
      toast.error("Couldn't bring the form back. Check your connection and try again.");
    }
  };
  return {
    /** Out of the trash, closed: who could answer it is chosen again in Share. */
    restore: (form: FormEntry) => bring(form),
    async remove(listed: FormEntry) {
      if (!library) return;
      drop(listed.url);
      // Deleting closes the form, so who could answer it has to be known first to bring it back.
      const was =
        typeof listed.access === "object"
          ? listed.access
          : await library.access.read(listed.model.shape).catch(() => "unknown" as const);
      const form = { ...listed, access: was };
      try {
        const { stored, access } = await trashForm(library, form);
        const gone = { ...form, ...stored, access };
        restore(gone);
        done();
        toast(`Deleted ${nameOf(form)}`, {
          description: "It is in Trash for 30 days, with its answers.",
          action: { label: "Undo", onClick: () => void bring(gone, was) },
        });
      } catch {
        restore({
          ...form,
          access: await library.access.read(form.model.shape).catch(() => "unknown" as const),
        });
        toast.error("Couldn't delete the form. Check your connection and try again.");
      }
    },
  };
}
