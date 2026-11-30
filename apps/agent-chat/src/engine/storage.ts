// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06f-b)
import type { ActivityEntry, Chat } from "./types.js";

export class GenerationConflict extends Error {}
const STORE = "session";
const LEGACY_KEY = "current";
const CHAT_KEY = "engine-chat";

function databaseName(demoMode: boolean): string {
  return demoMode ? "errand-simulated" : "errand";
}

function connectToDatabase(demoMode: boolean, factory?: Pick<IDBFactory, "open">) {
  let database: Promise<IDBDatabase> | undefined;
  const connect = () => {
    database ??= new Promise<IDBDatabase>((resolve, reject) => {
      const request = (factory ?? globalThis.indexedDB).open(databaseName(demoMode), 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE);
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error("Errand storage is blocked"));
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          db.close();
          database = undefined;
        };
        resolve(db);
      };
    });
    return database;
  };

  return connect;
}

export type PeerEvent = "stop" | "reset" | "save-failed";

export interface SessionPeers {
  acquire(onHandover?: () => void): Promise<boolean>;
  listen(receive: (event: PeerEvent) => void): void;
  publish(event: PeerEvent, otherMode?: boolean): void;
  close?(): void;
}

export function browserPeers(demoMode: boolean): SessionPeers {
  const name = `${databaseName(demoMode)}-engine`;
  const pending = new AbortController();
  let release = () => {};
  let channel: BroadcastChannel | undefined;
  try {
    channel = new BroadcastChannel("errand-engine-session");
  } catch {
    // Generation checks still protect writes when the browser cannot broadcast.
  }
  return {
    acquire: (onHandover) =>
      new Promise<boolean>((resolve) => {
        const locks = globalThis.navigator?.locks;
        if (!locks) {
          resolve(false);
          return;
        }
        void locks
          .request(name, { mode: "exclusive", ifAvailable: true }, (lock) => {
            resolve(lock !== null);
            // The browser releases the lock when this window or worker is destroyed.
            if (pending.signal.aborted) return;
            if (lock)
              return new Promise<void>((done) => {
                release = done;
              });
            if (onHandover) {
              void locks
                .request(name, { mode: "exclusive", signal: pending.signal }, () => {
                  onHandover();
                  return new Promise<void>((done) => {
                    release = done;
                  });
                })
                .catch(() => undefined);
            }
          })
          .catch(() => resolve(false));
      }),
    listen: (receive) => {
      channel?.addEventListener("message", ({ data }) => {
        if (data?.demoMode !== demoMode) return;
        const event = data.event;
        if (event === "stop" || event === "reset" || event === "save-failed") receive(event);
      });
    },
    publish: (event, otherMode = false) =>
      channel?.postMessage({ demoMode: otherMode ? !demoMode : demoMode, event }),
    close: () => {
      pending.abort();
      release();
      channel?.close();
    },
  };
}

type Check = (value: unknown) => boolean;
const string: Check = (value) => typeof value === "string";
const bool: Check = (value) => typeof value === "boolean";
const count: Check = (value) =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const optional =
  (check: Check): Check =>
  (value) =>
    value === undefined || check(value);
const list =
  (of: Check): Check =>
  (value) =>
    Array.isArray(value) && value.every(of);
const strings = list(string);
const fields = (value: unknown): Record<string, unknown> | undefined =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
const ENGINE_KEY = "engine";
const CONTROL_KEY = "engine-control";
const LEDGER_PREFIX = "engine-ledger:";
const PAYMENT_PREFIX = "engine-payment:";
export const LEDGER_CHECKPOINT_INTERVAL = 1_024;
const ledgerRange = () => IDBKeyRange.bound(LEDGER_PREFIX, "engine-ledger;", false, true);
const paymentRange = () => IDBKeyRange.bound(PAYMENT_PREFIX, "engine-payment;", false, true);
const ledgerKey = (runtime: string, seq: number) =>
  `${LEDGER_PREFIX}${JSON.stringify([runtime, seq])}`;

interface EngineControl {
  readonly generation: number;
  readonly checkpoint?: number;
  readonly principalKid?: string;
  readonly halted?: boolean;
  readonly stopped?: boolean;
  readonly interrupted?: boolean;
  readonly stops?: readonly string[];
}

