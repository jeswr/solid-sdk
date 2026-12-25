// AUTHORED-BY Claude Opus 5.6
import { answersFolder } from "../form-url";
import { type FormAccess, FormAccessError } from "./access";
import type { FormsLibrary } from "./open-store";
import { FormChangedError, type StoredForm } from "./store";

/** A deleted form is kept this long, with its answers. */
export const TRASH_DAYS = 30;
const DAY_MS = 86_400_000;

export type KnownForm = StoredForm & { access?: FormAccess | "unknown" };
export interface Moved {
  stored: StoredForm;
  access: FormAccess | "unknown";
}

/** When a form in the trash is deleted for good. */
export const erasedAfter = (deleted: string) => new Date(Date.parse(deleted) + TRASH_DAYS * DAY_MS);
export const hasExpired = ({ deleted }: { deleted?: string }, now = new Date()) =>
  deleted !== undefined && now >= erasedAfter(deleted);

/** Nobody may answer a form that is going away. */
async function close({ access }: FormsLibrary, { model, access: known }: KnownForm) {
  if (typeof known === "object" && known.status === "closed") return;
  try {
    answersFolder(model.shape);
  } catch {
    // A form with no place for answers was never open.
    return;
  }
  await access.close(model.shape).catch((error) => {
    // A storage that can't open forms has none to close.
    if (!(error instanceof FormAccessError && error.problem === "unsupported")) throw error;
  });
}

const reopen = async ({ access }: FormsLibrary, shape: string, was: KnownForm["access"]) =>
  typeof was === "object" && was.status === "open"
    ? access
        .open(shape, was.audience)
        .catch(() => access.read(shape).catch(() => "unknown" as const))
    : undefined;

/** Say in the form's own document that it is in the trash, or no longer is. */
async function mark({ store }: FormsLibrary, form: StoredForm, deleted?: string) {
  const save = (read: StoredForm) => {
    const { deleted: _deleted, ...model } = read.model;
    return store.save(read, deleted ? { ...model, deleted } : model);
  };
  try {
    return await save(form);
  } catch (error) {
    // Changed somewhere else since the list was read. The words there are the ones to keep.
    if (!(error instanceof FormChangedError)) throw error;
    return save(error.latest);
  }
}

/** Close a form and put it in the trash. Its answers stay where they are. */
export async function trashForm(
  library: FormsLibrary,
  form: KnownForm,
  now = new Date(),
): Promise<Moved> {
  await close(library, form);
  try {
    const stored = await mark(library, form, now.toISOString());
    return { stored, access: { status: "closed" } };
  } catch (error) {
    // It is still in the list, so it still takes answers.
    await reopen(library, form.model.shape, form.access);
    throw error;
  }
}

/** Take a form out of the trash. It is open again only to the people in `was`. */
export async function restoreForm(
  library: FormsLibrary,
  form: StoredForm,
  was?: KnownForm["access"],
): Promise<Moved> {
  const stored = await mark(library, form);
  const closed =
    typeof was === "object" && was.status === "closed" ? was : { status: "closed" as const };
  return { stored, access: (await reopen(library, form.model.shape, was)) ?? closed };
}

/** Delete a form and every answer to it for good. */
export async function eraseForm(library: FormsLibrary, form: KnownForm): Promise<void> {
  await close(library, form);
  await library.store.remove(form);
}
