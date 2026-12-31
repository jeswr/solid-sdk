// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
/**
 * What this device keeps of other people's spreadsheets: the list of those opened, and for each
 * one that could be edited, a copy of its cells with any edit its owner's pod has not received.
 */
import type { Doc } from "yjs";
import type { SuiteAccount } from "@/shell/session/types";
import type { Snapshot } from "../contract";
import { assertSnapshot } from "../model/snapshot";
import { forgetWorkbook, openedWorkbooks } from "../opened-shared";
import { holdCopy, whenCopyClosed } from "./copy-guard";
import { knownWorkbookStores, workbookInstances, workbookMirrorName } from "./mirror-name";
import type { RefusedCells } from "./recovery";

const NAME = /^suite\.sheets\.workbook:(\[.*\])(?::retired)?$/;
export const CELL_COPY = "refusedCells/1/";

/** Only fetch the small records requested here. The same store holds
 * a binary acknowledgement that may be as large as the entire workbook. */
function readRecords(db: IDBDatabase, prefix: string, read: (key: string, text: string) => void) {
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction("custom", "readonly");
    const store = tx.objectStore("custom");
    const keys = store.getAllKeys();
    keys.onsuccess = () => {
      for (const key of keys.result) {
        if (typeof key !== "string" || !key.startsWith(prefix)) continue;
        const item = store.get(key);
        item.onsuccess = () => {
          try {
            if (typeof item.result === "string") read(key, item.result);
          } catch {
            // A damaged or unfamiliar record must not hide or clear the others.
          }
        };
      }
    };
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
  });
}

/** One key per tab in this account's existing instance mirror. The original
 * bytes are also the condition for removing a record after saving a copy. */
export async function cellCopies(mirror: import("@jeswr/y-solid/local").IndexeddbPersistence) {
  const { refusedCells } = await import("./recovery");
  const records = new Map<string, string>();
  const cells: RefusedCells = [];
  await readRecords(await mirror._db, CELL_COPY, (key, text) => {
    const parsed = refusedCells.parse(JSON.parse(text));
    for (const cell of parsed) cells.push(cell);
    records.set(key, text);
  });
  return { records, cells };
}

/** The names of this device's databases; undefined in a browser that can't list them. */
async function databases(): Promise<string[] | undefined> {
  if (typeof indexedDB === "undefined") return [];
  const found = await indexedDB.databases?.().catch(() => undefined);
  return found?.flatMap(({ name }) => name ?? []);
}

/** The workbooks an account has copies of on this device, or undefined as above. */
async function copied(webId: string): Promise<string[] | undefined> {
  return (await databases())?.flatMap((name) => {
    try {
      const [account, workbook] = JSON.parse(NAME.exec(name)?.[1] ?? "[]") as unknown[];
      return account === webId && typeof workbook === "string" ? [workbook] : [];
    } catch {
      return [];
    }
  });
}

/**
 * Read the edits this device still holds and, when supplied, replay them into `doc`.
 * `confirmed` is the edit log, when all of it could be read.
 * Return the device's own state as well. A concurrent write to the same cell
 * can win the merge even though the merged state covers both updates.
 */
