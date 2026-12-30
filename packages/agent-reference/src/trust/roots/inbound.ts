// AUTHORED-BY Codex GPT-6.2 Sol
/** A receive asks once per signer. Only the answer to that exact question can verify its proof. */
import { z } from "zod";
import { digestOf } from "../../core/canonical.js";
import {
  BoundsError,
  DEFAULT_LIMITS,
  type PilotLimits,
  parseBoundedJson,
} from "../../core/limits.js";
import { instantAtOrBefore, instantBefore, iso, validateMessage } from "../../core/schema.js";
import type { AnyMessage, Iri, JsonObject, MessageKind, ReasonCode } from "../../core/types.js";
import type { AdmittedFact } from "../../gates/common.js";
import { chainLinks } from "../../mechanisms/authority-chain.js";
import { peekHeader } from "../../mechanisms/jws.js";
import { unverifiedEvidenceClaim } from "../../mechanisms/selective.js";
import type { KeyRole, PinnedKey } from "../../mechanisms/trust.js";
import { requireMessageNode } from "../../model/message-nodes.js";
import { Buffer } from "../../platform/index.js";
import type { TraceEventInput } from "../../trace/types.js";
import { readAttachmentDocument } from "../../wire/attachments.js";
import {
  declaredSender,
  isMessagePacket,
  nativeDocumentLimits,
} from "../../wire/message-packet.js";
import { vetoOf } from "../material.js";
import type { Continuity } from "./continuity.js";
import { type AcceptedRoot, isRootIdentifier, ROOT_KINDS, rootSchema } from "./entry.js";
import type { ReplyProof, RootQuestion, RootResolution } from "./question.js";
import { type RetainedPath, RootResolver, type RootResolverOptions } from "./resolver.js";

export interface InboundRoots extends Omit<RootResolverOptions, "now"> {
  /** The host selects the wire configuration for this gate. */
  readonly configuration: string;
  /** Replace the principal's record. A checkpoint can deliver the same record again. */
  readonly saveContinuity: (record: Continuity) => void;
}

export interface Answer {
  readonly question: RootQuestion;
  readonly result: RootResolution;
  readonly retained?: RetainedPath;
  readonly until?: string;
  readonly freshThrough?: string;
  readonly support?: readonly Answer[];
}

export interface PathEvidence {
  readonly question: RootQuestion;
  readonly path: RootResolution;
  readonly root: AcceptedRoot;
  readonly replies: readonly ReplyProof[];
}

export function proofExpired(
  at: string,
  { until, freshThrough }: Pick<Answer, "until" | "freshThrough">,
) {
  return (
    (until !== undefined && !instantBefore(at, until)) ||
    (freshThrough !== undefined && !instantAtOrBefore(at, freshThrough))
  );
}

export interface IssuerAnswer extends Answer {
  readonly retained: RetainedPath;
  readonly support?: readonly IssuerAnswer[];
  readonly proof: string;
  readonly binding: string;
}

const digest = z.string().regex(/^sha-256:[a-f0-9]{64}$/);
const id = z.string().min(1).max(512);
const kid = z.string().regex(/^[\w-]{43}$/);
const step = z.strictObject({
  at: id,
  kind: z.enum(["accepted-root", "document", "reply"]),
  says: z.enum(["accepted", "outside-scope", "no-entry", "delegates", "authorized", "key"]),
  about: id.optional(),
  evidence: digest.optional(),
  signedBy: kid.optional(),
  issuedAt: iso.optional(),
  verifiedAt: iso,
  expiresAt: iso.optional(),
});
const authority = {
  party: id,
  purpose: id,
  subject: id.optional(),
  claimTypes: z.array(z.string().min(1).max(256)).max(1),
  actions: z.array(id).max(1),
};
const identity = { identifier: id, role: z.enum(["issuer", "party"]), kid };
const passed = {
  verdict: z.literal("pass"),
  path: z.array(step).min(1).max(DEFAULT_LIMITS.maxJsonNodes),
};
const savedPath = z.strictObject({
  question: z.strictObject({ ...authority, ...identity }),
  result: z.strictObject({
    verdict: z.literal("pass"),
    checkedAt: iso,
    expires: iso,
    reuseUntil: iso,
    reused: z
      .strictObject({ verifiedAt: iso, lookup: z.enum(["down", "limited"]).optional() })
      .optional(),
    authority: z.strictObject({
      ...passed,
      question: z.strictObject(authority),
      root: z.strictObject({ id, kind: z.enum(ROOT_KINDS), key: kid.optional() }),
    }),
    identity: z.strictObject({
      ...passed,
      question: z.strictObject(identity),
      method: z.strictObject({
        ...identity,
        alg: z.enum(["EdDSA", "ES256"]),
        publicJwk: z.strictObject({ kty: id, crv: id, x: id, y: id.optional() }),
        method: id.optional(),
        validFrom: iso.optional(),
        validUntil: iso.optional(),
      }),
    }),
  }),
  retained: z.strictObject({
    root: rootSchema,
    scope: digest,
    verifiedAt: iso,
    backing: z
      .array(
        z.strictObject({
          name: digest,
          claims: z.array(id).max(64),
          issuedAt: iso,
          key: id,
        }),
      )
      .max(DEFAULT_LIMITS.maxJsonNodes),
  }),
  proof: digest,
  binding: digest,
  until: iso.optional(),
  freshThrough: iso.optional(),
});
const saved = savedPath.extend({
  support: z
    .array(savedPath)
    .max(DEFAULT_LIMITS.maxEvidenceItems * 4)
    .optional(),
});

