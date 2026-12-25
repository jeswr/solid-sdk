// AUTHORED-BY Claude Opus 5.6
import { isSetUpFile } from "./discovery";
import { isHidden, readResource, subjectOf } from "./rdf";

/** The folders an account comes with that apps and other people fill, not its owner. */
const SET_UP_FOLDERS = ["settings/", "inbox/"];

/**
 * Whether the pod holds only what a new account comes with. The cards can't say: they leave out
 * files in folders of the person's own, and in folders inside an app's. This reads the top folder
 * and the folders in it, never what is in a file, and stops at the first thing found. A folder that
 * can't be read may hold anything, so the answer is then no.
 */
export async function isUntouched(
  fetch: typeof globalThis.fetch,
  storage: string,
  webId: string,
  signal: AbortSignal = AbortSignal.timeout(15_000),
): Promise<boolean> {
  /** What a folder holds beyond the files of a new account. */
  const list = async (url: string) =>
    subjectOf((await readResource(fetch, url, signal)).dataset, url).contains.filter(
      (child) => child !== url && !isHidden(child, storage) && !isSetUpFile(child, storage, webId),
    );
  try {
    const top = await list(storage);
    if (top.some((url) => !url.endsWith("/"))) return false;
    const folders = top.filter((url) => !SET_UP_FOLDERS.includes(url.slice(storage.length)));
    return (await Promise.all(folders.map(list))).every((held) => !held.length);
  } catch {
    return false;
  }
}
