// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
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
import { isExactChildUrl } from "@jeswr/storage-client/helpers";
import { isStrongEtag } from "@/lib/strong-etag";
import { privateFolder, type RequirePrivate } from "../pod-files";
import { descriptionOf, digestIn, listDigest, MAX_SHARED_BYTES, newFolderName } from "./address";
import {
  assertSelected,
  binding,
  folderDigest,
  ownDigest,
  sharedRoot,
  stoppedUrl,
} from "./binding";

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
    const { status } = await scoped(url, { method: "DELETE" });
    // An accepted job or a multi-status response isn't confirmation of deletion.
    if (![200, 204, 205, 404, 410].includes(status)) throw new Error(`Deleting answered ${status}`);
  };
}

export type SharedFiles = ReturnType<typeof sharedFiles>;
export function sharedFiles(
  storage: StorageClient,
  requirePrivate: RequirePrivate,
  remove: ReturnType<typeof removal>,
  close: (folder: string) => Promise<void>,
  checkMember: (url: string) => Promise<void>,
) {
  const media = new URL("media/", storage.root).href;
  const root = sharedRoot(storage);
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
    for (const url of await childrenOf(folder)) {
      if (!isExactChildUrl(folder, url)) throw new Error("Unexpected item in the shared folder");
      await (url.endsWith("/") ? clear(url) : remove(url));
    }
    await remove(folder);
  };
  /** Undefined when there is none, as in a folder whose sharing has ended. */
  const description = (folder: string) =>
    read(descriptionOf(folder)).catch((error: unknown) => {
      if (has(error, "not-found")) return undefined;
      throw error;
    });
  /** A missing listing entry doesn't prove an old link is gone. Check the link itself. */
  const confirmGone = async (url: string) => {
    try {
      await storage.head(url, { revalidate: true });
    } catch (error) {
      if (has(error, "not-found")) return;
      throw error;
    }
    throw new Error("The shared copy is still there.");
  };
  /** The folders of shared lists, by the digest of the list. */
  async function folders(): Promise<Map<string, string[]>> {
    const found = new Map<string, string[]>();
    const children = await childrenOf(root);
    if (children.length) await requirePrivate(root, false);
    for (const url of children.sort()) {
      const digest = digestIn(url);
      if (!digest || !isExactChildUrl(root, url)) continue;
      const record = binding(storage, digest);
      await checkMember(record.url);
      const choice = await record.read();
      if (choice?.folder !== url) {
        // Legacy copies can still be closed. A look-alike name alone never authorizes
        // updating or recursively deleting a folder someone made outside Media.
        const members = await childrenOf(url);
        if (members.length !== 1 || members[0] !== descriptionOf(url)) continue;
        const copy = await description(url);
        if (!copy || !parseSharedMediaList(descriptionOf(url), copy.dataset)) continue;
      }
      found.set(digest, [...(found.get(digest) ?? []), url]);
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
    folderDigest(storage, folder);
    for (let attempt = 1; ; attempt++) {
      const stored = await description(folder);
      if (!stored) return false;
      await requirePrivate(root, false);
      await checkMember(descriptionOf(folder));
      await assertSelected(storage, folder);
      const url = descriptionOf(folder);
      const list = parseSharedMediaList(url, stored.dataset);
      if (!list) throw new Error("The shared copy isn't a list");
      const text = sharedListText(list);
      if (attempt === 1 && text === sharedListText(known)) return true;
      const wanted = await latest();
      if (!wanted) return false;
      if (text === sharedListText(wanted)) return true;
      if (!isStrongEtag(stored.etag)) throw new Error("This shared list can't be changed safely");
      const body = await serializeSharedMediaList(url, wanted);
      await assertSelected(storage, folder);
      try {
        await storage.write(url, body, {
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
      await ownDigest(storage, url);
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
      const digest = await ownDigest(storage, listUrl);
      await privateFolder(storage, requirePrivate, ["media", "shared"]);
      const choice = binding(storage, digest);
      await checkMember(choice.url);
      const previous = await choice.read();
      for (const folder of (await folders()).get(digest) ?? [])
        if (await describe(folder, list, async () => list)) return folder;
      const folder = `${root}${newFolderName(digest)}/`;
      const url = descriptionOf(folder);
      const body = await serializeSharedMediaList(url, list);
      await storage.create(root, null, { kind: "container", exactUrl: folder });
      let written = false;
      try {
        await requirePrivate(folder, true);
        await checkMember(url);
        await storage.create(folder, body, { contentType: "text/turtle", exactUrl: url });
        written = true;
        await choice.select(folder, previous?.etag);
      } catch (error) {
        // This new, private folder alone belongs to this attempt. It was never offered to anyone.
        if (written) await remove(url).catch(() => {});
        await remove(folder).catch(() => {});
        throw error;
      }
      return folder;
    },
    /**
     * Closes the folder to everyone else and deletes the description, both at once so that a pod
     * that refuses one of them doesn't hold up the other. The folder itself goes after that.
     */
    async end(folder: string): Promise<void> {
      const digest = folderDigest(storage, folder);
      const url = descriptionOf(folder);
      const [sealed, deleted, retired] = await Promise.allSettled([
        close(folder),
        remove(url).then(() => confirmGone(url)),
        binding(storage, digest).retire(folder),
      ]);
      try {
        await clear(folder);
        await confirmGone(folder);
        if (deleted.status === "rejected") await confirmGone(url);
      } catch (error) {
        if (deleted.status === "rejected" && retired.status === "rejected") {
          // An access change alone won't invalidate a dialog that another device still has open.
          const url = stoppedUrl(folder);
          try {
            await requirePrivate(root, false);
            await checkMember(url);
            await storage.create(root, "", { exactUrl: url, contentType: "text/plain" });
          } catch {
            // The device keeps the unfinished ending as well. The caller must still retry.
          }
        }
        const closed = sealed.status === "fulfilled" || deleted.status === "fulfilled";
        throw new UnfinishedEndingError(error, closed);
      }
    },
    /** What an ending left behind. A folder that has something in it stays. */
    async tidy(folder: string): Promise<void> {
      folderDigest(storage, folder);
      await remove(folder).catch(() => {
        // It is empty, so it can wait for the next time.
      });
    },
  };
}