/** A malformed checkpoint cannot supply authority. Older facts have no answer. */
export function validIssuerAnswer(value: unknown, mandate = false): boolean {
  const parsed = saved.safeParse(value);
  if (!parsed.success) return false;
  const { question } = parsed.data;
  if (
    mandate
      ? question.actions.length !== 1 || question.claimTypes.length !== 0
      : question.role !== "issuer" ||
        question.claimTypes.length !== 1 ||
        question.actions.length !== 0
  )
    return false;
  return Buffer.byteLength(JSON.stringify(value)) <= DEFAULT_LIMITS.maxEnvelopeBytes;
}

export function methodFor({ question, result }: Answer, identifier: Iri, role: KeyRole) {
  const method = result.identity?.method;
  if (
    !method ||
    method.identifier !== identifier ||
    method.role !== role ||
    method.kid !== question.kid ||
    (result.verdict !== "pass" && result.verdict !== "ask-principal")
  )
    return undefined;
  const key: PinnedKey = { ...method, subject: identifier, party: question.party };
  return (kid: string) => (kid === key.kid ? key : undefined);
}

/** Keep the existing trace fields and add the two paths, without copying key material. */
function tracePath({ authority, identity }: Pick<RootResolution, "authority" | "identity">) {
  if (!identity?.method) return { authority, identity };
  const { publicJwk: _key, ...method } = identity.method;
  return { authority, identity: { ...identity, method } };
}

export function rootTrace(
  result: RootResolution,
  support: readonly RootResolution[] = [],
): Pick<TraceEventInput, "resolution"> {
  const { attempted, ...rest } = result;
  return {
    resolution: {
      ...rest,
      ...tracePath(result),
      ...(support.length && { support: support.map((path) => rootTrace(path).resolution) }),
      ...(attempted && {
        attempted: {
          ...tracePath(attempted),
          ...(attempted.checkedAt && { checkedAt: attempted.checkedAt }),
          ...(attempted.expires && { expires: attempted.expires }),
          ...(attempted.reuseUntil && { reuseUntil: attempted.reuseUntil }),
          ...(attempted.reused && { reused: attempted.reused }),
        },
      }),
      question: "Does the accepted path cover this signer and scope?",
      path: result.authority.path.map(({ at, says, kind }) => ({
        at,
        says,
        kind: kind === "accepted-root" ? "root" : "register",
      })),
      answer: result.reason ?? "accepted",
    },
  };
}

type Failure = { ok: false; reason: ReasonCode; detail: string };
const refuse = (reason: ReasonCode, detail: string): Failure => ({ ok: false, reason, detail });

/** Read bounded hints only. The ordinary integrity check still verifies the exact bytes. */
async function hint(
  wire: unknown,
  limits: PilotLimits,
): Promise<
  | Failure
  | {
      ok: true;
      message: AnyMessage;
      kid?: string;
    }
> {
  if (isMessagePacket(wire)) {
    const native = nativeDocumentLimits(limits);
    const read = await readAttachmentDocument(wire.jsonld, wire.attachments, { limits: native });
    if (!read.ok) return read;
    return {
      ok: true,
      message: requireMessageNode(read.root, read.dataset).live,
      kid: declaredSender(wire, native).kid,
    };
  }
  const { jws, format } = wire as { jws?: string; format?: string };
  if (format !== "awp-jws-compact/0.1" || typeof jws !== "string")
    return refuse("unsupported-configuration", "Trust roots require a signed envelope.");
  if (Buffer.byteLength(jws) > limits.maxEnvelopeBytes)
    return refuse("bounds-exceeded", "JWS too large");
  const parts = jws.split(".");
  if (parts.length !== 3 || parts.some((part) => !part))
    return refuse("malformed", "Invalid compact envelope.");
  const payload = parseBoundedJson(
    Buffer.from(parts[1] ?? "", "base64url").toString("utf8"),
    limits,
  );
  const checked = validateMessage(payload);
  return checked.ok ? { ...checked, kid: peekHeader(jws).kid } : checked;
}

