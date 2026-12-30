// biome-ignore-all lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
// AUTHORED-BY Codex GPT-6.2 Sol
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
  type SourceQuery,
  type StatementKey,
  TrustResolver,
} from "@jeswr/agent-reference/trust/resolver";
import {
  type AnswerInUse,
  type Cutoff,
  type SignedAnswer,
  SignedAnswers,
  stillBacked,
} from "@jeswr/agent-reference/trust/signed-answers";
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
  /** Combinations of issuer, subject, purpose and claim whose signed answers are remembered. */
  answers: 10_000,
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
  readonly answers: number;
}
export type LookupOutcome = "accepted" | "not-accepted" | "blocked" | "no-route" | "unresolved";
export type LookupReason =
  /** The register's answer does not cover the message, or the party is suspended or withdrawn. */
  | "source-not-authoritative"
  /** A delegation between the root and the answer was suspended or withdrawn. */
  | "status-withdrawn"
  /** The verified answer lists no key under this thumbprint that is usable now. */
  | "unknown-key"
  /** The register sent signed statements that do not verify (TA-9). */
  | "evidence-invalid"
  /** The answer could not be had, or is not current. */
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
  /** The own list, a root or a register, by IRI. The party itself appears only as its digest. */
  readonly at: string;
  readonly kind: "own-list" | "root" | "register" | "party";
  readonly says:
    | "no-entry"
    | "blocked"
    | "delegates"
    | "accepted"
    | "out-of-scope"
    | "suspended"
    | "withdrawn"
    /** The party's own signed statement gives up the registration. */
    | "withdrawn-by-party"
    | "key-not-listed"
    /** This gate already has a later signed answer that says otherwise. */
    | "superseded"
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
  /**
   * The signed answers that this lookup fetched and verified, each within its issuer's scope.
   * They are named by `answerName`, and hold key thumbprints and claim types that the operator
   * accepts from the register, so the record says nothing else about the party.
   */
  readonly answers?: readonly SignedAnswer[];
}
type Accepted = TrustLookup & {
  readonly party: string;
  readonly expires: string;
  readonly key: PinnedKey;
  readonly scope: TrustRegister;
  /** The signed answers the key rests on. */
  readonly backing: readonly AnswerInUse[];
  /** Who signed them: the root and the registers of the one chain that was accepted. */
  readonly authorities: readonly string[];
};
/**
 * What an admission rested on, recorded in the gate ledger after the admitting receive and
 * re-checked before a saved admission is reused. Identities are digests: the verified actor,
 * the declared party and, for a pin, the pinned party. A pin is bound by its thumbprint (the
 * kid) and identities; a register by its IRI, a fingerprint of its scope and root keys, the
 * signed answers it gave and when the first of them, the key or the operator's cap ends.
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
  readonly authorities?: readonly string[];
  readonly backing?: readonly AnswerInUse[];
  readonly expires?: string;
}
/** What one lookup found out besides its outcome, for the engine. */
interface LookupNews {
  /** Every signed answer it verified. */
  readonly news?: readonly SignedAnswer[];
}
type SeamReason = Exclude<LookupReason, "source-unknown">;
/** The state of one runtime receive. Nothing outlives it. */
export interface ReceiveScope {
  readonly records: TrustLookup[];
  accepted?: Accepted;
  /** The kinds of claim of `accepted` that a later signed answer ended while this receive ran. */
  readonly endedClaims: Set<string>;
  /** The seam's refusal of this receive and the more specific reason the gate decides. */
  refusal?: {
    readonly seam: SeamReason | "not-authorised";
    readonly decision: LookupReason;
    readonly block?: string;
  };
  /** Digests of compact proofs the key seam saw in this receive, including credentials. */
  readonly envelopes: Set<string>;
  /** The key thumbprint a signed document declared at the seam. */
  documentKid?: string;
  /** Lookups whose answers end the use of a key: recorded whether or not the message verified. */
  readonly ending: Set<TrustLookup>;
  /** The party, register and requested thumbprint for each fetch. */
  readonly fetches: { readonly party: string; readonly register: string; readonly kid: string }[];
}

export const TRUST_LOOKUP_EVENT = "trust-lookup";
export const OWN_LIST = "urn:awp:own-list";

