// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06f-b)
import type { AppMode } from "./mode.js";
import type { ActivityEntry, Chat } from "./types.js";

export class GenerationConflict extends Error {}
const STORE = "session";
const LEGACY_KEY = "current";
const CHAT_KEY = "engine-chat";
const OWNER_KEY = "engine-owner";
export const CHAT_SAVE_TIMEOUT_MS = 5_000;
export const TAKEOVER_RETRY_MS = 250;
export const TAKEOVER_LEASE_MS = 2_000;
export const CHAT_HANDOVER_FAILED = "The outgoing tab could not save its chat.";
export const IN_MEMORY = "This session will not be kept.";

export async function withChatSaveDeadline<T>(
  save: (signal: AbortSignal) => Promise<T>,
  controller = new AbortController(),
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const error = new Error(CHAT_HANDOVER_FAILED);
      controller.abort(error);
      reject(error);
    }, CHAT_SAVE_TIMEOUT_MS);
  });
  try {
    return await Promise.race([save(controller.signal), deadline]);
  } finally {
    clearTimeout(timer);
  }
}

function databaseName(mode: AppMode | boolean): string {
  if (import.meta.env.MODE === "real" && mode === "test-real") return "errand-test-real";
  return mode === true || mode === "demo" ? "errand-simulated" : "errand";
}

