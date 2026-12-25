// AUTHORED-BY GPT-6.3 Astra
import type { PodSession } from "@/lib/session/pod-session";
import { openStore } from "../../notes/lib/offline/copies";
import { podImageAddress } from "../lib/editor/image-upload";
import { validateImage } from "../lib/editor/logic";
import { docContainerUrls } from "../lib/model/layout";

/** A file name and even the document URL can be reused. Both account and instance must match. */
type Account = Pick<PodSession, "webId" | "storageUrl">;
export type PictureOwner = Account & { url: string; instanceId: string };
export function pictureOwner(
  session: Partial<Account>,
  stored?: { url: string; data?: { instanceId?: string | undefined } } | undefined,
): PictureOwner | undefined {
  const { webId, storageUrl } = session;
  const instanceId = stored?.data?.instanceId;
  return webId && storageUrl && stored && instanceId
    ? { webId, storageUrl, url: stored.url, instanceId }
    : undefined;
}
const nameOf = ({ webId, storageUrl }: Account) =>
  `suite.docs.pictures:${JSON.stringify([webId, storageUrl])}`;
const keyOf = ({ url, instanceId }: PictureOwner, src: string) => [url, instanceId, src];
export const pictureKey = (src: string, owner?: PictureOwner) =>
  owner ? JSON.stringify([owner.webId, owner.storageUrl, ...keyOf(owner, src)]) : src;

async function withQueue<T>(
  account: Account,
  mode: "add" | "read" | "remove",
  action: (store: IDBObjectStore) => IDBRequest<T>,
) {
  const name = nameOf(account);
  const run = async () => {
    const db = await openStore(name, mode === "add", "items", "key");
    if (!db) return;
    try {
      return await new Promise<T>((resolve, reject) => {
        const tx = db.transaction("items", mode === "read" ? "readonly" : "readwrite");
        tx.onabort = () => reject(tx.error);
        const request = action(tx.objectStore("items"));
        // Success of a single request can still be followed by a failed commit, for instance
        // when the device is full.
        tx.oncomplete = () => resolve(request.result);
      });
    } finally {
      db.close();
    }
  };
  // Empty queues are cleared under the same lock at sign-out.
  return mode !== "read" && globalThis.navigator?.locks
    ? navigator.locks.request(name, run)
    : run();
}

interface Entry {
  key: string[];
  type: string;
  bytes: ArrayBuffer;
}

const pictureId = (src: string) =>
  /\/([\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12})\.[a-z]+$/.exec(src)?.[1];

/** Independent bytes survive the original file moving or the tab closing. */
export async function keepPicture(owner: PictureOwner, src: string, file: Blob): Promise<boolean> {
  try {
    const id = pictureId(src);
    if (
      !id ||
      validateImage(file) ||
      podImageAddress(file, docContainerUrls(owner.url).assets, id) !== src
    )
      return false;
    const entry: Entry = {
      key: keyOf(owner, src),
      type: file.type,
      bytes: await file.arrayBuffer(),
    };
    await withQueue(owner, "add", (store) => store.put(entry));
    return true;
  } catch {
    return false;
  }
}

/** Addresses come from the open document. A local record never chooses a destination. */
export async function readPicture(
  owner: PictureOwner,
  src: string,
): Promise<{ file: Blob; id: string } | undefined> {
  const id = pictureId(src);
  if (!id) return;
  const entry = await withQueue<Entry | undefined>(owner, "read", (store) =>
    store.get(keyOf(owner, src)),
  );
  if (
    !entry ||
    Object.prototype.toString.call(entry.bytes) !== "[object ArrayBuffer]" ||
    typeof entry.type !== "string" ||
    validateImage({ type: entry.type, size: entry.bytes.byteLength })
  )
    return;
  const file = new Blob([entry.bytes], { type: entry.type });
  if (podImageAddress(file, docContainerUrls(owner.url).assets, id) !== src) return;
  return { id, file };
}

export async function forgetPicture(owner: PictureOwner, src: string) {
  await withQueue(owner, "remove", (store) => store.delete(keyOf(owner, src))).catch(
    () => undefined,
  );
}

/** Look up addresses first so that pictures from other documents never come into memory. */
export async function pendingPictures(account: Account) {
  const keys = await withQueue(account, "read", (store) => store.getAllKeys()).catch(
    () => undefined,
  );
  return (keys ?? []).flatMap((key) => {
    if (!Array.isArray(key) || key.length !== 3 || !key.every((part) => typeof part === "string"))
      return [];
    const [url, instanceId, src] = key as [string, string, string];
    return [{ url, instanceId, src }];
  });
}