function readEngineControl(raw: Record<string, unknown> | undefined): EngineControl | undefined {
  if (
    raw &&
    count(raw.generation) &&
    optional(count)(raw.checkpoint) &&
    optional(string)(raw.principalKid) &&
    optional(bool)(raw.interrupted) &&
    optional(bool)(raw.halted) &&
    optional(bool)(raw.stopped) &&
    optional(strings)(raw.stops) &&
    (raw.checkpoint === undefined || Number(raw.checkpoint) <= Number(raw.generation))
  )
    return raw as unknown as EngineControl;
}

export interface StoredEngine {
  readonly generation: number;
  readonly principalKid?: string;
  readonly legacy?: boolean;
  readonly snapshot?: unknown;
  readonly invalid: boolean;
  readonly halted: boolean;
  readonly stopped: boolean;
  readonly interrupted: boolean;
  readonly stops: readonly string[];
}

interface LedgerRow {
  readonly seq: number;
}

interface Checkpoint {
  readonly principal: { readonly kid: string };
  readonly stopped: boolean;
  readonly runtimes: Readonly<Record<string, { state?: string; entries: readonly LedgerRow[] }>>;
  readonly paymentTransfers?: readonly { readonly sequence: number }[];
}

export interface SavedChat {
  readonly chats: readonly Chat[];
  readonly activity: readonly ActivityEntry[];
  readonly activeChat: string;
  readonly usedLive?: boolean;
}

export interface EngineStorage {
  load(): Promise<StoredEngine>;
  /** Load the verified runtime's retained suffix when a ledger checkpoint is available. */
  loadCheckpoint?(): Promise<StoredEngine>;
  /** Read the fictional payment journal only when the provider has a new order to settle. */
  loadPayments?(): Promise<readonly unknown[]>;
  /** Read control and checkpoint metadata without loading the history. */
  loadControl(): Promise<StoredEngine>;
  /** Read the control generation without cloning the checkpoint after a commit. */
  loadGeneration?(): Promise<number>;
  begin(expected: number): Promise<void>;
  commit<T extends Checkpoint>(checkpoint: T, expected: number): Promise<number>;
  halt(expected: number): Promise<number>;
  queueStop(instruction: string, expected: number): Promise<number>;
  clear(expected?: number, control?: { halted?: boolean; stopped?: boolean }): Promise<number>;
  clearOtherMode(): Promise<void>;
  clearLegacy?(): Promise<void>;
  loadChat?(kid: string): Promise<SavedChat | undefined>;
  saveChat?(kid: string, chat: SavedChat): Promise<void>;
}

function nextGeneration(generation: number): number {
  if (!Number.isSafeInteger(generation + 1)) throw new Error("Errand storage generation exhausted");
  return generation + 1;
}

function restoreLedgerRows(
  snapshot: Record<string, unknown>,
  keys: IDBValidKey[],
  rows: unknown[],
): Record<string, unknown> | undefined {
  const runtimes = fields(snapshot.runtimes);
  if (!runtimes || keys.length !== rows.length) return undefined;
  const entries = new Map<string, LedgerRow[]>();
  for (const [id, runtime] of Object.entries(runtimes)) {
    const data = fields(runtime);
    if (!data || Object.hasOwn(data, "entries")) return undefined;
    entries.set(id, []);
  }
  for (const [i, key] of keys.entries()) {
    if (typeof key !== "string" || !key.startsWith(LEDGER_PREFIX)) return undefined;
    const row = fields(rows[i]);
    if (!row || typeof row.seq !== "number" || !count(row.seq) || row.seq === 0) return undefined;
    const parts: unknown = JSON.parse(key.slice(LEDGER_PREFIX.length));
    if (!Array.isArray(parts) || typeof parts[0] !== "string") return undefined;
    const id = parts[0];
    const ledger = entries.get(id);
    if (!ledger || key !== ledgerKey(id, row.seq)) return undefined;
    ledger.push(row as typeof row & LedgerRow);
  }
  return {
    ...snapshot,
    runtimes: Object.fromEntries(
      Object.entries(runtimes).map(([id, runtime]) => [
        id,
        { ...fields(runtime), entries: entries.get(id)?.sort((a, b) => a.seq - b.seq) },
      ]),
    ),
  };
}

function ledgerSuffix(snapshot: Record<string, unknown> | undefined) {
  const runtimes = fields(snapshot?.runtimes);
  if (snapshot?.version !== 3 || !runtimes) return;
  if (!Object.values(runtimes).some((runtime) => fields(runtime)?.ledgerFrom !== undefined)) return;
  return Object.entries(runtimes).map(([id, runtime]) => {
    const data = fields(runtime);
    const from = data?.ledgerFrom ?? 1;
    const through = data?.ledgerThrough;
    if (
      typeof from !== "number" ||
      !count(from) ||
      from === 0 ||
      typeof through !== "number" ||
      !count(through) ||
      through < from ||
      through - from >= LEDGER_CHECKPOINT_INTERVAL
    )
      throw new Error("Invalid retained ledger bounds");
    return { id, from, through };
  });
}

