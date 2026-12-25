// biome-ignore-all lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 fix round 6)
// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 merge)
// AUTHORED-BY Claude Opus 5.5 (Brief 60-80c)
// AUTHORED-BY Codex GPT-6.2 Sol (Review round 5)
/**
 * Operator-configured trust roots and registers for the inbound gate (trust suite
 * `register-chain`, TF-3 to TF-7). The own list is the gate's pinned trust store plus the
 * operator's blocks. A sender known to neither is looked up through the configured registers,
 * in the configured order, through a host-injected fetch seam. Answers are OpenID Federation
 * entity statements, verified by the reference suite's `verifyFederationChain` (signature,
 * expiry, hop order, scoped delegation and the sender's key). Nothing a peer or a model sends
 * can add a root, a register or a block.
 *
 * Every check runs inside the reference runtime's key seam (`gates.webId`), which the runtime
 * calls after it has decoded the carriage (polling, direct HTTP or A2A) and before it verifies
 * the signature. Each acceptance is bound to the receive that asked for it.
 */
import { digestBytes } from "@jeswr/agent-model";
import type { EvidenceItem } from "@jeswr/agent-reference";
import { checkPinnedRecord, type PublicKeyRecord } from "@jeswr/agent-reference/mechanisms/jws";
import type { PinnedKey, TrustStore } from "@jeswr/agent-reference/mechanisms/trust";
import {
  type FederationAnswer,
  type FederationSubjectKey,
  verifyFederationChain,
} from "@jeswr/agent-reference/suites/trust-federation";
import {
  type PathStep,
  type Resolution,
  TrustResolver,
} from "@jeswr/agent-reference/trust/resolver";
import { decodeJws } from "@jeswr/agent-reference/wire/inspect";
import type { DeclaredRouting } from "@jeswr/agent-reference/wire/message-packet";
import { AsyncLocalStorage } from "async_hooks";
import { join } from "path";
import { z } from "zod";
import { readPrivate } from "./local.js";

export const TRUST_REGISTERS_FILE = "trust-registers.json";
/** The suite default: at most three delegation hops between a root and the answer. */
export const DEFAULT_MAX_HOPS = 3;
/** The operator's default cap on how long a register answer is reused. */
export const DEFAULT_MAX_ANSWER_SECONDS = 3600;
const MAX_STATEMENT_BYTES = 64 * 1024;
const DEFAULT_TIMEOUT_MS = 5_000;
/** One deadline for every register call of a single lookup. */
const DEFAULT_DEADLINE_MS = 8_000;
const NEGATIVE_TTL_MS = 60_000;
const MAX_CACHED_ANSWERS = 256;
/** Default lookup budget: per window, for all parties and for one declared party. */
export const DEFAULT_LOOKUP_LIMITS = Object.freeze({
  windowMs: 60_000,
  /** Register fetches per window, for all parties. */
  perWindow: 60,
  /**
   * Register fetches per window for one party, counting only fetches whose message the runtime
   * then verified with the key they returned. A fetch for a message not (yet) verified counts
   * against the window's total only, so traffic that merely claims a party never spends it.
   */
  perParty: 6,
  /** Block records per window. */
  records: 120,
});
const KID = /^[A-Za-z0-9_-]{43}$/;
const UNSAFE_TEXT = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\s]/u;

export const iri = z
  .string()
  .max(2048)
  .refine((value) => {
    // Checked before parsing: the URL parser strips some control characters.
    if (UNSAFE_TEXT.test(value)) return false;
    try {
      const url = new URL(value);
      return (
        (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password
      );
    } catch {
      return false;
    }
  }, "Expected an http(s) IRI without credentials, spaces or control characters");
const token = z
  .string()
  .min(1)
  .max(256)
  .regex(/^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}\s]+$/u);
const rootKey = z.strictObject({
  kid: z.string().regex(KID),
  alg: z.literal("EdDSA"),
  publicJwk: z.strictObject({
    kty: z.literal("OKP"),
    crv: z.literal("Ed25519"),
    x: z.string().regex(KID),
  }),
});
export const trustRootSchema = z.strictObject({
  id: iri,
  keys: z.array(rootKey).min(1).max(8),
});
export const trustRegisterSchema = z.strictObject({
  id: iri,
  /** The accepted root whose signed delegation names this register. */
  root: iri,
  /** The purpose the operator accepts this register's answers for. */
  purpose: token,
  /** The kinds of claim the operator accepts this register's answers for. */
  claimTypes: z.array(token).min(1).max(64),
  /** Operations a listed party may be sent; none unless the operator names them. */
  operations: z.array(token).max(64).optional(),
  maxHops: z.number().int().min(2).max(6).optional(),
  /** The longest the gate reuses one answer, whatever expiry the register signed. */
  maxAnswerSeconds: z.number().int().min(60).max(86_400).optional(),
});
export const trustRegistersSchema = z
  .strictObject({
    version: z.literal(1),
    roots: z.array(trustRootSchema).max(16),
    /** Consulted in this order; the first register that answers decides. */
    registers: z.array(trustRegisterSchema).max(16),
    /** Own-list blocks. A block beats a pin and every register entry. */
    blocked: z.array(iri).max(1024),
  })
  .superRefine((value, ctx) => {
    const roots = value.roots.map(({ id }) => id);
    if (new Set(roots).size !== roots.length)
      ctx.addIssue({ code: "custom", message: "Duplicate trust root" });
    const registers = value.registers.map(({ id }) => id);
    if (new Set(registers).size !== registers.length)
      ctx.addIssue({ code: "custom", message: "Duplicate trust register" });
    if (new Set(value.blocked).size !== value.blocked.length)
      ctx.addIssue({ code: "custom", message: "Duplicate block" });
    for (const register of value.registers) {
      if (!roots.includes(register.root))
        ctx.addIssue({ code: "custom", message: "Register names an unknown root" });
      if (roots.includes(register.id))
        ctx.addIssue({ code: "custom", message: "A register cannot also be a root" });
    }
  });
