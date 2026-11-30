// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06f-b)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06f-c)
import { createDeviceKey, type DeviceKey } from "@jeswr/agent-consent";
import {
  AgentRuntime,
  type AgentRuntimeOptions,
  digestContent,
  digestOf,
  LEDGER_GENESIS,
  type LedgerEntry,
  type LedgerHead,
  MemoryLedger,
  MemoryStateStore,
  type PaymentLedger,
  type RuntimeState,
  type SigningKey,
  type TraceEvent,
  type WalletItem,
} from "@jeswr/agent-reference/host";
import {
  base64url,
  CompactSign,
  calculateJwkThumbprint,
  compactVerify,
  decodeJwt,
  importJWK,
  type JWK,
} from "jose";
import {
  type EngineStorage,
  LEDGER_CHECKPOINT_INTERVAL,
  type SessionPeers,
  type StoredEngine,
} from "../storage.js";
import type { DisclosureField, PurchaseReceipt } from "./tools.js";
import type { PrincipalSignKind } from "./world.js";

export const SAVE_FAILED = "This session could not be saved. The agent has stopped.";
export const DISCARDED = "The saved session could not be verified and was discarded.";
export const TRACE_LIMIT = 10_000;
/** The device principal seals each ledger boundary under this type, used for nothing else. */
export const LEDGER_SEAL_TYP = "errand-ledger-checkpoint+jws";
const LEDGER_SEAL = "ErrandLedgerCheckpoint";
/** The device principal seals a parked purchase's store public keys under this type. */
export const STORE_KEYS_TYP = "errand-store-keys+jws";
const STORE_KEYS = "ErrandStoreKeys";

type SignedKind = Exclude<PrincipalSignKind, "awp-representation+jws">;

export type AuthorizationResult =
  | { readonly status: "verified"; readonly challenge: string }
  | { readonly status: "failed"; readonly reason?: string }
  | { readonly status: "cancelled" };

export class AuthorizationError extends Error {
  override readonly name = "AuthorizationError";
}

export async function signingChallenge(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  return base64url.encode(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)));
}

export type Authorize = (
  bytes: Uint8Array<ArrayBuffer>,
  kind: SignedKind,
  challenge: string,
) => Promise<AuthorizationResult>;

export interface EngineOpenOptions {
  readonly commit: string;
  readonly demoMode?: boolean;
  readonly now?: () => Date;
  readonly storage?: EngineStorage;
  readonly peers?: SessionPeers;
  /** Verify the digest of these draft bytes. Mandate bytes encode the two base64url drafts. */
  readonly authorize?: Authorize;
}

export interface RuntimeCheckpoint {
  readonly actorKey?: SigningKey;
  readonly ownerKey?: SigningKey;
  readonly mandate: string;
  readonly representation?: string;
  readonly state: string;
  readonly entries: readonly LedgerEntry[];
  readonly ledgerFrom?: number;
  readonly ledgerThrough?: number;
  /** Device principal signature over the boundary row at `ledgerFrom`. */
  readonly ledgerSeal?: string;
}

export interface PausedPurchase {
  readonly productId: string;
  readonly variant?: string;
  readonly checkout: string;
  readonly invoice: string;
  readonly payment?: string;
  readonly chatId?: string;
  /** The store's public keys at the time it signed the parked messages, sealed by this device. */
  readonly storeKeys?: string;
}

export interface SettledPurchase {
  readonly receipt: PurchaseReceipt;
  readonly receiptJws: string;
  readonly chatId?: string;
  readonly at: string;
  readonly savedHistory?: boolean;
  readonly restored?: boolean;
}

export interface TraceCheckpoint {
  readonly events: readonly TraceEvent[];
  readonly usedLive?: boolean;
  readonly dropped: number;
  readonly step: number;
  readonly steps: Readonly<Record<number, string>>;
}