/** Runtime checkpoints have their own rows, independent of the legacy gate snapshot. */
export function indexedDbEngineStorage(
  demoMode: boolean,
  factory?: Pick<IDBFactory, "open">,
): EngineStorage {
  const connect = connectToDatabase(demoMode, factory);

  async function read<T>(requestFor: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    const db = await connect();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, "readonly");
      const request = requestFor(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error);
    });
  }

  async function transaction<T>(
    mode: IDBTransactionMode,
    use: (saved: StoredEngine, control: EngineControl, store: IDBObjectStore) => T,
    includeLedger: boolean | "checkpoint" = false,
  ): Promise<T> {
    const db = await connect();
    return new Promise<T>((resolve, reject) => {
      const tx = db.transaction(
        STORE,
        mode,
        mode === "readwrite" ? { durability: "strict" } : undefined,
      );
      const store = tx.objectStore(STORE);
      const checkpointRead = store.get(ENGINE_KEY);
      const controlRead = store.get(CONTROL_KEY);
      const old = includeLedger ? store.get(LEGACY_KEY) : undefined;
      const reads = [checkpointRead, controlRead, ...(old ? [old] : [])];
      let remaining = reads.length;
      let result: T;
      const fail = (error: unknown) => {
        reject(error);
        tx.abort();
      };
      const ready = () => {
        if (--remaining) return;
        try {
          const row = fields(checkpointRead.result);
          const raw = fields(controlRead.result);
          const parsed = readEngineControl(raw);
          const control = parsed ?? { generation: 0 };
          const snapshot = fields(row?.snapshot);
          const invalid =
            (parsed === undefined && controlRead.result !== undefined) ||
            (checkpointRead.result === undefined
              ? control.checkpoint !== undefined
              : !snapshot ||
                control.checkpoint === undefined ||
                snapshot.generation !== control.checkpoint ||
                fields(snapshot.principal)?.kid !== control.principalKid);
          const finish = (restored: unknown, invalid: boolean) => {
            try {
              result = use(
                {
                  generation: control.generation,
                  principalKid: control.principalKid,
                  legacy: old?.result !== undefined,
                  snapshot: restored,
                  invalid,
                  halted: control.halted === true,
                  stopped: raw?.stopped === true,
                  interrupted: control.interrupted === true,
                  stops: control.stops ?? [],
                },
                control,
                store,
              );
            } catch (error) {
              fail(error);
            }
          };
          if (invalid || !includeLedger) {
            finish(row?.snapshot, invalid);
            return;
          }
          function restore(keys: IDBValidKey[], entries: unknown[]) {
            if (snapshot?.version !== 3) {
              finish(row?.snapshot, keys.length !== 0);
              return;
            }
            let restored: Record<string, unknown> | undefined;
            try {
              restored = restoreLedgerRows(snapshot, keys, entries);
            } catch {
              // Invalid ledger rows use the existing discarded-checkpoint path.
            }
            finish(restored ?? row?.snapshot, restored === undefined);
          }
          if (includeLedger === "checkpoint") {
            let suffix: ReturnType<typeof ledgerSuffix>;
            try {
              suffix = ledgerSuffix(snapshot);
            } catch {
              finish(row?.snapshot, true);
              return;
            }
            if (suffix) {
              const keys = suffix.flatMap(({ id, from, through }) =>
                Array.from({ length: through - from + 1 }, (_, index) =>
                  ledgerKey(id, from + index),
                ),
              );
              // Read only the retained rows. A row after a runtime's saved end, or a missing
              // retained row, uses the discard path; older rows are not walked.
              const after = suffix.map(({ id, through }) => store.get(ledgerKey(id, through + 1)));
              const entries = keys.map((key) => store.get(key));
              let remaining = entries.length + after.length;
              const loaded = () => {
                if (--remaining) return;
                if (after.every((request) => request.result === undefined))
                  restore(
                    keys,
                    entries.map((request) => request.result),
                  );
                else finish(row?.snapshot, true);
              };
              for (const request of [...after, ...entries]) request.onsuccess = loaded;
              return;
            }
          }
          const keys = store.getAllKeys(ledgerRange());
          const entries = store.getAll(ledgerRange());
          let remaining = 2;
          keys.onsuccess = entries.onsuccess = () => {
            if (!--remaining) restore(keys.result, entries.result);
          };
        } catch (error) {
          fail(error);
        }
      };
      for (const read of reads) read.onsuccess = ready;
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(tx.error ?? new Error("Errand transaction aborted"));
    });
  }

  function write<T>(
    expected: number | undefined,
    use: (saved: StoredEngine, control: EngineControl, store: IDBObjectStore) => T,
  ): Promise<T> {
    return transaction("readwrite", (saved, control, store) => {
      if (expected !== undefined && expected !== control.generation) throw new GenerationConflict();
      return use(saved, control, store);
    });
  }

  return {
    clearLegacy: () =>
      write(undefined, (_saved, _control, store) => {
        store.delete(LEGACY_KEY);
      }),
    loadChat: async (kid) => {
      const row = fields(await read((store) => store.get(CHAT_KEY)));
      return row?.kid === kid ? (row.chat as SavedChat | undefined) : undefined;
    },
    saveChat: (kid, chat) =>
      write(undefined, (saved, _control, store) => {
        if (saved.invalid || saved.halted || saved.principalKid !== kid)
          throw new GenerationConflict();
        store.put({ kid, chat }, CHAT_KEY);
      }),
    load: () => transaction("readonly", (saved) => saved, true),
    loadCheckpoint: () => transaction("readonly", (saved) => saved, "checkpoint"),
    loadPayments: () => read((store) => store.getAll(paymentRange())),
    loadControl: () => transaction("readonly", (saved) => saved),
    loadGeneration: async () =>
      readEngineControl(fields(await read((store) => store.get(CONTROL_KEY))))?.generation ?? 0,
    begin: (expected) =>
      write(expected, (saved, control, store) => {
        if (saved.halted || saved.invalid || saved.stops.length) throw new GenerationConflict();
        store.put({ ...control, interrupted: true }, CONTROL_KEY);
      }),
    commit: (checkpoint, expected) =>
      write(expected, (saved, _control, store) => {
        if (saved.halted || saved.invalid) throw new GenerationConflict();
        const previous = saved.snapshot as (Checkpoint & { version: number }) | undefined;
        const generation = nextGeneration(expected);
        const runtimes = Object.fromEntries(
          Object.entries(checkpoint.runtimes).map(([id, { entries, ...delta }]) => {
            const prior = previous?.runtimes[id];
            const state = delta.state ?? prior?.state;
            if (state === undefined) throw new Error("Missing runtime state at checkpoint");
            // Older engine checkpoints stored their history inline. Move it once, atomically.
            if (previous?.version === 2) {
              for (const entry of prior?.entries ?? []) store.add(entry, ledgerKey(id, entry.seq));
            }
            for (const entry of entries) store.add(entry, ledgerKey(id, entry.seq));
            return [id, { ...delta, state }];
          }),
        );
        const { stopped, paymentTransfers, ...data } = checkpoint;
        for (const transfer of paymentTransfers ?? [])
          store.add(transfer, `${PAYMENT_PREFIX}${transfer.sequence}`);
        const snapshot = { ...data, runtimes, version: 3, generation };
        store.put({ snapshot }, ENGINE_KEY);
        store.put(
          { generation, checkpoint: generation, principalKid: snapshot.principal.kid, stopped },
          CONTROL_KEY,
        );
        return generation;
      }),
    halt: (expected) =>
      write(expected, (_saved, control, store) => {
        const generation = nextGeneration(control.generation);
        store.put({ ...control, generation, halted: true, interrupted: false }, CONTROL_KEY);
        return generation;
      }),
    queueStop: (instruction, expected) =>
      write(expected, (saved, control, store) => {
        if (saved.invalid || saved.halted || !saved.snapshot) throw new GenerationConflict();
        const generation = nextGeneration(control.generation);
        store.put({ ...control, generation, stops: [...saved.stops, instruction] }, CONTROL_KEY);
        return generation;
      }),
    clear: (expected, { halted = false, stopped = false } = {}) =>
      write(expected, (_saved, control, store) => {
        const generation = nextGeneration(control.generation);
        store.delete(ENGINE_KEY);
        store.delete(CHAT_KEY);
        store.delete(LEGACY_KEY);
        store.delete(ledgerRange());
        store.delete(paymentRange());
        store.put({ generation, halted, stopped }, CONTROL_KEY);
        return generation;
      }),
    clearOtherMode: async () => {
      await indexedDbEngineStorage(!demoMode, factory).clear();
    },
  };
}
