// AUTHORED-BY Claude Opus 5.6
import { answersFolder } from "../form-url";
import { type FormAccess, FormAccessError } from "./access";
import type { FormsLibrary } from "./open-store";
import type { StoredForm } from "./store";

export type DeletedForm = StoredForm & { access?: FormAccess | "unknown" };

/**
 * Delete a form, after making sure that nobody can still be answering it. Without `withAnswers`, a
 * form that has any is kept. Resolves with how many answers kept it, so 0 means it is gone.
 */
export async function deleteForm(
  { store, access }: FormsLibrary,
  form: DeletedForm,
  { withAnswers }: { withAnswers: boolean },
): Promise<number> {
  const { shape } = form.model;
  let answerable = true;
  try {
    answersFolder(shape);
  } catch {
    // A form with no place for answers never had any.
    answerable = false;
  }
  const answers = async () => (answerable && !withAnswers ? store.count(form.model) : 0);
  const before = await answers();
  if (before) return before;
  const closed = typeof form.access === "object" && form.access.status === "closed";
  if (answerable && !closed) {
    await access.close(shape).catch((error) => {
      // A storage that can't open forms has none to close.
      if (!(error instanceof FormAccessError && error.problem === "unsupported")) throw error;
    });
    // One may have arrived just before it closed.
    const after = await answers();
    if (after) return after;
  }
  await store.remove(form);
  return 0;
}

/** Bring back a form that had no answers, at its old address and open to the same people. */
export async function restoreForm(
  { store, access }: FormsLibrary,
  form: DeletedForm,
): Promise<{ stored: StoredForm; access: FormAccess | "unknown" }> {
  const name = decodeURIComponent(form.url.slice(store.formsFolder.length)).replace(/\.ttl$/, "");
  const stored = await store.create(form.model, name);
  const was = form.access;
  if (typeof was !== "object" || was.status !== "open")
    return { stored, access: { status: "closed", unopened: true } };
  const now = await access
    .open(stored.model.shape, was.audience)
    .catch(() => access.read(stored.model.shape).catch(() => "unknown" as const));
  return { stored, access: now };
}