interface MortgageCheckpoint {
  readonly application: {
    readonly lender: string;
    readonly conversation: string;
    readonly excluded: readonly string[];
    readonly bank?: string;
  };
  readonly wallet: readonly WalletItem[];
  readonly requested: readonly (readonly [string, readonly Omit<DisclosureField, "id">[]])[];
  readonly exclusions: readonly (readonly [string, readonly string[]])[];
}

interface CheckpointData {
  readonly principal: DeviceKey;
  readonly principalRecords?: readonly string[];
  readonly trace: TraceCheckpoint;
  readonly payments: PaymentLedger["entries"];
  readonly purchase?: PausedPurchase;
  readonly receipts?: readonly SettledPurchase[];
  readonly mortgage?: MortgageCheckpoint;
  readonly questions: Readonly<
    Record<
      string,
      {
        chatText: string;
        ruleText?: string;
      }
    >
  >;
}

export interface EngineSnapshot extends CheckpointData {
  readonly version: 2 | 3;
  readonly generation: number;
  readonly runtimes: Readonly<Record<string, RuntimeCheckpoint>>;
}

export interface EngineCheckpoint extends CheckpointData {
  readonly stopped: boolean;
  readonly runtimes: Readonly<
    Record<string, Omit<RuntimeCheckpoint, "state"> & { state?: string }>
  >;
}

function corrupt(): never {
  throw new Error("Invalid Errand engine checkpoint");
}

export function readSnapshot(saved: StoredEngine): EngineSnapshot | undefined {
  if (saved.invalid) corrupt();
  if (saved.snapshot === undefined) return undefined;
  const snapshot = saved.snapshot as EngineSnapshot;
  const { trace } = snapshot;
  if (
    (snapshot.version !== 2 && snapshot.version !== 3) ||
    !snapshot.principal ||
    !snapshot.runtimes ||
    !snapshot.questions ||
    !Array.isArray(snapshot.payments) ||
    !trace ||
    (trace.usedLive !== undefined && typeof trace.usedLive !== "boolean") ||
    !Array.isArray(trace.events) ||
    trace.events.length > TRACE_LIMIT ||
    !Number.isSafeInteger(trace.dropped) ||
    trace.dropped < 0 ||
    !Number.isSafeInteger(trace.step) ||
    trace.step < 0 ||
    !trace.steps ||
    trace.events.some(
      (event, index) =>
        event.seq !== trace.dropped + index + 1 ||
        !Number.isSafeInteger(event.step) ||
        event.step < 0 ||
        event.step > trace.step,
    )
  )
    corrupt();
  return snapshot;
}

type PrivateKey = Pick<SigningKey, "kid" | "publicJwk" | "privateKey">;

async function validateKey(key: PrivateKey, alg: "ES256" | "EdDSA"): Promise<void> {
  const { privateKey, publicJwk, kid } = key;
  const fields =
    alg === "ES256" ? (["kty", "crv", "x", "y"] as const) : (["kty", "crv", "x"] as const);
  if (
    !(privateKey instanceof CryptoKey) ||
    privateKey.type !== "private" ||
    privateKey.extractable ||
    !privateKey.usages.includes("sign") ||
    privateKey.algorithm.name !== (alg === "ES256" ? "ECDSA" : "Ed25519") ||
    (alg === "ES256" && (privateKey.algorithm as EcKeyAlgorithm).namedCurve !== "P-256") ||
    Object.keys(publicJwk).length !== fields.length ||
    fields.some((field) => typeof publicJwk[field] !== "string") ||
    publicJwk.crv !== (alg === "ES256" ? "P-256" : "Ed25519") ||
    kid !== (await calculateJwkThumbprint(publicJwk))
  )
    corrupt();
}

async function verifyKey(key: PrivateKey): Promise<void> {
  await validateKey(key, "EdDSA");
  const { privateKey, publicJwk } = key;
  const alg = "EdDSA";
  const probe = await new CompactSign(new Uint8Array())
    .setProtectedHeader({ alg })
    .sign(privateKey);
  await compactVerify(probe, await importJWK(publicJwk, alg), { algorithms: [alg] });
}

