// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
/**
 * The per-account IndexedDB databases of `device-storage.ts`'s list: whole documents and
 * workbooks, the queue of changes made offline and photos still to upload. A copy whose edits all reached the pod is
 * deleted; one with edits that did not, or that cannot be read to tell, is kept and counted.
 */
import {
  NOTES_COPIES_PREFIX,
  NOTES_PICTURES_PREFIX,
  picturesWait,
} from "@/apps/notes/lib/offline/keys";
import { whenCopyClosed } from "@/apps/sheets/lib/collaboration/copy-guard";
import {
  knownWorkbookStores,
  workbookMirrorName,
} from "@/apps/sheets/lib/collaboration/mirror-name";
import {
  TICKET_COPIES_PREFIX,
  TICKET_UPLOADS_PREFIX,
  ticketsWait,
} from "@/apps/trips/lib/data/offline-key";
import { WALLET_FILES_PREFIX } from "@/apps/wallet/state/offline-cache-key";
import type { DeviceAccount } from "./device-storage";

type Owner = Pick<DeviceAccount, "webId" | "storageUrl">;
interface Named {
  /** Undefined when the name does not say; `[legacy]` names say only where the document is. */
  webId?: string;
  /** The document's or workbook's address (or a draft's id): its databases go or stay together. */
  item: string;
}
interface DatabaseEntry {
  prefix: string;
  holds: "document" | "spreadsheet" | "queue" | "uploads";
  /** "copy": never holds an edit the pod lacks. "edits": may. */
  as: "copy" | "edits";
  /** Whether it holds a part of unsaved work that is counted elsewhere, and so has to stay. */
  waits?: (webId: string) => boolean;
  read: (rest: string) => Named | undefined;
}

const list = (rest: string): string[] | undefined => {
  try {
    // An archived mirror is named after the one it came from.
    const parts: unknown = JSON.parse(rest.replace(/(?::retired)+$/, ""));
    return Array.isArray(parts) && parts.every((part) => typeof part === "string")
      ? parts
      : undefined;
  } catch {
    return undefined;
  }
};
/** `[webId, item, …]` */
const webIdFirst = (rest: string): Named | undefined => {
  const [webId, item] = list(rest) ?? [];
  return webId && item ? { webId, item } : undefined;
};

/** Every per-account database, except those a kept record explains (`KEPT_DATABASES`). */
export const DEVICE_DATABASES: readonly DatabaseEntry[] = [
  { prefix: NOTES_COPIES_PREFIX, holds: "document", as: "copy", read: webIdFirst },
  {
    // Pictures of notes made offline; the notes themselves are counted (`countQueuedNotesFor`).
    prefix: NOTES_PICTURES_PREFIX,
    holds: "document",
    as: "copy",
    waits: picturesWait,
    read: webIdFirst,
  },
  { prefix: "suite-sheets-offline:", holds: "spreadsheet", as: "copy", read: webIdFirst },
  { prefix: "suite.sheets.offline:", holds: "spreadsheet", as: "copy", read: webIdFirst },
  { prefix: "suite.sheets.workbook:", holds: "spreadsheet", as: "edits", read: webIdFirst },
  // Files on their way to Photos, which the pod does not have yet.
  { prefix: "suite.photos.uploads:", holds: "uploads", as: "edits", read: webIdFirst },
  // What Photos last showed, without the pictures.
  { prefix: "suite.photos.library:", holds: "document", as: "copy", read: webIdFirst },
  // Songs kept to play without a connection, with a copy of Music's documents.
  { prefix: "suite.music.downloads:", holds: "document", as: "copy", read: webIdFirst },
  { prefix: "suite.docs.comments:", holds: "queue", as: "edits", read: webIdFirst },
  { prefix: "suite.docs.pictures:", holds: "queue", as: "edits", read: webIdFirst },
  { prefix: WALLET_FILES_PREFIX, holds: "document", as: "copy", read: webIdFirst },
  // Pending tickets are part of the unsaved booking already counted in Trips.
  {
    prefix: TICKET_UPLOADS_PREFIX,
    holds: "document",
    as: "copy",
    waits: ticketsWait,
    read: webIdFirst,
  },
  // Tickets of coming trips, to open without a connection.
  { prefix: TICKET_COPIES_PREFIX, holds: "document", as: "copy", read: webIdFirst },
  { prefix: "suite.docs.root:", holds: "document", as: "edits", read: webIdFirst },
  { prefix: "suite.docs.draft:", holds: "document", as: "edits", read: webIdFirst },
  {
    prefix: "suite.docs:",
    holds: "document",
    as: "edits",
    // [document, instance, log, webId]; earlier builds left the WebID out.
    read: (rest) => {
      const [item, , , webId] = list(rest) ?? [];
      return item ? { item, ...(webId ? { webId } : {}) } : undefined;
    },
  },
  {
    prefix: "solid-offline-outbox:",
    holds: "queue",
    as: "edits",
    read: (rest) => {
      // Namespaced queues are Chat's, which counts and discards its own.
      if (rest.includes(":")) return undefined;
      try {
        const webId = decodeURIComponent(rest);
        return { webId, item: webId };
      } catch {
        return undefined;
      }
    },
  },
];

