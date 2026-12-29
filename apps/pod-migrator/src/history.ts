// AUTHORED-BY GPT-6.3 Astra
import type { MoveJournal, MoveRow } from "./engine/record.js";
import { PauseError } from "./engine/retry.js";
import { optionDescriptions } from "./engine/translation.js";
import type { PodSide, Resolutions } from "./engine/types.js";
import type { AccountChoice } from "./ui/NewAccount.js";

/** Only identities, settings, versions and digests cross the storage boundary. */
type Identity = Pick<PodSide, "root" | "ownerWebId">;
export function accountPair(source: Identity, target: Identity) {
  return {
    key: JSON.stringify([source.root, source.ownerWebId, target.root, target.ownerWebId]),
    target: target.root,
  };
}
type Pair = ReturnType<typeof accountPair>;
export interface MoveOptions {
  destination: string;
  leaving: boolean;
  rewriteIris: boolean;
  rewriteWebId: boolean;
}
export interface SavedMove {
  pair: string;
  options: MoveOptions;
  id: string;
  revision: string;
  updatedAt: number;
  done: boolean;
  account: AccountChoice;
  exclusions: number;
  decisions: number;
  /** Only on the listing, never persisted. */
  unavailable?: true;
}
interface Item {
  sourceUrl: string;
  row?: MoveRow;
  excluded?: boolean;
  answers?: Resolutions;
}
export interface MoveChoices {
  account: AccountChoice;
  answers: Map<string, Resolutions>;
}
function decisionCount(answers: Map<string, Resolutions>): number {
  let count = 0;
  for (const values of answers.values())
    for (const value of Object.values(values)) {
      if (!Object.hasOwn(optionDescriptions, value)) throw new MissingChoices();
      count++;
    }
  return count;
}
export interface PreparedMove {
  id: string;
  options: MoveOptions;
  prior?: SavedMove;
  choices: MoveChoices;
  journal: MoveJournal;
  excluded: string[];
  run: (
    excluded: readonly string[],
    action: () => Promise<boolean>,
    choices?: MoveChoices,
  ) => Promise<SavedMove>;
}
export class RecordConflict extends Error {}
export class MissingChoices extends Error {
  constructor() {
    super("We couldn’t load your saved choices. Check what arrived before making a new plan.");
  }
}
const storageError = () =>
  new PauseError(
    "storage",
    "This browser couldn’t save the move. Make room for site data, then continue.",
  );
const changed = () => new RecordConflict("Another tab changed this move. Make a new plan.");
const key = (pair: Pair, options: MoveOptions) => [
  pair.key,
  JSON.stringify([options.destination, options.leaving, options.rewriteIris, options.rewriteWebId]),
];
// Arrays sort after strings in IndexedDB. Bound both ends to this one move or account pair.
const scope = (prefix: string, after?: string) =>
  IDBKeyRange.bound(
    after === undefined ? [prefix] : [prefix, after],
    [prefix, []],
    after !== undefined,
    true,
  );

async function database<T>(action: (db: IDBDatabase) => Promise<T>): Promise<T> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open("pod-migrator", 1);
    let blocked = false;
    open.onupgradeneeded = () => {
      open.result.createObjectStore("moves");
      open.result.createObjectStore("items");
    };
    open.onerror = open.onblocked = () => {
      blocked = true;
      reject(storageError());
    };
    open.onsuccess = () => {
      if (blocked) open.result.close();
      else resolve(open.result);
    };
  }).catch(() => {
    throw storageError();
  });
  db.onversionchange = () => db.close();
  try {
    return await action(db);
  } finally {
    db.close();
  }
}

/** Await the transaction's commit, not just the individual request's success. */
function transact<T = void>(
  db: IDBDatabase,
  stores: string[],
  mode: IDBTransactionMode,
  work: (tx: IDBTransaction) => IDBRequest<T> | undefined,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(stores, mode);
    tx.onabort = () => reject(storageError());
    try {
      const request = work(tx);
      tx.oncomplete = () => resolve(request?.result as T);
    } catch (error) {
      tx.abort();
      reject(error);
    }
  }).catch(() => {
    throw storageError();
  });
}

async function exclusive<T>(pair: Pair, action: (db: IDBDatabase) => Promise<T>): Promise<T> {
  if (!navigator.locks?.request)
    throw new RecordConflict(
      "This browser can’t keep two tabs from moving the same files. Use a newer browser.",
    );
  return navigator.locks.request(
    `pod-migrator:${pair.target}`,
    { mode: "exclusive", ifAvailable: true },
    async (lock) => {
      if (!lock)
        throw new RecordConflict(
          "Another tab is moving files to this pod. Continue there or close it first.",
        );
      return database(action);
    },
  );
}

/** Validate the choices before offering Continue and again under the lock
 * when making the plan. Only the planner needs to retain the receipts. */
async function readItems(
  db: IDBDatabase,
  found: SavedMove,
  previous?: Map<string, MoveRow>,
  excluded = new Set<string>(),
  answers = new Map<string, Resolutions>(),
) {
  if (!found.id) throw new MissingChoices();
  const limit = 512;
  let after: string | undefined;
  while (previous || found.exclusions || found.decisions) {
    const batch = await transact<Item[]>(db, ["items"], "readonly", (tx) =>
      tx.objectStore("items").getAll(scope(found.id, after), limit),
    );
    for (const item of batch) {
      if (item.row) previous?.set(item.sourceUrl, item.row);
      if (item.excluded) excluded.add(item.sourceUrl);
      if (item.answers) answers.set(item.sourceUrl, item.answers);
    }
    if (batch.length < limit) break;
    after = (batch[limit - 1] as Item).sourceUrl;
  }
  if (
    excluded.size !== found.exclusions ||
    (!found.done &&
      (decisionCount(answers) !== found.decisions ||
        typeof found.account?.registrations !== "boolean" ||
        typeof found.account.profile !== "boolean"))
  )
    throw new MissingChoices();
}