export async function showUnsentEdits(
  webId: string,
  workbook: string,
  instanceId: string,
  doc: Doc | undefined,
  origin: unknown,
  confirmed?: Uint8Array,
  missingTabs?: (copy: Doc) => Set<string>,
) {
  const name = workbookMirrorName(webId, workbook, instanceId);
  if ((await databases())?.includes(name) === false) return false;
  const [{ applyUpdate, Doc, encodeStateAsUpdate }, local] = await Promise.all([
    import("yjs"),
    import("@jeswr/y-solid/local"),
  ]);
  const copy = new Doc();
  let unlock: (() => void) | undefined;
  try {
    unlock = await holdCopy(workbookMirrorName(webId, workbook));
    const mirror = await local.openLocalMirror(name, copy);
    try {
      // A log update can reach the pod before the layout that exposes its tab.
      // Don't let a read of that log confirm the only copy of an unplaced sheet.
      const missing = missingTabs?.(copy);
      const refused = await cellCopies(mirror);
      if (
        !missing?.size &&
        !refused.cells.length &&
        !(await local.hasUnconfirmedLocalState(mirror, async () => confirmed))
      )
        return false;
      const state = encodeStateAsUpdate(copy);
      if (doc && !refused.cells.length) applyUpdate(doc, state, origin);
      // Missing members can include words confirmed on an earlier visit. Only
      // the local log acknowledgement is evidence, never the incoming file.
      const previous: unknown = confirmed ? undefined : await mirror.get("confirmed");
      return { state, missing, previous, refused };
    } finally {
      await mirror.destroy();
    }
  } catch {
    // Unreadable, or kept by a newer version of the app: the workbook itself still opens.
    return false;
  } finally {
    copy.destroy();
    unlock?.();
  }
}

const inspect = async <T>(
  name: string,
  look: (mirror: import("@jeswr/y-solid/local").IndexeddbPersistence) => Promise<T>,
) => {
  const { openLocalMirror } = await import("@jeswr/y-solid/local");
  const { Doc } = await import("yjs");
  const doc = new Doc();
  try {
    const mirror = await openLocalMirror(name, doc);
    return await look(mirror).finally(() => mirror.destroy());
  } finally {
    doc.destroy();
  }
};

// Tab names, charts and other file-only edits have no Yjs updates. Keep each
// refused file under its own immutable key in the account's existing registry.
// Unknown custom keys already prevent older tabs and sign-out from deleting it.
const VERSION = "privateVersion/1/";
let lastVersionTime = 0;

export interface PrivateVersion {
  key: string;
  title: string;
  savedAt: number;
  snapshot: Snapshot;
  saved: Promise<boolean>;
}

async function registry<T>(
  webId: string,
  workbook: string,
  visit: (database: IDBDatabase) => Promise<T>,
) {
  const name = workbookMirrorName(webId, workbook);
  const release = await holdCopy(name);
  try {
    return await inspect(name, async (mirror) => visit(await mirror._db));
  } finally {
    release();
  }
}

export function keepVersion(webId: string, workbook: string, title: string, snapshot: Snapshot) {
  const key = VERSION + crypto.randomUUID();
  // Several captures can share a clock tick. Keep their order when the
  // registry later returns them by random key, including on coarse clocks.
  const savedAt = Math.max(Date.now(), lastVersionTime + 1);
  lastVersionTime = savedAt;
  const saved = registry(webId, workbook, async (db) => {
    const text = JSON.stringify({ title, snapshot, savedAt });
    return new Promise<boolean>((resolve, reject) => {
      const tx = db.transaction("custom", "readwrite");
      tx.objectStore("custom").add(text, key);
      tx.oncomplete = () => resolve(true);
      tx.onabort = () => reject(tx.error);
    });
  }).catch(() => false);
  return { key, title, savedAt, snapshot, saved };
}

export async function privateVersions(webId: string, workbook: string): Promise<PrivateVersion[]> {
  if ((await databases())?.includes(workbookMirrorName(webId, workbook)) === false) return [];
  return registry(webId, workbook, async (db) => {
    const versions: PrivateVersion[] = [];
    await readRecords(db, VERSION, (key, text) => {
      const { title, savedAt, snapshot } = JSON.parse(text);
      assertSnapshot(snapshot);
      if (typeof title === "string" && Number.isSafeInteger(savedAt))
        versions.push({ key, title, savedAt, snapshot, saved: Promise.resolve(true) });
    });
    return versions.sort((a, b) => b.savedAt - a.savedAt);
  }).catch(() => []);
}