export type TrustRoot = z.infer<typeof trustRootSchema>;
export type TrustRegister = z.infer<typeof trustRegisterSchema>;
export type TrustRegisters = z.infer<typeof trustRegistersSchema>;

export const EMPTY_TRUST_REGISTERS: TrustRegisters = Object.freeze({
  version: 1,
  roots: [],
  registers: [],
  blocked: [],
}) as TrustRegisters;

/** Every root key must carry its own RFC 7638 thumbprint. */
export async function validateTrustRegisters(value: unknown): Promise<TrustRegisters> {
  const parsed = trustRegistersSchema.parse(value);
  for (const root of parsed.roots) {
    const kids = root.keys.map(({ kid }) => kid);
    if (new Set(kids).size !== kids.length) throw new Error("Duplicate trust root key");
    for (const key of root.keys)
      if (!(await checkPinnedRecord(key))) throw new Error("Trust root key thumbprint mismatch");
  }
  return parsed;
}

/** Read the operator's private register configuration. A missing file configures nothing. */
export async function readTrustRegisters(directory: string): Promise<TrustRegisters> {
  const text = await readPrivate(join(directory, TRUST_REGISTERS_FILE));
  if (text === undefined) return EMPTY_TRUST_REGISTERS;
  return validateTrustRegisters(JSON.parse(text));
}

/** The effective hop limit of a register. */
export const hopLimit = (register: TrustRegister) => register.maxHops ?? DEFAULT_MAX_HOPS;
/** The effective answer lifetime cap of a register, in seconds. */
export const answerLimit = (register: TrustRegister) =>
  register.maxAnswerSeconds ?? DEFAULT_MAX_ANSWER_SECONDS;

/**
 * Host seam for one register question. Returns the register's answer as an ordered chain of
 * entity-statement JWTs (root configuration, the root's delegation to the register, any
 * further delegation, the register's statement about the party, the party's own entity
 * configuration), or `null` when the register has no entry for the party. Throwing means the
 * register could not be reached. The normal CLI installs no fetcher.
 */
export type RegisterFetch = (query: {
  readonly register: string;
  readonly root: string;
  readonly party: string;
  readonly purpose: string;
  readonly claimTypes: readonly string[];
  readonly signal: AbortSignal;
}) => Promise<readonly string[] | null>;

export interface LookupLimits {
  readonly windowMs: number;
  readonly perWindow: number;
  readonly perParty: number;
  readonly records: number;
}
export type LookupOutcome = "accepted" | "not-accepted" | "blocked" | "no-route" | "unresolved";
export type LookupReason =
  | "source-not-authoritative"
  | "status-withdrawn"
  | "lookup-failed"
  | "source-unknown";
/** How fresh one answer was when the lookup used it (TF-6). */
export interface AnswerFreshness {
  /** When this lookup checked the answer. */
  readonly checkedAt: string;
  /** When the register gave it, or when the fetch failed; earlier than the check if cached. */
  readonly fetchedAt?: string;
  /** When the issuer signed it. */
  readonly issuedAt?: string;
  /** When it stops being usable: its signed expiry, or when the gate asks an unsigned one again. */
  readonly expires?: string;
}
export interface LookupStep extends AnswerFreshness {
  /** The own list, a root or a register, by IRI. */
  readonly at: string;
  readonly kind: "own-list" | "root" | "register";
  readonly says:
    | "no-entry"
    | "blocked"
    | "delegates"
    | "accepted"
    | "out-of-scope"
    | "suspended"
    | "withdrawn"
    | "unreachable"
    | "unverifiable";
}
/**
 * A content-free lookup record (TF-6): no message content, statements or key material. A
 * declared identity appears only as a digest; `party` is set only when a verified register
 * answer named it, and `block` only names the operator's own matching block.
 */
export interface TrustLookup {
  readonly partyDigest: string;
  readonly party?: string;
  readonly block?: string;
  /** The configured register whose answer was accepted. */
  readonly register?: string;
  readonly kid: string;
  readonly outcome: LookupOutcome;
  readonly reason?: LookupReason;
  readonly checkedAt: string;
  readonly expires?: string;
  readonly cached?: true;
  readonly path: readonly LookupStep[];
}
type Accepted = TrustLookup & {
  readonly party: string;
  readonly expires: string;
  readonly key: PinnedKey;
  readonly scope: TrustRegister;
};
/**
 * What an admission rested on, recorded in the gate ledger after the admitting receive and
 * re-checked before a saved admission is reused. Identities are digests: the verified actor,
 * the declared party and, for a pin, the pinned party. A pin is bound by its thumbprint (the
 * kid) and identities; a register by its IRI and a fingerprint of its scope and root keys.
 */
export interface AdmissionBasis {
  /** The gate's admission receipt: unique to one receive, and carried by its saved verdict. */
  readonly admission: string;
  readonly basis: "pin" | "register";
  readonly kid: string;
  readonly actor: string;
  readonly declaredParty?: string;
  readonly pinnedParty?: string;
  readonly register?: string;
  readonly policy?: string;
}
/** The state of one runtime receive. Nothing outlives it. */
export interface ReceiveScope {
  readonly records: TrustLookup[];
  accepted?: Accepted;
  /** The seam's refusal of this receive and the more specific reason the gate decides. */
  refusal?: {
    readonly seam: "unknown-key" | "lookup-failed" | "not-authorised";
    readonly decision: LookupReason;
    readonly block?: string;
  };
  /** Digests of compact proofs the key seam saw in this receive, including credentials. */
  readonly envelopes: Set<string>;
  /** The key thumbprint a signed document declared at the seam. */
  documentKid?: string;
  /** The party, register and requested thumbprint for each fetch. */
  readonly fetches: { readonly party: string; readonly register: string; readonly kid: string }[];
}