export async function sessionPrincipal(saved?: DeviceKey): Promise<DeviceKey> {
  if (!saved) {
    const key = await createDeviceKey();
    return { ...key, kid: await calculateJwkThumbprint(key.publicJwk) };
  }
  // The saved signed mandate verifies the public key. Check the private key on use,
  // so loading a checkpoint never makes the principal sign a probe.
  await validateKey(saved, "ES256");
  await importJWK(saved.publicJwk, "ES256");
  return saved;
}

export async function sign(
  key: DeviceKey,
  bytes: Uint8Array,
  typ: PrincipalSignKind | typeof LEDGER_SEAL_TYP | typeof STORE_KEYS_TYP,
): Promise<string> {
  const jws = await new CompactSign(bytes)
    .setProtectedHeader({ alg: "ES256", kid: key.kid, typ })
    .sign(key.privateKey);
  await compactVerify(jws, await importJWK(key.publicJwk, "ES256"), { algorithms: ["ES256"] });
  return jws;
}

export interface CursorOptions {
  /** The runtime this ledger belongs to, bound into every boundary seal. */
  readonly runtime: string;
  /** The device principal's public key, which must have sealed any saved boundary. */
  readonly principal: JWK;
  /** The payment provider whose verified receipts a boundary carries for this runtime. */
  readonly receiptIssuer?: string;
}

function sealPayload(runtime: string, { seq, hash }: LedgerHead): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(JSON.stringify({ type: LEDGER_SEAL, runtime, seq, hash }));
}

/** Check the device principal's seal over a boundary row before any of its evidence is used. */
async function verifySeal(
  seal: unknown,
  boundary: LedgerEntry | undefined,
  { runtime, principal }: CursorOptions,
): Promise<void> {
  if (typeof seal !== "string" || !boundary) corrupt();
  let verified: Awaited<ReturnType<typeof compactVerify>>;
  try {
    verified = await compactVerify(seal, await importJWK(principal, "ES256"), {
      algorithms: ["ES256"],
    });
  } catch {
    corrupt();
  }
  const { protectedHeader, payload } = verified;
  const expected = new TextDecoder().decode(sealPayload(runtime, boundary));
  if (
    protectedHeader.typ !== LEDGER_SEAL_TYP ||
    protectedHeader.kid !== (await calculateJwkThumbprint(principal)) ||
    new TextDecoder().decode(payload) !== expected
  )
    corrupt();
}

type PublicKey = Pick<SigningKey, "kid" | "publicJwk">;

interface StoreKeys {
  readonly store: string;
  readonly checkout: string;
  readonly actor: PublicKey;
  readonly source: PublicKey;
}

export function storeKeysPayload({ store, checkout, actor, source }: StoreKeys) {
  const key = ({ kid, publicJwk }: PublicKey) => ({ kid, publicJwk });
  return new TextEncoder().encode(
    JSON.stringify({ type: STORE_KEYS, store, checkout, actor: key(actor), source: key(source) }),
  );
}

/** Read store public keys this device sealed for a parked purchase, or nothing. */
export async function verifyStoreKeys(
  jws: unknown,
  principal: JWK,
  expected: Pick<StoreKeys, "store" | "checkout">,
): Promise<Pick<StoreKeys, "actor" | "source"> | undefined> {
  if (typeof jws !== "string") return;
  try {
    const { protectedHeader, payload } = await compactVerify(
      jws,
      await importJWK(principal, "ES256"),
      {
        algorithms: ["ES256"],
      },
    );
    if (
      protectedHeader.typ !== STORE_KEYS_TYP ||
      protectedHeader.kid !== (await calculateJwkThumbprint(principal))
    )
      return;
    const keys = JSON.parse(new TextDecoder().decode(payload)) as StoreKeys & { type: string };
    if (
      keys.type !== STORE_KEYS ||
      keys.store !== expected.store ||
      keys.checkout !== expected.checkout
    )
      return;
    for (const { kid, publicJwk } of [keys.actor, keys.source])
      if (publicJwk?.crv !== "Ed25519" || kid !== (await calculateJwkThumbprint(publicJwk))) return;
    return { actor: keys.actor, source: keys.source };
  } catch {
    return;
  }
}

