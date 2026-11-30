// biome-ignore-all lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
// AUTHORED-BY Claude Opus 5.5 (Brief 60-80c)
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
import { verifyFederationChain } from "@jeswr/agent-reference/suites/trust-federation";
import {
  type PathStep,
  type Resolution,
  TrustResolver,
} from "@jeswr/agent-reference/trust/resolver";
import { decodeJws } from "@jeswr/agent-reference/wire/inspect";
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
const NEGATIVE_TTL_MS = 60_000;
const MAX_CACHED_ANSWERS = 256;
/** Default lookup budget: per window, for all parties and for one declared party. */
export const DEFAULT_LOOKUP_LIMITS = Object.freeze({
  windowMs: 60_000,
  perWindow: 60,
  perParty: 6,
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
}
export type LookupOutcome = "accepted" | "not-accepted" | "blocked" | "no-route" | "unresolved";
export type LookupReason = "source-not-authoritative" | "lookup-failed" | "source-unknown";
export interface LookupStep {
  /** The own list, a root or a register, by IRI. */
  readonly at: string;
  readonly kind: "own-list" | "root" | "register";
  readonly says:
    | "no-entry"
    | "blocked"
    | "delegates"
    | "accepted"
    | "out-of-scope"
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
  readonly key: PinnedKey;
  readonly scope: TrustRegister;
};
/** The identities a later reuse of an admission must re-check against the current policy. */
export interface AdmissionBasis {
  readonly basis: "pin" | "register";
  readonly kid?: string;
  readonly identities: readonly string[];
  readonly register?: string;
}
/** The state of one runtime receive. Nothing outlives it. */
export interface ReceiveScope {
  readonly records: TrustLookup[];
  accepted?: Accepted;
  purpose?: string;
  /** The seam's refusal of this receive and the more specific reason the gate decides. */
  refusal?: { readonly seam: "unknown-key" | "lookup-failed"; readonly decision: LookupReason };
}

export const TRUST_LOOKUP_EVENT = "trust-lookup";
export const OWN_LIST = "urn:awp:own-list";

/**
 * The identities behind each admission, rebuilt from the gate ledger: the runtime's verified
 * attribution, the `message-in` record of that receive, and an accepted lookup recorded after
 * it. Keyed by message id and conversation, as saved verdicts are.
 */
export function admissionBases(
  entries: readonly { readonly record: Record<string, unknown> }[],
  trust: TrustStore,
): Map<string, AdmissionBasis> {
  const bases = new Map<string, AdmissionBasis>();
  let verified: { kid: string; subject: string } | undefined;
  let pending: { key: string; kid: string; subject: string } | undefined;
  for (const { record } of entries) {
    if (record.type === "verification") {
      const { outcome, verificationMaterial: kid, attributedTo: subject } = record;
      verified =
        outcome === "valid" && typeof kid === "string" && typeof subject === "string"
          ? { kid, subject }
          : undefined;
    } else if (record.type === "message-in") {
      pending = undefined;
      if (verified && record.from === verified.subject) {
        const key = admissionKey(record.id, record.conversation);
        const pinned = trust.resolver("actor")(verified.kid);
        // Provisionally the pin; an accepted register lookup of the same receive replaces it.
        bases.set(key, {
          basis: "pin",
          kid: verified.kid,
          identities: [verified.subject, ...(pinned?.party ? [pinned.party] : [])],
        });
        pending = { key, ...verified };
      }
      verified = undefined;
    } else if (
      record.type === TRUST_LOOKUP_EVENT &&
      pending &&
      record.outcome === "accepted" &&
      record.kid === pending.kid &&
      typeof record.register === "string"
    ) {
      bases.set(pending.key, {
        basis: "register",
        kid: pending.kid,
        identities: [pending.subject],
        register: record.register,
      });
      pending = undefined;
    }
  }
  return bases;
}
export const admissionKey = (id: unknown, conversation: unknown) =>
  JSON.stringify([id, conversation]);

const step = (at: string, kind: LookupStep["kind"], says: LookupStep["says"]): LookupStep => ({
  at,
  kind,
  says,
});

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

/** A sliding-window budget, for all parties and for one party, checked before any fetch. */
class LookupBudget {
  readonly #all: number[] = [];
  readonly #parties = new Map<string, number[]>();
  readonly #limits: LookupLimits;
  constructor(limits: LookupLimits) {
    this.#limits = limits;
  }
  take(party: string, now: number): boolean {
    const since = now - this.#limits.windowMs;
    while (this.#all.length && (this.#all[0] as number) <= since) this.#all.shift();
    for (const [key, times] of this.#parties) {
      while (times.length && (times[0] as number) <= since) times.shift();
      if (!times.length) this.#parties.delete(key);
    }
    const mine = this.#parties.get(party) ?? [];
    if (this.#all.length >= this.#limits.perWindow || mine.length >= this.#limits.perParty)
      return false;
    this.#all.push(now);
    mine.push(now);
    this.#parties.set(party, mine);
    return true;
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
  readonly #options: {
    readonly config: TrustRegisters;
    readonly trust: TrustStore;
    readonly identity: { readonly actor: string; readonly party?: string };
    readonly fetch?: RegisterFetch;
    readonly now: () => Date;
    readonly timeoutMs?: number;
    readonly limits?: Partial<LookupLimits>;
  };

  constructor(options: RegisterLookups["options"]) {
    this.#options = options;
    this.#budget = new LookupBudget({ ...DEFAULT_LOOKUP_LIMITS, ...options.limits });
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
    const scope: ReceiveScope = { records: [] };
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

  /** Own-list parties: every pinned key subject and the party a pinned actor represents. */
  pinned(identity: string): boolean {
    return this.options.trust.data.keys.some(
      (key) =>
        (key.subject === identity || key.party === identity) &&
        key.subject !== this.options.trust.data.owner,
    );
  }

  /** Whether an earlier admission still holds under the current own list and registers. */
  stillAdmits(basis: AdmissionBasis | undefined): boolean {
    if (!basis) return this.options.config.blocked.length === 0;
    if (this.blockFor(...basis.identities)) return false;
    if (basis.basis === "pin") {
      const key = basis.kid ? this.options.trust.resolver("actor")(basis.kid) : undefined;
      return !!key && basis.identities.includes(key.subject);
    }
    return this.options.config.registers.some(({ id }) => id === basis.register);
  }

  /** The reference runtime's key-discovery seam. It runs after carriage decoding. */
  readonly keySeam = {
    resolve: (jws: string) => this.resolveCompact(jws),
    /** The document path: only the declared kid is known, so only pins and blocks apply. */
    resolveDeclared: async (_configuration: string, kid: string) => {
      const own = this.ownList(kid, {});
      return own === "pinned" ? undefined : own;
    },
    recipient: async () => undefined,
  };

  /** Refuse through the seam, and keep the reason the gate decides for the receive. */
  private refuse(scope: ReceiveScope | undefined, decision: LookupReason) {
    const reason: "unknown-key" | "lookup-failed" =
      decision === "lookup-failed" ? "lookup-failed" : "unknown-key";
    if (scope) scope.refusal = { seam: reason, decision };
    return { ok: false as const, reason };
  }

  private ownList(
    kid: string,
    declared: { actor?: string; onBehalfOf?: string },
  ): { ok: false; reason: "unknown-key" | "lookup-failed" } | "pinned" | undefined {
    const scope = this.current();
    const pinned = KID.test(kid) ? this.options.trust.resolver("actor")(kid) : undefined;
    const block = this.blockFor(
      pinned?.subject,
      pinned?.party,
      declared.actor,
      declared.onBehalfOf,
    );
    if (block) {
      const party = pinned?.party ?? pinned?.subject ?? declared.onBehalfOf ?? declared.actor ?? "";
      const at = this.options.now();
      if (scope && this.#budget.take(digestBytes(party), at.getTime()))
        scope.records.push({
          partyDigest: digestBytes(party),
          block,
          kid: KID.test(kid) ? kid : "",
          outcome: "blocked",
          checkedAt: at.toISOString(),
          path: [step(OWN_LIST, "own-list", "blocked")],
        });
      // The seam has no block reason: the own list withdraws acceptance of this key.
      return this.refuse(scope, "source-not-authoritative");
    }
    return pinned ? "pinned" : undefined;
  }

  private async resolveCompact(jws: string) {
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
    const own = this.ownList(kid, { actor, onBehalfOf });
    if (own === "pinned") return undefined;
    if (own) return own;
    const scope = this.current();
    const { identity, config } = this.options;
    const purpose = declaredPurpose(payload);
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
    scope.purpose = purpose;
    const partyDigest = digestBytes(actor);
    // Over budget: no fetch and no record, so a flood cannot drive register traffic.
    if (!this.#budget.take(partyDigest, this.options.now().getTime()))
      return this.refuse(scope, "lookup-failed");
    const looked = await this.lookup(actor, kid, purpose as string, registers);
    scope.records.push(record(looked));
    if (looked.outcome !== "accepted" || !("key" in looked))
      return this.refuse(scope, looked.reason ?? "lookup-failed");
    scope.accepted = looked;
    return { ok: true as const, key: looked.key };
  }

  /** TF-7: registers in the configured order; an unreachable or unverifiable one is final. */
  private async lookup(
    party: string,
    kid: string,
    purpose: string,
    registers: readonly TrustRegister[],
  ): Promise<TrustLookup | Accepted> {
    const path: LookupStep[] = [step(OWN_LIST, "own-list", "no-entry")];
    // Set only when every answer used came from the statement cache.
    let cached: boolean | undefined;
    let at = this.options.now().toISOString();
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
        path.push(step(register.id, "register", "unverifiable"));
        return result("unresolved", "lookup-failed");
      }
      const answered = await this.answer(register, party, purpose);
      cached = (cached ?? true) && answered.cached;
      // Verify at the time the answer arrived, not when the question was sent.
      at = this.options.now().toISOString();
      const statements = answered.answer;
      if (statements === "unreachable") {
        path.push(step(register.id, "register", "unreachable"));
        return result("unresolved", "lookup-failed");
      }
      if (statements === null) {
        path.push(step(register.id, "register", "no-entry"));
        continue;
      }
      if (
        !Array.isArray(statements) ||
        statements.length < 4 ||
        statements.length > hopLimit(register) + 2 ||
        !statements.every((s) => typeof s === "string" && s.length <= MAX_STATEMENT_BYTES)
      ) {
        path.push(step(register.id, "register", "unverifiable"));
        return result("unresolved", "lookup-failed");
      }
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
      if (checked.path.length > 1 && checked.path[1] !== register.id) {
        path.push(step(register.id, "register", "unverifiable"));
        return result("unresolved", "lookup-failed");
      }
      if (!checked.ok) {
        const scoped = checked.reason === "source-not-authoritative";
        path.push(step(register.id, "register", scoped ? "out-of-scope" : "unverifiable"));
        return scoped
          ? result("not-accepted", "source-not-authoritative")
          : result("unresolved", "lookup-failed");
      }
      const now = Date.parse(at);
      const expiresMs = Math.min(
        (checked.expires ?? 0) * 1000,
        answered.fetchedAt + answerLimit(register) * 1000,
      );
      if (!Number.isFinite(expiresMs) || expiresMs <= now) {
        path.push(step(register.id, "register", "unverifiable"));
        return result("unresolved", "lookup-failed");
      }
      // The verified answer lists the sender's kid; take that key from the verified statement.
      const key = await answerKey(statements.at(-1) ?? "", kid);
      if (!key) {
        path.push(step(register.id, "register", "unverifiable"));
        return result("unresolved", "lookup-failed");
      }
      path.push(step(root.id, "root", "delegates"));
      const delegated = checked.path.slice(1, -2);
      for (const [index, id] of delegated.entries())
        path.push(step(id, "register", index === delegated.length - 1 ? "accepted" : "delegates"));
      return {
        partyDigest: digestBytes(party),
        party,
        kid,
        outcome: "accepted",
        checkedAt: at,
        expires: new Date(expiresMs).toISOString(),
        ...(cached && { cached: true as const }),
        path,
        register: register.id,
        key: { ...key, role: "actor", subject: party, party },
        scope: register,
      };
    }
    return result("no-route", "source-unknown");
  }

  /** One register's answer about a party: cached signed statements, or a bounded fetch. */
  private async answer(register: TrustRegister, party: string, purpose: string) {
    const cacheKey = JSON.stringify([register.id, party, purpose]);
    const now = this.options.now().getTime();
    const prior = this.#answers.get(cacheKey);
    if (prior && now < prior.until)
      return { answer: prior.answer, cached: true, fetchedAt: prior.fetchedAt };
    this.#answers.delete(cacheKey);
    let answer: CachedAnswer["answer"];
    try {
      answer = await this.fetch(register, party, purpose);
    } catch {
      answer = "unreachable";
    }
    const fetchedAt = this.options.now().getTime();
    // Positive answers are reused up to the operator's cap; others for a short negative window.
    const ttl = Array.isArray(answer) ? answerLimit(register) * 1000 : NEGATIVE_TTL_MS;
    this.#answers.set(cacheKey, { answer, fetchedAt, until: fetchedAt + ttl });
    while (this.#answers.size > MAX_CACHED_ANSWERS) {
      const oldest = this.#answers.keys().next().value;
      if (oldest === undefined) break;
      this.#answers.delete(oldest);
    }
    return { answer, cached: false, fetchedAt };
  }

  private async fetch(register: TrustRegister, party: string, purpose: string) {
    const fetcher = this.options.fetch;
    if (!fetcher) throw new Error("No register fetcher is installed");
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
          }, this.options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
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

/** The public JWK for `kid` from the party's entity configuration, already verified above. */
async function answerKey(statement: string, kid: string): Promise<PublicKeyRecord | undefined> {
  const keys = (decodeJws(statement).payload?.jwks as { keys?: unknown } | undefined)?.keys;
  if (!Array.isArray(keys)) return undefined;
  for (const candidate of keys) {
    const parsed = rootKey.shape.publicJwk.safeParse({
      kty: candidate?.kty,
      crv: candidate?.crv,
      x: candidate?.x,
    });
    if (!parsed.success) continue;
    const key = { kid, alg: "EdDSA" as const, publicJwk: parsed.data };
    if (await checkPinnedRecord(key)) return key;
  }
  return undefined;
}

const ownStep = (says: string): PathStep => ({
  at: "The operator's own list",
  kind: "own-list",
  says,
});

/**
 * The gate's trust resolver. The own list (pins and blocks) answers first; a block beats every
 * pin and register entry. Register acceptance comes only from the verified lookup of the
 * receive in progress: for a source question only for the claim kinds and purpose the operator
 * accepted that register for (CORE-IN-5), for a recipient only for the operations the operator
 * listed for it.
 */
class RegisterTrustResolver extends TrustResolver {
  readonly #lookups: RegisterLookups;
  constructor(lookups: RegisterLookups) {
    super({ principal: "The operator", trust: lookups.trust, name: String });
    this.#lookups = lookups;
  }

  private get lookups() {
    return this.#lookups;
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
    const own = super.resolveSource(input);
    if (own.outcome === "accepted" || own.outcome === "unresolved") return own;
    const scope = this.lookups.current();
    const lookup = scope?.accepted;
    if (
      !lookup ||
      lookup.party !== input.source ||
      lookup.scope.purpose !== scope.purpose ||
      !lookup.scope.claimTypes.includes(input.claimType) ||
      !current(lookup, input.at)
    )
      return own;
    return {
      question,
      path: registerPath(lookup),
      answer: `Accepted, for ${input.claimType} claims for ${lookup.scope.purpose} only.`,
      outcome: "accepted",
      checkedAt: input.at,
      ...(lookup.expires ? { expires: lookup.expires } : {}),
      rule: { id: lookup.scope.id },
    };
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
  return lookup.path.map(({ at, kind, says }) => ({
    at,
    kind,
    says: `${says} (checked ${lookup.checkedAt})`,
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