/** Databases named after an account that stay, and what for. */
export const KEPT_DATABASES: Readonly<Record<string, string>> = {
  "suite-notifications-":
    "the account's notifications made on this device, with their text, and which were read",
};

/** Databases with one fixed name for every account on the device: sign-out keeps them. */
export const SHARED_DATABASES: Readonly<Record<string, string>> = {
  "solid-drive-protection":
    "addresses of files whose access or deletion Drive still has to finish, with the access rules",
  "solid-suite-agent-keys": "keys that cannot be read out, which sign requests to an agent",
  "solid-suite-demo": "the demo pod's files",
  "suite.health.sync": "an empty, temporary lock for Health tabs without Web Locks",
  "suite-tasks-documents":
    "the task documents each account has read; sign-out deletes the account's own from it",
  "suite.notes.reminders": "which note reminders were shown, so they show once",
  tasks: "Tasks' saved lists, which sign-out clears for the account, and reminders already shown",
};

export interface UnsavedCopies {
  documents: number;
  spreadsheets: number;
  /** Changes in the offline queue. */
  queued: number;
  /** Photos and videos chosen for upload that are not in the pod; absent when there are none. */
  photos?: number;
}
export interface CopiesResult extends UnsavedCopies {
  /** The browser cannot list its databases, so no copy could be found or removed. */
  unlisted?: true;
  /** A copy could not be deleted, because another tab still holds it open, say. */
  failed?: true;
}

type Factory = Pick<IDBFactory, "databases" | "deleteDatabase" | "open">;
const browserFactory = (): Factory | undefined =>
  typeof indexedDB === "undefined" ? undefined : indexedDB;

const settled = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

/** Open a database that exists; never creates one. */
async function opened<T>(
  factory: Factory,
  name: string,
  read: (db: IDBDatabase) => Promise<T>,
): Promise<T> {
  const request = factory.open(name);
  request.onupgradeneeded = () => request.transaction?.abort();
  const db = await settled(request);
  // A deletion elsewhere must not wait for this look inside.
  db.onversionchange = () => db.close();
  try {
    return await read(db);
  } finally {
    db.close();
  }
}

/** Inspect a mirror without replaying a document's entire edit history. */
export async function mirrorFields(name: string, fields: string[]): Promise<unknown[]> {
  return opened(indexedDB, name, async (db) => {
    const custom = db.transaction("custom", "readonly").objectStore("custom");
    return Promise.all(fields.map((field) => settled(custom.get(field))));
  });
}

const bytes = (value: unknown): Uint8Array | undefined =>
  Object.prototype.toString.call(value) === "[object ArrayBuffer]"
    ? new Uint8Array(value as ArrayBuffer)
    : undefined;

/**
 * Whether a Docs or Sheets mirror holds an edit its pod is not known to have, and, for a draft
 * that has since been saved as a document, that document's address.
 */