/** A later edit in this or another tab has its own key. Compare before removing even this one. */
export async function copiedVersion(webId: string, workbook: string, version: PrivateVersion) {
  if (!(await version.saved)) return;
  const { key, title, snapshot, savedAt } = version;
  await registry(
    webId,
    workbook,
    async (db) =>
      new Promise<void>((resolve, reject) => {
        const tx = db.transaction("custom", "readwrite");
        const store = tx.objectStore("custom");
        const read = store.get(key);
        read.onsuccess = () => {
          if (read.result === JSON.stringify({ title, snapshot, savedAt })) store.delete(key);
        };
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error);
      }),
  );
}

/** Read each superseded workbook on its own. Its rows have no identity in the current one. */
export async function earlierCopy(webId: string, workbook: string, instanceId: string) {
  const namespace = workbookMirrorName(webId, workbook);
  const active = workbookMirrorName(webId, workbook, instanceId);
  const owns = workbookInstances(webId, workbook);
  const suffix = ":retired";
  const earlier = (name: unknown): name is string =>
    typeof name === "string" &&
    (name === namespace + suffix ||
      (name.endsWith(suffix)
        ? owns(name.slice(0, -suffix.length))
        : name !== active && owns(name)));
  const names = await databases();
  if (names && !names.some(earlier)) return;
  const unlock = await holdCopy(namespace);
  try {
    // Browsers without database enumeration can use the account's registry.
    const listed =
      names ??
      (await inspect(namespace, async (registry) => {
        const archives: unknown = JSON.parse(
          String((await registry.get("retiredMirrors")) ?? "[]"),
        );
        const sources: unknown = await registry.get("retainedMirrors");
        return [
          ...(Array.isArray(archives) ? archives : []),
          ...(Array.isArray(sources) ? sources : []),
          await registry.get("activeMirror"),
        ];
      }));
    const { localCells } = await import("./recovery");
    const stores = new Set(listed.filter(earlier));
    // Retirement archives the Yjs document. The per-tab records stay in
    // the original instance, even when only its archive is in the registry.
    if (!names) {
      for (const name of stores) {
        if (!name.endsWith(suffix)) continue;
        const source = name.slice(0, -suffix.length);
        if (earlier(source)) stores.add(source);
      }
    }
    const instances = new Map<string, Map<string, string>>();
    for (const name of stores) {
      const archived = name.endsWith(suffix);
      const source = archived ? name.slice(0, -suffix.length) : name;
      // An unreadable copy must not hide the other ones.
      const entries = await inspect(name, async (mirror) => {
        const { cells } = await cellCopies(mirror);
        if (!archived) {
          // A viewer never prepares a new mirror. The old tab may have
          // stopped before archiving, leaving only its deltas and their base.
          const { coversUpdates, hasUnconfirmedLocalState } = await import("@jeswr/y-solid/local");
          const base = await mirror.get("retiredBase");
          if (base) {
            const { applyUpdate, encodeStateAsUpdate } = await import("yjs");
            const state = new Uint8Array(base);
            if (coversUpdates(state, [encodeStateAsUpdate(mirror.doc)])) return cells;
            applyUpdate(mirror.doc, state, mirror);
          } else if (!(await hasUnconfirmedLocalState(mirror))) return cells;
        }
        return localCells(mirror.doc).concat(cells);
      }).catch(() => []);
      if (!entries.length) continue;
      const rows = instances.get(source) ?? new Map<string, string>();
      for (const {
        client,
        clock,
        row: [sheet, cell, value],
      } of entries) {
        const id = `${client}:${clock}`;
        // Prefer the original address over a generic name from the archive.
        if (!archived || !rows.has(id)) rows.set(id, `${sheet} · ${cell}\n${value}`);
      }
      instances.set(source, rows);
    }
    const copies = Array.from(instances.values(), (rows) => [...rows.values()].join("\n\n"));
    if (copies.length) {
      const text = copies
        .map((copy, index) => (copies.length === 1 ? copy : `Copy ${index + 1}\n\n${copy}`))
        .join("\n\n");
      return { webId, workbook, text };
    }
  } finally {
    unlock();
  }
}

/**
 * A successful copy includes only the instance and edits visible when it was started.
 * A later edit in another tab, and pending edits in retired instances, still belong here.
 */