function connectToDatabase(mode: AppMode | boolean, factory?: Pick<IDBFactory, "open">) {
  let database: Promise<IDBDatabase> | undefined;
  const connect = () => {
    database ??= new Promise<IDBDatabase>((resolve, reject) => {
      const request = (factory ?? globalThis.indexedDB).open(databaseName(mode), 1);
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

interface TestRealRecords {
  get<T>(key: string): Promise<T | undefined>;
  list<T>(prefix: string): Promise<T[]>;
  put(key: string, value: unknown): Promise<unknown>;
  delete(key: string): Promise<unknown>;
  deleteAll(prefix: string): Promise<unknown>;
}

export type TestRealTransaction = <T>(
  mode: IDBTransactionMode,
  run: (records: TestRealRecords) => Promise<T>,
) => Promise<T>;

/** Use one IndexedDB transaction for all keys in a payment mutation. */
export function testRealTransaction(factory?: Pick<IDBFactory, "open">): TestRealTransaction {
  const connect = connectToDatabase("test-real", factory);
  return async <T>(mode: IDBTransactionMode, run: (records: TestRealRecords) => Promise<T>) => {
    if (import.meta.env.MODE !== "real") throw new Error("Test wallet storage is unavailable.");
    const tx = (await connect()).transaction(STORE, mode, { durability: "strict" });
    const store = tx.objectStore(STORE);
    const request = <R>(operation: IDBRequest<R>) =>
      new Promise<R>((resolve, reject) => {
        operation.onsuccess = () => resolve(operation.result);
        operation.onerror = () => reject(new Error("Test payment storage request failed."));
      });
    const done = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(new Error("Test payment storage transaction failed."));
    });
    void done.catch(() => {});
    try {
      const result = await run({
        get: (key) => request(store.get(key)),
        list: (prefix) => request(store.getAll(IDBKeyRange.bound(prefix, `${prefix}\uffff`))),
        put: (key, value) => request(store.put(value, key)),
        delete: (key) => request(store.delete(key)),
        deleteAll: (prefix) => request(store.delete(IDBKeyRange.bound(prefix, `${prefix}\uffff`))),
      });
      await done;
      return result;
    } catch {
      try {
        tx.abort();
      } catch {
        // IndexedDB may already have aborted the transaction.
      }
      throw new Error("Test payment storage is unavailable.");
    }
  };
}

export type PeerEvent = "stop" | "reset" | "save-failed";

export interface TakeoverRequest {
  isCurrent(): boolean;
  yieldLock(): void;
}

export interface SessionPeers {
  acquire(
    onHandover?: () => void,
    onTakeover?: (request: TakeoverRequest) => void,
  ): Promise<boolean>;
  requestTakeover?(request: boolean): void;
  withOtherModeLock?(clear: () => Promise<void>): Promise<void>;
  listen(receive: (event: PeerEvent) => void): void;
  publish(event: PeerEvent, otherMode?: boolean): void;
  close?(): void;
}

export function browserPeers(mode: AppMode | boolean): SessionPeers {
  const name = `${databaseName(mode)}-engine`;
  const demoMode = mode === true || mode === "demo";
  const isolated = import.meta.env.MODE === "real" && mode === "test-real";
  const pending = new AbortController();
  const tab = crypto.randomUUID();
  let waiting = false;
  let release: (() => void) | undefined;
  let takeoverRequested = false;
  let retry: ReturnType<typeof setInterval> | undefined;
  let latest: { tab: string; expires: number } | undefined;
  let channel: BroadcastChannel | undefined;
  try {
    channel = new BroadcastChannel(isolated ? `${name}-session` : "errand-engine-session");
  } catch {
    // Generation checks still protect writes when the browser cannot broadcast.
  }
  const ask = () => channel?.postMessage({ demoMode, event: "takeover", tab });
  const askWhileWaiting = () => {
    if (!takeoverRequested || !waiting || !channel || retry !== undefined) return;
    retry = setInterval(ask, TAKEOVER_RETRY_MS);
    retry.unref?.();
    ask();
  };
  const cancel = () => {
    if (retry === undefined) return;
    clearInterval(retry);
    retry = undefined;
    channel?.postMessage({ demoMode, event: "takeover-cancelled", tab });
  };
  return {
    acquire: (onHandover, onTakeover) =>
      new Promise<boolean>((resolve) => {
        const locks = globalThis.navigator?.locks;
        if (!locks) {
          resolve(false);
          return;
        }
        const hold = () =>
          new Promise<void>((done) => {
            takeoverRequested = false;
            cancel();
            release = done;
          });
        const waitForLock = () => {
          if (!onHandover || pending.signal.aborted) return;
          waiting = true;
          void locks
            .request(name, { mode: "exclusive", signal: pending.signal }, (lock) => {
              waiting = false;
              if (!lock || pending.signal.aborted) return;
              const held = hold();
              onHandover();
              return held;
            })
            .catch(() => {
              waiting = false;
              cancel();
            });
          askWhileWaiting();
        };
        channel?.addEventListener("message", ({ data }) => {
          const current = release;
          if (!current || data?.demoMode !== demoMode || typeof data.tab !== "string") return;
          const requester = data.tab;
          if (data.event === "takeover-cancelled" && latest?.tab === requester) latest = undefined;
          if (data.event !== "takeover") return;
          latest = { tab: requester, expires: Date.now() + TAKEOVER_LEASE_MS };
          onTakeover?.({
            isCurrent: () =>
              current === release &&
              latest !== undefined &&
              latest.tab === requester &&
              latest.expires > Date.now(),
            yieldLock: () => {
              if (current !== release) return;
              latest = undefined;
              release = undefined;
              current();
              waitForLock();
            },
          });
        });
        void locks
          .request(name, { mode: "exclusive", ifAvailable: true }, (lock) => {
            resolve(lock !== null);
            // The browser releases the lock when this window or worker is destroyed.
            if (pending.signal.aborted) return;
            if (lock) return hold();
            waitForLock();
          })
          .catch(() => resolve(false));
      }),
    requestTakeover: (request) => {
      // A focus received just before release becomes a request once this tab is queued.
      takeoverRequested = request;
      if (request) askWhileWaiting();
      else cancel();
    },
    withOtherModeLock: isolated
      ? undefined
      : (clear) =>
          navigator.locks.request(
            `${databaseName(!demoMode)}-engine`,
            { mode: "exclusive", ifAvailable: true },
            (lock) => {
              if (!lock) throw new Error("Close Errand in the other mode to start over.");
              return clear();
            },
          ),
    listen: (receive) => {
      channel?.addEventListener("message", ({ data }) => {
        if (data?.demoMode !== demoMode) return;
        const event = data.event;
        if (event === "stop" || event === "reset" || event === "save-failed") receive(event);
      });
    },
    publish: (event, otherMode = false) => {
      if (!isolated || !otherMode)
        channel?.postMessage({ demoMode: otherMode ? !demoMode : demoMode, event });
    },
    close: () => {
      pending.abort();
      cancel();
      release?.();
      release = undefined;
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
// Device key IDs are SHA-256 JWK thumbprints encoded as unpadded base64url.
const DEVICE_KID = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/;
const ENGINE_KEY = "engine";
const CONTROL_KEY = "engine-control";
const LEDGER_PREFIX = "engine-ledger:";
const PAYMENT_PREFIX = "engine-payment:";
export const LEDGER_CHECKPOINT_INTERVAL = 1_024;
const ledgerRange = () => IDBKeyRange.bound(LEDGER_PREFIX, "engine-ledger;", false, true);
const paymentRange = () => IDBKeyRange.bound(PAYMENT_PREFIX, "engine-payment;", false, true);
const runtimeLedgerPrefix = (runtime: string) => `${LEDGER_PREFIX}[${JSON.stringify(runtime)},`;
const ledgerKey = (runtime: string, seq: number) => `${runtimeLedgerPrefix(runtime)}${seq}]`;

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
  readonly ownerGeneration?: number;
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
  acquireOwnership(): Promise<number>;
  load(): Promise<StoredEngine>;
  /** Load the verified runtime's retained suffix when a ledger checkpoint is available. */
  loadCheckpoint?(): Promise<StoredEngine>;
  /** Read one runtime's rows for independent verification during Stop recovery. */
  loadRuntimeLedger?(
    runtime: string,
    bounds?: { from: number; through: number },
  ): Promise<readonly unknown[]>;
  /** Read the fictional payment journal only when the provider has a new order to settle. */
  loadPayments?(): Promise<readonly unknown[]>;
  /** Read control and checkpoint metadata without loading the history. */
  loadControl(): Promise<StoredEngine>;
  /** Read the control generation without cloning the checkpoint after a commit. */
  loadGeneration?(): Promise<number>;
  begin(expected: number, owner: number | undefined): Promise<void>;
  commit<T extends Checkpoint>(
    checkpoint: T,
    expected: number,
    owner: number | undefined,
  ): Promise<number>;
  halt(expected: number, owner: number | undefined): Promise<number>;
  queueStop(instruction: string, expected: number): Promise<number>;
  clear(
    expected: number | undefined,
    control: { halted?: boolean; stopped?: boolean } | undefined,
    owner: number | undefined,
  ): Promise<number>;
  clearOtherMode(): Promise<void>;
  clearLegacy?(owner: number | undefined): Promise<void>;
  loadChat?(kid: string, owner?: number): Promise<SavedChat | undefined>;
  saveChat?(
    kid: string,
    chat: SavedChat,
    signal: AbortSignal | undefined,
    owner: number,
  ): Promise<void>;
}

function readOwner(value: unknown): number | undefined {
  if (value === undefined) return;
  if (typeof value !== "number" || !count(value) || value === 0)
    throw new Error("Invalid Errand owner generation");
  return value;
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

function readLedgerRows(
  store: IDBObjectStore,
  snapshot: Record<string, unknown> | undefined,
  includeLedger: true | "checkpoint",
) {
  let suffix: ReturnType<typeof ledgerSuffix>;
  try {
    suffix = includeLedger === "checkpoint" ? ledgerSuffix(snapshot) : undefined;
  } catch {
    return Promise.resolve(undefined);
  }
  return new Promise<{ keys: IDBValidKey[]; entries: unknown[] } | undefined>((resolve) => {
    if (suffix) {
      const keys = suffix.flatMap(({ id, from, through }) =>
        Array.from({ length: through - from + 1 }, (_, index) => ledgerKey(id, from + index)),
      );
      // A missing retained row or a row past a saved tip invalidates the snapshot.
      // Older rows stay on disk until a history read asks for them.
      const after = suffix.map(({ id, through }) => store.get(ledgerKey(id, through + 1)));
      const entries = keys.map((key) => store.get(key));
      let remaining = entries.length + after.length;
      const loaded = () => {
        if (--remaining) return;
        resolve(
          after.every((request) => request.result === undefined)
            ? { keys, entries: entries.map((request) => request.result) }
            : undefined,
        );
      };
      for (const request of [...after, ...entries]) request.onsuccess = loaded;
      return;
    }
    const keys = store.getAllKeys(ledgerRange());
    const entries = store.getAll(ledgerRange());
    let remaining = 2;
    keys.onsuccess = entries.onsuccess = () => {
      if (!--remaining) resolve({ keys: keys.result, entries: entries.result });
    };
  });
}

/** Runtime checkpoints have their own rows, independent of the legacy gate snapshot. */
export function indexedDbEngineStorage(
  mode: AppMode | boolean,
  factory?: Pick<IDBFactory, "open">,
): EngineStorage {
  const connect = connectToDatabase(mode, factory);

  async function read<T>(requestFor: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    const db = await connect();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, "readonly");
      const request = requestFor(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error);
    });
  }

  async function transact<T, Reads extends readonly IDBRequest[]>(
    mode: IDBTransactionMode,
    read: (store: IDBObjectStore) => Reads,
    use: (reads: Reads, store: IDBObjectStore) => T | Promise<T>,
    signal?: AbortSignal,
  ): Promise<T> {
    const db = await connect();
    signal?.throwIfAborted();
    return new Promise<T>((resolve, reject) => {
      const tx = db.transaction(
        STORE,
        mode,
        mode === "readwrite" ? { durability: "strict" } : undefined,
      );
      const store = tx.objectStore(STORE);
      const abort = () => {
        try {
          tx.abort();
        } catch {
          // IndexedDB can finish the transaction before dispatching its completion event.
        }
      };
      signal?.addEventListener("abort", abort, { once: true });
      const reads = read(store);
      let remaining = reads.length;
      let result: T | Promise<T>;
      const fail = (error: unknown) => {
        reject(error);
        abort();
      };
      const ready = () => {
        if (--remaining) return;
        try {
          result = use(reads, store);
          if (result instanceof Promise) void result.catch(fail);
        } catch (error) {
          fail(error);
        }
      };
      for (const read of reads) read.onsuccess = ready;
      tx.oncomplete = () => {
        signal?.removeEventListener("abort", abort);
        resolve(result);
      };
      tx.onabort = () => {
        signal?.removeEventListener("abort", abort);
        reject(tx.error ?? new Error("Errand transaction aborted"));
      };
    });
  }

  function transaction<T>(
    mode: IDBTransactionMode,
    use: (saved: StoredEngine, control: EngineControl, store: IDBObjectStore) => T,
    includeLedger: boolean | "checkpoint" = false,
    fence?: { owner: number | undefined },
    signal?: AbortSignal,
  ): Promise<T> {
    return transact(
      mode,
      (store) =>
        [
          store.get(OWNER_KEY),
          store.get(ENGINE_KEY),
          store.get(CONTROL_KEY),
          ...(includeLedger ? ([store.get(LEGACY_KEY)] as const) : ([] as const)),
        ] as const,
      ([ownerRead, checkpointRead, controlRead, old], store) => {
        const ownerGeneration = readOwner(ownerRead.result);
        if (fence && (fence.owner === undefined || ownerGeneration !== fence.owner))
          throw new GenerationConflict();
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
        const finish = (restored: unknown, invalid: boolean) =>
          use(
            {
              generation: control.generation,
              ownerGeneration,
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
        if (invalid || !includeLedger) return finish(row?.snapshot, invalid);
        return readLedgerRows(store, snapshot, includeLedger).then((rows) => {
          if (!rows) return finish(row?.snapshot, true);
          if (snapshot?.version !== 3) return finish(row?.snapshot, rows.keys.length !== 0);
          let restored: Record<string, unknown> | undefined;
          try {
            restored = restoreLedgerRows(snapshot, rows.keys, rows.entries);
          } catch {
            // Invalid ledger rows use the discarded-checkpoint path.
          }
          return finish(restored ?? row?.snapshot, restored === undefined);
        });
      },
      signal,
    );
  }

  function write<T>(
    expected: number | undefined,
    use: (saved: StoredEngine, control: EngineControl, store: IDBObjectStore) => T,
    fence?: { owner: number | undefined },
  ): Promise<T> {
    return transaction(
      "readwrite",
      (saved, control, store) => {
        if (expected !== undefined && expected !== control.generation)
          throw new GenerationConflict();
        return use(saved, control, store);
      },
      false,
      fence,
    );
  }

  return {
    acquireOwnership: () =>
      transact(
        "readwrite",
        (store) => [store.get(OWNER_KEY)] as const,
        ([ownerRead], store) => {
          const owner = nextGeneration(readOwner(ownerRead.result) ?? 0);
          store.put(owner, OWNER_KEY);
          return owner;
        },
      ),
    clearLegacy: (owner) =>
      write(
        undefined,
        (_saved, _control, store) => {
          store.delete(LEGACY_KEY);
        },
        { owner },
      ),
    loadChat: (kid, owner) =>
      transact(
        "readonly",
        (store) => [store.get(OWNER_KEY), store.get(CHAT_KEY)] as const,
        ([ownerRead, chatRead]) => {
          if (owner !== undefined && readOwner(ownerRead.result) !== owner)
            throw new GenerationConflict();
          if (chatRead.result === undefined) return undefined;
          const row = fields(chatRead.result);
          if (row?.kid !== kid) {
            if (typeof row?.kid !== "string" || !DEVICE_KID.test(row.kid))
              throw new Error("Invalid saved chat key");
            return undefined;
          }
          if (row.chat === undefined) throw new Error("Missing saved chat");
          return row.chat as SavedChat;
        },
      ),
    saveChat: (kid, chat, signal, owner) =>
      transaction(
        "readwrite",
        (saved, _control, store) => {
          if (saved.invalid || saved.halted || saved.principalKid !== kid)
            throw new GenerationConflict();
          store.put({ kid, chat }, CHAT_KEY);
        },
        false,
        { owner },
        signal,
      ),
    load: () => transaction("readonly", (saved) => saved, true),
    loadCheckpoint: () => transaction("readonly", (saved) => saved, "checkpoint"),
    loadRuntimeLedger: (runtime, bounds) => {
      if (!bounds) {
        const prefix = runtimeLedgerPrefix(runtime);
        return read((store) => store.getAll(IDBKeyRange.bound(prefix, `${prefix}\uffff`)));
      }
      const { from, through } = bounds;
      return transact(
        "readonly",
        (store) =>
          Array.from({ length: through - from + 1 }, (_, index) =>
            store.get(ledgerKey(runtime, from + index)),
          ),
        (requests) => requests.map(({ result }) => result),
      );
    },
    loadPayments: () => read((store) => store.getAll(paymentRange())),
    loadControl: () => transaction("readonly", (saved) => saved),
    loadGeneration: async () =>
      readEngineControl(fields(await read((store) => store.get(CONTROL_KEY))))?.generation ?? 0,
    begin: (expected, owner) =>
      write(
        expected,
        (saved, control, store) => {
          if (saved.halted || saved.invalid || saved.stops.length) throw new GenerationConflict();
          store.put({ ...control, interrupted: true }, CONTROL_KEY);
        },
        { owner },
      ),
    commit: (checkpoint, expected, owner) =>
      write(
        expected,
        (saved, _control, store) => {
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
                for (const entry of prior?.entries ?? [])
                  store.add(entry, ledgerKey(id, entry.seq));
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
        },
        { owner },
      ),
    halt: (expected, owner) =>
      write(
        expected,
        (_saved, control, store) => {
          const generation = nextGeneration(control.generation);
          store.put({ ...control, generation, halted: true, interrupted: false }, CONTROL_KEY);
          return generation;
        },
        { owner },
      ),
    queueStop: (instruction, expected) =>
      write(expected, (saved, control, store) => {
        if (saved.invalid || saved.halted || !saved.snapshot) throw new GenerationConflict();
        const generation = nextGeneration(control.generation);
        store.put({ ...control, generation, stops: [...saved.stops, instruction] }, CONTROL_KEY);
        return generation;
      }),
    clear: (expected, { halted = false, stopped = false } = {}, owner) =>
      write(
        expected,
        (_saved, control, store) => {
          const generation = nextGeneration(control.generation);
          store.delete(ENGINE_KEY);
          store.delete(CHAT_KEY);
          store.delete(LEGACY_KEY);
          store.delete(ledgerRange());
          store.delete(paymentRange());
          store.put({ generation, halted, stopped }, CONTROL_KEY);
          return generation;
        },
        { owner },
      ),
    clearOtherMode: async () => {
      if (import.meta.env.MODE === "real" && mode === "test-real") return;
      const demoMode = mode === true || mode === "demo";
      const other = indexedDbEngineStorage(!demoMode, factory);
      const owner = await other.acquireOwnership();
      await other.clear(undefined, undefined, owner);
    },
  };
}