export async function listMoves(pair: Pair): Promise<SavedMove[]> {
  return database(async (db) => {
    const moves = await transact<SavedMove[]>(db, ["moves"], "readonly", (tx) =>
      tx.objectStore("moves").getAll(scope(pair.key)),
    );
    const here = moves.filter((move) => move.pair === pair.key);
    for (const move of here) {
      if (move.done) continue;
      try {
        await readItems(db, move);
      } catch (error) {
        if (!(error instanceof MissingChoices)) throw error;
        move.unavailable = true;
      }
    }
    return here.sort((a, b) => b.updatedAt - a.updatedAt);
  });
}

function current(db: IDBDatabase, pair: Pair, options: MoveOptions) {
  return transact<SavedMove | undefined>(db, ["moves"], "readonly", (tx) =>
    tx.objectStore("moves").get(key(pair, options)),
  );
}

export async function removeMove(pair: Pair, move: SavedMove) {
  if (move.pair !== pair.key) throw changed();
  await exclusive(pair, async (db) => {
    const found = await current(db, pair, move.options);
    if (found?.revision !== move.revision) throw changed();
    await transact(db, ["moves", "items"], "readwrite", (tx) => {
      tx.objectStore("moves").delete(key(pair, move.options));
      tx.objectStore("items").delete(scope(found.id));
      return undefined;
    });
  });
}

function receipt(row: MoveRow): MoveRow {
  const {
    sourceUrl,
    targetUrl,
    stage,
    acl,
    aclEtag,
    marker,
    etag,
    sourceVersion,
    hash,
    contentType,
    pending,
  } = row;
  return {
    sourceUrl,
    targetUrl,
    stage,
    acl,
    aclEtag,
    marker,
    etag,
    sourceVersion,
    hash,
    contentType,
    pending,
  };
}

export async function openMove(
  pair: Pair,
  settings: MoveOptions,
  expectedId?: string,
): Promise<PreparedMove> {
  const { destination, leaving, rewriteIris, rewriteWebId } = settings;
  const options = { destination, leaving, rewriteIris, rewriteWebId };
  const previous = new Map<string, MoveRow>();
  const excluded = new Set<string>();
  const answers = new Map<string, Resolutions>();
  const prior = await exclusive(pair, async (db) => {
    const found = await current(db, pair, options);
    // A retry must never turn a missing or replaced move into a fresh
    // plan with all files selected.
    if (expectedId && (found?.id !== expectedId || found.done)) throw new MissingChoices();
    if (!found) return;
    if (found.pair !== pair.key) throw new MissingChoices();
    await readItems(db, found, previous, excluded, answers);
    return found;
  });
  const id = prior?.id ?? crypto.randomUUID();
  const choices = { answers, account: prior?.account ?? { registrations: true, profile: false } };
  let active:
    | { db: IDBDatabase; chosen: Set<string>; answers: Map<string, Resolutions> }
    | undefined;
  const journal: MoveJournal = {
    previous,
    async put(row) {
      if (!active) throw changed();
      const { sourceUrl } = row;
      const { db, chosen, answers } = active;
      await transact(db, ["items"], "readwrite", (tx) => {
        tx.objectStore("items").put(
          {
            sourceUrl,
            row: receipt(row),
            excluded: chosen.has(sourceUrl),
            answers: answers.get(sourceUrl),
          },
          [id, sourceUrl],
        );
        return undefined;
      });
    },
  };
  return {
    id,
    options,
    journal,
    prior,
    choices,
    excluded: [...excluded],
    run: (leaveOut, action, selection = choices) =>
      exclusive(pair, async (db) => {
        // A plan may have sat on the review screen while a different tab finished.
        const latest = await current(db, pair, options);
        if (latest?.revision !== prior?.revision) throw changed();
        const chosen = new Set(leaveOut);
        const next = new Map<string, Resolutions>();
        for (const [url, values] of selection.answers) {
          const entries = Object.entries(values).filter(([, value]) =>
            Object.hasOwn(optionDescriptions, value),
          );
          if (entries.length) next.set(url, Object.fromEntries(entries));
        }
        const saved: SavedMove = {
          id,
          pair: pair.key,
          options,
          revision: crypto.randomUUID(),
          updatedAt: Date.now(),
          done: false,
          exclusions: chosen.size,
          decisions: decisionCount(next),
          account: {
            registrations: selection.account.registrations,
            profile: selection.account.profile,
          },
        };
        await transact(db, ["moves", "items"], "readwrite", (tx) => {
          tx.objectStore("moves").put(saved, key(pair, options));
          const items = tx.objectStore("items");
          for (const sourceUrl of new Set([
            ...excluded,
            ...chosen,
            ...answers.keys(),
            ...next.keys(),
          ])) {
            const values = next.get(sourceUrl);
            if (
              chosen.has(sourceUrl) === excluded.has(sourceUrl) &&
              JSON.stringify(values) === JSON.stringify(answers.get(sourceUrl))
            )
              continue;
            const row = previous.get(sourceUrl);
            if (!row && !chosen.has(sourceUrl) && !values) items.delete([id, sourceUrl]);
            else
              items.put({ sourceUrl, row, excluded: chosen.has(sourceUrl), answers: values }, [
                id,
                sourceUrl,
              ]);
          }
          return undefined;
        });
        active = { db, chosen, answers: next };
        try {
          saved.done = await action();
        } finally {
          active = undefined;
        }
        await transact(db, ["moves"], "readwrite", (tx) => {
          tx.objectStore("moves").put(saved, key(pair, options));
          return undefined;
        });
        return saved;
      }),
  };
}