export const TRUST_LOOKUP_EVENT = "trust-lookup";
export const OWN_LIST = "urn:awp:own-list";

export const TRUST_ADMISSION_EVENT = "trust-admission";
const digestSchema = z.string().regex(/^sha-256:[a-f0-9]{64}$/);
const admissionRecord = z.object({
  type: z.literal(TRUST_ADMISSION_EVENT),
  admission: z.uuid(),
  basis: z.enum(["pin", "register"]),
  kid: z.string().regex(KID),
  actor: digestSchema,
  declaredParty: digestSchema.optional(),
  pinnedParty: digestSchema.optional(),
  register: z.string().optional(),
  policy: digestSchema.optional(),
});

/** The admission bases retained in the gate ledger, keyed by their admission receipt. */
export function admissionBases(
  entries: readonly { readonly record: Record<string, unknown> }[],
): Map<string, AdmissionBasis> {
  const bases = new Map<string, AdmissionBasis>();
  for (const { record } of entries) {
    const parsed = admissionRecord.safeParse(record);
    if (!parsed.success) continue;
    const { type: _type, ...basis } = parsed.data;
    bases.set(basis.admission, basis);
  }
  return bases;
}

/** A fingerprint of everything an answer from this register was accepted under. */
function policyFingerprint(register: TrustRegister, root: TrustRoot | undefined) {
  return digestBytes(
    JSON.stringify([
      register.id,
      register.root,
      register.purpose,
      [...register.claimTypes].sort(),
      [...(register.operations ?? [])].sort(),
      hopLimit(register),
      answerLimit(register),
      root ? root.keys.map(({ kid }) => kid).sort() : null,
    ]),
  );
}

const step = (
  at: string,
  kind: LookupStep["kind"],
  says: LookupStep["says"],
  freshness: AnswerFreshness,
): LookupStep => ({ at, kind, says, ...freshness });
const instant = (ms: number) => new Date(ms).toISOString();
/** The signed times of an issuer's answers: the oldest signature and the earliest expiry. */
const signedTimes = (answers: readonly FederationAnswer[]) =>
  answers.length
    ? {
        issuedAt: instant(Math.min(...answers.map(({ issuedAt }) => issuedAt)) * 1000),
        expires: instant(Math.min(...answers.map(({ expires }) => expires)) * 1000),
      }
    : {};

/** The purpose a signed message declares for itself (an invocation, or proposed terms). */
function declaredPurpose(payload: Record<string, unknown> | undefined): string | undefined {
  const body = payload?.body as Record<string, unknown> | undefined;
  const terms = body?.terms as Record<string, unknown> | undefined;
  const purpose =
    payload?.kind === "invoke"
      ? body?.purpose
      : payload?.kind === "propose"
        ? terms?.purpose
        : undefined;
  return typeof purpose === "string" ? purpose : undefined;
}

/**
 * A sliding-window budget, checked before any fetch: room in the window's total and in the
 * party's own count. `take` spends the total only; `charge` adds to a party's count, which the
 * gate does only once the runtime has verified a message with the key a fetch returned.
 */
class LookupBudget {
  readonly #all: number[] = [];
  readonly #parties = new Map<string, number[]>();
  readonly #limits: Pick<LookupLimits, "windowMs" | "perWindow" | "perParty">;
  constructor(limits: Pick<LookupLimits, "windowMs" | "perWindow" | "perParty">) {
    this.#limits = limits;
  }
  #expire(now: number) {
    const since = now - this.#limits.windowMs;
    while (this.#all.length && (this.#all[0] as number) <= since) this.#all.shift();
    for (const [key, times] of this.#parties) {
      while (times.length && (times[0] as number) <= since) times.shift();
      if (!times.length) this.#parties.delete(key);
    }
  }
  take(party: string, now: number): boolean {
    this.#expire(now);
    if (this.#all.length >= this.#limits.perWindow) return false;
    if ((this.#parties.get(party)?.length ?? 0) >= this.#limits.perParty) return false;
    this.#all.push(now);
    return true;
  }
  charge(party: string, now: number): void {
    this.#expire(now);
    this.#parties.set(party, [...(this.#parties.get(party) ?? []), now]);
  }
}

type CachedAnswer = {
  readonly answer: readonly string[] | null | "unreachable";
  readonly fetchedAt: number;
  readonly until: number;
};

/**
 * The register lookups of one opened gate. `receive` opens a scope around one runtime receive;
 * the runtime's key seam then checks blocks, pins and registers for the exact message it is
 * verifying, and the resolver answers only from that scope's verified result.
 */
export class RegisterLookups {
  // ES private state: the reference runtime walks its gate context for known identifiers,
  // so nothing here is enumerable (and the resolver back-reference cannot form a cycle).
  readonly #answers = new Map<string, CachedAnswer>();
  readonly #scope = new AsyncLocalStorage<ReceiveScope>();
  readonly #resolver: TrustResolver;
  readonly #budget: LookupBudget;
  /** Audit records of refusals that need no fetch (blocks) have their own window. */
  readonly #records: LookupBudget;
  readonly #options: {
    readonly config: TrustRegisters;
    readonly trust: TrustStore;
    readonly identity: { readonly actor: string; readonly party?: string };
    readonly fetch?: RegisterFetch;
    readonly now: () => Date;
    readonly timeoutMs?: number;
    readonly deadlineMs?: number;
    readonly limits?: Partial<LookupLimits>;
  };

  constructor(options: RegisterLookups["options"]) {
    this.#options = options;
    const limits = { ...DEFAULT_LOOKUP_LIMITS, ...options.limits };
    this.#budget = new LookupBudget(limits);
    this.#records = new LookupBudget({
      windowMs: limits.windowMs,
      perWindow: limits.records,
      perParty: limits.records,
    });
    this.#resolver = new RegisterTrustResolver(this);
  }