export const TRUST_ADMISSION_EVENT = "trust-admission";
const digestSchema = z.string().regex(/^sha-256:[a-f0-9]{64}$/);
const claimTypes = z.array(token).min(1).max(64);
const signedAnswer = z.object({
  name: digestSchema,
  claims: claimTypes,
  issuedAt: z.iso.datetime(),
  keys: z.array(z.string().regex(KID)).max(8).optional(),
});
const answerInUse = z.object({
  name: digestSchema,
  claims: claimTypes,
  issuedAt: z.iso.datetime(),
  key: z.string().regex(KID),
});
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
  authorities: z.array(digestSchema).min(2).max(16).optional(),
  backing: z.array(answerInUse).min(1).max(16).optional(),
  expires: z.iso.datetime().optional(),
});
const answersRecord = z.object({
  type: z.literal(TRUST_LOOKUP_EVENT),
  answers: z.array(signedAnswer).max(16),
});
type LedgerRecords = readonly { readonly record: Record<string, unknown> }[];

/**
 * The admission bases retained in the gate ledger, keyed by their admission receipt. Recorded
 * signed answers end the claims behind them, and a basis with no claim left is not among them.
 */
export function admissionBases(entries: LedgerRecords): Map<string, AdmissionBasis> {
  const bases = new Map<string, AdmissionBasis>();
  for (const { record } of entries) {
    const parsed = admissionRecord.safeParse(record);
    if (parsed.success) {
      const { type: _type, ...basis } = parsed.data;
      bases.set(basis.admission, basis);
      continue;
    }
    const answers = answersRecord.safeParse(record).data?.answers;
    if (!answers) continue;
    for (const [admission, basis] of bases) {
      if (!basis.backing) continue;
      const backing = stillBacked(basis.backing, answers);
      if (backing) bases.set(admission, { ...basis, backing });
      else bases.delete(admission);
    }
  }
  return bases;
}

/** A name for one issuer's signed word about one subject, for one purpose. */
const answerName = (issuer: string, subject: string, purpose: string) =>
  digestBytes(JSON.stringify([issuer, subject, purpose]));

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

const withdrawn = ({ status }: FederationAnswer) => status !== undefined && status !== "authorized";

const step = (
  at: string,
  kind: LookupStep["kind"],
  says: LookupStep["says"],
  freshness: AnswerFreshness,
): LookupStep => ({ at, kind, says, ...freshness });
const instant = (ms: number) => new Date(ms).toISOString();
const signedTimes = ({ issuedAt, expires }: FederationAnswer) => ({
  issuedAt: instant(issuedAt * 1000),
  expires: instant(expires * 1000),
});

/**
 * TF-6: one step for each verified answer about someone other than its issuer, with that answer's
 * own times, ending in `says`. The party's own statement gets a step, after the registration it
 * answers, only when it is what decided. A chain that could not be verified further ends at the
 * issuer whose answer was needed next. The party appears by digest: only an accepted lookup
 * names it.
 */
