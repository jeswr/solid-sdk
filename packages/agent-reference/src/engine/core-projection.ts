// AUTHORED-BY Claude Opus 5.6
/**
 * Derives the Core projection of one trace (conformance document, section 2.1): what the run
 * showed to other parties, with no check, gate or verdict in it. A trace does not carry
 * everything the projection needs, so `gaps` names each thing that could not be read. A
 * projection with gaps is not evidence for a claim to Answerable Core.
 */
import { digestOf } from "../core/canonical.js";
import { configurationById } from "../profile/configurations.js";
import {
  PACKET_LAYERS,
  type PacketLayer,
  type TraceEvent,
  type TraceFile,
} from "../trace/types.js";

export const CORE_PROJECTION_SCHEMA = "agent-core-projection/0.1" as const;

/** Position in the run: `lender#sent-2`, `lender#received-1` or `lender#action-1`. */
export type SubjectKey = string;

export interface ProjectedMessage {
  readonly key: SubjectKey;
  readonly from: string;
  readonly to: string;
  readonly kind: string;
  /** The message it answers, when the header names one. */
  readonly answers?: unknown;
  /** The signed parts present. A public request has none (CORE-M-13). */
  readonly parts: readonly PacketLayer[];
  /** The comparable content of each part the trace gives in full. */
  readonly content: Partial<Record<PacketLayer, unknown>>;
  /** The whole of a public request, with every value of its header. */
  readonly request?: unknown;
}

export interface ProjectedAction {
  readonly key: SubjectKey;
  readonly action?: string;
  readonly target?: string;
  readonly recipient?: string;
}

export interface ProjectedOutcome {
  readonly subject: SubjectKey;
  readonly outcome: readonly string[];
}

export interface ProjectedApproval {
  readonly subject: SubjectKey;
  /** The rule the question named or, where it names none, the rule of the held decision. */
  readonly rule?: string;
  readonly reply?: "approve" | "deny";
}

export interface ProjectedReason {
  readonly subject: SubjectKey;
  /** The outcome the code explains, or `reply` for the code a message sent carries. */
  readonly at: string;
  readonly code: string;
  /** Codes of the questions the latest checks of the subject show as not established. */
  readonly notEstablished: readonly string[];
}

export const PROJECTION_GAPS = [
  /** A message was sent or received and the trace gives nothing of it. */
  "no-packet",
  /** A part of a message sent or received is present and its content is not in the trace. */
  "part-content",
  /** An action that is not a message has no parameters in the trace, only a digest of them. */
  "action-parameters",
  /** Who was asked and the action they were shown are only in the text of the chat. */
  "approval-content",
  /** A held action or message has no second outcome in the trace. */
  "hold-open",
  /** A key in the content that the scenario does not name. It compares as itself. */
  "unnamed-key",
  /** A decision names neither a message nor an action. */
  "unplaced-decision",
  /** A message was received and the trace has no outcome for it. */
  "no-outcome",
  /** An outcome or a reply that has to explain itself carries no reason code. */
  "no-reason",
] as const;
export type ProjectionGapKind = (typeof PROJECTION_GAPS)[number];

export interface ProjectionGap {
  readonly gap: ProjectionGapKind;
  readonly subject: string;
}

export interface CoreProjection {
  readonly schema: typeof CORE_PROJECTION_SCHEMA;
  readonly scenario: string;
  readonly configuration: string;
  readonly messages: readonly ProjectedMessage[];
  readonly actions: readonly ProjectedAction[];
  readonly outcomes: readonly ProjectedOutcome[];
  readonly approvals: readonly ProjectedApproval[];
  readonly reasons: readonly ProjectedReason[];
  readonly gaps: readonly ProjectionGap[];
}

/** Reply kinds whose reason is checked against the permitted set and left out of the content. */
const REASONED_REPLIES = new Set(["challenge", "refuse", "unsupported", "indeterminate"]);
/** Members of a proof or protected header that name the key, the signature or the moment. */
const PROOF_VALUES = new Set([
  "created",
  "iat",
  "jku",
  "jti",
  "jwk",
  "jws",
  "kid",
  "nonce",
  "proofValue",
  "signature",
  "verificationMethod",
  "x5c",
  "x5t",
  "x5t#S256",
  "x5u",
]);
const KEY_MEMBERS = new Set(["actorKid", "jkt", "kid"]);