  private get options() {
    return this.#options;
  }

  get resolver(): TrustResolver {
    return this.#resolver;
  }

  get config(): TrustRegisters {
    return this.options.config;
  }

  get trust(): TrustStore {
    return this.options.trust;
  }

  /** The scope of the receive in progress, if any. */
  current(): ReceiveScope | undefined {
    return this.#scope.getStore();
  }

  /** Run one runtime receive in its own scope and return what its checks recorded. */
  async receive<T>(work: () => Promise<T>): Promise<{ result: T; scope: ReceiveScope }> {
    const scope: ReceiveScope = { records: [], envelopes: new Set(), fetches: [] };
    const result = await this.#scope.run(scope, work);
    return { result, scope };
  }

  /**
   * The operator's block that matches any of these identities. A pinned key binds a subject
   * to a party, so a block on either covers the key and the other identity it is bound to.
   */
  blockFor(...identities: readonly (string | undefined)[]): string | undefined {
    const { blocked } = this.options.config;
    if (!blocked.length) return undefined;
    for (const id of identities) {
      if (id === undefined) continue;
      if (blocked.includes(id)) return id;
      for (const key of this.options.trust.data.keys) {
        if (key.subject !== id && key.party !== id) continue;
        const bound = [key.subject, key.party].find((x) => x !== undefined && blocked.includes(x));
        if (bound) return bound;
      }
    }
    return undefined;
  }

  /** The actor key pinned under this thumbprint, if its stated window covers now (ID-4). */
  private pinnedKey(kid: string): PinnedKey | undefined {
    return this.options.trust.resolver("actor", undefined, this.options.now().toISOString())(kid);
  }

  /** Own-list parties: every pinned key subject and the party a pinned actor represents. */
  pinned(identity: string): boolean {
    return this.options.trust.data.keys.some(
      (key) =>
        (key.subject === identity || key.party === identity) &&
        key.subject !== this.options.trust.data.owner,
    );
  }

  /** A block that matches an identity known only by its digest. */
  private blockForDigest(digest: string | undefined): string | undefined {
    if (digest === undefined) return undefined;
    const block = this.options.config.blocked.find((id) => digestBytes(id) === digest);
    if (block) return block;
    for (const key of this.options.trust.data.keys)
      if (
        digestBytes(key.subject) === digest ||
        (key.party !== undefined && digestBytes(key.party) === digest)
      ) {
        const bound = this.blockFor(key.subject, key.party);
        if (bound) return bound;
      }
    return undefined;
  }

  /**
   * Whether a saved admission may be reused: its basis must be recorded, none of its identities
   * blocked, and the pin (same thumbprint, same identities) or the register (same IRI, scope and
   * root keys) it rested on must still be in effect. Anything else needs fresh evidence.
   */
  stillAdmits(basis: AdmissionBasis | undefined): boolean {
    if (!basis) return false;
    if ([basis.actor, basis.declaredParty, basis.pinnedParty].some((d) => this.blockForDigest(d)))
      return false;
    if (basis.basis === "pin") {
      const key = this.pinnedKey(basis.kid);
      return (
        !!key &&
        digestBytes(key.subject) === basis.actor &&
        (key.party === undefined ? undefined : digestBytes(key.party)) === basis.pinnedParty
      );
    }
    // A register vouched for an unpinned actor. Once the operator pins it (under any key), a
    // fresh delivery would never be looked up, so the saved one is not reused either.
    const { owner, keys } = this.options.trust.data;
    if (
      keys.some(
        (key) =>
          key.subject !== owner &&
          (digestBytes(key.subject) === basis.actor ||
            (key.party !== undefined && digestBytes(key.party) === basis.actor)),
      )
    )
      return false;
    const register = this.options.config.registers.find(({ id }) => id === basis.register);
    if (!register) return false;
    const root = this.options.config.roots.find(({ id }) => id === register.root);
    return policyFingerprint(register, root) === basis.policy;
  }

  /**
   * After an admitting receive: the envelope's verified sender (its verification and the
   * `message-in` record), checked against the own list, and the basis to record under this
   * receive's admission receipt.
   *
   * The envelope is the compact message the key seam saw in this receive, so its verification
   * is the one record over exactly those bytes; a credential verified inside the message never
   * stands in for it. A signed admission whose envelope attribution cannot be established that
   * way (a signed document, whose seam sees only hints, or more than one candidate) is refused
   * while the operator has any block configured. Without blocks, a signed document whose one
   * sender-attributed verification used the key the seam saw declared records that key's basis
   * even when the seam also saw a compact credential.
   */
  admission(
    records: readonly Record<string, unknown>[],
    message: { id?: string; conversation?: string; receipt?: string },
    scope: Pick<ReceiveScope, "accepted" | "documentKid" | "envelopes">,
  ): { block?: string; kid?: string; basis?: AdmissionBasis } {
    const index = records.findLastIndex(
      (r) =>
        r.type === "message-in" && r.id === message.id && r.conversation === message.conversation,
    );
    const arrived = records[index];
    if (!arrived) return {};
    const verifications = records.slice(0, index).filter((r) => r.type === "verification");
    const actor = typeof arrived.from === "string" ? arrived.from : undefined;
    const declared =
      typeof arrived.onBehalfOfClaim === "string" ? arrived.onBehalfOfClaim : undefined;
    const [envelope] =
      scope.documentKid === undefined && scope.envelopes.size === 1 ? scope.envelopes : [];
    const candidates =
      envelope === undefined ? [] : verifications.filter((r) => r.protectedObject === envelope);
    const verification = candidates.length === 1 ? candidates[0] : undefined;
    // An unsigned envelope attributes nothing; there is no sender to check or basis to keep.
    if (verification?.outcome === "not-applicable") return {};
    const kid = verification?.verificationMaterial;
    if (
      verification?.outcome !== "valid" ||
      typeof kid !== "string" ||
      actor === undefined ||
      verification.attributedTo !== actor
    ) {
      // Nothing signed was verified: the message is unsigned, as before.
      if (!verifications.some((r) => r.outcome === "valid")) return {};
      const attributed = verifications.filter(
        (r) => r.outcome === "valid" && actor !== undefined && r.attributedTo === actor,
      );
      const [senderVerification] = attributed.length === 1 ? attributed : [];
      const material = senderVerification?.verificationMaterial;
      if (this.options.config.blocked.length)
        return {
          block: this.blockFor(actor, declared) ?? OWN_LIST,
          kid: typeof material === "string" ? material : "",
        };
      // The runtime records the document verification before assessing its credentials.
      // Require that record to be the sole valid sender attribution and match the document seam.
      if (
        typeof material !== "string" ||
        material !== scope.documentKid ||
        senderVerification !== verifications[0] ||
        actor === undefined ||
        message.receipt === undefined
      )
        return {};
      return this.basisOf(message.receipt, material, actor, declared, scope);
    }
    const pinned = this.pinnedKey(kid);
    const block = this.blockFor(actor, declared, pinned?.subject, pinned?.party);
    if (block) return { block, kid };
    if (message.receipt === undefined) return {};
    return this.basisOf(message.receipt, kid, actor, declared, scope);
  }

