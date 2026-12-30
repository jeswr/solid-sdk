// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import { StorageError } from "@jeswr/storage-client";
import { answersFolder } from "../form-url";
import { hasClosed } from "../questions";
import { type FormAccess, FormAccessError } from "./access";
import type { FormsLibrary } from "./open-store";
import { FormChangedError, type StoredForm } from "./store";

/** A deleted form is kept this long, with its answers. */
export const TRASH_DAYS = 30;
const DAY_MS = 86_400_000;

type Access = FormAccess | "unknown";
export interface Moved {
  stored: StoredForm;
  access: Access;
}

/** When a form in the trash is deleted for good. */
export const erasedAfter = (deleted: string) => new Date(Date.parse(deleted) + TRASH_DAYS * DAY_MS);
/**
 * Whether a form's time in the trash seems to be over: nothing touched it for as long either, in
 * case the clock was wrong on the device where it was deleted.
 */
export function hasExpired(
  { model: { deleted }, modified }: Pick<StoredForm, "model" | "modified">,
  now = new Date(),
): boolean {
  if (!deleted || !modified) return false;
  return now >= erasedAfter(deleted) && now >= erasedAfter(modified.toISOString());
}

/** Nobody may answer a form that is going away, whatever was last known about it. */
async function close({ access }: FormsLibrary, { model }: StoredForm) {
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

const accessTo = ({ access }: FormsLibrary, { model }: StoredForm): Promise<Access> =>
  access.read(model.shape).catch(() => "unknown" as const);

/** Open a form again to the people who could answer it before. */
async function reopen(library: FormsLibrary, form: StoredForm, was?: Access) {
  if (typeof was !== "object" || was.status !== "open" || hasClosed(form.model)) return;
  const access = await accessTo(library, form);
  if (access === "unknown" || access.status !== "closed") return;
  const current = await library.store.read(form.url).catch(() => undefined);
  if (current?.etag === form.etag)
    await library.access.open(form.model.shape, was.audience).catch(() => {});
}

/** Put it in Trash without replacing a newer edit or restarting the clock on an earlier deletion. */
async function mark({ store }: FormsLibrary, form: StoredForm, deleted: string) {
  const save = (read: StoredForm) => store.save(read, { ...read.model, deleted });
  try {
    return await save(form);
  } catch (error) {
    // Changed somewhere else since the list was read. The words there are the ones to keep.
    if (!(error instanceof FormChangedError)) throw error;
    return error.latest.model.deleted ? error.latest : save(error.latest);
  }
}

/**
 * Close a form and put it in the trash. Its answers stay where they are. `was` is who could answer
 * it until now, to bring it back as it was.
 */
export async function trashForm(
  library: FormsLibrary,
  form: StoredForm,
  now?: Date,
): Promise<Moved & { was: Access }> {
  const was = await accessTo(library, form);
  await close(library, form);
  const gone = (stored: StoredForm) => ({ stored, access: { status: "closed" as const }, was });
  try {
    // Closing access can change the answers folder's modification time.
    // Start retention once that work is complete, including on slow storage.
    return gone(await mark(library, form, (now ?? new Date()).toISOString()));
  } catch (error) {
    // The change may have arrived though its reply was lost. Only a form that is certainly not in
    // the trash takes answers again.
    const found = await library.store.read(form.url).catch(() => undefined);
    if (found?.model.deleted) return gone(found);
    if (found && found.etag === form.etag) await reopen(library, found, was);
    throw error;
  }
}

/** Take a form out of the trash. It is open again only to the people in `was`. */
export async function restoreForm(
  library: FormsLibrary,
  form: StoredForm,
  was?: Access,
): Promise<Moved> {
  const current = form.model.deleted ? form : await library.store.read(form.url);
  const result = async (stored: StoredForm) => ({
    stored,
    access: await accessTo(library, stored),
  });
  const { deleted, ...model } = current.model;
  if (!deleted) return result(current);
  let stored: StoredForm;
  try {
    stored = await library.store.save(current, model);
  } catch (error) {
    // Another tab may have restored the form, or only the reply was lost.
    // Keep its access exactly as found, even for an identical copy of the form.
    const latest = await library.store.read(form.url).catch(() => undefined);
    if (latest && !latest.model.deleted) return result(latest);
    throw error;
  }
  if (form.model.deleted) await reopen(library, stored, was);
  return result(stored);
}

/**
 * Delete a form and every answer to it for good. One that was taken out of the trash somewhere else
 * in the meantime is kept, and resolves as it is now.
 */
export async function eraseForm(
  library: FormsLibrary,
  form: StoredForm,
  onKept?: (urls: string[]) => void,
  reason?: "expiry",
): Promise<StoredForm | undefined> {
  const now = await library.store.read(form.url).catch((error) => {
    // Its document goes last, so when that is gone there is nothing left.
    if (error instanceof StorageError && error.code === "not-found") return undefined;
    throw error;
  });
  if (!now?.model.deleted || now.model.deleted !== form.model.deleted) return now;
  await close(library, now);
  if (onKept || reason) await library.store.remove(now, onKept, reason);
  else await library.store.remove(now);
  return undefined;
}

/**
 * Delete a form whose time in the trash is over. Nobody is asked, so this device's clock is not
 * enough: the storage has to say that it is that late. `going` is called before anything is
 * deleted. A form that stays resolves as it is now.
 */
export async function eraseExpired(
  library: FormsLibrary,
  listed: StoredForm,
  going: () => void,
  onKept?: (urls: string[]) => void,
): Promise<StoredForm | undefined> {
  const form = await library.store.read(listed.url);
  const { deleted } = form.model;
  if (!deleted || deleted !== listed.model.deleted) return form;
  const now = await library.store.storageTime(form);
  if (!now || !hasExpired(listed, now)) return form;
  going();
  return eraseForm(library, form, onKept, "expiry");
}