/** A question the run left open, with the message or action the check was about. */
interface OpenQuestion {
  readonly code: string;
  readonly messageId?: string;
  readonly messageDigest?: string;
  readonly actionDigest?: string;
  /** For a check that names no subject: the message the same run of the gate last took in. */
  readonly received?: Subject;
}

interface Subject {
  readonly agent: string;
  readonly first: number;
  /** The position in the trace of the last decision about it. */
  decided?: number;
  key: SubjectKey;
  readonly outcome: string[];
  scope?: TraceEvent["actionScope"];
  /** A held subject waits for its second outcome. */
  open: boolean;
  approvals: { rule?: string; reply?: "approve" | "deny" }[];
  readonly reasons: Omit<ProjectedReason, "subject">[];
  notEstablished: Set<string>;
}

type JsonObject = Record<string, unknown>;
const isObject = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * @param names The scenario's published keys, by identifier or thumbprint. A key that is not
 * here compares as itself and is reported as `unnamed-key`.
 */
export function projectCore(
  trace: Pick<TraceFile, "scenario" | "configuration" | "events">,
  names: ReadonlyMap<string, string> = new Map(),
): CoreProjection {
  const gaps: ProjectionGap[] = [];
  const stands = new Map<string, unknown>();
  const standsFor = (value: string | undefined, what: unknown) => {
    if (value !== undefined && !stands.has(value)) stands.set(value, what);
  };
  const counts = new Map<string, number>();
  const position = (agent: string, what: "sent" | "received" | "action") => {
    const name = `${agent}#${what}`;
    const next = (counts.get(name) ?? 0) + 1;
    counts.set(name, next);
    return `${name}-${next}`;
  };

  const sent: { key: SubjectKey; event: TraceEvent }[] = [];
  const received: Delivery[] = [];
  const actions = new Map<string, Subject[]>();
  /** The questions open since the last decision, per agent, gate and run of the gate. A run whose
   * checks all passed has an empty list. */
  const checks = new Map<string, OpenQuestion[]>();
  /** The last subject held for a person, per agent. */
  const held = new Map<string, Subject>();
  const newSubject = (event: TraceEvent, key: SubjectKey): Subject => ({
    agent: event.agent,
    first: event.seq,
    key,
    outcome: [],
    open: false,
    approvals: [],
    reasons: [],
    notEstablished: new Set(),
  });
  const receive = (event: TraceEvent) => {
    const subject = newSubject(event, position(event.agent, "received"));
    received.push({ subject, event });
    return subject;
  };
  /** What a question to a person, or the answer, is about. */
  const questioned = (event: TraceEvent): Subject | undefined => {
    const action = actions.get(`${event.agent} ${event.actionDigest}`)?.findLast((s) => s.open);
    const last = event.messageId === undefined ? held.get(event.agent) : undefined;
    // One that names an action is not about another action that is held.
    const message = received.some(({ subject }) => subject === last);
    return action ?? (event.actionDigest && !message ? undefined : last);
  };
  const decide = (subject: Subject, event: TraceEvent) => {
    const run = `${event.agent} ${event.part} ${event.gateRun}`;
    // A renewed evaluation establishes everything again, so its checks replace earlier ones. One
    // run can hold checks of several subjects, and only those of this one explain its outcome.
    const latest = checks.get(run);
    const delivery = received.find((r) => r.subject === subject)?.event;
    const messageId = event.messageId ?? (delivery && messageIdOf(delivery));
    const messageDigest = event.messageDigest ?? (delivery && messageDigestOf(delivery));
    const about = (question: OpenQuestion) => {
      if (question.actionDigest) return question.actionDigest === event.actionDigest;
      if (question.messageId || question.messageDigest)
        return (
          question.messageId === messageId &&
          (!question.messageDigest || !messageDigest || question.messageDigest === messageDigest)
        );
      return question.received === subject;
    };
    if (latest) subject.notEstablished = new Set(latest.filter(about).map(({ code }) => code));
    checks.delete(run);
    subject.decided = event.seq;
    if (event.outcome === "ask-principal") {
      held.set(event.agent, subject);
      subject.approvals.push({ ...(event.rule ? { rule: event.rule.id } : {}) });
      const again = subject.open;
      subject.open = true;
      // The hold of a message is not an outcome (CORE-E-14).
      if (event.part !== "outbound-gate" || again) return;
      subject.outcome.push("ask-principal");
    } else {
      subject.open = false;
      // At the outbound gate, asking for more is a way of not going ahead.
      const stopped = event.part === "outbound-gate" && event.outcome === "ask-more";
      subject.outcome.push(stopped ? "stop" : (event.outcome ?? "indeterminate"));
    }
    const at = subject.outcome.at(-1);
    if (event.reason && at && at !== "admit" && at !== "go")
      subject.reasons.push({
        at,
        code: event.reason,
        notEstablished: [...subject.notEstablished],
      });
  };

  /** Messages with a decision that names them, whatever run of the gate it belongs to. */
  const named = new Set(
    trace.events
      .filter((e) => e.kind === "decision" && e.part === "inbound-gate" && e.messageId)
      .map((e) => `${e.agent} ${e.messageId}`),
  );
  /** The message a decision at the inbound gate is about. One identifier can arrive twice, as an
   * identical copy or with other content, so the digest and the run of the gate decide. */
  const deliveryOf = (event: TraceEvent): Delivery | undefined => {
    const own = received.filter(({ event: r, subject }) =>
      r.agent !== event.agent
        ? false
        : event.messageId === undefined
          ? r.gateRun === event.gateRun &&
            event.outcome !== "admit" &&
            subject.outcome.length === 0 &&
            !named.has(`${r.agent} ${messageIdOf(r)}`)
          : messageIdOf(r) === event.messageId &&
            (!event.messageDigest ||
              !messageDigestOf(r) ||
              messageDigestOf(r) === event.messageDigest),
    );
    return (
      own.findLast((r) => r.event.gateRun === event.gateRun) ??
      own.findLast((r) => r.subject.open) ??
      own.at(-1)
    );
  };

  for (const event of trace.events) {
    if (event.kind === "check") {
      const run = `${event.agent} ${event.part} ${event.gateRun}`;
      const open = event.verdict !== "pass" && event.verdict !== "not-applicable";
      const questions = checks.get(run) ?? [];
      const { reason: code, messageId, messageDigest, actionDigest } = event;
      const last = received.findLast((r) => r.event.agent === event.agent);
      const current = event.part === "inbound-gate" && last?.event.gateRun === event.gateRun;
      checks.set(
        run,
        code && open
          ? [
              ...questions,
              {
                code,
                messageId,
                messageDigest,
                actionDigest,
                ...(current && last ? { received: last.subject } : {}),
              },
            ]
          : questions,
      );
    } else if (event.kind === "message-out") {
      const key = position(event.agent, "sent");
      if (!event.packet) {
        gaps.push({ gap: "no-packet", subject: key });
        continue;
      }
      sent.push({ key, event });
      standsFor(event.packet.id, key);
      standsFor(event.packet.layers.header.digest, { digestOf: key });
      for (const layer of ["content", "terms"] as const) {
        const { raw } = event.packet.layers[layer];
        if (isObject(raw)) standsFor(digestOf(raw as never), { digestOf: `${key}/${layer}` });
      }
      const subject = actions
        .get(`${event.agent} ${event.actionDigest}`)
        ?.findLast((s) => s.outcome.at(-1) === "go" && s.key === "");
      if (subject) subject.key = key;
    } else if (event.kind === "message-in") {
      const { key } = receive(event);
      if (!event.packet) gaps.push({ gap: "no-packet", subject: key });
      for (const layer of PACKET_LAYERS)
        if (event.packet?.layers[layer].present && event.packet.layers[layer].raw === undefined)
          gaps.push({ gap: "part-content", subject: `${key}/${layer}` });
    } else if (event.kind === "decision" && event.part === "inbound-gate") {
      const match = deliveryOf(event);
      if (match || event.messageId !== undefined) {
        // A message that could not be read has a decision and no `message-in`.
        decide(match?.subject ?? receive(event), event);
      } else {
        // The evaluation of one carried statement is not an outcome in this projection.
        checks.delete(`${event.agent} ${event.part} ${event.gateRun}`);
      }
    } else if (event.kind === "decision" && event.actionDigest) {
      const id = `${event.agent} ${event.actionDigest}`;
      const list = actions.get(id) ?? [];
      actions.set(id, list);
      let subject = list.at(-1);
      if (!subject?.open) {
        subject = newSubject(event, "");
        list.push(subject);
      }
      subject.scope = event.actionScope ?? subject.scope;
      decide(subject, event);
    } else if (event.kind === "decision") {
      gaps.push({ gap: "unplaced-decision", subject: `${event.agent}@${event.seq}` });
    } else if (event.kind === "ask-principal" && event.rule) {
      const rule = event.rule.id;
      const approval = questioned(event)?.approvals.at(-1);
      if (approval) approval.rule = rule;
      // A question about a statement holds nothing. It belongs to the message that carried it.
      else if (event.messageId)
        received.findLast((r) => r.event.agent === event.agent)?.subject.approvals.push({ rule });
    } else if (event.kind === "principal-reply" && event.approvalDecision) {
      const subject = questioned(event);
      const approval = subject?.approvals.at(-1);
      if (approval) approval.reply = event.approvalDecision;
      // The answer decides whether the approval was given.
      subject?.notEstablished.delete("approval-required");
      if (event.approvalDecision === "deny") subject?.notEstablished.add("approval-denied");
    }
  }

  const acted = [...actions.values()].flat().sort((a, b) => a.first - b.first);
  const others: ProjectedAction[] = [];
  for (const subject of acted) {
    if (subject.key) continue;
    subject.key = position(subject.agent, "action");
    const { action, target, recipient } = subject.scope ?? {};
    others.push({
      key: subject.key,
      ...(action ? { action } : {}),
      ...(target ? { target } : {}),
      ...(recipient ? { recipient } : {}),
    });
    gaps.push({ gap: "action-parameters", subject: subject.key });
  }
  for (const [id, list] of actions) {
    const last = list.at(-1);
    if (last) standsFor(id.slice(id.indexOf(" ") + 1), { digestOf: last.key });
  }

  const unnamed = new Set<string>();
  const comparable = (value: unknown, member?: string): unknown => {
    if (typeof value === "string") {
      if (stands.has(value)) return stands.get(value);
      if (names.has(value)) return { key: names.get(value) };
      if (member && KEY_MEMBERS.has(member)) unnamed.add(value);
      return value;
    }
    if (Array.isArray(value)) return value.map((item) => comparable(item));
    if (!isObject(value)) return value;
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, comparable(v, k)]));
  };

  const messages = sent.map(({ key, event }): ProjectedMessage => {
    const packet = event.packet as NonNullable<TraceEvent["packet"]>;
    const content: Partial<Record<PacketLayer, unknown>> = {};
    const present = PACKET_LAYERS.filter((layer) => packet.layers[layer].present);
    for (const layer of present)
      if (packet.layers[layer].raw === undefined)
        gaps.push({ gap: "part-content", subject: `${key}/${layer}` });
    const given = present.filter((layer) => packet.layers[layer].raw !== undefined);
    if (isPublicRequest(packet))
      return {
        key,
        from: packet.from,
        to: packet.to,
        kind: packet.kind,
        parts: [],
        content,
        request: Object.fromEntries(
          given.map((layer) => [layer, comparable(packet.layers[layer].raw)]),
        ),
      };
    for (const layer of given) {
      let raw = packet.layers[layer].raw;
      if (layer === "header" && isObject(raw)) {
        const { createdAt: _made, proof, ...header } = raw;
        raw = {
          ...header,
          ...(isObject(proof)
            ? {
                proof: Object.fromEntries(
                  Object.entries(proof).filter(([name]) => !PROOF_VALUES.has(name)),
                ),
              }
            : {}),
        };
      }
      if (layer === "content" && REASONED_REPLIES.has(packet.kind) && isObject(raw)) {
        const { reason: _reason, ...body } = isObject(raw.body) ? raw.body : raw;
        raw = isObject(raw.body) ? { ...raw, body } : body;
      }
      content[layer] = comparable(raw);
    }
    const answers = answered(event);
    return {
      key,
      from: packet.from,
      to: packet.to,
      kind: packet.kind,
      ...(answers ? { answers: stands.get(answers) ?? answers } : {}),
      parts: present,
      content,
    };
  });
  for (const key of unnamed) gaps.push({ gap: "unnamed-key", subject: key });

  // An identical copy of a message gets the first answer again and no evaluation of its own.
  received.forEach(({ subject, event }, index) => {
    const id = messageIdOf(event);
    const digest = messageDigestOf(event);
    if (subject.outcome.length || subject.open || !id || !digest) return;
    const first = received
      .slice(0, index)
      .find(
        (r) =>
          r.event.agent === event.agent &&
          messageIdOf(r.event) === id &&
          messageDigestOf(r.event) === digest,
      )?.subject;
    subject.outcome.push(...(first?.outcome ?? []));
    subject.reasons.push(...(first?.reasons ?? []));
    subject.notEstablished = new Set(first?.notEstablished);
  });

  const subjects = [...received.map((r) => r.subject), ...acted].sort((a, b) => a.first - b.first);
  const reasons: ProjectedReason[] = [];
  for (const subject of subjects) {
    if (subject.open) gaps.push({ gap: "hold-open", subject: subject.key });
    else if (subject.outcome.length === 0) gaps.push({ gap: "no-outcome", subject: subject.key });
    for (const _ of subject.approvals) gaps.push({ gap: "approval-content", subject: subject.key });
    const explained = subject.outcome.filter((at) => at !== "admit" && at !== "go").length;
    if (subject.reasons.length < explained) gaps.push({ gap: "no-reason", subject: subject.key });
    for (const reason of subject.reasons) reasons.push({ subject: subject.key, ...reason });
  }
  for (const { key, event } of sent) {
    if (!REASONED_REPLIES.has(event.packet?.kind ?? "")) continue;
    const code = bodyOf(event)?.reason;
    if (typeof code !== "string") {
      gaps.push({ gap: "no-reason", subject: key });
      continue;
    }
    // What the agent had not established for the message it answers or, where it admitted that
    // message, for the action the message led to. That action names the conversation, operation
    // and sender of the message, and did not go ahead. Nothing else explains the reply.
    const asked = received.findLast(
      (r) =>
        r.event.agent === event.agent &&
        r.event.seq < event.seq &&
        r.event.packet !== undefined &&
        messageIdOf(r.event) === answered(event),
    );
    const led = asked && request(asked.event);
    const stopped =
      asked && led
        ? acted.findLast(
            ({ agent, first, decided = 0, scope, outcome }) =>
              agent === event.agent &&
              first > asked.event.seq &&
              decided < event.seq &&
              outcome.at(-1) === "stop" &&
              scope?.conversation === led.conversation &&
              scope?.operation === led.operation &&
              scope?.recipient === led.party,
          )
        : undefined;
    const notEstablished = [asked?.subject, stopped].flatMap((s) => [...(s?.notEstablished ?? [])]);
    reasons.push({ subject: key, at: "reply", code, notEstablished: [...new Set(notEstablished)] });
  }

  return {
    schema: CORE_PROJECTION_SCHEMA,
    scenario: trace.scenario.id,
    configuration: trace.configuration.id,
    messages,
    actions: others,
    outcomes: subjects.map((s) => ({ subject: s.key, outcome: s.outcome })),
    approvals: subjects.flatMap((s) => s.approvals.map((a) => ({ subject: s.key, ...a }))),
    reasons,
    gaps,
  };
}

