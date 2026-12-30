// AUTHORED-BY Codex GPT-6.2 Sol
import { z } from "zod";
import { digestBytes, digestOf } from "../../core/canonical.js";
import { DEFAULT_LIMITS, type PilotLimits } from "../../core/limits.js";
import { instantBefore, iso } from "../../core/schema.js";
import type {
  Iri,
  ReasonCode,
  RepresentationAssessment,
  VerificationResult,
} from "../../core/types.js";
import { peekHeader } from "../../mechanisms/jws.js";
import type { DocumentResolver } from "../../mechanisms/organizations.js";
import { type StatementCheck, verifyStatement } from "../../mechanisms/statements.js";
import type { KeyRole, TrustStore } from "../../mechanisms/trust.js";
import { Buffer } from "../../platform/index.js";
import { isRootIdentifier } from "./entry.js";
import {
  type Answer,
  type InboundRootResolver,
  type IssuerAnswer,
  methodFor,
  proofExpired,
  validIssuerAnswer,
} from "./inbound.js";
import type { RootQuestion, RootResolution } from "./question.js";

export class EvidenceLookups {
  constructor(private remaining: number) {}

  take(): boolean {
    if (this.remaining <= 0) return false;
    this.remaining--;
    return true;
  }
}

/**
 * What one message learned about saved paths that wait for an earlier route (TA-10). Each is asked
 * about once more. A pass lets this message go on, from whichever route it came, while the saved
 * path can still wait. Any other answer counts with its own verdict and reason.
 */
export class AskedAgain {
  readonly #answers = new Map<string, Answer>();
  constructor(
    private readonly roots: InboundRootResolver,
    private readonly lookups: EvidenceLookups,
  ) {}

  async ask(saved: Iterable<Answer>, sender: Iri): Promise<void> {
    for (const answer of saved)
      for (const path of [answer, ...(answer.support ?? [])]) {
        const name = digestOf(path.question);
        if (this.#answers.has(name) || !this.roots.waits(path)) continue;
        if (!this.lookups.take()) return;
        const asked = await this.roots.issuer({ ...path.question, askAgain: true }, sender);
        this.#answers.set(name, asked);
      }
  }

  /** The answer that counts for this message in place of a saved one. */
  standIn(path: Answer): Answer {
    const { retained, ...rest } = path;
    const support = path.support?.map((extra) => this.standIn(extra));
    const asked = this.#answers.get(digestOf(path.question));
    // A path that has ended stays ended. Evidence says why, and a lookup without an answer doesn't.
    const used =
      asked &&
      (this.roots.pathEnded(path)
        ? asked.result.verdict !== "pass" && asked.result.reason !== "lookup-failed"
        : asked.result.verdict !== "pass" || this.roots.waits(path));
    return {
      ...rest,
      ...(used ? { question: asked.question, result: asked.result } : retained && { retained }),
      ...(support && { support }),
    };
  }

  current(path: Answer): RootResolution {
    return this.roots.current(this.standIn(path));
  }
}

export interface ScopedVerifier {
  verify<T>(
    jws: string,
    typ: string,
    schema: z.ZodType<T>,
    expected: Iri | undefined,
    role: "party" | "issuer",
    maxAgeSeconds?: number,
    alternateRole?: "party" | "issuer",
  ): Promise<StatementCheck<T>>;
}

/** The authority check can use only keys for this request, never a general key directory. */
export class RootProofs implements ScopedVerifier {
  readonly paths: Answer[] = [];
  failure?: ReasonCode;
  /** What this message learned about the saved paths. */
  asked?: AskedAgain;
  private readonly local: string[] = [];
  private readonly proofs = new Map<Answer, string>();
  private chain?: SavedChain;
  private readonly validity: { until?: string; freshThrough?: string } = {};

  constructor(
    private readonly roots: InboundRootResolver,
    private readonly deps: {
      trust: TrustStore;
      identity: { actor: Iri };
      now: () => string;
      limits: PilotLimits;
      record: (record: VerificationResult) => void;
    },
    private readonly sender: Pick<RootQuestion, "identifier" | "kid" | "purpose">,
    private readonly prior: readonly Answer[],
    private readonly scope: Pick<RootQuestion, "purpose" | "actions" | "claimTypes" | "subject">,
    private readonly lookups = new EvidenceLookups(deps.limits.maxEvidenceItems),
    private readonly saved?: SavedMandate,
  ) {}