/** Whether a saved snapshot's shopper state says stopped, read without trusting anything else. */
export function savedEngineStop(snapshot: unknown, runtime: string): boolean {
  try {
    const runtimes = (snapshot as { runtimes?: Record<string, { state?: unknown }> } | undefined)
      ?.runtimes;
    const state = runtimes?.[runtime]?.state;
    if (typeof state !== "string") return false;
    return (JSON.parse(state) as RuntimeState).principalControl?.stopped === true;
  } catch {
    return false;
  }
}

export async function runtimeCursor(
  saved: RuntimeCheckpoint | undefined,
  options: CursorOptions,
): Promise<RuntimeCursor> {
  if (!saved) return new RuntimeCursor(new MemoryStateStore(), new MemoryLedger(), options);
  if (
    typeof saved.state !== "string" ||
    typeof saved.mandate !== "string" ||
    (saved.representation !== undefined && typeof saved.representation !== "string")
  )
    corrupt();
  if (saved.actorKey) {
    await verifyKey(saved.actorKey);
    if (saved.actorKey.alg !== "EdDSA") corrupt();
  }
  if (saved.ownerKey) {
    await verifyKey(saved.ownerKey);
    if (saved.ownerKey.alg !== "EdDSA") corrupt();
  }
  const state = MemoryStateStore.from(saved.state);
  const restored = state.load();
  const head = restored.ledgerAuditHead;
  if (!head) corrupt();
  const ledger = MemoryLedger.from(saved.entries, { expectedHead: head });
  const from = saved.ledgerFrom ?? 1;
  if (from > 1)
    await verifySeal(
      saved.ledgerSeal,
      ledger.entries().find(({ seq }) => seq === from),
      options,
    );
  const cursor = new RuntimeCursor(state, ledger, options, restored, from, saved.ledgerSeal);
  cursor.restoreLedgerState(restored, saved.mandate);
  return cursor;
}

/** A payment receipt the engine recorded after verifying it, keyed by the receipt id. */
export interface RecordedReceipt {
  readonly order: string;
  readonly ledgerReference: string;
  readonly agreement: string;
}

/** The recorded terms of a paid agreement, keyed by its terms digest. */
export interface RecordedTerms {
  readonly service: string;
  readonly invoice: string;
  readonly payee: string;
  readonly amount: string;
  readonly currency: string;
}

interface CheckpointEvidence {
  readonly totals: Record<string, number>;
  readonly revocations: RuntimeState["revokedMandates"];
  readonly grant?: LedgerEntry;
  readonly verification?: LedgerEntry;
  readonly reservations?: Record<string, { period: string; amountMinor: number }>;
  readonly receiptProofs?: readonly string[];
  readonly receipts?: Record<string, RecordedReceipt>;
  readonly agreements?: Record<string, RecordedTerms>;
}

const text = (value: unknown): value is string => typeof value === "string";

function recordedTerms(record: LedgerEntry["record"]): RecordedTerms | undefined {
  const terms = record.terms as Record<string, unknown> | undefined;
  const compensation = terms?.compensation as Record<string, unknown> | undefined;
  if (
    !text(terms?.service) ||
    !text(terms.invoice) ||
    !text(compensation?.payee) ||
    !text(compensation.amount) ||
    !text(compensation.currency)
  )
    return;
  return {
    service: terms.service,
    invoice: terms.invoice,
    payee: compensation.payee,
    amount: compensation.amount,
    currency: compensation.currency,
  };
}

