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
    await endSharing(id, place);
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
    link && !link.ending && (!link.active || link.paused)
      ? { ...link, active: true, paused: false }
      : undefined,
  );
export const pauseSharing = (id: string, links: SharingStore) =>
  links.change(id, (link) => (link && !link.paused ? { ...link, paused: true } : undefined));

/**
 * Deletes everything that was shared of this list. The folder is closed first, so that it ends for
 * everyone at once; its entry goes last, so that an ending that was interrupted is finished later.
 */
export async function endSharing(id: string, place: SharingPlace): Promise<void> {
  const { fetch, storage, owner, links } = place;
  const link = await links.change(id, (now) =>
    now && !now.ending ? { ...now, ending: true } : undefined,
  );
  if (!link) return;
  const { lists } = await links.load();
  // An album that has just become another one still has this folder.
  if (Object.entries(lists).some(([other, { folder }]) => other !== id && folder === link.folder)) {
    await links.change(id, () => null);
    return;
  }
  const url = sharedFolder(storage, link.folder);
  const folder = openFolder(fetch, url);
  await privateContainerCheck({ ...owner, fetch, storageUrl: storage }, "Music")(url, true).catch(
    () => {
      // Deleting it ends the access too, whether or not it could be closed first.
    },
  );
  await folder.remove(`${url}${LIST_FILE}`);
  for (let attempt = 1; ; attempt++) {
    await mapConcurrent(await folder.members(), (member) => folder.remove(member), 4);
    try {
      await folder.remove(url);
      break;
    } catch (error) {
      // Another device may have put a last copy there, which it does not know is unwanted.
      if (!(error instanceof MusicWriteError && error.status === 409) || attempt === 3) throw error;
    }
  }
  await links.change(id, (now) => (now?.folder === link.folder ? null : undefined));
}

/** An album that became another one, by a new name or artist, is still shared. */
export async function moveSharing(from: string, to: string, links: SharingStore): Promise<void> {
  const link = (await links.load()).lists[from];
  if (!link || from === to) return;
  const taken = await links.change(to, (now) => (now ? undefined : link));
  if (taken?.folder === link.folder)
    await links.change(from, (now) => (now?.folder === link.folder ? null : undefined));
}