  async verify<T>(
    jws: string,
    typ: string,
    schema: z.ZodType<T>,
    expected: Iri | undefined,
    role: "party" | "issuer",
    maxAgeSeconds?: number,
    alternateRole?: "party" | "issuer",
  ): Promise<StatementCheck<T>> {
    const { trust, limits, now, identity } = this.deps;
    const at = now();
    const kid = peekHeader(jws).kid;
    const local = expected === trust.data.owner;
    const invalid = (reason: ReasonCode): StatementCheck<T> => {
      this.failure = reason;
      return {
        verification: {
          type: "verification",
          protectedObject: digestBytes(jws),
          property: "integrity-and-key-attribution",
          verifier: identity.actor,
          at,
          outcome: "unknown-key",
          mechanism: "jws-compact/rfc7515",
          limitations: [reason],
        },
      };
    };
    if (!expected || !kid || !/^[\w-]{43}$/.test(kid)) return invalid("evidence-invalid");
    if (Buffer.byteLength(jws) > limits.maxEnvelopeBytes) return invalid("bounds-exceeded");
    let resolve: ReturnType<typeof methodFor>;
    let signerRole: KeyRole = role;
    if (local) {
      if (this.saved && !this.saved.local.includes(kid)) return invalid("representation-invalid");
      if (this.roots.blockedOwner(kid, at)) return invalid("prohibited");
      signerRole = "party";
      resolve = (id) => (id === kid ? trust.resolver("party", undefined, now())(id) : undefined);
      this.local.push(kid);
    } else {
      if (!isRootIdentifier(expected) || expected.length > 512) return invalid("unknown-key");
      const paths = [...this.prior, ...this.paths];
      const status = typ === "awp-status-list+jws" || typ === "awp-authority-holders+jws";
      const question: RootQuestion = {
        ...this.scope,
        identifier: expected,
        party: expected,
        role: signerRole,
        kid,
      };
      let answer: Answer;
      const proof = digestBytes(jws);
      if (this.saved) {
        const path = mandatePaths(this.saved).find(
          (p) =>
            p.proof === proof &&
            p.question.identifier === expected &&
            p.question.kid === kid &&
            (p.question.role === role || p.question.role === alternateRole),
        );
        if (!path) return invalid("representation-invalid");
        answer = this.asked?.standIn(path) ?? path;
        signerRole = path.question.role;
      } else {
        if (!this.lookups.take()) return invalid("bounds-exceeded");
        answer = await this.roots.issuer(question, this.sender.identifier);
        const current = this.roots.current(answer);
        if (
          alternateRole &&
          current.reason === "unknown-key" &&
          current.identity?.path.at(-1)?.says === "no-such-key"
        ) {
          if (!this.lookups.take()) return invalid("bounds-exceeded");
          signerRole = alternateRole;
          answer = await this.roots.issuer(
            { ...question, role: signerRole },
            this.sender.identifier,
          );
        }
      }
      const current = this.roots.current(answer);
      this.paths.push(answer);
      this.proofs.set(answer, proof);
      if (current.verdict !== "pass") return invalid(current.reason ?? "lookup-failed");
      if (kid === this.sender.kid || this.roots.wrongRole(answer.question, paths, status))
        return invalid("sender-key-mismatch");
      resolve = methodFor(answer, expected, signerRole);
      if (!resolve) return invalid("unknown-key");
    }
    const check = await verifyStatement(jws, {
      trust,
      typ,
      schema,
      role: signerRole,
      resolve,
      limits,
      verifier: identity.actor,
      at,
    });
    this.deps.record(check.verification);
    if (check.payload) {
      const body = check.payload as { validUntil?: string; issuedAt?: string };
      if (
        body.validUntil &&
        (!this.validity.until || instantBefore(body.validUntil, this.validity.until))
      )
        this.validity.until = body.validUntil;
      if (maxAgeSeconds !== undefined && body.issuedAt) {
        const end = new Date(Date.parse(body.issuedAt) + maxAgeSeconds * 1000);
        if (Number.isFinite(end.getTime())) {
          const through = end.toISOString();
          if (!this.validity.freshThrough || instantBefore(through, this.validity.freshThrough))
            this.validity.freshThrough = through;
        }
      }
    }
    return check;
  }

  current(): ReasonCode | undefined {
    const at = this.deps.now();
    if (this.local.some((kid) => this.roots.blockedOwner(kid, at))) return "prohibited";
    if (this.local.some((kid) => !this.deps.trust.resolver("party", undefined, at)(kid)))
      return "unknown-key";
    if (proofExpired(at, this.validity)) return "lookup-failed";
    return this.failure;
  }

  /** Keep the signed inputs to the chain check so a later invocation can run it offline. */
  chainResolver(
    value: string,
    subject: Iri,
    action: string,
    resolver: DocumentResolver,
  ): DocumentResolver {
    if (this.saved) {
      const documents = this.saved.chain?.documents;
      let next = 0;
      return {
        resolve: async (ref) => {
          const doc = documents?.[next++];
          return doc?.ref === ref ? doc.jws : undefined;
        },
      };
    }
    const documents: SavedChain["documents"] = [];
    this.chain = { value, subject, action, documents };
    return {
      resolve: async (ref) => {
        const jws = await resolver.resolve(ref);
        if (jws) documents.push({ ref, jws });
        return jws;
      },
    };
  }

