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
import { mapConcurrent } from "@/lib/parallel";
import { isStrongEtag } from "@/lib/strong-etag";
import { privateFolder, type RequirePrivate } from "../pod-files";
import { descriptionOf, digestIn, listDigest, MAX_SHARED_BYTES, newFolderName } from "./address";
import {
  assertSelected,
  binding,
  folderDigest,
  InactiveFolder,
  ownDigest,
  sharedRoot,
  stoppedUrl,
} from "./binding";
import { matchesDescription } from "./contents";

const ATTEMPTS = 4;
// The normal folder holds a single file. Bound extra work even if the
// listing keeps inventing more children or successively deeper folders.
const MAX_CLEANUP_ITEMS = 1024;
const MAX_CLEANUP_DEPTH = 32;
const MAX_LISTING_ITEMS = 50_000;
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
  const childrenOf = async (container: string, limit = MAX_LISTING_ITEMS) => {
    const found: string[] = [];
    try {
      for await (const { url } of storage.listAll(container, { revalidate: true })) {
        if (found.length >= limit) throw new Error("Too many items in this folder.");
        found.push(url);
      }
    } catch (error) {
      if (!has(error, "not-found")) throw error;
    }
    return found;
  };
  /** Clear the selected tree but hold its address until the private pointer has gone. */
  const clearContents = async (folder: string): Promise<void> => {
    let remaining = MAX_CLEANUP_ITEMS;
    const visit = async (container: string, depth: number): Promise<void> => {
      for (const url of await childrenOf(container, remaining)) {
        if (!isExactChildUrl(container, url))
          throw new Error("Unexpected item in the shared folder");
        if (--remaining < 0 || depth >= MAX_CLEANUP_DEPTH)
          throw new Error("Too many extra items in this shared folder.");
        await (url.endsWith("/") ? visit(url, depth + 1) : remove(url));
      }
      if (depth > 0) await remove(container);
    };
    await visit(folder, 0);
  };
  /** Undefined when there is none, as in a folder whose sharing has ended. */
  const description = (folder: string) =>
    read(descriptionOf(folder)).catch((error: unknown) => {
      if (has(error, "not-found")) return undefined;
      throw error;
    });
  const exists = async (url: string) => {
    try {
      await storage.head(url, { revalidate: true });
      return true;
    } catch (error) {
      if (has(error, "not-found")) return false;
      throw error;
    }
  };
  /** A missing listing entry doesn't prove an old link is gone. Check the link itself. */
  const confirmGone = async (url: string) => {
    if (await exists(url)) throw new Error("The shared copy is still there.");
  };
  // Releasing the address before the pointer lets a retry clear a different
  // tree at that address. Once unselected, never recursively delete again.
  const finishEmpty = async (folder: string, digest: string, seal = false) => {
    const url = descriptionOf(folder);
    await confirmGone(url);
    if ((await childrenOf(folder, 1)).length) throw new Error("The shared folder is not empty.");
    const record = binding(storage, digest);
    // The description may have vanished while the folder still has viewers.
    // Only the current selection gives us authority to change its access.
    if (seal && (await record.read())?.folder === folder && (await exists(folder)))
      await close(folder);
    await record.forget(folder);
    if (await exists(folder)) {
      if ((await childrenOf(folder, 1)).length) throw new Error("The shared folder changed.");
      await remove(folder);
      await confirmGone(folder);
    }
    await confirmGone(url);
  };
  const sharedCopy = async (url: string, { dataset }: Awaited<ReturnType<typeof read>>) => {
    const list = parseSharedMediaList(url, dataset);
    return list &&
      (await matchesDescription(url, await serializeSharedMediaList(url, list), dataset))
      ? list
      : undefined;
  };
  const legacyCopy = async (folder: string) => {
    const members = await childrenOf(folder);
    const url = descriptionOf(folder);
    if (members.length !== 1 || members[0] !== url) return false;
    const copy = await description(folder);
    return !!copy && !!(await sharedCopy(url, copy));
  };
  /** Include the selected copy even when a stale listing leaves out a folder.
   * For deletion and sharing, check the list's own pointer even if both are missing. */
  async function folders(known: readonly string[] | string = []): Promise<Map<string, string[]>> {
    const found = new Map<string, string[]>();
    const children = await childrenOf(root);
    if (children.length) await requirePrivate(root, false);
    const names = new Map<string, string[]>();
    // A check of one list must not depend on reading every other pointer.
    const wanted = new Set(typeof known === "string" ? [known] : known);
    for (const url of children.sort()) {
      if (!isExactChildUrl(root, url)) continue;
      const digest = digestIn(url);
      if (digest) {
        const group = names.get(digest) ?? [];
        group.push(url);
        names.set(digest, group);
        if (typeof known !== "string") wanted.add(digest);
      } else {
        const pointer = /^([0-9a-f]{32})\.txt$/.exec(url.slice(root.length));
        if (pointer && typeof known !== "string") wanted.add(pointer[1] as string);
      }
    }
    await mapConcurrent([...wanted], async (digest) => {
      const record = binding(storage, digest);
      const choice = await record.read();
      const candidates = names.get(digest) ?? [];
      if (!choice && !candidates.length) return;
      if (!children.length) await requirePrivate(root, false);
      await checkMember(record.url);
      if (
        choice &&
        !candidates.includes(choice.folder) &&
        ((await exists(choice.folder)) || (await exists(descriptionOf(choice.folder))))
      )
        candidates.push(choice.folder);
      const copies: string[] = [];
      for (const url of candidates) {
        // A legacy copy can be closed. A look-alike name alone gives no authority.
        if (choice?.folder === url || (await legacyCopy(url))) copies.push(url);
      }
      if (copies.length) found.set(digest, copies);
    });
    return found;
  }
  /** Do not clear a warning or choose a new address until the pod serves
   * the copy we sent. In particular, an old note may still be visible. */
  const confirmCopy = async (url: string, body: string) => {
    const saved = await read(url);
    if (!(await matchesDescription(url, body, saved.dataset)))
      throw new Error("The shared copy hasn't been updated.");
    return saved.etag;
  };
  /** A failed selection only gives us permission to remove our own write.
   * The pod may have already stored somebody else's work here. */
  const removeUnselected = async (folder: string, version: string | null) => {
    const url = descriptionOf(folder);
    if (isStrongEtag(version)) await storage.delete(url, { ifMatch: version });
    await confirmGone(url);
    if (!(await childrenOf(folder, 1)).length) await remove(folder);
  };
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
      const list = await sharedCopy(url, stored);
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
        await confirmCopy(url, body);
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
        const data = parseMediaList(url, (await read(url)).dataset);
        if (data?.purpose !== "collection")
          throw new TypeError("This is no longer a list that can be shared.");
        return data;
      } catch (error) {
        if (has(error, "not-found")) return undefined;
        throw error;
      }
    },
    /** Whether the owner has a list with this digest at this moment. */
    async isOwned(digest: string): Promise<boolean> {
      const digests = await mapConcurrent(await childrenOf(`${media}lists/`), listDigest);
      return digests.includes(digest);
    },
    /**
     * A folder that already describes the list and that only the owner can open, ready for the
     * share dialog, or the one that the list is shared in already.
     */
    async prepare(
      listUrl: string,
      list: SharedMediaList,
      latest: () => Promise<SharedMediaList> = async () => list,
    ): Promise<string> {
      const digest = await ownDigest(storage, listUrl);
      await privateFolder(storage, requirePrivate, ["media", "shared"]);
      const choice = binding(storage, digest);
      await checkMember(choice.url);
      let previous = await choice.read();
      for (const folder of (await folders(digest)).get(digest) ?? []) {
        if (await describe(folder, await latest(), latest)) return folder;
        await finishEmpty(folder, digest, true);
        previous = undefined;
      }
      const folder = `${root}${newFolderName(digest)}/`;
      const url = descriptionOf(folder);
      const wanted = await latest();
      const body = await serializeSharedMediaList(url, wanted);
      await storage.create(root, null, { kind: "container", exactUrl: folder });
      let written: string | null = null;
      let mayBeSelected = false;
      try {
        await requirePrivate(folder, true);
        await checkMember(url);
        await storage.create(folder, body, { contentType: "text/turtle", exactUrl: url });
        written = await confirmCopy(url, body);
        // A lost reply can mean this folder has already been selected and is
        // in use on another device. Don't clear it until that is ruled out.
        mayBeSelected = true;
        const [attempt] = await Promise.allSettled([choice.select(folder, previous?.etag)]);
        const selected = await choice.read();
        if (selected?.folder === folder) {
          if (selected.retired) throw new InactiveFolder();
          return folder;
        }
        mayBeSelected = false;
        throw attempt.status === "rejected" ? attempt.reason : new InactiveFolder();
      } catch (error) {
        if (!mayBeSelected) await removeUnselected(folder, written).catch(() => {});
        throw error;
      }
    },
    /**
     * Closes the folder to everyone else and deletes the description, both at once so that a pod
     * that refuses one of them doesn't hold up the other. The folder itself goes after that.
     */
    async end(folder: string): Promise<void> {
      const digest = folderDigest(storage, folder);
      const url = descriptionOf(folder);
      // A stale dialog may point at an address that was since reused.
      // Recheck before clearing a whole tree, including on retry.
      const record = binding(storage, digest);
      const chosen = await record.read().catch(() => undefined);
      if (chosen?.folder !== folder && !(await legacyCopy(folder))) {
        await finishEmpty(folder, digest);
        return;
      }
      const [sealed, deleted, retired] = await Promise.allSettled([
        close(folder),
        remove(url).then(() => confirmGone(url)),
        record.retire(folder),
      ]);
      try {
        await clearContents(folder);
        await finishEmpty(folder, digest);
      } catch (error) {
        if (retired.status === "rejected") {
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
        const closed =
          sealed.status === "fulfilled" ||
          (deleted.status === "fulfilled" && !(await exists(url).catch(() => true)));
        throw new UnfinishedEndingError(error, closed);
      }
    },
    /** What an ending left behind. A folder that has something in it stays. */
    async tidy(folder: string): Promise<boolean> {
      const digest = folderDigest(storage, folder);
      return finishEmpty(folder, digest, true).then(
        () => true,
        () => false,
      );
    },
  };
}