  /** The pin, or the register answer accepted in this receive, that the sender's key rests on. */
  private basisOf(
    receipt: string,
    kid: string,
    actor: string,
    declared: string | undefined,
    { accepted }: Pick<ReceiveScope, "accepted">,
  ): { basis?: AdmissionBasis } {
    const pinned = this.pinnedKey(kid);
    const common = {
      admission: receipt,
      kid,
      actor: digestBytes(actor),
      ...(declared !== undefined && { declaredParty: digestBytes(declared) }),
    };
    if (pinned && pinned.subject === actor)
      return {
        basis: {
          ...common,
          basis: "pin",
          ...(pinned.party !== undefined && { pinnedParty: digestBytes(pinned.party) }),
        },
      };
    if (accepted && accepted.kid === kid && accepted.party === actor) {
      const root = this.options.config.roots.find(({ id }) => id === accepted.scope.root);
      return {
        basis: {
          ...common,
          basis: "register",
          register: accepted.scope.id,
          policy: policyFingerprint(accepted.scope, root),
        },
      };
    }
    return {};
  }

  /**
   * The runtime verified this receive's message with the accepted key. Charge the party
   * for the fetch from the register that supplied that key.
   */
  confirm(scope: Pick<ReceiveScope, "accepted" | "fetches">): void {
    const { accepted } = scope;
    if (
      accepted &&
      scope.fetches.some(
        ({ party, register, kid }) =>
          party === accepted.party && register === accepted.scope.id && kid === accepted.key.kid,
      )
    )
      this.#budget.charge(digestBytes(accepted.party), this.options.now().getTime());
  }

