// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06f-b)
import { createDeviceKey, type DeviceKey } from "@jeswr/agent-consent";
import {
  LEDGER_GENESIS,
  type LedgerEntry,
  type LedgerHead,
  MemoryLedger,
  MemoryStateStore,
  type PaymentLedger,
  type SigningKey,
  type TraceEvent,
} from "@jeswr/agent-reference/host";
import { base64url, CompactSign, calculateJwkThumbprint, compactVerify, importJWK } from "jose";
import type { EngineStorage, SessionPeers, StoredEngine } from "../storage.js";

export const SAVE_FAILED = "This session could not be saved. The agent has stopped.";
export const DISCARDED = "The saved session could not be verified and was discarded.";
export const TRACE_LIMIT = 10_000;

type SignedKind = "awp-mandate+jws" | "awp-approval+jws" | "awp-principal-instruction+jws";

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

export interface EngineOpenOptions {
  readonly commit: string;
  readonly demoMode?: boolean;
  readonly now?: () => Date;
  readonly storage?: EngineStorage;
  readonly peers?: SessionPeers;
  /** Verify the principal for these draft bytes using their base64url SHA-256 digest. */
  readonly authorize?: (
    bytes: Uint8Array<ArrayBuffer>,
    kind: SignedKind,
    challenge: string,
  ) => Promise<AuthorizationResult>;
}

export interface RuntimeCheckpoint {
  readonly actorKey: SigningKey;
  readonly ownerKey?: SigningKey;
  readonly mandate: string;
  readonly state: string;
  readonly entries: readonly LedgerEntry[];
}

export interface PausedPurchase {
  readonly productId: string;
  readonly checkout: string;
  readonly invoice: string;
  readonly payment?: string;
}

export interface TraceCheckpoint {
  readonly events: readonly TraceEvent[];
  readonly dropped: number;
  readonly step: number;
  readonly steps: Readonly<Record<number, string>>;
}

interface CheckpointData {
  readonly principal: DeviceKey;
  readonly trace: TraceCheckpoint;
  readonly payments: PaymentLedger["entries"];
  readonly purchase?: PausedPurchase;
  readonly questions: Readonly<Record<string, { chatText: string; ruleText?: string }>>;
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

export async function verifyKey(key: PrivateKey, alg: "ES256" | "EdDSA"): Promise<void> {
  const { privateKey, publicJwk, kid } = key;
  const fields =
    alg === "ES256" ? (["kty", "crv", "x", "y"] as const) : (["kty", "crv", "x"] as const);
  if (
    !(privateKey instanceof CryptoKey) ||
    privateKey.type !== "private" ||
    privateKey.extractable ||
    !privateKey.usages.includes("sign") ||
    Object.keys(publicJwk).length !== fields.length ||
    fields.some((field) => typeof publicJwk[field] !== "string") ||
    publicJwk.crv !== (alg === "ES256" ? "P-256" : "Ed25519") ||
    kid !== (await calculateJwkThumbprint(publicJwk))
  )
    corrupt();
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
  await verifyKey(saved, "ES256");
  return saved;
}

export function sign(key: DeviceKey, bytes: Uint8Array, typ: SignedKind): Promise<string> {
  return new CompactSign(bytes)
    .setProtectedHeader({ alg: "ES256", kid: key.kid, typ })
    .sign(key.privateKey);
}

export async function runtimeStores(saved?: RuntimeCheckpoint) {
  if (!saved) return { state: new MemoryStateStore(), ledger: new MemoryLedger() };
  if (typeof saved.state !== "string" || typeof saved.mandate !== "string") corrupt();
  await verifyKey(saved.actorKey, "EdDSA");
  if (saved.actorKey.alg !== "EdDSA") corrupt();
  if (saved.ownerKey) {
    await verifyKey(saved.ownerKey, "EdDSA");
    if (saved.ownerKey.alg !== "EdDSA") corrupt();
  }
  const state = MemoryStateStore.from(saved.state);
  const head = state.load().ledgerAuditHead;
  if (!head) corrupt();
  return { state, ledger: MemoryLedger.from(saved.entries, { expectedHead: head }) };
}

export class RuntimeCursor {
  #head: LedgerHead;
  #revision: number;

  constructor(
    readonly state: MemoryStateStore,
    readonly ledger: MemoryLedger,
    saved: boolean,
  ) {
    this.#head = saved ? ledger.head() : LEDGER_GENESIS;
    this.#revision = saved ? state.revision : -1;
  }

  delta(keys: Pick<RuntimeCheckpoint, "actorKey" | "ownerKey">, mandate: string) {
    const next = this.ledger.head();
    const saved = this.state.load().ledgerAuditHead;
    if (saved?.seq !== next.seq || saved.hash !== next.hash) corrupt();
    return {
      ...keys,
      mandate,
      entries: this.ledger.entriesSince(this.#head),
      ...(this.state.revision !== this.#revision ? { state: this.state.snapshot() } : {}),
    };
  }

  committed(): void {
    this.#head = this.ledger.head();
    this.#revision = this.state.revision;
  }
}
