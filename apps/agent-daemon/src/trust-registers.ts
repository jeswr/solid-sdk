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
 */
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
import { join } from "path";
import { z } from "zod";
import { readPrivate } from "./local.js";

export const TRUST_REGISTERS_FILE = "trust-registers.json";
/** The suite default: at most three delegation hops between a root and the answer. */
export const DEFAULT_MAX_HOPS = 3;
const MAX_STATEMENT_BYTES = 64 * 1024;
const DEFAULT_TIMEOUT_MS = 10_000;
const NEGATIVE_TTL_MS = 60_000;
const MAX_CACHED_LOOKUPS = 256;

const iri = z
  .string()
  .max(2048)
  .refine((value) => {
    try {
      const url = new URL(value);
      return (
        (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password
      );
    } catch {
      return false;
    }
  }, "Expected an http(s) IRI without credentials");
const token = z
  .string()
  .min(1)
  .max(256)
  .regex(/^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}\s]+$/u);
const rootKey = z.strictObject({
  kid: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  alg: z.literal("EdDSA"),
  publicJwk: z.strictObject({
    kty: z.literal("OKP"),
    crv: z.literal("Ed25519"),
    x: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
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
  maxHops: z.number().int().min(2).max(6).optional(),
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
/** A content-free lookup record (TF-6): no message content, statements or key material. */
export interface TrustLookup {
  readonly party: string;
  readonly kid: string;
  readonly outcome: LookupOutcome;
  readonly reason?: LookupReason;
  readonly checkedAt: string;
  readonly expires?: string;
  readonly cached?: true;
  readonly path: readonly LookupStep[];
}
type Held = TrustLookup & {
  readonly key?: PinnedKey;
  readonly claimTypes?: readonly string[];
  readonly register?: string;
  readonly holdUntil: number;
};

export const TRUST_LOOKUP_EVENT = "trust-lookup";
export const OWN_LIST = "urn:awp:own-list";

const failureStep = (register: string, says: LookupStep["says"]): LookupStep => ({
  at: register,
  kind: "register",
  says,
});

/**
 * The register lookups of one opened gate. `prepare` runs before the reference runtime receives
 * a compact-JWS message and returns the lookup to record; the runtime's key seam then serves
 * only the key the lookup accepted, and the resolver answers from the same verified results.
 */
export class RegisterLookups {
  // ES private state: the reference runtime walks its gate context for known identifiers,
  // so nothing here is enumerable (and the resolver back-reference cannot form a cycle).
  readonly #held = new Map<string, Held>();
  #current: Held | undefined;
  readonly #resolver: TrustResolver;
  readonly #options: {
    readonly config: TrustRegisters;
    readonly trust: TrustStore;
    readonly identity: { readonly actor: string; readonly party?: string };
    readonly fetch?: RegisterFetch;
    readonly now: () => Date;
    readonly timeoutMs?: number;
  };

  constructor(options: RegisterLookups["options"]) {
    this.#options = options;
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

  blocked(...identities: readonly (string | undefined)[]): boolean {
    return identities.some((id) => id !== undefined && this.options.config.blocked.includes(id));
  }

  /** Own-list parties: every pinned key subject and the party a pinned actor represents. */
  pinned(identity: string): boolean {
    return this.options.trust.data.keys.some(
      (key) => (key.subject === identity || key.party === identity) && key.subject !== this.owner(),
    );
  }

  private owner() {
    return this.options.trust.data.owner;
  }

  /** A current accepted register lookup for this party, if one is held. */
  accepted(party: string, at: string): Held | undefined {
    for (const lookup of this.#held.values())
      if (
        lookup.party === party &&
        lookup.outcome === "accepted" &&
        lookup.expires &&
        Date.parse(at) < Date.parse(lookup.expires)
      )
        return lookup;
    return undefined;
  }

  /** The reference runtime's key-discovery seam: only the key this receive's lookup accepted. */
  readonly keySeam = {
    resolve: async (jws: string) => {
      const lookup = this.#current;
      if (!lookup?.key || lookup.outcome !== "accepted") return undefined;
      const { header } = decodeJws(jws);
      if (header?.kid !== lookup.key.kid) return undefined;
      if (
        !lookup.expires ||
        Date.parse(this.options.now().toISOString()) >= Date.parse(lookup.expires)
      )
        return { ok: false as const, reason: "lookup-failed" as const };
      return { ok: true as const, key: lookup.key };
    },
    recipient: async () => undefined,
  };

  /** Clear the per-receive lookup once the runtime has returned. */
  finish(): void {
    this.#current = undefined;
  }

  /**
   * Decide whether this wire unit needs a register lookup and run it. Returns undefined when the
   * own list (or nothing) applies; the reference runtime then decides with pinned keys only.
   */
  async prepare(wire: unknown): Promise<TrustLookup | undefined> {
    this.#current = undefined;
    if (!wire || typeof wire !== "object") return undefined;
    const w = wire as { format?: unknown; jws?: unknown };
    if (w.format !== "awp-jws-compact/0.1" || typeof w.jws !== "string") return undefined;
    // Routing hints only: the accepted key must still verify the exact signed message.
    const { header, payload } = decodeJws(w.jws);
    const kid = header?.kid;
    const from = payload?.from as { actor?: unknown; onBehalfOf?: unknown } | undefined;
    const actor = typeof from?.actor === "string" ? from.actor : undefined;
    const onBehalfOf = typeof from?.onBehalfOf === "string" ? from.onBehalfOf : undefined;
    if (typeof kid !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(kid) || !actor) return undefined;
    const party = onBehalfOf ?? actor;
    const at = this.options.now().toISOString();
    if (this.blocked(actor, onBehalfOf))
      return this.hold({
        party,
        kid,
        outcome: "blocked",
        reason: "source-not-authoritative",
        checkedAt: at,
        path: [{ at: OWN_LIST, kind: "own-list", says: "blocked" }],
        holdUntil: 0,
      });
    // A pinned key is the own list's answer; the runtime verifies it as before.
    if (this.options.trust.resolver("actor")(kid)) return undefined;
    if (!this.options.config.registers.length) return undefined;
    // An unpinned key can never speak for a pinned identity or for this gate.
    const { identity } = this.options;
    if (
      [actor, onBehalfOf].some(
        (id) =>
          id !== undefined &&
          (this.pinned(id) ||
            id === identity.actor ||
            id === identity.party ||
            id === this.owner()),
      ) ||
      !iri.safeParse(party).success ||
      !iri.safeParse(actor).success
    )
      return undefined;
    const now = Date.parse(at);
    const cacheKey = `${party} ${actor} ${kid}`;
    const prior = this.#held.get(cacheKey);
    if (prior && now < prior.holdUntil && (!prior.expires || now < Date.parse(prior.expires))) {
      this.#current = prior;
      const {
        key: _key,
        claimTypes: _types,
        register: _register,
        holdUntil: _hold,
        ...record
      } = prior;
      return { ...record, cached: true };
    }
    const looked = await this.lookup(party, actor, kid, at);
    this.#held.delete(cacheKey);
    this.#held.set(cacheKey, looked);
    while (this.#held.size > MAX_CACHED_LOOKUPS) {
      const oldest = this.#held.keys().next().value;
      if (oldest === undefined) break;
      this.#held.delete(oldest);
    }
    return this.hold(looked);
  }

  private hold(lookup: Held): TrustLookup {
    this.#current = lookup;
    const {
      key: _key,
      claimTypes: _types,
      register: _register,
      holdUntil: _hold,
      ...record
    } = lookup;
    return record;
  }

  /** TF-7: registers in the configured order; an unreachable or unverifiable one is final. */
  private async lookup(party: string, actor: string, kid: string, at: string): Promise<Held> {
    const path: LookupStep[] = [{ at: OWN_LIST, kind: "own-list", says: "no-entry" }];
    const negative = Date.parse(at) + NEGATIVE_TTL_MS;
    const result = (outcome: LookupOutcome, reason: LookupReason): Held => ({
      party,
      kid,
      outcome,
      reason,
      checkedAt: at,
      path,
      holdUntil: negative,
    });
    for (const register of this.options.config.registers) {
      const root = this.options.config.roots.find(({ id }) => id === register.root);
      if (!root) {
        path.push(failureStep(register.id, "unverifiable"));
        return result("unresolved", "lookup-failed");
      }
      let statements: readonly string[] | null;
      try {
        statements = await this.fetch(register, party);
      } catch {
        path.push(failureStep(register.id, "unreachable"));
        return result("unresolved", "lookup-failed");
      }
      if (statements === null) {
        path.push(failureStep(register.id, "no-entry"));
        continue;
      }
      const maxStatements = (register.maxHops ?? DEFAULT_MAX_HOPS) + 2;
      if (
        !Array.isArray(statements) ||
        statements.length < 4 ||
        statements.length > maxStatements ||
        !statements.every((s) => typeof s === "string" && s.length <= MAX_STATEMENT_BYTES)
      ) {
        path.push(failureStep(register.id, "unverifiable"));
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
          purpose: register.purpose,
          claimTypes: register.claimTypes,
          expectedSubjectKey: kid,
        },
        at,
      );
      // The register the root delegated to must be the one the operator configured.
      if (checked.ok && checked.path[1] !== register.id) {
        path.push(failureStep(register.id, "unverifiable"));
        return result("unresolved", "lookup-failed");
      }
      if (!checked.ok) {
        path.push(
          failureStep(
            register.id,
            checked.reason === "source-not-authoritative" ? "out-of-scope" : "unverifiable",
          ),
        );
        return checked.reason === "source-not-authoritative"
          ? result("not-accepted", "source-not-authoritative")
          : result("unresolved", "lookup-failed");
      }
      const expiresMs = (checked.expires ?? 0) * 1000;
      if (!Number.isFinite(expiresMs) || expiresMs <= Date.parse(at)) {
        path.push(failureStep(register.id, "unverifiable"));
        return result("unresolved", "lookup-failed");
      }
      // The verified answer lists the sender's kid; take that key from the verified statement.
      const answered = await this.answerKey(statements.at(-1) ?? "", kid);
      if (!answered) {
        path.push(failureStep(register.id, "unverifiable"));
        return result("unresolved", "lookup-failed");
      }
      path.push({ at: root.id, kind: "root", says: "delegates" });
      const registers = checked.path.slice(1, -2);
      for (const [index, id] of registers.entries())
        path.push({
          at: id,
          kind: "register",
          says: index === registers.length - 1 ? "accepted" : "delegates",
        });
      return {
        party,
        kid,
        outcome: "accepted",
        checkedAt: at,
        expires: new Date(expiresMs).toISOString(),
        path,
        key: { ...answered, role: "actor", subject: actor, party },
        claimTypes: register.claimTypes,
        register: register.id,
        holdUntil: expiresMs,
      };
    }
    return result("no-route", "source-unknown");
  }

  /** The public JWK for `kid` from the party's entity configuration, already verified above. */
  private async answerKey(statement: string, kid: string): Promise<PublicKeyRecord | undefined> {
    const keys = (decodeJws(statement).payload?.jwks as { keys?: unknown } | undefined)?.keys;
    if (!Array.isArray(keys)) return undefined;
    for (const candidate of keys) {
      const parsed = rootKey.shape.publicJwk.safeParse({
        kty: candidate?.kty,
        crv: candidate?.crv,
        x: candidate?.x,
      });
      if (!parsed.success) continue;
      const record = { kid, alg: "EdDSA" as const, publicJwk: parsed.data };
      if (await checkPinnedRecord(record)) return record;
    }
    return undefined;
  }

  private async fetch(register: TrustRegister, party: string) {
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
          purpose: register.purpose,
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

const ownStep = (says: string): PathStep => ({
  at: "The operator's own list",
  kind: "own-list",
  says,
});

/**
 * The gate's trust resolver. The own list (pins and blocks) answers first; a block beats every
 * pin and register entry. Register acceptance comes only from a current verified lookup; for a
 * source question only for the claim kinds the operator accepted that register for (CORE-IN-5).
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
    if (this.lookups.blocked(input.source))
      return {
        question,
        path: [ownStep("The operator blocked this source.")],
        answer: `Not accepted for ${input.claimType}.`,
        outcome: "blocked",
        checkedAt: input.at,
      };
    const own = super.resolveSource(input);
    if (own.outcome === "accepted" || own.outcome === "unresolved") return own;
    const lookup = this.lookups.accepted(input.source, input.at);
    if (!lookup?.claimTypes?.includes(input.claimType) || !lookup.register) return own;
    return {
      question,
      path: registerPath(lookup),
      answer: `Accepted, for ${input.claimType} claims only.`,
      outcome: "accepted",
      checkedAt: input.at,
      ...(lookup.expires ? { expires: lookup.expires } : {}),
      rule: { id: lookup.register },
    };
  }

  override resolveRecipient(input: Parameters<TrustResolver["resolveRecipient"]>[0]): Resolution {
    const question = `Is ${input.party} a party I can deal with for ${input.taskLabel}?`;
    if (this.lookups.blocked(input.party))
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
    // A current verified register answer accepts the party it named, but never for a
    // registered role: an entity-statement answer carries no role evidence.
    const lookup = input.registeredRole ? undefined : this.lookups.accepted(input.party, input.at);
    if (lookup?.register)
      return {
        question,
        path: registerPath(lookup),
        answer: `Accepted, as answered by ${lookup.register}.`,
        outcome: "accepted",
        checkedAt: input.at,
        ...(lookup.expires ? { expires: lookup.expires } : {}),
        rule: { id: lookup.register },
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

function registerPath(lookup: TrustLookup): PathStep[] {
  return lookup.path.map(({ at, kind, says }) => ({
    at,
    kind,
    says: `${says} (checked ${lookup.checkedAt})`,
  }));
}

/** Operator-facing summary: identifiers and thumbprints only. */
export function trustSummary(config: TrustRegisters) {
  return {
    roots: config.roots.map(({ id, keys }) => ({ id, thumbprints: keys.map(({ kid }) => kid) })),
    registers: config.registers.map(({ id, root, purpose, claimTypes, maxHops }) => ({
      id,
      root,
      purpose,
      claimTypes,
      maxHops: maxHops ?? DEFAULT_MAX_HOPS,
    })),
    blocked: [...config.blocked],
  };
}