function ledgerEvidence(
  entries: readonly LedgerEntry[],
  prior?: CheckpointEvidence,
  receiptIssuer?: string,
) {
  const totals = new Map(Object.entries(prior?.totals ?? {}));
  const revocations = new Map(prior?.revocations.map((entry) => [entry.id, entry]));
  const reservations = new Map(Object.entries(prior?.reservations ?? {}));
  const receiptProofs = new Set(prior?.receiptProofs);
  const receipts = new Map(Object.entries(prior?.receipts ?? {}));
  const agreements = new Map(Object.entries(prior?.agreements ?? {}));
  for (const { record, at } of entries) {
    if (record.producer === "core") continue;
    if (receiptIssuer) {
      if (
        record.type === "verification" &&
        record.outcome === "valid" &&
        record.attributedTo === receiptIssuer &&
        text(record.protectedObject)
      )
        receiptProofs.add(record.protectedObject);
      if (
        record.type === "payment-receipt-recorded" &&
        text(record.receipt) &&
        text(record.order) &&
        text(record.ledgerReference) &&
        text(record.agreement)
      )
        receipts.set(record.receipt, {
          order: record.order,
          ledgerReference: record.ledgerReference,
          agreement: record.agreement,
        });
      const terms = record.type === "agreement" ? recordedTerms(record) : undefined;
      if (terms && text(record.termsDigest)) agreements.set(record.termsDigest, terms);
    }
    if (
      record.type === "payment-reserved" &&
      typeof record.period === "string" &&
      typeof record.amountMinor === "number" &&
      Number.isSafeInteger(record.amountMinor) &&
      record.amountMinor > 0
    ) {
      const total = (totals.get(record.period) ?? 0) + record.amountMinor;
      if (!Number.isSafeInteger(total)) corrupt();
      totals.set(record.period, total);
      if (text(record.releaseId))
        reservations.set(record.releaseId, {
          period: record.period,
          amountMinor: record.amountMinor,
        });
    }
    if (
      record.type === "mandate-revoked" &&
      typeof record.mandate === "string" &&
      typeof record.digest === "string" &&
      typeof record.version === "number" &&
      Number.isSafeInteger(record.version)
    ) {
      const previous = revocations.get(record.mandate);
      if (!previous || previous.version <= record.version)
        revocations.set(record.mandate, {
          id: record.mandate,
          digest: record.digest,
          version: record.version,
          at,
        });
    }
  }
  return {
    totals: Object.fromEntries(totals),
    revocations: [...revocations.values()],
    reservations: Object.fromEntries(reservations),
    ...(receiptIssuer
      ? {
          receiptProofs: [...receiptProofs],
          receipts: Object.fromEntries(receipts),
          agreements: Object.fromEntries(agreements),
        }
      : {}),
  };
}

function evidenceDigest({ at: _at, ...record }: { type: string; at?: unknown }): string {
  return digestOf(record);
}

function mandateEvidence(
  entries: readonly LedgerEntry[],
  grant: LedgerEntry | undefined,
  mandate: string | undefined,
  representation: string | undefined,
) {
  if (
    !grant ||
    !mandate ||
    grant.record.digest !== digestOf(decodeJwt(mandate)) ||
    grant.record.representationDigest !== (representation && digestOf(representation))
  )
    return;
  const protectedObject = digestContent(mandate);
  const verification = entries.findLast(
    ({ record }) =>
      record.type === "verification" &&
      record.outcome === "valid" &&
      record.protectedObject === protectedObject,
  );
  if (verification) return { grant, verification };
}

export class RuntimeCursor {
  #head: LedgerHead;
  #stateHead?: LedgerHead;
  #restored?: RuntimeState;
  #revision: number;
  #base: LedgerHead & { readonly record?: LedgerEntry["record"] };
  #evidence?: CheckpointEvidence;
  #seal?: string;
  readonly #options: CursorOptions;

