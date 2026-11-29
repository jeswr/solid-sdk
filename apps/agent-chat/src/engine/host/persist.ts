// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06f-b)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06f-c)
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
  type WalletItem,
} from "@jeswr/agent-reference/host";
import { base64url, CompactSign, calculateJwkThumbprint, compactVerify, importJWK } from "jose";
import type { EngineStorage, SessionPeers, StoredEngine } from "../storage.js";
import type { DisclosureField, PurchaseReceipt } from "./tools.js";
import type { PrincipalSignKind } from "./world.js";

export const SAVE_FAILED = "This session could not be saved. The agent has stopped.";
export const DISCARDED = "The saved session could not be verified and was discarded.";
export const TRACE_LIMIT = 10_000;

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
  readonly actorKey: SigningKey;
  readonly ownerKey?: SigningKey;
  readonly mandate: string;
  readonly representation?: string;
  readonly state: string;
  readonly entries: readonly LedgerEntry[];
}

export interface PausedPurchase {
  readonly productId: string;
  readonly variant?: string;
  readonly checkout: string;
  readonly invoice: string;
  readonly payment?: string;
  readonly chatId?: string;
}

export interface SettledPurchase {
  readonly receipt: PurchaseReceipt;
  readonly receiptJws: string;
  readonly chatId?: string;
  readonly at: string;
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
  typ: PrincipalSignKind,
): Promise<string> {
  const jws = await new CompactSign(bytes)
    .setProtectedHeader({ alg: "ES256", kid: key.kid, typ })
    .sign(key.privateKey);
  await compactVerify(jws, await importJWK(key.publicJwk, "ES256"), { algorithms: ["ES256"] });
  return jws;
}

export async function runtimeStores(saved?: RuntimeCheckpoint) {
  if (!saved) return { state: new MemoryStateStore(), ledger: new MemoryLedger() };
  if (
    typeof saved.state !== "string" ||
    typeof saved.mandate !== "string" ||
    (saved.representation !== undefined && typeof saved.representation !== "string")
  )
    corrupt();
  await verifyKey(saved.actorKey);
  if (saved.actorKey.alg !== "EdDSA") corrupt();
  if (saved.ownerKey) {
    await verifyKey(saved.ownerKey);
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

  delta(
    keys: Pick<RuntimeCheckpoint, "actorKey" | "ownerKey">,
    mandate: string,
    representation?: string,
  ) {
    const next = this.ledger.head();
    const saved = this.state.load().ledgerAuditHead;
    if (saved?.seq !== next.seq || saved.hash !== next.hash) corrupt();
    return {
      ...keys,
      mandate,
      ...(representation === undefined ? {} : { representation }),
      entries: this.ledger.entriesSince(this.#head),
      ...(this.state.revision !== this.#revision ? { state: this.state.snapshot() } : {}),
    };
  }

  committed(): void {
    this.#head = this.ledger.head();
    this.#revision = this.state.revision;
  }
}
