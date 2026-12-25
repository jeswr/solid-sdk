// AUTHORED-BY GPT-6.3 Astra
import { podImageAddress } from "../lib/editor/image-upload";
import { validateImage } from "../lib/editor/logic";
import { docContainerUrls } from "../lib/model/layout";

import { type Account, type PendingDocument as PictureOwner, withItems } from "./pending-items";

export {
  type PendingDocument as PictureOwner,
  pendingDocument as pictureOwner,
} from "./pending-items";

const nameOf = ({ webId, storageUrl }: Account) =>
  `suite.docs.pictures:${JSON.stringify([webId, storageUrl])}`;
const keyOf = ({ url, instanceId }: PictureOwner, src: string) => [url, instanceId, src];
export const pictureKey = (src: string, owner?: PictureOwner) =>
  owner ? JSON.stringify([owner.webId, owner.storageUrl, ...keyOf(owner, src)]) : src;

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
    await withItems(nameOf(owner), "add", (store) => store.put(entry));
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
  const entry = await withItems<Entry | undefined>(nameOf(owner), "read", (store) =>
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
  await withItems(nameOf(owner), "remove", (store) => store.delete(keyOf(owner, src))).catch(
    () => undefined,
  );
}

/** Look up addresses first so that pictures from other documents never come into memory. */
export async function pendingPictures(account: Account) {
  const keys = await withItems(nameOf(account), "read", (store) => store.getAllKeys()).catch(
    () => undefined,
  );
  return (keys ?? []).flatMap((key) => {
    if (!Array.isArray(key) || key.length !== 3 || !key.every((part) => typeof part === "string"))
      return [];
    const [url, instanceId, src] = key as [string, string, string];
    return [{ url, instanceId, src }];
  });
}