  constructor(
    readonly state: MemoryStateStore,
    readonly ledger: MemoryLedger,
    options: CursorOptions,
    restored?: RuntimeState,
    ledgerFrom = 1,
    seal?: string,
  ) {
    this.#options = options;
    this.#head = restored ? ledger.head() : LEDGER_GENESIS;
    this.#revision = restored ? state.revision : -1;
    this.#stateHead = restored?.ledgerAuditHead;
    this.#restored = restored;
    const boundary =
      ledgerFrom > 1 ? ledger.entries().find(({ seq }) => seq === ledgerFrom) : undefined;
    if (
      ledgerFrom > 1 &&
      (boundary?.record.type !== "ledger-checkpoint" ||
        boundary.record.producer === "core" ||
        boundary.record.lastPrunedSeq !== ledgerFrom - 1 ||
        boundary.record.lastPrunedHash !== boundary.prev ||
        !boundary.record.errandEvidence)
    )
      corrupt();
    this.#base = boundary ?? LEDGER_GENESIS;
    this.#evidence = boundary?.record.errandEvidence as CheckpointEvidence | undefined;
    this.#seal = boundary ? seal : undefined;
  }

  #ledgerEvidence() {
    return ledgerEvidence(
      this.ledger.entriesSince(this.#base),
      this.#evidence,
      this.#options.receiptIssuer,
    );
  }

  /** Verified receipt evidence: provider proofs, recorded receipts and their agreed terms. */
  receiptEvidence() {
    const { receiptProofs, receipts, agreements } = this.#ledgerEvidence();
    return {
      proofs: new Set(receiptProofs),
      receipts: new Map(Object.entries(receipts ?? {})),
      agreements: new Map(Object.entries(agreements ?? {})),
    };
  }

  restoreLedgerState(state: RuntimeState, signedMandate: string): void {
    const { totals, revocations, reservations } = this.#ledgerEvidence();
    const grant = this.mandateGrant;
    // Preserve the existing discard path for an inconsistent active revocation.
    if (
      revocations.some(
        ({ digest }) =>
          digest === grant?.record.digest &&
          !state.revokedMandates?.some((entry) => entry.digest === digest),
      )
    )
      corrupt();
    state.paymentTotals = totals;
    state.revokedMandates = revocations;
    // The recorded rows carry each reservation's amount and period, not its action digest.
    // Keep a saved digest only beside a recorded reservation, with the recorded amount.
    const saved = state.paymentReservations ?? {};
    state.paymentReservations = Object.fromEntries(
      Object.entries(reservations).flatMap(([id, { period, amountMinor }]) => {
        const digest = Object.hasOwn(saved, id) ? saved[id]?.digest : undefined;
        return typeof digest === "string" ? [[id, { digest, period, amountMinor }]] : [];
      }),
    );
    const mandate = signedMandate ? decodeJwt(signedMandate) : undefined;
    state.mandateVersions =
      typeof mandate?.id === "string" &&
      typeof mandate.version === "number" &&
      grant?.record.digest === digestOf(mandate)
        ? { [mandate.id]: { version: mandate.version, digest: String(grant.record.digest) } }
        : {};
  }

