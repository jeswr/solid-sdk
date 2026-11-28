// AUTHORED-BY Codex GPT-6.2 Sol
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
  readonly ledger: readonly SpendRecord[];
  readonly declined: readonly (readonly [string, number])[];
  readonly stopped: boolean;
  readonly interruptedChat?: string;
  readonly seq: number;
  readonly ordinal: number;
}

export interface SessionStorage {
  load(): Promise<unknown>;
  save(snapshot: Snapshot): Promise<void>;
  clear(): Promise<void>;
}

const STORE = "session";
const KEY = "current";

export function indexedDbStorage(
  demoMode: boolean,
  factory?: Pick<IDBFactory, "open">,
): SessionStorage {
  const name = demoMode ? "errand-simulated" : "errand";
  let database: Promise<IDBDatabase> | undefined;
  const connect = () => {
    database ??= new Promise<IDBDatabase>((resolve, reject) => {
      const request = (factory ?? globalThis.indexedDB).open(name, 1);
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
  async function transact<T>(
    mode: IDBTransactionMode,
    use: (store: IDBObjectStore) => IDBRequest<T>,
  ): Promise<T> {
    const db = await connect();
    return new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const request = use(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error);
    });
  }
  return {
    load: () => transact("readonly", (store) => store.get(KEY)),
    save: async (snapshot) => {
      await transact("readwrite", (store) => store.put(snapshot, KEY));
    },
    clear: async () => {
      await transact("readwrite", (store) => store.delete(KEY));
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

function isSnapshot(value: unknown): value is Snapshot {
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