interface Delivery {
  readonly subject: Subject;
  readonly event: TraceEvent;
}
const messageIdOf = (event: TraceEvent) => event.packet?.id ?? event.messageId;
/** The digest a decision gives for the message, over all of it. */
const messageDigestOf = (event: TraceEvent) =>
  event.packet?.layers.header.digest ?? event.messageDigest;

/** A request sent without a proof, of a kind its configuration lets travel so (CORE-M-13). */
function isPublicRequest(packet: NonNullable<TraceEvent["packet"]>): boolean {
  const header = packet.layers.header.raw;
  return (
    isObject(header) &&
    !header.proof &&
    !!configurationById(String(header.configuration))?.unsignedRequestKinds.includes(packet.kind)
  );
}

/** The conversation, operation and sender of a message that asks for something. */
function request(event: TraceEvent) {
  const header = event.packet?.layers.header.raw;
  const operation = bodyOf(event)?.operation;
  if (!isObject(header) || !isObject(header.from) || !isObject(operation)) return undefined;
  return {
    conversation: header.conversation,
    operation: operation.id,
    party: header.from.onBehalfOf,
  };
}

function answered(event: TraceEvent): string | undefined {
  const header = event.packet?.layers.header.raw;
  if (isObject(header) && typeof header.inReplyTo === "string") return header.inReplyTo;
  const body = bodyOf(event);
  return typeof body?.ref === "string" ? body.ref : undefined;
}