/** What this agent has saved about an exchange, never what a message says about it. */
export type ConversationScope = (message: AnyMessage) => {
  purpose?: Iri;
  operation?: Iri;
  peer?: { actor?: Iri; party?: Iri };
  /** The message answers nothing that this agent sent in the exchange. */
  unasked?: boolean;
};

/** Terms that an agent with trust roots can't carry out yet: a payment and a replacement. */
export const unsupportedTerms = (terms: JsonObject | undefined): boolean =>
  terms?.compensation !== undefined ||
  terms?.replaces !== undefined ||
  terms?.nothingFurtherDue !== undefined;

/** What only ends an exchange, for which nobody needs a mandate (CORE-E-1, CORE-IN-9). */
const CLOSING: ReadonlySet<MessageKind> = new Set(["refuse", "unsupported", "indeterminate"]);

export class InboundRootResolver {
  private readonly resolver: RootResolver;
  constructor(
    private readonly options: InboundRoots,
    private readonly now: () => string,
    owner: Iri,
    pending?: () => Continuity | undefined,
    retained?: () => Iterable<IssuerAnswer>,
    private readonly checkLookup?: () => void,
  ) {
    if (owner !== options.principal)
      throw new Error("These trust roots belong to another principal.");
    this.resolver = new RootResolver(
      {
        ...options,
        ...(checkLookup && {
          dereferencer: {
            begin: (sender) => {
              const lookup = options.dereferencer.begin(sender);
              return {
                document: (address) => this.lookup(() => lookup.document(address)),
                replies: (issuer, party) => this.lookup(() => lookup.replies(issuer, party)),
              };
            },
          },
        }),
        now,
        settings: () => {
          const settings = options.settings();
          const update = pending?.();
          if (!update) return settings;
          const previous = settings.continuity.filter(
            (key) =>
              !update.some(
                (next) =>
                  next.identifier === key.identifier &&
                  next.role === key.role &&
                  next.kid === key.kid,
              ),
          );
          return { ...settings, continuity: [...previous, ...update] };
        },
      },
      retained,
    );
  }