export async function clearCopiedEdits(
  webId: string,
  workbook: string,
  id: string,
  state: Uint8Array,
  records = new Map<string, string>(),
) {
  const namespace = workbookMirrorName(webId, workbook);
  const name = workbookMirrorName(webId, workbook, id);
  return whenCopyClosed(namespace, () =>
    inspect(name, async (mirror) => {
      const { coversUpdates } = await import("@jeswr/y-solid/local");
      const db: IDBDatabase = await mirror._db;
      return new Promise<boolean>((resolve, reject) => {
        const tx = db.transaction(["updates", "custom"], "readwrite");
        const updates = tx.objectStore("updates");
        const notes = tx.objectStore("custom");
        const metadata = notes.getAllKeys();
        const included = Array.from(records, ([key, text]) => ({ read: notes.get(key), text }));
        const all = updates.getAll();
        const keys = updates.getAllKeys();
        let cleared = false;
        keys.onsuccess = () => {
          // A replacement or a newer editor may now own a recovery state here.
          if (
            metadata.result.some(
              (key) => key !== "confirmed" && key !== "pending" && !records.has(key as string),
            )
          )
            return;
          if (included.some(({ read, text }) => read.result !== text)) return;
          if (keys.result.some((key) => !Number.isSafeInteger(key) || Number(key) <= 0)) return;
          if (!coversUpdates(state, all.result)) return;
          updates.clear();
          notes.delete("confirmed");
          notes.delete("pending");
          for (const key of records.keys()) notes.delete(key);
          cleared = true;
        };
        tx.oncomplete = () => resolve(cleared);
        tx.onabort = () => reject(tx.error);
      });
    }),
  );
}

/** Remove this device's copy of a workbook, unless it holds edits that were never sent. */
export async function clearSentCopy(webId: string, workbook: string): Promise<boolean> {
  const namespace = workbookMirrorName(webId, workbook);
  return whenCopyClosed(namespace, async () => {
    const { clearLocalMirrors, hasUnconfirmedLocalState } = await import("@jeswr/y-solid/local");
    const owns = workbookInstances(webId, workbook);
    const keep = async (mirror: import("@jeswr/y-solid/local").IndexeddbPersistence) =>
      !(await knownWorkbookStores(await mirror._db)) ||
      !!(await mirror.get("pending")) ||
      (await hasUnconfirmedLocalState(mirror));
    const { active, retired, unsent } = await inspect(namespace, async (registry) => ({
      active: await registry.get("activeMirror"),
      // Copies of earlier incarnations are kept only for the unsent edits in them.
      retired: String((await registry.get("retiredMirrors")) ?? "[]") !== "[]",
      unsent: await keep(registry),
    }));
    if (retired || unsent) return false;
    if (
      active !== undefined &&
      (typeof active !== "string" || !owns(active) || (await inspect(active, keep)))
    )
      return false;
    // An older tab may have left edits in a previous instance before it could
    // register an archive. Leave the workbook listed if cleanup cannot prove it safe.
    return clearLocalMirrors(namespace, owns).then(
      () => true,
      () => false,
    );
  });
}

/**
 * At sign-out, forget the other people's spreadsheets this account opened here. One with edits
 * that were never sent stays, listed and stored, for the next time this account signs in: this
 * device has the only copy of them.
 */
export async function forgetOthersWorkbooks({
  webId,
  storageUrl,
}: Pick<SuiteAccount, "webId" | "storageUrl">): Promise<void> {
  const listed = openedWorkbooks(webId).map(({ container }) => container);
  const stored = (await copied(webId)) ?? listed;
  for (const workbook of new Set([...listed, ...stored])) {
    if (workbook.startsWith(storageUrl)) continue;
    // Not listed as stored: most were only ever read, and leave no copy.
    const kept =
      stored.includes(workbook) && !(await clearSentCopy(webId, workbook).catch(() => false));
    if (!kept) forgetWorkbook(webId, workbook);
  }
}
