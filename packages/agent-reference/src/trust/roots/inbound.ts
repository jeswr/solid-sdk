// AUTHORED-BY Codex GPT-6.2 Sol
/** A receive asks once per signer. Only the answer to that exact question can verify its proof. */
import { digestOf } from "../../core/canonical.js";
import { BoundsError, type PilotLimits, parseBoundedJson } from "../../core/limits.js";
import { validateMessage } from "../../core/schema.js";
import type { AnyMessage, Iri, ReasonCode } from "../../core/types.js";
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
import type { Continuity } from "./continuity.js";
import { isRootIdentifier } from "./entry.js";
import type { RootQuestion, RootResolution } from "./question.js";
import { RootResolver, type RootResolverOptions } from "./resolver.js";

export interface InboundRoots extends Omit<RootResolverOptions, "now"> {
  /** The host selects the wire configuration for this gate. */
  readonly configuration: string;
  /** Replace the principal's record. A checkpoint can deliver the same record again. */
  readonly saveContinuity: (record: Continuity) => void;
}

export interface Answer {
  readonly question: RootQuestion;
  readonly result: RootResolution;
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

export function rootTrace(result: RootResolution): Pick<TraceEventInput, "resolution"> {
  const { attempted, ...rest } = result;
  return {
    resolution: {
      ...rest,
      ...tracePath(result),
      ...(attempted && { attempted: tracePath(attempted) }),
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

export class InboundRootResolver {
  private readonly resolver: RootResolver;
  constructor(
    private readonly options: InboundRoots,
    now: () => string,
    owner: Iri,
    pending?: () => Continuity | undefined,
  ) {
    if (owner !== options.principal)
      throw new Error("These trust roots belong to another principal.");
    this.resolver = new RootResolver({
      ...options,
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
    });
  }

  private question(
    message: AnyMessage,
    kid: string | undefined,
    limits: PilotLimits,
    conversation?: (id: Iri) => { purpose?: Iri; operation?: Iri },
  ): Failure | { ok: true; question: RootQuestion } {
    if (message.configuration !== this.options.configuration)
      return refuse(
        "unsupported-configuration",
        "The gate requires its configured trust roots profile.",
      );
    const { actor, onBehalfOf } = message.from;
    if (onBehalfOf !== undefined && onBehalfOf !== actor)
      return refuse("unsupported-configuration", "Trust roots do not yet support representation.");
    const party = actor;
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
    const evidence = message.evidence ?? [];
    if (evidence.length > limits.maxEvidenceItems)
      return refuse("bounds-exceeded", "too many evidence items");
    if (evidence.some((item) => item.role !== "credential" || item.format !== "jws-compact"))
      return refuse("unsupported-configuration", "This evidence needs a separate trust path.");
    const scope = conversation?.(message.conversation);
    const purpose =
      scope?.purpose ??
      (message.kind === "invoke"
        ? message.body.purpose
        : message.kind === "propose"
          ? message.body.terms.purpose
          : undefined);
    const operation = "operation" in message.body ? message.body.operation.id : scope?.operation;
    if (typeof purpose !== "string" || !purpose || (!operation && !evidence.length))
      return refuse(
        "unsupported-configuration",
        "Trust roots require a purpose and an operation or claim.",
      );
    const claims = new Set<string>();
    for (const item of evidence) {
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
    conversation?: (id: Iri) => { purpose?: Iri; operation?: Iri },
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
    conversation?: (id: Iri) => { purpose?: Iri; operation?: Iri },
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
    const result = await this.resolver.resolveForIntegrity(question);
    return { ok: true, answer: { question, result: this.resolver.current(question, result) } };
  }

  async issuer(question: RootQuestion, sender: Iri): Promise<Answer> {
    return { question, result: await this.resolver.resolve(question, sender) };
  }

  current({ question, result }: Answer): RootResolution {
    return this.resolver.current(question, result);
  }

  admission(answers: readonly Answer[]): { failure: Answer } | { continuity: Continuity } {
    const { failure, continuity } = this.resolver.admission(answers);
    return failure ? { failure } : { continuity };
  }

  saveContinuity(record: Continuity): void {
    this.options.saveContinuity(structuredClone(record));
  }
}