  private question(
    message: AnyMessage,
    kid: string | undefined,
    limits: PilotLimits,
    conversation?: ConversationScope,
  ): Failure | { ok: true; question: RootQuestion } {
    if (message.configuration !== this.options.configuration)
      return refuse(
        "unsupported-configuration",
        "The gate requires its configured trust roots profile.",
      );
    const { actor, onBehalfOf } = message.from;
    const scope = conversation?.(message);
    const represented =
      message.kind === "invoke"
        ? message.body.basis.kind === "represented"
        : onBehalfOf !== undefined && onBehalfOf !== actor;
    if (onBehalfOf !== undefined && onBehalfOf !== actor && !represented && !scope?.operation)
      return refuse("unsupported-configuration", "A represented request needs a mandate.");
    const party = onBehalfOf ?? actor;
    if (
      !actor ||
      !party ||
      actor.length > 512 ||
      party.length > 512 ||
      !isRootIdentifier(actor) ||
      !isRootIdentifier(party) ||
      !kid ||
      !/^[\w-]{43}$/.test(kid)
    )
      return refuse("unknown-key", "A bounded sender identifier and key fingerprint are required.");
    const peer = scope?.peer;
    // An exchange opened with an actor only is bound to the party that its first answer proves.
    if (peer && (peer.actor !== actor || (peer.party !== undefined && peer.party !== party)))
      return refuse("unknown-key", "No key is looked up for anyone but the peer of the exchange.");
    if (scope?.unasked)
      return refuse("protocol-violation", "The message answers nothing that was asked here.");
    if (message.kind === "propose" && unsupportedTerms(message.body.terms))
      return refuse(
        "unsupported-configuration",
        "Payments and replacements are unavailable with trust roots.",
      );
    const evidence = message.evidence ?? [];
    if (evidence.length > limits.maxEvidenceItems)
      return refuse("bounds-exceeded", "too many evidence items");
    // The withdrawal of an offer changes what was agreed, so it is no mere closing notice.
    const closing =
      CLOSING.has(message.kind) &&
      !(message.kind === "refuse" && message.body.termsDigest !== undefined);
    let count = evidence.length;
    for (const item of evidence) {
      // Its mandate is not read, and a statement would make it more than a closing notice.
      if (closing && item.role === "representation") continue;
      if (closing)
        return refuse("unsupported-configuration", "A closing message brings no statements.");
      if (item.role === "credential" && item.format === "jws-compact") continue;
      if (represented && item.role === "representation") {
        if (item.format === "jws-compact" || item.format === "organization-mandate+jws") continue;
        if (item.format === "mandate-chain+jws") {
          const chains = chainLinks(item.value);
          if (!chains) return refuse("representation-invalid", "Invalid mandate chain.");
          count += chains.flat().length - 1;
          if (count > limits.maxEvidenceItems)
            return refuse("bounds-exceeded", "Too many mandate links.");
          continue;
        }
      }
      return refuse("unsupported-configuration", "This evidence needs a separate trust path.");
    }
    const purpose =
      scope?.purpose ??
      (message.kind === "invoke"
        ? message.body.purpose
        : message.kind === "propose"
          ? message.body.terms.purpose
          : undefined);
    const named = "operation" in message.body ? message.body.operation.id : undefined;
    const asks = message.kind === "invoke" || message.kind === "propose";
    if (peer && named && !asks && named !== scope?.operation)
      return refuse("protocol-violation", "The message names another operation than its request.");
    const operation = named ?? scope?.operation;
    const stated =
      message.kind === "invoke"
        ? message.body.purpose
        : message.kind === "propose"
          ? message.body.terms.purpose
          : scope?.purpose;
    if (scope?.purpose && stated !== scope.purpose)
      return refuse("purpose-not-permitted", "The request changed the conversation purpose.");
    if (typeof purpose !== "string" || !purpose || (!operation && !evidence.length))
      return refuse(
        "unsupported-configuration",
        "Trust roots require a purpose and an operation or claim.",
      );
    const claims = new Set<string>();
    for (const item of evidence) {
      if (item.role !== "credential") continue;
      const type = unverifiedEvidenceClaim(item).claimType;
      if (typeof type !== "string" || !type || type.length > 256)
        return refuse("evidence-invalid", "Invalid claim kind.");
      claims.add(type);
    }
    return {
      ok: true,
      question: {
        identifier: actor,
        role: "actor",
        kid,
        party,
        purpose,
        actions: operation ? [operation] : [],
        claimTypes: [...claims],
      },
    };
  }

  matches(
    answer: Answer,
    message: AnyMessage,
    limits: PilotLimits,
    conversation?: ConversationScope,
  ): boolean {
    try {
      const verified = this.question(message, answer.question.kid, limits, conversation);
      return verified.ok && digestOf(verified.question) === digestOf(answer.question);
    } catch {
      return false;
    }
  }

  async sender(
    wire: unknown,
    limits: PilotLimits,
    conversation?: ConversationScope,
    askAgain = false,
  ): Promise<Failure | { ok: true; answer: Answer }> {
    let question: RootQuestion;
    try {
      const declared = await hint(wire, limits);
      if (!declared.ok) return declared;
      const asked = this.question(declared.message, declared.kid, limits, conversation);
      if (!asked.ok) return asked;
      question = asked.question;
    } catch (error) {
      return refuse(
        error instanceof BoundsError && error.code !== "not-json" ? "bounds-exceeded" : "malformed",
        "Invalid envelope or statement hint.",
      );
    }
    const result = await this.lookup(() => this.resolver.resolveForIntegrity(question, askAgain));
    return { ok: true, answer: { question, result: this.resolver.current(question, result) } };
  }

  /** The principal accepted this sender's changed key, for this evaluation only (TA-18). */
  approveChange({ question, result }: Answer): Answer {
    return { question, result: this.resolver.approveChange(question, result) };
  }

  async issuer(question: RootQuestion, sender: Iri): Promise<Answer> {
    return { question, result: await this.lookup(() => this.resolver.resolve(question, sender)) };
  }

  /** A release selects its method inside the path, never from a peer-supplied key hint. */
  async recipient(question: Omit<RootQuestion, "kid">): Promise<Answer> {
    const asked = { ...question, kid: "", discover: true as const, askAgain: true };
    const result = await this.lookup(() => this.resolver.resolve(asked));
    return { question: asked, result: this.resolver.current(asked, result) };
  }

  private async lookup<T>(resolve: () => Promise<T>) {
    this.checkLookup?.();
    const result = await resolve();
    this.checkLookup?.();
    return result;
  }

  /** The local owner never goes through a peer lookup. */
  blockedOwner(kid: string, at: string): boolean {
    return !!vetoOf(this.options.settings().policy, { parties: [this.options.principal], kid }, at);
  }

