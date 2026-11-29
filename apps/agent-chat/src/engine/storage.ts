// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06f-b)
import {
  actionDigest,
  type ConsentRecord,
  type DeviceKey,
  isMoney,
  isSpendingRule,
  isUtcTimestamp,
  type SpendRecord,
  signRecord,
  verifyRecord,
} from "@jeswr/agent-consent";
import type { ActivityEntry, Chat, ChatMessage } from "./types.js";

export interface LedgerEntry extends SpendRecord {
  /** Identifies a reservation across reloads, even if a concurrent tab used the same order ref. */
  readonly reservationId?: string;
}

export interface Snapshot {
  readonly version: 1;
  readonly key: DeviceKey;
  readonly chats: readonly Chat[];
  readonly activeChat: string;
  readonly activity: readonly ActivityEntry[];
  readonly ruleRecords: readonly string[];
  readonly consumedApprovals: readonly string[];
  readonly revokedRules: readonly string[];
  readonly retiredRules: readonly string[];
  readonly ledger: readonly LedgerEntry[];
  readonly declined: readonly (readonly [string, number])[];
  readonly stopped: boolean;
  readonly interruptedChat?: string;
  readonly seq: number;
  readonly ordinal: number;
}

export interface StoredSession {
  readonly generation: number;
  readonly snapshot?: unknown;
  readonly stopped?: boolean;
}

export interface SessionStorage {
  load(): Promise<StoredSession>;
  save(snapshot: Snapshot, expected: number): Promise<number>;
  clear(expected?: number, stopped?: boolean): Promise<number>;
  clearOtherMode?(): Promise<void>;
}

export class GenerationConflict extends Error {}

const STORE = "session";
const KEY = "current";

function databaseName(demoMode: boolean): string {
  return demoMode ? "errand-simulated" : "errand";
}