  /** The statement and all the documents that made it usable expire together. */
  supporting(answer: Answer): Answer {
    return { ...answer, ...this.validity, support: this.paths };
  }

  save(conversation: Iri, assessment: RepresentationAssessment): SavedMandate | undefined {
    const { actor, party, operation, statement } = assessment;
    if (!operation || !statement || !this.validity.until) return;
    const scope = {
      conversation,
      actor,
      party,
      operation,
      statement,
      purpose: this.sender.purpose,
      actorKid: this.sender.kid,
      ...this.validity,
      until: this.validity.until,
      local: this.local,
      ...(this.chain && { chain: this.chain }),
    };
    const answers = this.paths.map((path) =>
      this.roots.retain(path, digestOf(scope), this.proofs.get(path)!),
    );
    if (answers.some((p) => !p)) return;
    const [issuerAnswer, ...support] = answers as IssuerAnswer[];
    const saved = { ...scope, ...(issuerAnswer && { issuerAnswer }), support };
    const bound = { ...saved, binding: digestOf(saved) };
    return validMandate(bound) ? bound : undefined;
  }
}

interface SavedChain {
  readonly value: string;
  readonly subject: Iri;
  readonly action: string;
  readonly documents: { ref: Iri; jws: string }[];
}

export interface SavedMandate {
  readonly chain?: SavedChain;
  readonly conversation: string;
  readonly actor: Iri;
  readonly party: Iri;
  readonly actorKid: string;
  readonly operation: Iri;
  readonly purpose: Iri;
  readonly statement: Iri;
  readonly until: string;
  readonly freshThrough?: string;
  readonly local: readonly string[];
  readonly issuerAnswer?: IssuerAnswer;
  readonly support: readonly IssuerAnswer[];
  readonly binding: string;
  readonly ended?: true;
}

const id = z.string().min(1).max(512);
const fingerprint = z.string().regex(/^[\w-]{43}$/);
const path = z.custom<IssuerAnswer>((value) => validIssuerAnswer(value, true));
const mandateSchema = z.strictObject({
  chain: z
    .strictObject({
      value: z.string().min(1),
      action: id,
      subject: id,
      documents: z
        .array(z.strictObject({ ref: id, jws: z.string().min(1) }))
        .max(DEFAULT_LIMITS.maxEvidenceItems),
    })
    .optional(),
  conversation: id,
  actor: id,
  party: id,
  actorKid: fingerprint,
  operation: id,
  purpose: id,
  statement: id,
  until: iso,
  freshThrough: iso.optional(),
  local: z.array(fingerprint).max(DEFAULT_LIMITS.maxEvidenceItems * 4),
  issuerAnswer: path.optional(),
  support: z.array(path).max(DEFAULT_LIMITS.maxEvidenceItems * 4),
  binding: z.string().regex(/^sha-256:[a-f0-9]{64}$/),
  ended: z.literal(true).optional(),
});

export function missingChainDocuments(saved: SavedMandate): boolean {
  return saved?.statement === "urn:authority:verified-chain" && !saved.chain?.documents?.length;
}

export function validMandate(value: unknown): boolean {
  const parsed = mandateSchema.safeParse(value);
  if (!parsed.success || Buffer.byteLength(JSON.stringify(value)) > DEFAULT_LIMITS.maxEnvelopeBytes)
    return false;
  const { binding, ended: _ended, ...saved } = parsed.data;
  return (
    !missingChainDocuments(parsed.data) &&
    (saved.issuerAnswer !== undefined || saved.local.length > 0) &&
    binding === digestOf(saved) &&
    mandatePaths(parsed.data).every(
      ({ question }) =>
        question.party === question.identifier &&
        question.purpose === saved.purpose &&
        question.actions[0] === saved.operation,
    )
  );
}

export function mandatePaths(saved: SavedMandate): readonly IssuerAnswer[] {
  return saved.issuerAnswer ? [saved.issuerAnswer, ...saved.support] : saved.support;
}

export function matchesMandate(saved: SavedMandate, conversation: Iri, sender: RootQuestion) {
  return (
    !saved.ended &&
    validMandate(saved) &&
    saved.conversation === conversation &&
    saved.actor === sender.identifier &&
    saved.party === sender.party &&
    saved.actorKid === sender.kid &&
    saved.purpose === sender.purpose &&
    sender.actions.length === 1 &&
    sender.actions[0] === saved.operation
  );
}