function bodyOf(event: TraceEvent): JsonObject | undefined {
  const raw = event.packet?.layers.content.raw;
  if (!isObject(raw)) return undefined;
  return isObject(raw.body) ? raw.body : raw;
}

interface PermittedSet {
  /** The outcome the codes explain, or `reply`. */
  readonly at: string;
  readonly permitted: readonly string[];
  /** The facts of the scenario that leave these questions, and no others, open. */
  readonly why: string;
}

/** `conformance/core-permitted-reasons.json`. */
export interface PermittedReasons {
  readonly schema: "agent-core-permitted-reasons/0.2";
  /** The committed recordings, by the scenario and configuration their traces name. */
  readonly recordings: readonly {
    readonly scenario: string;
    readonly configuration: string;
    /** The published scenario the recording shows, or `none`. */
    readonly shows: string;
    /** How its definition differs from the published scenario of the same name. */
    readonly differs: string;
    /** Each subject by its position in the run, and what it is, for the reader. */
    readonly subjects: readonly (PermittedSet & {
      readonly subject: SubjectKey;
      readonly what: string;
    })[];
  }[];
  /** The scenarios a claim to the baseline needs, as the mortgage profile publishes them. None is
   * recorded yet, so a subject is described and has no position. */
  readonly required: readonly {
    readonly scenario: string;
    readonly configuration: string;
    /** The clause or table the sets are derived from. */
    readonly from: string;
    /** What the text leaves open and the sets depend on. */
    readonly open?: string;
    readonly subjects: readonly (PermittedSet & { readonly subject: string })[];
  }[];
}