async function inspect(
  factory: Factory,
  name: string,
): Promise<{ unsaved: boolean; promoted?: string }> {
  try {
    const { updates, pending, confirmed, promoted } = await opened(factory, name, async (db) => {
      if (name.startsWith("suite.sheets.workbook:") && !(await knownWorkbookStores(db)))
        return { updates: [], pending: true };
      const stores = ["updates", "custom"].filter((store) => db.objectStoreNames.contains(store));
      if (!stores.length) return { updates: [] };
      const transaction = db.transaction(stores, "readonly");
      const custom = stores.includes("custom") ? transaction.objectStore("custom") : undefined;
      const [updates, pending, confirmed, promoted, folder] = await Promise.all([
        stores.includes("updates")
          ? settled(transaction.objectStore("updates").getAll() as IDBRequest<Uint8Array[]>)
          : [],
        custom && settled(custom.get("pending")),
        custom && settled(custom.get("confirmed")),
        custom && settled(custom.get("promoted")),
        name.startsWith("suite.docs.draft:") && custom && settled(custom.get("startFolder")),
      ]);
      // A saved document may still need its shortcut in the chosen Drive folder.
      return { updates, pending: pending || (promoted && folder), confirmed, promoted };
    });
    const as = typeof promoted === "string" ? { promoted } : {};
    if (pending) return { unsaved: true, ...as };
    if (!updates.length) return { unsaved: false };
    // Loaded only when there is a document to compare.
    const { coversUpdates } = await import("@jeswr/y-solid/local");
    const known = bytes(confirmed);
    const saved =
      coversUpdates(new Uint8Array([0, 0]), updates) ||
      (known !== undefined && coversUpdates(known, updates));
    return { unsaved: !saved, ...as };
  } catch {
    return { unsaved: true };
  }
}

/** What waits in a queue; one that can't be read may hold something. */
async function queuedChanges(factory: Factory, name: string, store = "items"): Promise<number> {
  try {
    return await opened(factory, name, async (db) =>
      db.objectStoreNames.contains(store)
        ? await settled(db.transaction(store, "readonly").objectStore(store).count())
        : 0,
    );
  } catch {
    return 1;
  }
}

/** Resolves false when the database could not be deleted within `blockedMs`. */
export function deleteDatabase(
  name: string,
  factory: Pick<IDBFactory, "deleteDatabase"> | undefined = browserFactory(),
  blockedMs = 3000,
): Promise<boolean> {
  if (!factory) return Promise.resolve(true);
  return new Promise((resolve) => {
    const request = factory.deleteDatabase(name);
    request.onsuccess = () => resolve(true);
    request.onerror = () => resolve(false);
    // Other connections are asked to close; only one that does not is a failure.
    request.onblocked = () => void setTimeout(() => resolve(false), blockedMs);
  });
}

/**
 * Delete a queue that holds nothing. Under the queue's own Web Lock, which every write to it takes,
 * so a change queued meanwhile is never lost; without Web Locks the empty database stays.
 */
async function deleteEmptyQueue(factory: Factory, name: string): Promise<boolean> {
  const locks = globalThis.navigator?.locks;
  if (!locks) return true;
  return await locks.request(name, async () =>
    (await queuedChanges(factory, name)) ? true : await deleteDatabase(name, factory),
  );
}

const named = (name: string): { entry: DatabaseEntry; of: Named } | undefined => {
  for (const entry of DEVICE_DATABASES)
    if (name.startsWith(entry.prefix)) {
      const of = entry.read(name.slice(entry.prefix.length));
      return of && { entry, of };
    }
  // Docs once named a mirror by its document's address alone.
  return /^https?:\/\//.test(name)
    ? {
        entry: { prefix: "", holds: "document", as: "edits", read: () => undefined },
        of: { item: name },
      }
    : undefined;
};
const isOf = ({ webId, item }: Named, { webId: owner, storageUrl }: Owner): boolean =>
  webId === undefined ? storageUrl !== "" && item.startsWith(storageUrl) : webId === owner;

/**
 * Go through the copies of `owners` (or, without owners, of every account): `remove` deletes
 * those with nothing unsaved, and the rest are counted. `wanted` is asked again before each
 * deletion, so an account that came back meanwhile keeps its copies.
 */