function chainSteps(
  register: TrustRegister,
  party: string,
  answers: readonly FederationAnswer[],
  says: LookupStep["says"],
  seen: AnswerFreshness,
): LookupStep[] {
  const at = (id: string, word: LookupStep["says"], times: AnswerFreshness) =>
    id === party
      ? step(digestBytes(party), "party", word, times)
      : step(id, id === register.root ? "root" : "register", word, times);
  const last = answers.at(-1);
  const others = answers.filter(({ issuer, subject }) => issuer !== subject);
  const decides =
    says === "accepted" || says === "out-of-scope"
      ? others.at(-1)
      : says === "unverifiable"
        ? undefined
        : last;
  const steps = [...others, ...(decides && !others.includes(decides) ? [decides] : [])].map(
    (answer) => {
      const word = answer.subject === party ? "accepted" : "delegates";
      return at(answer.issuer, answer === decides ? says : word, {
        ...seen,
        ...signedTimes(answer),
      });
    },
  );
  // The next statement could not be verified: it is by the subject of the last one that was.
  return says === "unverifiable" ? [...steps, at(last?.subject ?? register.id, says, seen)] : steps;
}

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
  /** The signed answers in a verified chain. */
  readonly backing?: readonly AnswerInUse[];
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
  /** Every signed answer this gate has verified, by issuer, subject, purpose and claim. */
  readonly #signed: SignedAnswers;
  readonly #scope = new AsyncLocalStorage<ReceiveScope>();
  /** The receives in progress, so that a later answer reaches what they accepted. */
  readonly #receiving = new Set<ReceiveScope>();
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
    this.#signed = new SignedAnswers(limits.answers);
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

  /** Take over the signed answers that an earlier run of this gate recorded. */
  restore(entries: LedgerRecords): void {
    for (const { record } of entries)
      for (const answer of answersRecord.safeParse(record).data?.answers ?? []) this.learn(answer);
  }

  /**
   * TA-7: a signed answer replaces its issuer's earlier ones for the claims it covers, and what
   * rests on them. A cached chain answers new messages, which need every claim the operator asks
   * for, so it goes with the first. Returns whether the answer takes back anything given earlier,
   * or may do so where an earlier one was forgotten.
   */
  private learn(answer: SignedAnswer): boolean {
    const { name, claims, keys } = answer;
    const listed = claims.flatMap((claim) => this.#signed.latest(name, claim)?.keys ?? []);
    const unsure = claims.some((claim) => this.#signed.mayHaveForgotten(name, claim));
    this.#signed.add(answer);
    // Kept with the receive, so that forgetting this answer later does not undo it there.
    for (const { accepted, endedClaims } of this.#receiving) {
      if (!accepted) continue;
      const left = stillBacked(accepted.backing, [answer]);
      for (const claim of accepted.scope.claimTypes)
        if (!left?.some((used) => used.claims.includes(claim))) endedClaims.add(claim);
    }
    this.dropChains((_, { backing }) => !!backing && this.#signed.left(backing) !== backing);
    return unsure || !keys || listed.some((key) => !keys.includes(key));
  }

  /** The scope of the receive in progress, if any. */
  current(): ReceiveScope | undefined {
    return this.#scope.getStore();
  }

  /** Run one runtime receive in its own scope and return what its checks recorded. */
  async receive<T>(work: () => Promise<T>): Promise<{ result: T; scope: ReceiveScope }> {
    const scope: ReceiveScope = {
      records: [],
      ending: new Set(),
      endedClaims: new Set(),
      envelopes: new Set(),
      fetches: [],
    };
    this.#receiving.add(scope);
    try {
      return { result: await this.#scope.run(scope, work), scope };
    } finally {
      this.#receiving.delete(scope);
    }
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
  pinned(identity: string, at?: string): boolean {
    return this.options.trust.data.keys.some(
      (key) =>
        (key.subject === identity || key.party === identity) &&
        key.subject !== this.options.trust.data.owner &&
        (at === undefined || this.options.trust.keyValidAt(key.kid, at)),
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
   * root keys) it rested on must still be in effect. A register's answer must not have expired
   * (TA-7), nor may the signed answers behind it have ended or been forgotten. Anything else
   * needs fresh evidence.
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
    const { expires } = basis;
    if (!basis.backing || !expires || this.options.now().getTime() >= Date.parse(expires))
      return false;
    if (!this.#signed.left(basis.backing)) return false;
    // Older receipts lack the full path. With blocks in force, require a fresh lookup.
    if (this.options.config.blocked.length && !basis.authorities) return false;
    if (basis.authorities?.some((id) => this.blockForDigest(id))) return false;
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
          authorities: accepted.path
            .filter(({ kind }) => kind === "root" || kind === "register")
            .map(({ at }) => digestBytes(at)),
          backing: accepted.backing,
          expires: accepted.expires,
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
  private refuse(
    scope: ReceiveScope | undefined,
    decision: LookupReason,
    { block, news }: { block?: string } & LookupNews = {},
  ) {
    // The seam has no reason for a block, or for a party that no register lists.
    const reason: SeamReason =
      block !== undefined || decision === "source-unknown" ? "unknown-key" : decision;
    if (scope) scope.refusal = { seam: reason, decision, ...(block !== undefined && { block }) };
    // Only the operator's block withdraws a key outright. What an issuer signed ends no more than
    // `answers` says: its own word, and only for the claims it covers.
    return {
      ok: false as const,
      reason,
      ...(block !== undefined && decision !== "unknown-key" && { revoked: true as const }),
      ...(news?.length && { answers: news }),
      ...this.forgotten(),
    };
  }

  /** The engine judges the replies it bound by the same cutoff as `stillAdmits` and `dropChains`. */
  private forgotten(): { forgotten?: Cutoff } {
    const { forgotten } = this.#signed;
    return forgotten ? { forgotten } : {};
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
      return this.refuse(scope, "source-not-authoritative", { block });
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
    const looked = await this.lookup(actor, kid, registers);
    // Over budget: no fetch and no record, so a flood cannot drive register traffic.
    if (!looked) return this.refuse(scope, "lookup-failed");
    const recorded = record(looked);
    scope.records.push(recorded);
    if (looked.ending) scope.ending.add(recorded);
    if (looked.outcome !== "accepted" || !("key" in looked))
      return this.refuse(scope, looked.reason ?? "lookup-failed", {
        news: looked.news,
        block: looked.block,
      });
    scope.accepted = looked;
    // Another receive may have learned a later answer since this one was checked.
    scope.endedClaims.clear();
    for (const claim of looked.backing.flatMap((used) => this.#signed.ends(used)))
      scope.endedClaims.add(claim);
    // The engine may reply to this key, so it stops with the answer that vouched for it. That
    // expiry is never later than the key's own.
    return {
      ok: true as const,
      key: { ...looked.key, validUntil: looked.expires },
      backing: looked.backing,
      answers: looked.news ?? [],
      ...this.forgotten(),
    };
  }

  /**
   * TF-7: registers in the configured order; an unreachable or unverifiable one is final. One
   * deadline bounds every register call of the lookup. Returns undefined when a fetch was needed
   * but the budget is spent: nothing is fetched or recorded then.
   */
  private async lookup(
    party: string,
    kid: string,
    registers: readonly TrustRegister[],
  ): Promise<((TrustLookup | Accepted) & LookupNews & { ending?: boolean }) | undefined> {
    const deadline = Date.now() + (this.options.deadlineMs ?? DEFAULT_DEADLINE_MS);
    // Set only when every answer used came from the statement cache.
    let cached: boolean | undefined;
    let at = this.options.now().toISOString();
    const path: LookupStep[] = [step(OWN_LIST, "own-list", "no-entry", { checkedAt: at })];
    // Every signed answer that was verified, and those a register has only now given.
    const news: SignedAnswer[] = [];
    const fetched: SignedAnswer[] = [];
    let ending = false;
    const found = () => ({ ...(fetched.length && { answers: fetched }), news, ending });
    const result = (outcome: LookupOutcome, reason: LookupReason) => ({
      partyDigest: digestBytes(party),
      kid,
      outcome,
      reason,
      checkedAt: at,
      ...(cached && { cached: true as const }),
      path,
      ...found(),
    });
    for (const register of registers) {
      const block = this.blockFor(register.root, register.id);
      if (block) {
        path.push(step(OWN_LIST, "own-list", "blocked", { checkedAt: at }));
        return { ...result("blocked", "unknown-key"), block };
      }
      const root = this.options.config.roots.find(({ id }) => id === register.root);
      if (!root) {
        path.push(step(register.id, "register", "unverifiable", { checkedAt: at }));
        return result("unresolved", "lookup-failed");
      }
      let checked: Awaited<ReturnType<RegisterLookups["check"]>>;
      let refresh = false;
      for (;;) {
        const answered = await this.answer(register, party, kid, deadline, refresh);
        if (!answered) return undefined;
        cached = (cached ?? true) && answered.cached;
        // Verify at the time the answer arrived, not when the question was sent.
        at = this.options.now().toISOString();
        checked = await this.check(register, root, party, kid, answered, at);
        if (checked.kind === "blocked") {
          path.push(...checked.steps);
          return { ...result("blocked", "unknown-key"), block: checked.block };
        }
        news.push(...checked.answers);
        if (!answered.cached) fetched.push(...checked.answers);
        for (const answer of checked.answers) if (this.learn(answer)) ending = true;
        // A cached chain that no longer verifies (expired, or without this key) gets one
        // budgeted refresh before it decides.
        if (!answered.cached || !Array.isArray(answered.answer) || checked.kind === "accepted")
          break;
        refresh = true;
      }
      path.push(...checked.steps);
      if (checked.kind === "failed" && checked.outdated) {
        const current = await this.checkKept(register, root, party, kid, at);
        if (current) {
          checked = current;
          path.push(...checked.steps);
        }
      }
      if (checked.kind === "no-entry") continue;
      if (checked.kind === "failed")
        return checked.reason === "lookup-failed"
          ? result("unresolved", checked.reason)
          : result("not-accepted", checked.reason);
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
        backing: checked.backing,
        authorities: checked.steps.map((taken) => taken.at),
        ...found(),
      };
    }
    return result("no-route", "source-unknown");
  }

  /**
   * The register sent an answer older than one this gate already verified. The later one decides
   * (TA-7), if a chain with it is still kept for any key of the party.
   */
  private async checkKept(
    register: TrustRegister,
    root: TrustRoot,
    party: string,
    kid: string,
    at: string,
  ) {
    const cacheKey = JSON.stringify([register.id, party, kid]);
    for (const [key, kept] of [...this.#answers].reverse()) {
      const [from, about, listed] = JSON.parse(key) as string[];
      if (from !== register.id || about !== party || listed === undefined) continue;
      if (!Array.isArray(kept.answer)) continue;
      const answered = { ...kept, cached: true, cacheKey };
      const checked = await this.check(register, root, party, kid, answered, at);
      if (checked.kind !== "accepted") continue;
      this.keep(cacheKey, { ...kept, until: checked.expiresMs, backing: checked.backing });
      return checked;
    }
    return undefined;
  }

  /**
   * Verify one register answer for this exact question. Only a verified, accepted chain is kept
   * for reuse, and never past its signed expiry (TA-6): bytes that were refused once are fetched
   * again before they can count. `answers` are the signed answers it verified, each only for the
   * scope that its issuer was authorised for (TA-3).
   */
  private async check(
    register: TrustRegister,
    root: TrustRoot,
    party: string,
    kid: string,
    answered: CachedAnswer & { readonly cached: boolean; readonly cacheKey: string },
    at: string,
  ): Promise<
    { steps: LookupStep[]; answers: readonly SignedAnswer[] } & (
      | { kind: "no-entry" }
      | { kind: "blocked"; block: string }
      | {
          kind: "failed";
          reason: Exclude<LookupReason, "source-unknown">;
          /** A later signed answer than this one, which still lists the party, is known. */
          outdated?: boolean;
        }
      | {
          kind: "accepted";
          key: FederationSubjectKey;
          expiresMs: number;
          backing: readonly AnswerInUse[];
        }
    )
  > {
    const statements = answered.answer;
    const seen = { checkedAt: at, fetchedAt: instant(answered.fetchedAt) };
    if (statements === null || statements === "unreachable") {
      const says = statements ?? "no-entry";
      const steps = [
        step(register.id, "register", says, { ...seen, expires: instant(answered.until) }),
      ];
      return statements === null
        ? { kind: "no-entry", steps, answers: [] }
        : { kind: "failed", reason: "lookup-failed", steps, answers: [] };
    }
    const signed: SignedAnswer[] = [];
    const failed = (
      reason: Exclude<LookupReason, "source-unknown">,
      says: LookupStep["says"],
      answers: readonly FederationAnswer[] = [],
    ) => ({
      kind: "failed" as const,
      reason,
      steps: chainSteps(register, party, answers, says, seen),
      answers: signed,
    });
    if (
      !Array.isArray(statements) ||
      statements.length < 4 ||
      statements.length > hopLimit(register) + 2 ||
      !statements.every((s) => typeof s === "string" && s.length <= MAX_STATEMENT_BYTES)
    )
      return failed("lookup-failed", "unverifiable");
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
        purpose: register.purpose,
        claimTypes: register.claimTypes,
        expectedSubjectKey: kid,
      },
      at,
    );
    const { answers, reason } = checked;
    // Check the verified path before learning or caching any answer from it.
    const block = this.blockFor(...checked.path);
    if (block)
      return {
        kind: "blocked",
        block,
        steps: [step(OWN_LIST, "own-list", "blocked", { checkedAt: at })],
        answers: [],
      };
    // The register the root delegated to must be the one the operator configured. A verified
    // route through another register fails before its scope is interpreted.
    if (checked.path.length > 1 && checked.path[1] !== register.id) {
      const { steps, ...rest } = failed("lookup-failed", "unverifiable");
      const [root] = chainSteps(register, party, answers.slice(0, 2), "delegates", seen);
      return { ...rest, steps: root ? [root, ...steps] : steps };
    }
    const refusalFor = ({ subject }: FederationAnswer) =>
      subject === party ? "source-not-authoritative" : "status-withdrawn";
    const backing: AnswerInUse[] = [];
    for (const [i, answer] of answers.entries()) {
      const { claims } = answer;
      const ended = withdrawn(answer);
      // Beyond its issuer's scope an answer says nothing (TA-3). The chain is refused below.
      if (!answer.inScope) continue;
      const issuedAt = instant(answer.issuedAt * 1000);
      const name = answerName(answer.issuer, answer.subject, register.purpose);
      // The key this answer is relied on for: the party's, or the one that signed the next answer.
      const key = answer.subject === party ? kid : answers[i + 1]?.signedBy;
      const used = key === undefined ? undefined : { name, claims, issuedAt, key };
      const refuses = ended || (answer.subject === party && !answer.keys.includes(kid));
      // TA-7: order of signing decides, not order of arrival. `since` holds this issuer's last
      // word on each claim, where it was signed no earlier than this answer.
      const since = claims.flatMap((claim) => {
        const last = this.#signed.latest(name, claim);
        return last && Date.parse(last.issuedAt) >= answer.issuedAt * 1000 ? [last] : [];
      });
      const overtaken = refuses
        ? since.filter((last) => Date.parse(last.issuedAt) > answer.issuedAt * 1000).length ===
          claims.length
        : !!used && this.#signed.ends(used).length > 0;
      signed.push({ name, claims, issuedAt, ...(!ended && { keys: answer.keys }) });
      if (overtaken) {
        const over = since.some(({ keys }) => !keys);
        const listed =
          !over && (answer.subject !== party || since.every(({ keys }) => keys?.includes(kid)));
        return {
          ...failed(
            listed ? "lookup-failed" : over ? refusalFor(answer) : "unknown-key",
            "superseded",
            answers.slice(0, i + 1),
          ),
          outdated: listed,
        };
      }
      if (ended) {
        const says = answer.status === "withdrawn" ? "withdrawn" : "suspended";
        return failed(
          refusalFor(answer),
          answer.issuer === party ? "withdrawn-by-party" : says,
          answers,
        );
      }
      if (used) backing.push(used);
    }
    if (reason === "source-not-authoritative") return failed(reason, "out-of-scope", answers);
    if (reason === "unknown-key") return failed(reason, "key-not-listed", answers);
    if (reason === "evidence-invalid") return failed(reason, "unverifiable", answers);
    const expiresMs = Math.min(
      (checked.expires ?? 0) * 1000,
      answered.fetchedAt + answerLimit(register) * 1000,
    );
    if (!checked.ok || !checked.key || !(Date.parse(at) < expiresMs))
      return failed("lookup-failed", "unverifiable", answers);
    // Other receives may have learned a later answer, and forgotten it again, during the wait
    // above. So a chain from memory is judged by what memory may be used for now.
    if (answered.cached && this.#signed.left(backing) !== backing)
      return failed("lookup-failed", "superseded", answers);
    if (!answered.cached)
      this.keep(answered.cacheKey, {
        answer: statements,
        fetchedAt: answered.fetchedAt,
        until: expiresMs,
        backing,
      });
    const steps = chainSteps(register, party, answers, "accepted", seen);
    return { kind: "accepted", key: checked.key, expiresMs, steps, backing, answers: signed };
  }

  /**
   * One register's answer about a party: cached (a verified chain or a failed fetch per party
   * and key, a "no entry" answer per party), or a fetch. A current chain for this key comes
   * first, so another key's failed fetch never hides it; a "no entry" answer removes the
   * party's chains from this register. A fetch spends the window's total; the party's own
   * count grows only once the runtime verifies the message (`confirm`).
   */
  private async answer(
    register: TrustRegister,
    party: string,
    kid: string,
    deadline: number,
    refresh: boolean,
  ) {
    const negativeKey = JSON.stringify([register.id, party]);
    const positiveKey = JSON.stringify([register.id, party, kid]);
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
      answer = await this.fetch(register, party, register.purpose, deadline);
    } catch {
      answer = "unreachable";
    }
    const fetchedAt = this.options.now().getTime();
    const until = fetchedAt + NEGATIVE_TTL_MS;
    // A transport failure belongs to the key that missed; only a "no entry" answer is the
    // register's word about the party, and it withdraws every chain cached from this register
    // for the party and purpose. A chain is kept once `check` has accepted it.
    const cacheKey = answer === null ? negativeKey : positiveKey;
    if (answer === null)
      this.dropChains((key) => {
        const [from, about] = JSON.parse(key) as string[];
        return from === register.id && about === party;
      });
    if (answer === null || answer === "unreachable")
      this.keep(cacheKey, { answer, fetchedAt, until });
    return { answer, cached: false, fetchedAt, until, cacheKey };
  }

  private keep(cacheKey: string, entry: CachedAnswer): void {
    this.#answers.set(cacheKey, entry);
    while (this.#answers.size > MAX_CACHED_ANSWERS) {
      const oldest = this.#answers.keys().next().value;
      if (oldest === undefined) break;
      this.#answers.delete(oldest);
    }
  }

  private dropChains(ended: (cacheKey: string, chain: CachedAnswer) => boolean) {
    for (const [key, chain] of this.#answers) if (ended(key, chain)) this.#answers.delete(key);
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
  const {
    key: _key,
    scope: _scope,
    backing: _backing,
    authorities: _authorities,
    news: _news,
    ending: _ending,
    ...rest
  } = lookup as Accepted & LookupNews & { ending?: boolean };
  return rest;
}

const ownStep = (says: string): PathStep => ({
  at: "The operator's own list",
  kind: "own-list",
  says,
});

/**
 * The gate's trust resolver. The own list (pins and blocks) answers first; a block beats every
 * pin and register entry. A register answers only from the verified lookup of the receive in
 * progress and only about the party it named: as a source for the register's purpose and kinds of
 * claim, and as a recipient for the operations the operator listed for that register.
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
    const own = super.resolveSource(input);
    if (this.hasSourceRule(input) || own.outcome !== "not-accepted") return own;
    const answer = this.registerSource(input);
    if (!answer) return own;
    if ("key" in answer) return answer.resolution;
    return { ...own, path: [...own.path, answer.last], outcome: answer.outcome };
  }

  protected override registerStatement(input: SourceQuery): StatementKey | undefined {
    const answer = this.registerSource(input);
    return answer && "key" in answer ? answer : undefined;
  }

  // TA-3 and TF-5 use the same verified answer. A local source rule can restrict reliance
  // even when the register supplies the key to verify the sender's signature.
  private registerSource(
    input: SourceQuery,
  ): StatementKey | { outcome: "blocked" | "not-accepted"; last: PathStep } | undefined {
    const scope = this.lookups.current();
    const lookup = scope?.accepted;
    if (!scope || lookup?.party !== input.source) return undefined;
    const blocked = this.lookups.blockFor(input.source, ...lookup.authorities);
    if (blocked) return { outcome: "blocked", last: ownStep(`The operator blocked ${blocked}.`) };
    const { id, purpose, claimTypes } = lookup.scope;
    if (
      purpose !== input.purpose ||
      !claimTypes.includes(input.claimType) ||
      !lookup.backing.every((answer) => answer.claims.includes(input.claimType)) ||
      !current(lookup, input.at) ||
      scope.endedClaims.has(input.claimType)
    )
      return {
        outcome: "not-accepted",
        last: {
          at: id,
          kind: "register",
          says: `Its answer does not cover ${input.claimType} for this purpose now.`,
        },
      };
    return {
      key: lookup.key,
      resolution: {
        question: `Is ${input.source} an authority for ${input.claimType} claims?`,
        path: registerPath(lookup),
        answer: `Accepted, for ${input.claimType} claims only, as answered by ${id}.`,
        outcome: "accepted",
        checkedAt: input.at,
        expires: lookup.expires,
        authorities: lookup.authorities,
        rule: { id },
      },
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
    if (!input.registeredRole && this.lookups.pinned(input.party, input.at))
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
  return lookup.path.flatMap(({ at, kind, says, checkedAt, expires }) =>
    // The party's own statement has a step only where it refused.
    kind === "party"
      ? []
      : [
          {
            at,
            kind,
            says: `${says} (checked ${checkedAt}${expires ? `, usable until ${expires}` : ""})`,
          },
        ],
  );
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
