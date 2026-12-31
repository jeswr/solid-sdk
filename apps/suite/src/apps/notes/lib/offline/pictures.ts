// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
/**
 * Pictures and recordings added to a new note without a connection. They stay on this device, for this account
 * only, until the pod has them. The note that waits (`capture-queue.ts`) or is being written
 * (`capture-drafts.ts`) names them by id. Signing out keeps them while such a note waits, and
 * deletes them otherwise (`picturesWait`); discarding what waits deletes them with it.
 */
import type { CaptureImage } from "../ui/capture";
import { imagesHtml } from "../ui/capture";
import type { QueuedPicture } from "./capture-queue";
import { openStore } from "./copies";
import { picturesName, picturesWait } from "./keys";

const STORE = "pictures";
/** A picture no waiting note names is deleted after this long: a page may still be writing it. */
const UNUSED_MS = 24 * 60 * 60 * 1000;

interface KeptPicture {
  readonly id: string;
  readonly type: string;
  readonly bytes: ArrayBuffer;
  readonly added: number;
}

const settled = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

export function createPictureStore(webId: string, now: () => number = Date.now) {
  const use = async <T>(create: boolean, run: (store: IDBObjectStore) => Promise<T>) => {
    const db = await openStore(picturesName(webId), create, STORE, "id");
    if (!db) return undefined;
    try {
      const transaction = db.transaction(STORE, "readwrite");
      const done = new Promise<void>((resolve, reject) => {
        transaction.oncomplete = () => resolve();
        transaction.onabort = () => reject(transaction.error);
      });
      const [result] = await Promise.all([run(transaction.objectStore(STORE)), done]);
      return result;
    } finally {
      db.close();
    }
  };
  return {
    /** Rejects when this device can't keep it. */
    async keep(file: Blob, id: string = crypto.randomUUID()): Promise<string> {
      // Bytes, as some browsers lose a stored Blob when its file goes.
      const picture = { id, type: file.type, bytes: await file.arrayBuffer(), added: now() };
      await use(true, (store) => settled(store.add(picture)));
      return id;
    },
    /** Undefined when this device no longer has it. */
    async read(id: string): Promise<Blob | undefined> {
      const found = await use(false, (store) => settled<KeptPicture>(store.get(id)));
      return found && new Blob([found.bytes], { type: found.type });
    },
    /** Discard unreferenced files, or clear sent files and day-old leftovers after a sync. */
    async tidy(gone: readonly string[], named?: ReadonlySet<string>): Promise<void> {
      await use(false, async (store) => {
        if (!named) {
          for (const id of gone) if (!picturesWait(webId, undefined, id)) store.delete(id);
          return;
        }
        const kept: KeptPicture[] = await settled(store.getAll());
        for (const { id, added } of kept) {
          // Another tab may have named this id since the queue was read,
          // even if one note has finished sending its copy.
          if (
            (gone.includes(id) || (!named.has(id) && now() - added > UNUSED_MS)) &&
            !picturesWait(webId, undefined, id)
          )
            store.delete(id);
        }
      }).catch(() => undefined);
    },
  };
}
export type PictureStore = ReturnType<typeof createPictureStore>;

/** The pictures of a new note apart: those the pod has, and those this device still keeps. */
export function splitImages(images: readonly CaptureImage[]) {
  return {
    sent: images.filter((image) => !image.picture),
    kept: images.flatMap(({ picture, alt, voice }) =>
      picture ? [{ id: picture, alt, ...(voice ? { voice } : {}) }] : [],
    ),
  };
}

/**
 * Upload the pictures of a waiting note and give them as HTML for its end. Each address is
 * recorded (`progress`) as soon as the pod has the picture, so that a try cut short never uploads
 * one twice. `missing` counts those this device no longer has.
 */
export async function sendPictures(
  pictures: readonly QueuedPicture[],
  {
    read,
    upload,
    progress = () => {},
  }: {
    read: PictureStore["read"];
    upload: (picture: Blob, id: string) => Promise<string>;
    progress?: (pictures: QueuedPicture[]) => void;
  },
): Promise<{ html: string; missing: number }> {
  const all = [...pictures];
  let missing = 0;
  for (const [index, picture] of all.entries()) {
    if (picture.src) continue;
    const blob = await read(picture.id);
    if (!blob) {
      missing++;
      continue;
    }
    all[index] = { ...picture, src: await upload(blob, picture.id) };
    progress([...all]);
  }
  return {
    html: imagesHtml(all.flatMap(({ src, alt }) => (src ? [{ src, alt }] : []))),
    missing,
  };
}
