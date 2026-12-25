// AUTHORED-BY Claude Opus 5.6
/** The owner's shared lists in the pod: making, keeping up to date and ending them. */
import { createPodScopedFetch } from "@jeswr/guarded-fetch";
import {
  type MediaListData,
  parseMediaList,
  parseSharedMediaList,
  type SharedMediaList,
  serializeSharedMediaList,
  sharedListText,
} from "@jeswr/solid-media-log";
import { type StorageClient, StorageError } from "@jeswr/storage-client";
import { privateFolder, type RequirePrivate } from "../pod-files";
import { descriptionOf, digestIn, listDigest, MAX_SHARED_BYTES, newFolderName } from "./address";

const ATTEMPTS = 4;
const has = (error: unknown, ...codes: string[]) =>
  error instanceof StorageError && codes.includes(error.code);
/** Something of an ending is left to do. `closed`: nobody else can read the list any more. */
export class UnfinishedEndingError extends Error {
  override name = "UnfinishedEndingError";
  constructor(
    cause: unknown,
    readonly closed: boolean,
  ) {
    super("The sharing has not ended completely", { cause });
  }
}

/**
 * Deletes something in the shared folders, whatever it says by now: what is ended goes, also when
 * somebody changed it a moment ago. Resolves once it is gone.
 */
export function removal(fetch: typeof globalThis.fetch, storageUrl: string) {
  const scoped = createPodScopedFetch(new URL("media/shared/", storageUrl).href, {
    fetch,
    maxRedirects: 0,
  });
  return async (url: string): Promise<void> => {
    const { ok, status } = await scoped(url, { method: "DELETE" });
    if (!ok && status !== 404 && status !== 410) throw new Error(`Deleting answered ${status}`);
  };
}

export type SharedFiles = ReturnType<typeof sharedFiles>;
export function sharedFiles(
  storage: StorageClient,
  requirePrivate: RequirePrivate,
  remove: ReturnType<typeof removal>,
) {
  const media = new URL("media/", storage.root).href;
  const read = (url: string) =>
    storage.readRdf(url, { maxBytes: MAX_SHARED_BYTES, revalidate: true });
  const childrenOf = async (container: string) => {
    const found: string[] = [];
    try {
      for await (const { url } of storage.listAll(container, { revalidate: true })) found.push(url);
    } catch (error) {
      if (!has(error, "not-found")) throw error;
    }
    return found;
  };
  /** Deletes a folder with all that is in it, which somebody with more access may have added to. */
  const clear = async (folder: string): Promise<void> => {
    for (const url of await childrenOf(folder))
      await (url.endsWith("/") ? clear(url) : remove(url));
    await remove(folder);
  };
  /** Undefined when there is none, as in a folder whose sharing has ended. */
  const description = (folder: string) =>
    read(descriptionOf(folder)).catch((error: unknown) => {
      if (has(error, "not-found")) return undefined;
      throw error;
    });
  /** The folders of shared lists, by the digest of the list. */
  async function folders(): Promise<Map<string, string[]>> {
    const found = new Map<string, string[]>();
    for (const url of (await childrenOf(`${media}shared/`)).sort()) {
      const digest = digestIn(url);
      if (digest) found.set(digest, [...(found.get(digest) ?? []), url]);
    }
    return found;
  }
  /**
   * Makes a folder say what the list is now. `latest` answers that anew before anything is
   * written, as this device may have read the list before another one changed it. Answers false
   * when the folder has no description, or the list has gone: then nothing is written.
   */
  async function describe(
    folder: string,
    known: SharedMediaList,
    latest: () => Promise<SharedMediaList | undefined>,
  ): Promise<boolean> {
    for (let attempt = 1; ; attempt++) {
      const stored = await description(folder);
      if (!stored) return false;
      const url = descriptionOf(folder);
      const list = parseSharedMediaList(url, stored.dataset);
      const text = list && sharedListText(list);
      if (attempt === 1 && text === sharedListText(known)) return true;
      const wanted = await latest();
      if (!wanted) return false;
      if (text === sharedListText(wanted)) return true;
      if (!stored.etag) throw new Error("This shared list can't be changed safely");
      try {
        await storage.write(url, await serializeSharedMediaList(url, wanted), {
          contentType: "text/turtle",
          ifMatch: stored.etag,
        });
        return true;
      } catch (error) {
        // Another device was first, or the sharing has just ended: look again.
        if (!has(error, "precondition-failed", "not-found") || attempt === ATTEMPTS) throw error;
      }
    }
  }
  return {
    /** Folders are found again by name, which only Solid storage promises. */
    canShare: storage.protocol === "solid",
    folders,
    describe,
    /** One of the owner's own lists as it is now, or undefined when it has been deleted. */
    async ownList(url: string): Promise<MediaListData | undefined> {
      try {
        return parseMediaList(url, (await read(url)).dataset);
      } catch (error) {
        if (has(error, "not-found")) return undefined;
        throw error;
      }
    },
    /** Whether the owner has a list with this digest at this moment. */
    async isOwned(digest: string): Promise<boolean> {
      const digests = await Promise.all((await childrenOf(`${media}lists/`)).map(listDigest));
      return digests.includes(digest);
    },
    /**
     * A folder that already describes the list and that only the owner can open, ready for the
     * share dialog, or the one that the list is shared in already.
     */
    async prepare(listUrl: string, list: SharedMediaList): Promise<string> {
      const digest = await listDigest(listUrl);
      for (const folder of (await folders()).get(digest) ?? [])
        if (await describe(folder, list, async () => list)) return folder;
      const folder = await privateFolder(storage, requirePrivate, [
        "media",
        "shared",
        newFolderName(digest),
      ]);
      const url = descriptionOf(folder);
      await storage.create(folder, await serializeSharedMediaList(url, list), {
        contentType: "text/turtle",
        exactUrl: url,
      });
      return folder;
    },
    /**
     * Closes the folder to everyone else and deletes the description, both at once so that a pod
     * that refuses one of them doesn't hold up the other. The folder itself goes after that.
     */
    async end(folder: string): Promise<void> {
      const [sealed, deleted] = await Promise.allSettled([
        requirePrivate(folder, true),
        remove(descriptionOf(folder)),
      ]);
      try {
        await clear(folder);
      } catch (error) {
        const closed = sealed.status === "fulfilled" || deleted.status === "fulfilled";
        throw new UnfinishedEndingError(error, closed);
      }
    },
    /** What an ending left behind. A folder that has something in it stays. */
    async tidy(folder: string): Promise<void> {
      await remove(folder).catch(() => {
        // It is empty, so it can wait for the next time.
      });
    },
  };
}