  /** A content-free record of a block found after the runtime verified the sender. */
  blockedRecord(block: string, kid: string): TrustLookup | undefined {
    const at = this.options.now();
    if (!this.#records.take(OWN_LIST, at.getTime())) return undefined;
    return {
      partyDigest: digestBytes(block),
      block,
      kid,
      outcome: "blocked",
      checkedAt: at.toISOString(),
      path: [step(OWN_LIST, "own-list", "blocked", { checkedAt: at.toISOString() })],
    };
  }

  /** The reference runtime's key-discovery seam. It runs after carriage decoding. */
  readonly keySeam = {
    resolve: (jws: string) => this.resolveCompact(jws),
    /** The document path: the declared kid, sender and purpose are the only hints. */
    resolveDeclared: async (
      _configuration: string,
      kid: string,
      declared: DeclaredRouting = {},
    ) => {
      const scope = this.current();
      if (scope) scope.documentKid = kid;
      return this.discover(kid, declared);
    },
    recipient: async () => undefined,
  };

  /** Refuse through the seam, and keep the reason the gate decides for the receive. */
  private refuse(scope: ReceiveScope | undefined, decision: LookupReason, block?: string) {
    const reason: "unknown-key" | "lookup-failed" =
      decision === "lookup-failed" ? "lookup-failed" : "unknown-key";
    if (scope) scope.refusal = { seam: reason, decision, ...(block !== undefined && { block }) };
    // Only a signed status or the operator's block withdraws a key. No entry is not a withdrawal.
    const revoked = decision === "status-withdrawn" || block !== undefined;
    return { ok: false as const, reason, ...(revoked && { revoked: true as const }) };
  }

  private ownList(
    kid: string,
    declared: { actor?: string; onBehalfOf?: string },
  ): ReturnType<RegisterLookups["refuse"]> | "pinned" | undefined {
    const scope = this.current();
    const pinned = KID.test(kid) ? this.pinnedKey(kid) : undefined;
    const block = this.blockFor(
      pinned?.subject,
      pinned?.party,
      declared.actor,
      declared.onBehalfOf,
    );
    if (block) {
      const party = pinned?.party ?? pinned?.subject ?? declared.onBehalfOf ?? declared.actor ?? "";
      const at = this.options.now();
      if (scope && this.#records.take(OWN_LIST, at.getTime()))
        scope.records.push({
          partyDigest: digestBytes(party),
          block,
          kid: KID.test(kid) ? kid : "",
          outcome: "blocked",
          checkedAt: at.toISOString(),
          path: [step(OWN_LIST, "own-list", "blocked", { checkedAt: at.toISOString() })],
        });
      // The seam has no block reason: the own list withdraws acceptance of this key.
      return this.refuse(scope, "source-not-authoritative", block);
    }
    return pinned ? "pinned" : undefined;
  }

  private async resolveCompact(jws: string) {
    // The envelope the runtime is about to verify: its verification is the record over these
    // exact bytes.
    if (typeof jws === "string") this.current()?.envelopes.add(digestBytes(jws));
    const { header, payload } = decodeJws(jws) as {
      header?: Record<string, unknown>;
      payload?: Record<string, unknown>;
    };
    const kid = header?.kid;
    if (typeof kid !== "string" || !KID.test(kid)) return undefined;
    // Routing hints only: the accepted key must still verify the exact signed message.
    const from = payload?.from as { actor?: unknown; onBehalfOf?: unknown } | undefined;
    const actor = typeof from?.actor === "string" ? from.actor : undefined;
    const onBehalfOf = typeof from?.onBehalfOf === "string" ? from.onBehalfOf : undefined;
    return this.discover(kid, { actor, onBehalfOf, purpose: declaredPurpose(payload) });
  }

  /** Own list first, then the registers scoped to the declared purpose. */
  private async discover(kid: string, { actor, onBehalfOf, purpose }: DeclaredRouting) {
    if (!KID.test(kid)) return undefined;
    const own = this.ownList(kid, { actor, onBehalfOf });
    if (own === "pinned") return undefined;
    if (own) return own;
    const scope = this.current();
    const { identity, config } = this.options;
    const registers = config.registers.filter((register) => register.purpose === purpose);
    if (
      !scope ||
      !actor ||
      !registers.length ||
      // A register vouches for one party. Until a chain can bind an agent to the party it acts
      // for, the register-listed party must sign as itself.
      (onBehalfOf !== undefined && onBehalfOf !== actor) ||
      // An unpinned key can never speak for a pinned identity or for this gate.
      this.pinned(actor) ||
      actor === identity.actor ||
      actor === identity.party ||
      actor === this.options.trust.data.owner ||
      !iri.safeParse(actor).success
    )
      return undefined;
    const looked = await this.lookup(actor, kid, purpose as string, registers);
    // Over budget: no fetch and no record, so a flood cannot drive register traffic.
    if (!looked) return this.refuse(scope, "lookup-failed");
    scope.records.push(record(looked));
    if (looked.outcome !== "accepted" || !("key" in looked))
      return this.refuse(scope, looked.reason ?? "lookup-failed");
    scope.accepted = looked;
    // The engine may reply to this key, so it stops with the answer that vouched for it. That
    // expiry is never later than the key's own.
    return { ok: true as const, key: { ...looked.key, validUntil: looked.expires } };
  }

  /**
   * TF-7: registers in the configured order; an unreachable or unverifiable one is final. One
   * deadline bounds every register call of the lookup. Returns undefined when a fetch was needed
   * but the budget is spent: nothing is fetched or recorded then.
   */
  private async lookup(
    party: string,
    kid: string,
    purpose: string,
    registers: readonly TrustRegister[],
  ): Promise<TrustLookup | Accepted | undefined> {
    const deadline = Date.now() + (this.options.deadlineMs ?? DEFAULT_DEADLINE_MS);
    // Set only when every answer used came from the statement cache.
    let cached: boolean | undefined;
    let at = this.options.now().toISOString();
    const path: LookupStep[] = [step(OWN_LIST, "own-list", "no-entry", { checkedAt: at })];
    const result = (outcome: LookupOutcome, reason: LookupReason): TrustLookup => ({
      partyDigest: digestBytes(party),
      kid,
      outcome,
      reason,
      checkedAt: at,
      ...(cached && { cached: true as const }),
      path,
    });
    for (const register of registers) {
      const root = this.options.config.roots.find(({ id }) => id === register.root);
      if (!root) {
        path.push(step(register.id, "register", "unverifiable", { checkedAt: at }));
        return result("unresolved", "lookup-failed");
      }
      let checked: Awaited<ReturnType<RegisterLookups["check"]>>;
      let given: Pick<AnswerFreshness, "fetchedAt" | "expires">;
      let refresh = false;
      for (;;) {
        const answered = await this.answer(register, party, kid, purpose, deadline, refresh);
        if (!answered) return undefined;
        cached = (cached ?? true) && answered.cached;
        given = { fetchedAt: instant(answered.fetchedAt), expires: instant(answered.until) };
        // Verify at the time the answer arrived, not when the question was sent.
        at = this.options.now().toISOString();
        checked = await this.check(register, root, party, kid, purpose, answered, at);
        // A cached chain that no longer verifies (expired, or without this key) gets one
        // budgeted refresh before it decides.
        if (!answered.cached || !Array.isArray(answered.answer) || checked.kind === "accepted")
          break;
        refresh = true;
      }
      if (checked.kind === "no-entry") {
        path.push(step(register.id, "register", "no-entry", { checkedAt: at, ...given }));
        continue;
      }
      if (checked.kind === "failed") {
        const freshness = { checkedAt: at, ...given, ...signedTimes(checked.answers ?? []) };
        path.push(step(register.id, "register", checked.says, freshness));
        if (checked.says === "suspended" || checked.says === "withdrawn")
          return result("not-accepted", "status-withdrawn");
        return checked.says === "out-of-scope"
          ? result("not-accepted", "source-not-authoritative")
          : result("unresolved", "lookup-failed");
      }
      const { answers, route } = checked;
      const freshness = (issuer: string): AnswerFreshness => ({
        checkedAt: at,
        fetchedAt: given.fetchedAt,
        ...signedTimes(answers.filter((answer) => answer.issuer === issuer)),
      });
      path.push(step(root.id, "root", "delegates", freshness(root.id)));
      const delegated = route.slice(1, -2);
      for (const [index, id] of delegated.entries())
        path.push(
          step(
            id,
            "register",
            index === delegated.length - 1 ? "accepted" : "delegates",
            freshness(id),
          ),
        );
      return {
        partyDigest: digestBytes(party),
        party,
        kid,
        outcome: "accepted",
        checkedAt: at,
        expires: new Date(checked.expiresMs).toISOString(),
        ...(cached && { cached: true as const }),
        path,
        register: register.id,
        key: { ...checked.key, role: "actor", subject: party, party },
        scope: register,
      };
    }
    return result("no-route", "source-unknown");
  }

  /** Verify one register answer for this exact question, and cap its reuse at its expiry. */
  private async check(
    register: TrustRegister,
    root: TrustRoot,
    party: string,
    kid: string,
    purpose: string,
    answered: CachedAnswer & { cacheKey: string },
    at: string,
  ): Promise<
    | { kind: "no-entry" }
    | {
        kind: "failed";
        says: "unreachable" | "unverifiable" | "out-of-scope" | "suspended" | "withdrawn";
        /** The verified statements a refusal rests on. */
        answers?: readonly FederationAnswer[];
      }
    | {
        kind: "accepted";
        key: FederationSubjectKey;
        expiresMs: number;
        route: readonly string[];
        answers: readonly FederationAnswer[];
      }
  > {
    const statements = answered.answer;
    if (statements === null) return { kind: "no-entry" };
    if (statements === "unreachable") return { kind: "failed", says: "unreachable" };
    if (
      !Array.isArray(statements) ||
      statements.length < 4 ||
      statements.length > hopLimit(register) + 2 ||
      !statements.every((s) => typeof s === "string" && s.length <= MAX_STATEMENT_BYTES)
    )
      return { kind: "failed", says: "unverifiable" };
    const evidence: EvidenceItem[] = statements.map((value) => ({
      role: "membership",
      format: "openid-entity-statement+jwt",
      value,
    }));
    const checked = await verifyFederationChain(
      evidence,
      {
        anchor: root.id,
        keys: root.keys as readonly PublicKeyRecord[],
        subject: party,
        purpose,
        claimTypes: register.claimTypes,
        expectedSubjectKey: kid,
      },
      at,
    );
    // The register the root delegated to must be the one the operator configured. A verified
    // route through another register fails before its scope is interpreted.
    if (checked.path.length > 1 && checked.path[1] !== register.id)
      return { kind: "failed", says: "unverifiable" };
    const { answers } = checked;
    if (checked.reason === "status-withdrawn") {
      // The register's signed word about the party, so it ends the chains of its other keys too.
      this.dropChains(register, party, purpose);
      return {
        kind: "failed",
        says: answers.some(({ status }) => status === "withdrawn") ? "withdrawn" : "suspended",
        answers,
      };
    }
    if (checked.reason === "source-not-authoritative")
      return { kind: "failed", says: "out-of-scope", answers };
    if (!checked.ok || !checked.key) return { kind: "failed", says: "unverifiable" };
    const expiresMs = Math.min(
      (checked.expires ?? 0) * 1000,
      answered.fetchedAt + answerLimit(register) * 1000,
    );
    if (!Number.isFinite(expiresMs) || expiresMs <= Date.parse(at))
      return { kind: "failed", says: "unverifiable" };
    // Never reuse the statements past the chain's own signed expiry.
    const entry = this.#answers.get(answered.cacheKey);
    if (entry && entry.answer === statements)
      this.#answers.set(answered.cacheKey, { ...entry, until: Math.min(entry.until, expiresMs) });
    return { kind: "accepted", key: checked.key, expiresMs, route: checked.path, answers };
  }

  /**
   * One register's answer about a party: cached signed statements (a chain or a failed fetch
   * per party and key, a "no entry" answer per party), or a fetch. A current chain for this key
   * comes first, so another key's failed fetch never hides it; a "no entry" answer removes the
   * party's chains from this register. A fetch spends the window's total; the party's own
   * count grows only once the runtime verifies the message (`confirm`).
   */
  private async answer(
    register: TrustRegister,
    party: string,
    kid: string,
    purpose: string,
    deadline: number,
    refresh: boolean,
  ) {
    const negativeKey = JSON.stringify([register.id, party, purpose]);
    const positiveKey = JSON.stringify([register.id, party, purpose, kid]);
    const now = this.options.now().getTime();
    for (const cacheKey of [positiveKey, negativeKey]) {
      const prior = this.#answers.get(cacheKey);
      if (prior && now < prior.until && !(refresh && cacheKey === positiveKey))
        return { ...prior, cached: true, cacheKey };
      if (prior && (now >= prior.until || refresh)) this.#answers.delete(cacheKey);
    }
    // Only a fetch is charged, after the cache: current cached evidence goes on to the runtime's
    // signature check whatever traffic claims the same party.
    if (!this.#budget.take(digestBytes(party), now)) return undefined;
    this.current()?.fetches.push({ party, register: register.id, kid });
    let answer: CachedAnswer["answer"];
    try {
      answer = await this.fetch(register, party, purpose, deadline);
    } catch {
      answer = "unreachable";
    }
    const fetchedAt = this.options.now().getTime();
    // Positive answers are reused up to the operator's cap (and, once verified, the chain's
    // expiry); others for a short negative window.
    const positive = Array.isArray(answer);
    // A transport failure belongs to the key that missed; only a "no entry" answer is the
    // register's word about the party, and it withdraws every chain cached from this register
    // for the party and purpose.
    const cacheKey = answer === null ? negativeKey : positiveKey;
    if (answer === null) this.dropChains(register, party, purpose);
    const ttl = positive ? answerLimit(register) * 1000 : NEGATIVE_TTL_MS;
    const until = fetchedAt + ttl;
    this.#answers.set(cacheKey, { answer, fetchedAt, until });
    while (this.#answers.size > MAX_CACHED_ANSWERS) {
      const oldest = this.#answers.keys().next().value;
      if (oldest === undefined) break;
      this.#answers.delete(oldest);
    }
    return { answer, cached: false, fetchedAt, until, cacheKey };
  }

  /** Drop every chain cached from this register for the party and purpose, whichever key asked. */
  private dropChains(register: TrustRegister, party: string, purpose: string) {
    const chains = `${JSON.stringify([register.id, party, purpose]).slice(0, -1)},`;
    for (const key of [...this.#answers.keys()])
      if (key.startsWith(chains)) this.#answers.delete(key);
  }

  private async fetch(register: TrustRegister, party: string, purpose: string, deadline: number) {
    const fetcher = this.options.fetch;
    if (!fetcher) throw new Error("No register fetcher is installed");
    const wait = Math.min(this.options.timeoutMs ?? DEFAULT_TIMEOUT_MS, deadline - Date.now());
    if (wait <= 0) throw new Error("Register lookup deadline passed");
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        fetcher({
          register: register.id,
          root: register.root,
          party,
          purpose,
          claimTypes: [...register.claimTypes],
          signal: controller.signal,
        }),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            controller.abort();
            reject(new Error("Register lookup timed out"));
          }, wait);
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
}

/** The content-free record of a lookup. */
function record(lookup: TrustLookup | Accepted): TrustLookup {
  const { key: _key, scope: _scope, ...rest } = lookup as Accepted;
  return rest;
}

const ownStep = (says: string): PathStep => ({
  at: "The operator's own list",
  kind: "own-list",
  says,
});

/**
 * The gate's trust resolver. The own list (pins and blocks) answers first; a block beats every
 * pin and register entry. A register answer never answers a source question; it accepts a
 * recipient only from the verified lookup of the receive in progress, and only for the
 * operations the operator listed for that register.
 */
class RegisterTrustResolver extends TrustResolver {
  readonly #lookups: RegisterLookups;
  constructor(lookups: RegisterLookups) {
    super({
      principal: "The operator",
      trust: lookups.trust,
      ownList: lookups.config.blocked.map((party) => ({ party, tasks: [], block: true })),
      name: String,
    });
    this.#lookups = lookups;
  }

  private get lookups() {
    return this.#lookups;
  }

  override resolveSenderBlock(input: Parameters<TrustResolver["resolveSenderBlock"]>[0]) {
    const blocked = super.resolveSenderBlock(input);
    const scope = this.lookups.current();
    if (blocked && scope) {
      const record = this.lookups.blockedRecord(blocked.party, input.signedBy.kid);
      if (record) scope.records.push(record);
      scope.refusal = {
        seam: "not-authorised",
        decision: "source-not-authoritative",
        block: blocked.party,
      };
    }
    return blocked;
  }

  override resolveSource(input: Parameters<TrustResolver["resolveSource"]>[0]): Resolution {
    const question = `Is ${input.source} an authority for ${input.claimType} claims?`;
    if (this.lookups.blockFor(input.source))
      return {
        question,
        path: [ownStep("The operator blocked this source.")],
        answer: `Not accepted for ${input.claimType}.`,
        outcome: "blocked",
        checkedAt: input.at,
      };
    // Register answers do not make a source an authority here. The query carries the purpose the
    // engine relies on the claim for (an agreement's purpose before the message's own), but the
    // daemon does not yet match it to a register's (sst-ans.321). Register keys authenticate the
    // sender only; source authority stays with the own list.
    return super.resolveSource(input);
  }

  override resolveRecipient(input: Parameters<TrustResolver["resolveRecipient"]>[0]): Resolution {
    const question = `Is ${input.party} a party I can deal with for ${input.taskLabel}?`;
    if (this.lookups.blockFor(input.party))
      return {
        question,
        path: [ownStep(`${input.party} is blocked.`)],
        answer: "Blocked.",
        outcome: "blocked",
        checkedAt: input.at,
      };
    if (!input.registeredRole && this.lookups.pinned(input.party))
      return {
        question,
        path: [ownStep(`${input.party} was pinned when the two were introduced.`)],
        answer: `Accepted, for ${input.taskLabel} only.`,
        outcome: "accepted",
        checkedAt: input.at,
      };
    // A verified register answer of this receive accepts the party it named, only for the
    // operations the operator listed for that register, and never for a registered role:
    // an entity-statement answer carries no role evidence.
    const lookup = this.lookups.current()?.accepted;
    if (
      !input.registeredRole &&
      lookup?.party === input.party &&
      lookup.scope.operations?.includes(input.task) &&
      current(lookup, input.at)
    )
      return {
        question,
        path: registerPath(lookup),
        answer: `Accepted, for ${input.taskLabel} only, as answered by ${lookup.scope.id}.`,
        outcome: "accepted",
        checkedAt: input.at,
        ...(lookup.expires ? { expires: lookup.expires } : {}),
        rule: { id: lookup.scope.id },
      };
    return {
      question,
      path: [ownStep(`No entry for ${input.party}.`)],
      answer: "No pinned entry for this party.",
      outcome: "no-route",
      checkedAt: input.at,
    };
  }
}

const current = (lookup: TrustLookup, at: string) =>
  !!lookup.expires && Date.parse(at) < Date.parse(lookup.expires);

function registerPath(lookup: TrustLookup): PathStep[] {
  return lookup.path.map(({ at, kind, says, checkedAt, expires }) => ({
    at,
    kind,
    says: `${says} (checked ${checkedAt}${expires ? `, usable until ${expires}` : ""})`,
  }));
}

/** Operator-facing summary: identifiers, thumbprints and the effective limits only. */
export function trustSummary(config: TrustRegisters) {
  return {
    roots: config.roots.map(({ id, keys }) => ({ id, thumbprints: keys.map(({ kid }) => kid) })),
    registers: config.registers.map((register) => ({
      id: register.id,
      root: register.root,
      purpose: register.purpose,
      claimTypes: register.claimTypes,
      ...(register.operations && { operations: register.operations }),
      maxHops: hopLimit(register),
      maxAnswerSeconds: answerLimit(register),
    })),
    blocked: [...config.blocked],
  };
}