  /** A shared assertion relationship cannot turn a known issuer into a mandate signer. */
  wrongRole(question: RootQuestion, paths: readonly Answer[], status = false): boolean {
    const { kid, role, identifier } = question;
    const differs = (key: { kid: string; role: string; identifier: string }) =>
      key.kid === kid &&
      (key.identifier !== identifier ||
        (status
          ? key.role === "actor"
          : (role === "party" && key.role !== "party") ||
            (role === "issuer" && key.role === "party")));
    return (
      this.options.settings().continuity.some(differs) || paths.some((p) => differs(p.question))
    );
  }

  retain(
    { question, result, until, freshThrough, support }: Answer,
    statement: string,
    proof: string,
  ): IssuerAnswer | undefined {
    const retained = this.resolver.retain(question, result);
    if (!retained) return;
    // Only the successful path is needed, even when the lookup tried a refresh first.
    const { attempted: _attempted, ...path } = result;
    const extra = support?.map((p) => this.retain(p, statement, proof));
    if (extra?.some((p) => !p)) return;
    const answer = {
      question,
      result: path,
      retained,
      proof,
      ...(until && { until }),
      ...(freshThrough && { freshThrough }),
      ...(extra && { support: extra as IssuerAnswer[] }),
    };
    const bound = { ...answer, binding: digestOf([this.options.configuration, statement, answer]) };
    return validIssuerAnswer(bound, question.actions.length > 0) ? bound : undefined;
  }

  /**
   * What the record keeps to check an item again after its keys have changed (TA-13): each path
   * with its method, the principal's acceptance of its root, and the signed replies on it. A web
   * document has no signature to check, so its digest and the method found in it stand for it.
   */
  evidence({ question, result, support }: Answer): readonly PathEvidence[] | undefined {
    const kept = this.resolver.evidence(question, result);
    const others = support?.map((path) => this.evidence(path));
    if (!kept || others?.some((path) => !path)) return;
    const { attempted: _attempted, ...path } = result;
    return [{ question, path, ...kept }, ...(others ?? []).flatMap((path) => path ?? [])];
  }

  get hasUnsavedEnds() {
    return this.resolver.hasUnsavedEnds;
  }

  savedEnds() {
    this.resolver.savedEnds();
  }

  ended(answer: IssuerAnswer): boolean {
    return !!this.endReason(answer);
  }

  endReason(answer: IssuerAnswer, unsaved = false) {
    for (const path of [answer, ...(answer.support ?? [])]) {
      const ended = unsaved
        ? this.resolver.unsavedEnd(path.result, path.retained)
        : this.resolver.endReason(path.retained);
      if (ended) return ended;
    }
  }

  matchesFact({ binding, ...answer }: IssuerAnswer, fact: AdmittedFact): boolean {
    const { question, proof } = answer;
    return (
      question.role === "issuer" &&
      question.actions.length === 0 &&
      question.party === fact.source &&
      question.identifier === fact.source &&
      question.claimTypes[0] === fact.claimType &&
      fact.statement?.issuer === fact.source &&
      fact.statement.claimType === fact.claimType &&
      (fact.statement.subject ?? "unknown") === fact.subject &&
      (fact.statement.subject === undefined || question.subject === fact.subject) &&
      question.purpose === fact.admittedPurpose &&
      proof === fact.compactProofDigest &&
      binding === digestOf([this.options.configuration, fact.digest, answer])
    );
  }

  current({ question, result, retained, until, freshThrough, support }: Answer): RootResolution {
    const current = this.resolver.current(question, result, retained);
    if (current.verdict !== "pass") return current;
    if (proofExpired(this.now(), { until, freshThrough }))
      return {
        ...current,
        verdict: "indeterminate",
        reason: "lookup-failed",
        ended: "expired",
        attempted: result,
      };
    for (const extra of support ?? []) {
      const checked = this.current(extra);
      if (checked.verdict !== "pass") return checked;
    }
    return current;
  }

  admission(
    answers: readonly Answer[],
    admitted = true,
  ): { failure: Answer } | { continuity: Continuity } {
    const paths = answers.flatMap((answer) => [answer, ...(answer.support ?? [])]);
    const { failure, continuity } = this.resolver.admission(paths, admitted);
    if (!failure)
      for (const path of paths) {
        if (proofExpired(this.now(), path))
          return {
            failure: {
              ...path,
              result: { ...path.result, verdict: "indeterminate", reason: "lookup-failed" },
            },
          };
      }
    return failure ? { failure } : { continuity };
  }

  saveContinuity(record: Continuity): void {
    this.options.saveContinuity(structuredClone(record));
  }
}
