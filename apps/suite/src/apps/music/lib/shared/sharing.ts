// AUTHORED-BY Claude Opus 5.6
/** Starting and ending the sharing of a playlist or album. */

import { mapConcurrent } from "@/lib/parallel";
import { privateContainerCheck } from "@/lib/private-container";
import { createPrivateContainers, type MusicOwner } from "../data/library";
import { MusicWriteError } from "../model";
import { LIST_FILE, sharedFolder } from "./address";
import { openFolder } from "./folder";
import type { SharedLink, SharingStore } from "./links";

export interface SharingPlace {
  readonly fetch: typeof globalThis.fetch;
  readonly storage: string;
  readonly owner: MusicOwner;
  readonly links: SharingStore;
}
const random = () => crypto.randomUUID().replaceAll("-", "");

/**
 * An empty folder for this list that only the owner can open, ready for the share dialog. Asking
 * again, here or on another device, answers the same folder.
 */
export async function prepareSharing(id: string, place: SharingPlace): Promise<string> {
  const { fetch, storage, owner, links } = place;
  await createPrivateContainers(fetch, storage, owner, ["music/", "music/shared/"]);
  let link = await links.change(id, (now) =>
    now ? undefined : { folder: random(), key: `${random()}${random()}` },
  );
  if (link?.ending) {
    await endSharing(id, place, { known: link });
    link = await links.change(
      id,
      (now) => now ?? { folder: random(), key: `${random()}${random()}` },
    );
  }
  const { folder, ready } = link as SharedLink;
  // Only a folder that is still the owner's alone counts as ready.
  if (!ready) {
    await createPrivateContainers(fetch, storage, owner, [`music/shared/${folder}/`]);
    await links.change(id, (now) =>
      now?.folder === folder && !now.ending ? { ...now, ready: true } : undefined,
    );
  }
  return sharedFolder(storage, folder);
}

/** People have been given access: from now on the folder is kept the same as the list. */
export const startSharing = (id: string, links: SharingStore) =>
  links.change(id, (link) =>
    link && !link.ending && !link.active ? { ...link, active: true } : undefined,
  );
export const pauseSharing = (id: string, links: SharingStore) =>
  links.change(id, (link) => (link && !link.paused ? { ...link, paused: true } : undefined));
/** The person wants the copying to go on. */
export const resumeSharing = (id: string, links: SharingStore) =>
  links.change(id, (link) => (link?.paused ? { ...link, paused: false } : undefined));

/** Something of an ending is still to be done. `closed`: nobody else can open the folder already. */
export class UnfinishedEndingError extends Error {
  override name = "UnfinishedEndingError";
  constructor(
    cause: unknown,
    readonly closed: boolean,
  ) {
    super("The sharing has not ended completely", { cause });
  }
}
export interface EndingOptions {
  /** The entry as it was last read, so that closing the folder waits for nothing. */
  readonly known?: SharedLink | undefined;
  /**
   * The list has gone from the library, and nobody asked for this ending. An album that has just
   * become another one still has the folder, and then only the entry goes.
   */
  readonly gone?: boolean;
}

/**
 * Closes the folder to everyone else and deletes what is in it. Writing down that it ends, taking
 * the access away and deleting the description begin together, so that a pod that refuses one of
 * them doesn't hold up the others. The entry goes last, so that an ending that was interrupted is
 * finished later. The answer says whether the entry went too; the folder is gone either way.
 */
export async function endSharing(
  id: string,
  place: SharingPlace,
  { known, gone = false }: EndingOptions = {},
): Promise<{ recorded: boolean }> {
  const { fetch, storage, owner, links } = place;
  /** Every entry with this folder ends with it; the answer is the folder that is to go. */
  const record = async (): Promise<string | undefined> => {
    let folder: string | undefined;
    await links.changeAll((lists) => {
      folder = lists[id]?.folder ?? known?.folder;
      const same = Object.entries(lists).filter(([, link]) => link.folder === folder);
      const { [id]: own, ...others } = lists;
      if (gone && (!own || same.some(([other, link]) => other !== id && !link.ending))) {
        folder = undefined;
        return own && others;
      }
      return same.every(([, { ending }]) => ending)
        ? undefined
        : {
            ...lists,
            ...Object.fromEntries(same.map(([k, link]) => [k, { ...link, ending: true }])),
          };
    });
    return folder;
  };
  const close = async (name: string): Promise<boolean> => {
    const url = sharedFolder(storage, name);
    const check = privateContainerCheck({ ...owner, fetch, storageUrl: storage }, "Music");
    const [closed] = await Promise.allSettled([
      check(url, true),
      openFolder(fetch, url).remove(`${url}${LIST_FILE}`),
    ]);
    return closed.status === "fulfilled";
  };
  // Without the list in the library there may be another entry to keep the folder for.
  const early = known && !gone ? close(known.folder) : undefined;
  const recorded = await record().then(
    (folder) => ({ folder }),
    (error: unknown) => ({ error, folder: known?.folder }),
  );
  const { folder: name } = recorded;
  if (!name) {
    if ("error" in recorded) throw new UnfinishedEndingError(recorded.error, false);
    return { recorded: true };
  }
  if (gone && "error" in recorded) throw new UnfinishedEndingError(recorded.error, false);
  const closed = await (early && known?.folder === name ? early : close(name));
  try {
    await empty(openFolder(fetch, sharedFolder(storage, name)));
  } catch (error) {
    throw new UnfinishedEndingError(error, closed);
  }
  // A pod that was full, or refused this for another reason, may take it by now.
  return links
    .changeAll((lists) => {
      const left = Object.entries(lists).filter(([, { folder }]) => folder !== name);
      return left.length === Object.keys(lists).length ? undefined : Object.fromEntries(left);
    })
    .then(
      () => ({ recorded: true }),
      () => ({ recorded: false }),
    );
}

/** Deletes a folder with everything in it. What can be deleted goes, whatever else fails. */
async function empty(folder: ReturnType<typeof openFolder>): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    const failures: unknown[] = [];
    await mapConcurrent(
      await folder.members(),
      (member) => folder.remove(member).catch((error: unknown) => void failures.push(error)),
      4,
    );
    if (failures.length) throw failures[0];
    try {
      return await folder.remove(folder.url);
    } catch (error) {
      // Another device may have put a last copy there, which it does not know is unwanted.
      if (!(error instanceof MusicWriteError && error.status === 409) || attempt === 3) throw error;
    }
  }
}

/** An album that became another one, by a new name or artist, is still shared. */
export async function moveSharing(from: string, to: string, links: SharingStore): Promise<void> {
  if (from === to) return;
  await links.changeAll(({ [from]: link, ...others }) =>
    link && !others[to] ? { ...others, [to]: link } : undefined,
  );
}