export async function settleCopies(
  owners: readonly Owner[] | undefined,
  {
    remove,
    queues = true,
    wanted = () => false,
    counted,
    factory = browserFactory(),
  }: {
    remove: boolean;
    /** Whether an empty queue (offline changes, uploads) goes too: not while its account is
     * signed in, which may be about to use it. */
    queues?: boolean;
    wanted?: () => boolean;
    /** Called with what is unsaved, which is known before any deletion has finished. */
    counted?: (unsaved: UnsavedCopies) => void;
    factory?: Factory | undefined;
  },
): Promise<CopiesResult> {
  const result: CopiesResult = { documents: 0, spreadsheets: 0, queued: 0 };
  if (!factory) return result;
  if (typeof factory.databases !== "function") return { ...result, unlisted: true };
  let names: string[];
  try {
    names = (await factory.databases()).flatMap(({ name }) => (name ? [name] : []));
  } catch {
    return { ...result, unlisted: true };
  }
  const groups = new Map<string, { entry: DatabaseEntry; of: Named; names: string[] }>();
  for (const name of names) {
    const found = named(name);
    if (found?.entry.waits?.(found.of.webId as string)) continue;
    if (!found || (owners && !owners.some((owner) => isOf(found.of, owner)))) continue;
    // A document's databases link to one another, so they are judged as one.
    const key =
      found.entry.as === "copy" || found.entry.holds === "queue"
        ? name
        : JSON.stringify([found.entry.holds, found.of.webId ?? "", found.of.item]);
    const group = groups.get(key) ?? { ...found, names: [] };
    group.names.push(name);
    groups.set(key, group);
  }
  // A draft and the document it became are one piece of work.
  const unsaved = { document: new Set<string>(), spreadsheet: new Set<string>() };
  const saved: { entry: DatabaseEntry; of: Named; names: string[] }[] = [];
  await Promise.all(
    [...groups.values()].map(async ({ entry, of, names }) => {
      if (entry.holds === "queue") {
        const queued = await queuedChanges(factory, names[0] as string);
        result.queued += queued;
        if (queued) return;
      } else if (entry.holds === "uploads") {
        const photos = await queuedChanges(factory, names[0] as string, "files");
        if (photos) {
          result.photos = (result.photos ?? 0) + photos;
          return;
        }
      } else if (entry.as === "edits") {
        const found = await Promise.all(names.map((name) => inspect(factory, name)));
        if (found.some((mirror) => mirror.unsaved)) {
          const item = found.find(({ promoted }) => promoted)?.promoted ?? of.item;
          unsaved[entry.holds].add(JSON.stringify([of.webId ?? "", item]));
          return;
        }
      }
      saved.push({ entry, of, names });
    }),
  );
  result.documents = unsaved.document.size;
  result.spreadsheets = unsaved.spreadsheet.size;
  counted?.({ ...result });
  if (!remove) return result;
  await Promise.all(
    saved.map(async ({ entry, of, names }) => {
      if (wanted() || ((entry.holds === "queue" || entry.holds === "uploads") && !queues)) return;
      if (entry.holds === "spreadsheet" && entry.as === "edits" && of.webId) {
        // The first count may precede a change or a whole visit in another tab.
        // Cover every instance of the workbook with the editor's own lock.
        const removed = await whenCopyClosed(
          workbookMirrorName(of.webId, of.item),
          async () => {
            // A replacement or an archive can have appeared after the count.
            // Keep its registry with it even when all the older copies look clean.
            const current = (await factory.databases()).flatMap(({ name }) => {
              if (!name) return [];
              const copy = named(name);
              return copy &&
                copy.entry === entry &&
                copy.of.webId === of.webId &&
                copy.of.item === of.item
                ? [name]
                : [];
            });
            const copies = await Promise.all(current.map((name) => inspect(factory, name)));
            if (copies.some((copy) => copy.unsaved)) {
              result.spreadsheets++;
              return true;
            }
            if (wanted()) return true;
            return (await Promise.all(current.map((name) => deleteDatabase(name, factory)))).every(
              Boolean,
            );
          },
          true,
        ).catch(() => false);
        if (!removed) result.failed = true;
        return;
      }
      const deleted = await Promise.all(
        names.map((name) =>
          entry.holds === "queue" ? deleteEmptyQueue(factory, name) : deleteDatabase(name, factory),
        ),
      );
      if (deleted.includes(false)) result.failed = true;
    }),
  );
  return result;
}

/** Delete every copy and queued change of these accounts, unsaved ones included. */
export async function discardCopies(
  owners: readonly Owner[],
  factory: Factory | undefined = browserFactory(),
): Promise<boolean> {
  if (typeof factory?.databases !== "function") return false;
  const names = (await factory.databases()).flatMap(({ name }) => {
    const found = name ? named(name) : undefined;
    return name && found && owners.some((owner) => isOf(found.of, owner)) ? [name] : [];
  });
  return !(await Promise.all(names.map((name) => deleteDatabase(name, factory)))).includes(false);
}