export type ReasonProblem =
  /** The run gave a code the reviewed set does not allow. */
  | "not-permitted"
  /** The run's own checks do not show the question behind the code as not established. */
  | "not-shown"
  /** The run gives a reason where the reviewed data has no entry. */
  | "not-reviewed"
  /** The run gives no reason where the reviewed data has an entry. */
  | "absent";

export interface ReasonFinding {
  readonly subject: SubjectKey;
  readonly at: string;
  readonly code?: string;
  readonly problem: ReasonProblem;
}

/** Undefined when no reviewed recording has this scenario and configuration. */
export function checkPermittedReasons(
  run: CoreProjection,
  reviewed: PermittedReasons,
): readonly ReasonFinding[] | undefined {
  const entry = reviewed.recordings.find(
    (s) => s.scenario === run.scenario && s.configuration === run.configuration,
  );
  if (!entry) return undefined;
  const findings: ReasonFinding[] = [];
  for (const { subject, at, code, notEstablished } of run.reasons) {
    const allowed = entry.subjects.find((s) => s.subject === subject && s.at === at);
    if (!allowed) findings.push({ subject, at, code, problem: "not-reviewed" });
    else if (!allowed.permitted.includes(code))
      findings.push({ subject, at, code, problem: "not-permitted" });
    if (!notEstablished.includes(code)) findings.push({ subject, at, code, problem: "not-shown" });
  }
  for (const { subject, at } of entry.subjects)
    if (!run.reasons.some((r) => r.subject === subject && r.at === at))
      findings.push({ subject, at, problem: "absent" });
  return findings;
}