function storedSession(value: unknown): StoredSession {
  const record = fields(value);
  if (record && Object.hasOwn(record, "generation")) {
    if (typeof record.generation !== "number" || !count(record.generation))
      throw new Error("Invalid Errand storage generation");
    return {
      generation: record.generation,
      snapshot: record.snapshot,
      stopped: record.stopped === true,
    };
  }
  // Pre-generation snapshots are read as generation zero.
  return { generation: 0, snapshot: value };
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

export function indexedDbStorage(
  demoMode: boolean,
  factory?: Pick<IDBFactory, "open">,
): SessionStorage {
  const connect = connectToDatabase(demoMode, factory);

  async function transact<T>(
    mode: IDBTransactionMode,
    use: (current: StoredSession, store: IDBObjectStore) => T,
  ): Promise<T> {
    const db = await connect();
    return new Promise<T>((resolve, reject) => {
      const tx =
        mode === "readwrite"
          ? db.transaction(STORE, mode, { durability: "strict" })
          : db.transaction(STORE, mode);
      const store = tx.objectStore(STORE);
      const request = store.get(KEY);
      let result: T;
      request.onsuccess = () => {
        try {
          result = use(storedSession(request.result), store);
        } catch (error) {
          reject(error);
          tx.abort();
        }
      };
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(tx.error);
    });
  }

  function update(value: Omit<StoredSession, "generation">, expected?: number): Promise<number> {
    return transact("readwrite", ({ generation }, store) => {
      if (expected !== undefined && generation !== expected) throw new GenerationConflict();
      const next = generation + 1;
      if (!Number.isSafeInteger(next)) throw new Error("Errand storage generation exhausted");
      store.put({ generation: next, ...value }, KEY);
      return next;
    });
  }

  let other: SessionStorage | undefined;
  return {
    load: () => transact("readonly", (current) => current),
    save: (snapshot, expected) => update({ snapshot }, expected),
    // Retain the generation after deleting the snapshot and key, so old tabs cannot recreate them.
    clear: (expected, stopped = false) => update({ stopped }, expected),
    clearOtherMode: async () => {
      other ??= indexedDbStorage(!demoMode, factory);
      await other.clear();
    },
  };
}

export type PeerEvent = "stop" | "reset" | "save-failed";

export interface SessionPeers {
  acquire(onHandover?: () => void): Promise<boolean>;
  listen(receive: (event: PeerEvent) => void): void;
  publish(event: PeerEvent, otherMode?: boolean): void;
  close?(): void;
}

export function browserPeers(demoMode: boolean, engine = false): SessionPeers {
  const name = engine ? `${databaseName(demoMode)}-engine` : databaseName(demoMode);
  const pending = new AbortController();
  let release = () => {};
  let channel: BroadcastChannel | undefined;
  try {
    channel = new BroadcastChannel(engine ? "errand-engine-session" : "errand-session");
  } catch {
    // Generation checks still protect writes when the browser cannot broadcast.
  }
  return {
    acquire: (onHandover) =>
      new Promise<boolean>((resolve) => {
        const locks = globalThis.navigator?.locks;
        if (!locks) {
          resolve(!engine);
          return;
        }
        void locks
          .request(name, { mode: "exclusive", ifAvailable: true }, (lock) => {
            resolve(lock !== null);
            // The browser releases the lock when this document is destroyed.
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
          .catch(() => resolve(!engine));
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
const oneOf =
  (...choices: readonly unknown[]): Check =>
  (value) =>
    choices.includes(value);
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
const shape =
  (schema: Record<string, Check>): Check =>
  (value) => {
    const object = fields(value);
    return (
      !!object &&
      Object.keys(object).every((key) => Object.hasOwn(schema, key)) &&
      Object.entries(schema).every(([key, check]) => check(object[key]))
    );
  };

const checkLines = list(
  shape({
    check: oneOf(
      "mandate",
      "recipient",
      "disclosure",
      "data-terms",
      "limits-and-approval",
      "evidence",
      "integrity",
      "source",
      "authority",
      "terms",
      "fitness",
    ),
    result: oneOf("pass", "ask", "fail", "not-applicable", "pending"),
    plain: string,
    code: optional(string),
  }),
);
const product = shape({
  id: string,
  name: string,
  store: string,
  storeId: string,
  price: isMoney,
  delivery: string,
  returns: string,
  variants: strings,
  color: string,
  art: oneOf("sneaker", "sock", "jacket"),
  note: optional(string),
});

function message(type: ChatMessage["type"], schema: Record<string, Check>): Check {
  return shape({ id: string, at: isUtcTimestamp, type: oneOf(type), ...schema });
}

const messages = {
  text: message("text", { role: oneOf("user", "agent"), text: string }),
  products: message("products", { items: list(product), chosen: optional(string) }),
  comparison: message("comparison", {
    columns: list(shape({ id: string, title: string, party: string, best: optional(string) })),
    rows: list(shape({ label: string, values: strings })),
    footnote: optional(string),
  }),
  offer: message("offer", {
    party: string,
    headline: string,
    rows: list(
      shape({ label: string, value: string, emphasis: optional(oneOf("changed", "over")) }),
    ),
    binding: bool,
    sourceLine: string,
    recordId: string,
  }),
  receipt: message("receipt", {
    store: string,
    items: list(shape({ name: string, price: isMoney })),
    total: isMoney,
    orderRef: string,
    authority: string,
    recordId: string,
  }),
  "limit-chip": message("limit-chip", {
    ruleId: string,
    label: string,
    used: isMoney,
    limit: isMoney,
    tone: oneOf("go", "ask"),
  }),
  progress: message("progress", {
    title: string,
    steps: list(
      shape({
        id: string,
        label: string,
        party: optional(string),
        state: oneOf("done", "stopped"),
      }),
    ),
  }),
  approval: message("approval", {
    requestId: string,
    summary: string,
    state: oneOf("standing-set", "denied", "expired", "cancelled"),
    resolvedAt: optional(isUtcTimestamp),
  }),
  blocked: message("blocked", {
    title: string,
    quoted: optional(string),
    source: string,
    notDone: string,
    checks: checkLines,
    recordId: string,
  }),
  "rule-change": message("rule-change", {
    rule: isSpendingRule,
    summary: string,
    change: oneOf("created", "raised", "revoked"),
    undoUntil: optional(isUtcTimestamp),
  }),
  "sign-in": message("sign-in", { site: string, account: string, method: string }),
  stopped: message("stopped", {}),
} satisfies Record<ChatMessage["type"], Check>;

const deviceKey = shape({
  privateKey: (value) =>
    value instanceof CryptoKey &&
    value.type === "private" &&
    !value.extractable &&
    value.algorithm.name === "ECDSA",
  publicJwk: shape({ kty: oneOf("EC"), crv: oneOf("P-256"), x: string, y: string }),
  kid: string,
});
const snapshotShape = shape({
  version: oneOf(1),
  key: deviceKey,
  chats: list(
    shape({
      id: string,
      title: string,
      messages: list((value) => {
        const type = fields(value)?.type;
        return (
          typeof type === "string" &&
          Object.hasOwn(messages, type) &&
          messages[type as keyof typeof messages](value)
        );
      }),
    }),
  ),
  activeChat: string,
  activity: list(
    shape({
      id: string,
      at: isUtcTimestamp,
      outcome: oneOf("go", "ask", "stop"),
      filter: oneOf("purchases", "shared", "asked", "blocked", "sign-ins"),
      summary: string,
      checks: checkLines,
      inbound: optional(checkLines),
      detail: optional(string),
      digest: optional(string),
      authority: optional(string),
      consentJws: optional(string),
      orderRef: optional(string),
      receiptJws: optional(string),
    }),
  ),
  ruleRecords: strings,
  consumedApprovals: strings,
  revokedRules: strings,
  retiredRules: strings,
  ledger: list(
    shape({
      id: string,
      ruleId: optional(string),
      merchant: string,
      category: optional(string),
      amount: isMoney,
      at: isUtcTimestamp,
      refunded: optional(bool),
      reservationId: optional(string),
    }),
  ),
  declined: list(
    (value) => Array.isArray(value) && value.length === 2 && string(value[0]) && count(value[1]),
  ),
  stopped: bool,
  interruptedChat: optional(string),
  seq: count,
  ordinal: count,
} satisfies Record<keyof Snapshot, Check>);

export function isSnapshot(value: unknown): value is Snapshot {
  if (!snapshotShape(value)) return false;
  const snapshot = value as Snapshot;
  const ids = new Set(snapshot.chats.map((chat) => chat.id));
  return (
    ids.size === snapshot.chats.length &&
    ids.has(snapshot.activeChat) &&
    (snapshot.interruptedChat === undefined || ids.has(snapshot.interruptedChat))
  );
}

export function settledMessage(message: ChatMessage): ChatMessage | undefined {
  if (
    message.type === "approval" &&
    (message.state === "pending" || message.state === "approved-once")
  )
    return undefined;
  if (message.type === "text" && message.streaming) return undefined;
  if (message.type === "text") {
    const { streaming: _streaming, ...text } = message;
    return text;
  }
  if (message.type === "progress") {
    return {
      ...message,
      steps: message.steps.map((step) => ({
        ...step,
        state: step.state === "done" ? "done" : "stopped",
      })),
    };
  }
  return message;
}

export async function restoreSnapshot(value: unknown): Promise<
  | {
      snapshot: Snapshot;
      records: ReadonlyMap<string, ConsentRecord | undefined>;
      discardedRecords: boolean;
    }
  | undefined
> {
  if (!isSnapshot(value)) return undefined;
  const { key } = value;
  // Prove that the stored private key, public key and key ID agree before using them.
  try {
    const probe = await signRecord(key, {
      type: "revocation",
      ruleId: "",
      issuedAt: "2000-01-01T00:00:00.000Z",
    });
    if (!(await verifyRecord(probe, key.publicJwk))) return undefined;
  } catch {
    return undefined;
  }
  const signed = new Set([...value.ruleRecords, ...value.consumedApprovals]);
  for (const entry of value.activity) if (entry.consentJws) signed.add(entry.consentJws);
  const records = new Map(
    await Promise.all(
      [...signed].map(async (jws) => [jws, await verifyRecord(jws, key.publicJwk)] as const),
    ),
  );
  const rules = new Map<string, string>();
  const ruleRecords = value.ruleRecords.filter((jws) => {
    const record = records.get(jws);
    if (record?.type === "spending-rule") rules.set(record.rule.id, actionDigest(record.rule));
    return record?.type === "spending-rule" || record?.type === "revocation";
  });
  const consumedApprovals = value.consumedApprovals.filter((jws) => {
    const record = records.get(jws);
    return record?.type === "approval" && record.decision === "approve";
  });
  const droppedActivity = new Set<string>();
  const activity = value.activity.filter((entry) => {
    if (entry.consentJws === undefined) return true;
    const record = records.get(entry.consentJws);
    if (
      record &&
      (record.type !== "approval" ||
        (record.decision === "approve" &&
          record.actionDigest === entry.digest &&
          (entry.filter === "purchases" || entry.filter === "shared")))
    )
      return true;
    droppedActivity.add(entry.id);
    return false;
  });
  let discardedRecords =
    ruleRecords.length !== value.ruleRecords.length ||
    consumedApprovals.length !== value.consumedApprovals.length ||
    droppedActivity.size > 0;
  const chats = value.chats.map((chat) => ({
    ...chat,
    messages: chat.messages.filter((message) => {
      if ("recordId" in message && droppedActivity.has(message.recordId)) return false;
      if (
        message.type === "rule-change" &&
        rules.get(message.rule.id) !== actionDigest(message.rule)
      ) {
        discardedRecords = true;
        return false;
      }
      if (message.type === "limit-chip") return rules.has(message.ruleId);
      return true;
    }),
  }));
  return {
    snapshot: { ...value, chats, activity, ruleRecords, consumedApprovals },
    records,
    discardedRecords,
  };
}

const ENGINE_KEY = "engine";
const CONTROL_KEY = "engine-control";
const LEDGER_PREFIX = "engine-ledger:";
const ledgerRange = () => IDBKeyRange.bound(LEDGER_PREFIX, "engine-ledger;", false, true);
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

export interface StoredEngine {
  readonly generation: number;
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
}

export interface EngineStorage {
  load(): Promise<StoredEngine>;
  /** Read control and checkpoint metadata without loading the history. */
  loadControl(): Promise<StoredEngine>;
  begin(expected: number): Promise<void>;
  commit<T extends Checkpoint>(checkpoint: T, expected: number): Promise<number>;
  halt(expected: number): Promise<number>;
  queueStop(instruction: string, expected: number): Promise<number>;
  clear(expected?: number, control?: { halted?: boolean; stopped?: boolean }): Promise<number>;
  clearOtherMode(): Promise<void>;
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

/** Runtime checkpoints have their own rows, independent of the legacy gate snapshot. */
export function indexedDbEngineStorage(
  demoMode: boolean,
  factory?: Pick<IDBFactory, "open">,
): EngineStorage {
  const connect = connectToDatabase(demoMode, factory);

  async function transaction<T>(
    mode: IDBTransactionMode,
    use: (saved: StoredEngine, control: EngineControl, store: IDBObjectStore) => T,
    includeLedger = false,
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
      const keys = includeLedger ? store.getAllKeys(ledgerRange()) : undefined;
      const entries = includeLedger ? store.getAll(ledgerRange()) : undefined;
      const reads = [checkpointRead, controlRead, ...(keys && entries ? [keys, entries] : [])];
      let remaining = reads.length;
      let result: T;
      const ready = () => {
        if (--remaining) return;
        try {
          const row = fields(checkpointRead.result);
          const raw = fields(controlRead.result);
          const validControl = raw
            ? count(raw.generation) &&
              optional(count)(raw.checkpoint) &&
              optional(string)(raw.principalKid) &&
              optional(bool)(raw.interrupted) &&
              optional(bool)(raw.halted) &&
              optional(bool)(raw.stopped) &&
              optional(strings)(raw.stops) &&
              (raw.checkpoint === undefined || Number(raw.checkpoint) <= Number(raw.generation))
            : controlRead.result === undefined;
          const control =
            validControl && raw ? (raw as unknown as EngineControl) : { generation: 0 };
          const snapshot = fields(row?.snapshot);
          let invalid =
            !validControl ||
            (checkpointRead.result === undefined
              ? control.checkpoint !== undefined
              : !snapshot ||
                control.checkpoint === undefined ||
                snapshot.generation !== control.checkpoint ||
                fields(snapshot.principal)?.kid !== control.principalKid);
          let restored = row?.snapshot;
          if (!invalid && keys && entries) {
            if (snapshot?.version === 3) {
              try {
                restored = restoreLedgerRows(snapshot, keys.result, entries.result);
              } catch {
                restored = undefined;
              }
              invalid = restored === undefined;
            } else if (keys.result.length !== 0) {
              invalid = true;
            }
          }
          result = use(
            {
              generation: control.generation,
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
          reject(error);
          tx.abort();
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
    load: () => transaction("readonly", (saved) => saved, true),
    loadControl: () => transaction("readonly", (saved) => saved),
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
        const { stopped, ...data } = checkpoint;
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
        store.delete(ledgerRange());
        store.put({ generation, halted, stopped }, CONTROL_KEY);
        return generation;
      }),
    clearOtherMode: async () => {
      await indexedDbEngineStorage(!demoMode, factory).clear();
    },
  };
}
