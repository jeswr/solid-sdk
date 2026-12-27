// AUTHORED-BY Codex GPT-6
/**
 * One private, conditional pointer per list, beside the folders that can be shared. A matching
 * name in a listing is only a candidate. Only the selected folder may receive updates or grants.
 * The pointer is published last, after the folder and its description are ready. Retiring it
 * also works on pods that temporarily refuse DELETE. It never names the shelf or a person.
 */
import { isAuxiliaryResource, type StorageClient, StorageError } from "@jeswr/storage-client";
import { isExactChildUrl } from "@jeswr/storage-client/helpers";
import { createAccountIdSet } from "@/lib/account-id-set";
import { isStrongEtag } from "@/lib/strong-etag";
import { descriptionOf, digestIn, listDigest } from "./address";

const invalid = () => new Error("This folder can't be used to share a list safely.");
/** An interrupted ending must survive restarting the app, even on another device. */
export class InactiveFolder extends Error {}
export const closingHere = (webId: string, storageUrl: string) =>
  createAccountIdSet(`media:closing:${JSON.stringify([webId, storageUrl])}`, webId, 1000);
// If the existing record is temporarily read-only, an empty file with this unique
// name can still tell the other devices that nobody may revive the link.
export const stoppedUrl = (folder: string) => `${folder.slice(0, -1)}.ended`;
async function stopped(storage: StorageClient, folder: string) {
  try {
    await storage.head(stoppedUrl(folder), { revalidate: true });
    return true;
  } catch (error) {
    if (error instanceof StorageError && error.code === "not-found") return false;
    throw error;
  }
}
export const sharedRoot = (storage: StorageClient) => new URL("media/shared/", storage.root).href;
export function ownDigest(storage: StorageClient, list: string) {
  const lists = new URL("media/lists/", storage.root).href;
  if (
    storage.protocol !== "solid" ||
    !isExactChildUrl(lists, list) ||
    list.endsWith("/") ||
    isAuxiliaryResource(list) ||
    list === `${lists}up-next`
  )
    throw invalid();
  return listDigest(list);
}
export function folderDigest(storage: StorageClient, folder: string): string {
  const digest = digestIn(folder);
  if (storage.protocol !== "solid" || !digest || !isExactChildUrl(sharedRoot(storage), folder))
    throw invalid();
  return digest;
}

export function binding(storage: StorageClient, digest: string) {
  if (!/^[0-9a-f]{32}$/.test(digest)) throw invalid();
  const root = sharedRoot(storage);
  const url = `${root}${digest}.txt`;
  const read = async () => {
    try {
      const file = await storage.read(url, { maxBytes: 128, revalidate: true });
      const value = await file.text();
      const retired = value.startsWith("!");
      const name = retired ? value.slice(1) : value;
      const folder = `${root}${name}`;
      if (!isStrongEtag(file.etag) || digestIn(folder) !== digest || !isExactChildUrl(root, folder))
        throw invalid();
      return { folder, etag: file.etag, retired: retired || (await stopped(storage, folder)) };
    } catch (error) {
      if (error instanceof StorageError && error.code === "not-found") return undefined;
      throw error;
    }
  };
  const contentType = "text/plain";
  const write = (name: string, etag: string | undefined) =>
    etag
      ? storage.write(url, name, { contentType, ifMatch: etag })
      : storage.create(root, name, { contentType, exactUrl: url });
  return {
    url,
    read,
    select: (folder: string, etag: string | undefined) => write(folder.slice(root.length), etag),
    async retire(folder: string) {
      const current = await read();
      if (current?.folder === folder && !current.retired) {
        await write(`!${folder.slice(root.length)}`, current.etag);
        // A pod may have only accepted the request. A still-active pointer
        // needs the independent ending marker before other devices can trust it.
        const after = await read();
        if (after?.folder === folder && !after.retired) throw invalid();
      }
    },
    /** Release authority over the emptied tree before removing its folder,
     * without touching a newer selection. */
    async forget(folder: string) {
      const current = await read();
      if (current?.folder !== folder) return;
      try {
        await storage.delete(url, { ifMatch: current.etag });
      } catch (error) {
        if (
          !(
            error instanceof StorageError &&
            ["not-found", "precondition-failed"].includes(error.code)
          )
        )
          throw error;
      }
      if ((await read())?.folder === folder) throw invalid();
    },
  };
}

/** Check again at the point of a grant, even when the same dialog loaded the folder earlier. */
export async function assertSelected(storage: StorageClient, folder: string, list?: string) {
  const digest = folderDigest(storage, folder);
  if (list !== undefined && (await ownDigest(storage, list)) !== digest) throw invalid();
  let found = false;
  for await (const { url } of storage.listAll(folder, { revalidate: true })) {
    if (found || url !== descriptionOf(folder)) throw invalid();
    found = true;
  }
  if (!found) throw invalid();
  const current = await binding(storage, digest).read();
  if (current?.folder !== folder || current.retired) throw new InactiveFolder();
}
