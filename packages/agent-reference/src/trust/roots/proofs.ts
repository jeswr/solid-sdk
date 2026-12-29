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
import { type StatementCheck, verifyStatement } from "../../mechanisms/statements.js";
import type { KeyRole, TrustStore } from "../../mechanisms/trust.js";
import { Buffer } from "../../platform/index.js";
import { isRootIdentifier } from "./entry.js";
import {
  type Answer,
  type InboundRootResolver,
  type IssuerAnswer,
  methodFor,
  validIssuerAnswer,
} from "./inbound.js";
import type { RootQuestion } from "./question.js";

export interface ScopedVerifier {
  verify<T>(
    jws: string,
    typ: string,
    schema: z.ZodType<T>,
    expected: Iri | undefined,
    role: "party" | "issuer",
    maxAgeSeconds?: number,
  ): Promise<StatementCheck<T>>;
}

/** The authority check can use only keys for this request, never a general key directory. */
export class RootProofs implements ScopedVerifier {
  readonly paths: Answer[] = [];
  failure?: ReasonCode;
  private readonly local: string[] = [];
  private readonly proofs = new Map<Answer, string>();
  private until?: string;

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
  ) {}

  async verify<T>(
    jws: string,
    typ: string,
    schema: z.ZodType<T>,
    expected: Iri | undefined,
    role: "party" | "issuer",
    maxAgeSeconds?: number,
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
      if (this.roots.blockedOwner(kid, at)) return invalid("prohibited");
      signerRole = "party";
      resolve = (id) => (id === kid ? trust.resolver("party", undefined, now())(id) : undefined);
      this.local.push(kid);
    } else {
      if (!isRootIdentifier(expected) || expected.length > 512) return invalid("unknown-key");
      const paths = [...this.prior, ...this.paths];
      // A status list may use the party's key or an independent issuer key.
      if (maxAgeSeconds !== undefined)
        signerRole = paths.some((p) => p.question.kid === kid && p.question.role === "party")
          ? "party"
          : "issuer";
      const question: RootQuestion = {
        ...this.scope,
        identifier: expected,
        party: expected,
        role: signerRole,
        kid,
      };
      const answer = await this.roots.issuer(question, this.sender.identifier);
      this.paths.push(answer);
      this.proofs.set(answer, digestBytes(jws));
      const current = this.roots.current(answer);
      if (current.verdict !== "pass") return invalid(current.reason ?? "lookup-failed");
      if (kid === this.sender.kid || this.roots.wrongRole(question, paths))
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
      const ends = [body.validUntil];
      if (maxAgeSeconds !== undefined && body.issuedAt) {
        const end = new Date(Date.parse(body.issuedAt) + maxAgeSeconds * 1000);
        if (Number.isFinite(end.getTime())) ends.push(end.toISOString());
      }
      for (const end of ends)
        if (end && (!this.until || instantBefore(end, this.until))) this.until = end;
    }
    return check;
  }

  current(): ReasonCode | undefined {
    const at = this.deps.now();
    if (this.local.some((kid) => this.roots.blockedOwner(kid, at))) return "prohibited";
    if (this.local.some((kid) => !this.deps.trust.resolver("party", undefined, at)(kid)))
      return "unknown-key";
    if (this.until && !instantBefore(at, this.until)) return "lookup-failed";
    return this.failure;
  }

  /** The statement and all the documents that made it usable expire together. */
  supporting(answer: Answer): Answer {
    return { ...answer, ...(this.until && { until: this.until }), support: this.paths };
  }

  save(conversation: Iri, assessment: RepresentationAssessment): SavedMandate | undefined {
    const { actor, party, operation, statement } = assessment;
    if (!operation || !statement || !this.until) return;
    const scope = {
      conversation,
      actor,
      party,
      operation,
      statement,
      purpose: this.sender.purpose,
      actorKid: this.sender.kid,
      until: this.until,
      local: this.local,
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

export interface SavedMandate {
  readonly conversation: string;
  readonly actor: Iri;
  readonly party: Iri;
  readonly actorKid: string;
  readonly operation: Iri;
  readonly purpose: Iri;
  readonly statement: Iri;
  readonly until: string;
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
  conversation: id,
  actor: id,
  party: id,
  actorKid: fingerprint,
  operation: id,
  purpose: id,
  statement: id,
  until: iso,
  local: z.array(fingerprint).max(DEFAULT_LIMITS.maxEvidenceItems * 4),
  issuerAnswer: path.optional(),
  support: z.array(path).max(DEFAULT_LIMITS.maxEvidenceItems * 4),
  binding: z.string().regex(/^sha-256:[a-f0-9]{64}$/),
  ended: z.literal(true).optional(),
});

export function validMandate(value: unknown): boolean {
  const parsed = mandateSchema.safeParse(value);
  if (!parsed.success || Buffer.byteLength(JSON.stringify(value)) > DEFAULT_LIMITS.maxEnvelopeBytes)
    return false;
  const { binding, ended: _ended, ...saved } = parsed.data;
  return (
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
  const scope = saved;
  return (
    !saved.ended &&
    validMandate(saved) &&
    scope.conversation === conversation &&
    scope.actor === sender.identifier &&
    scope.party === sender.party &&
    scope.actorKid === sender.kid &&
    scope.purpose === sender.purpose &&
    sender.actions.length === 1 &&
    sender.actions[0] === scope.operation
  );
}