  get mandateGrant(): LedgerEntry | undefined {
    return (
      this.ledger
        .entriesSince(this.#base)
        .findLast(
          ({ record }) =>
            record.type === "grant" &&
            record.kind === "owner-mandate" &&
            record.producer !== "core",
        ) ?? this.#evidence?.grant
    );
  }

  #startupEvidence(mandate: string | undefined, representation: string | undefined) {
    const entries = this.ledger.entriesSince(this.#base);
    const prior = this.#evidence?.verification;
    return mandateEvidence(
      prior ? [prior, ...entries] : entries,
      this.mandateGrant,
      mandate,
      representation,
    );
  }

  async prepareCheckpoint(
    at: string,
    mandate: string,
    representation: string | undefined,
    seal: (payload: Uint8Array<ArrayBuffer>) => Promise<string>,
  ): Promise<void> {
    const head = this.ledger.head();
    if (head.seq - this.#base.seq < LEDGER_CHECKPOINT_INTERVAL) return;
    const retained = this.ledger.entriesSince(this.#base);
    const evidence: CheckpointEvidence = {
      ...this.#ledgerEvidence(),
      ...this.#startupEvidence(mandate, representation),
    };
    const implementation =
      retained.findLast(({ record }) => record.type === "implementation-statement") ??
      this.#base.record?.implementation;
    // The reference engine verifies this boundary when opening a retained ledger.
    // IndexedDB still keeps the entire original chain for history reads.
    const boundary = this.ledger.append(
      {
        type: "ledger-checkpoint",
        lastPrunedSeq: head.seq,
        lastPrunedHash: head.hash,
        ...(implementation ? { implementation } : {}),
        errandEvidence: evidence,
      },
      at,
    );
    // The seal covers the boundary hash, so it binds the evidence and the head it closes.
    // Saved data cannot replace it without the device principal's non-extractable key.
    this.#seal = await seal(sealPayload(this.#options.runtime, boundary));
    this.#base = boundary;
    this.#evidence = evidence;
  }

  async createRuntime(
    options: Omit<AgentRuntimeOptions, "ledger" | "store">,
  ): Promise<AgentRuntime> {
    const { state, ledger } = this;
    const store: AgentRuntimeOptions["store"] = {
      load: () => {
        // The first load can take ownership of the validated state used to check the ledger.
        const restored = this.#restored;
        this.#restored = undefined;
        return restored ?? state.load();
      },
      save: (next) => {
        state.save(next);
        this.#stateHead = next.ledgerAuditHead;
      },
      close: () => state.close(),
    };
    let evidence = this.#startupEvidence(options.mandateJws, options.mandateRepresentationJws);
    if (!evidence) return AgentRuntime.create({ ...options, store, ledger });
    const startupLedger: AgentRuntimeOptions["ledger"] = {
      reloaded: ledger.reloaded,
      head: () => ledger.head(),
      entries: () => ledger.entries(),
      enableRangeCommitments: () => ledger.enableRangeCommitments(),
      append: (record, at, statement) => {
        const prior =
          record.type === "verification"
            ? evidence?.verification
            : record.type === "grant"
              ? evidence?.grant
              : undefined;
        // The runtime still verifies the signatures and constructs both records.
        // Reuse sealed startup evidence only when its facts and implementation match.
        if (
          prior &&
          prior.statement === statement &&
          evidenceDigest(prior.record) === evidenceDigest(record)
        )
          return prior;
        return ledger.append(record, at, statement);
      },
    };
    try {
      return await AgentRuntime.create({ ...options, store, ledger: startupLedger });
    } finally {
      evidence = undefined;
    }
  }

  get needsCheckpoint(): boolean {
    const next = this.ledger.head();
    return this.#stateHead?.seq !== next.seq || this.#stateHead.hash !== next.hash;
  }

  delta(
    keys: Pick<RuntimeCheckpoint, "actorKey" | "ownerKey">,
    mandate: string,
    representation?: string,
  ) {
    if (this.needsCheckpoint) corrupt();
    return {
      ...keys,
      mandate,
      ...(representation === undefined ? {} : { representation }),
      entries: this.ledger.entriesSince(this.#head),
      ...(this.#base.seq > 0 ? { ledgerFrom: this.#base.seq, ledgerSeal: this.#seal } : {}),
      ledgerThrough: this.ledger.head().seq,
      ...(this.state.revision !== this.#revision ? { state: this.state.snapshot() } : {}),
    };
  }

  committed(): void {
    this.#head = this.ledger.head();
    this.#revision = this.state.revision;
  }
}
