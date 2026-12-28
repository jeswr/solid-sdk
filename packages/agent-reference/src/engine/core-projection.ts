// AUTHORED-BY Claude Opus 5.6
/**
 * Derives the Core projection of one trace (conformance document, section 2.1): what the run
 * showed to other parties, with no check, gate or verdict in it. A trace does not carry
 * everything the projection needs, so `gaps` names each thing that could not be read. A
 * projection with gaps is not evidence for a claim to Answerable Core.
 */
import { digestOf } from "../core/canonical.js";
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
  readonly parts: readonly PacketLayer[];
  /** The comparable content of each part the trace gives in full. */
  readonly content: Partial<Record<PacketLayer, unknown>>;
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
  /** The rule the held decision named, where the trace gives one. */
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
  /** A signed part is present and its content is not in the trace. */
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

interface Subject {
  readonly agent: string;
  readonly first: number;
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
  const received: { subject: Subject; event: TraceEvent }[] = [];
  const actions = new Map<string, Subject[]>();
  /** Codes not established since the last decision, per agent, gate and run of the gate. A run
   * whose checks all passed has an empty list. */
  const checks = new Map<string, string[]>();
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
  const decide = (subject: Subject, event: TraceEvent) => {
    const run = `${event.agent} ${event.part} ${event.gateRun}`;
    // A renewed evaluation establishes everything again, so its checks replace earlier ones.
    const latest = checks.get(run);
    if (latest) subject.notEstablished = new Set(latest);
    checks.delete(run);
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

  for (const event of trace.events) {
    if (event.kind === "check") {
      const run = `${event.agent} ${event.part} ${event.gateRun}`;
      const open = event.verdict !== "pass" && event.verdict !== "not-applicable";
      const codes = checks.get(run) ?? [];
      checks.set(run, event.reason && open ? [...codes, event.reason] : codes);
    } else if (event.kind === "message-out" && event.packet) {
      const key = position(event.agent, "sent");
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
    } else if (event.kind === "message-in" && event.packet) {
      receive(event);
    } else if (event.kind === "decision" && event.part === "inbound-gate") {
      const match = received.findLast(
        ({ event: r, subject }) =>
          r.agent === event.agent &&
          (event.messageId === undefined
            ? r.gateRun === event.gateRun &&
              event.outcome !== "admit" &&
              subject.outcome.length === 0 &&
              !named.has(`${r.agent} ${r.packet?.id}`)
            : r.packet?.id === event.messageId),
      );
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
    } else if (event.kind === "principal-reply" && event.approvalDecision) {
      const subject =
        actions.get(`${event.agent} ${event.actionDigest}`)?.findLast((s) => s.open) ??
        held.get(event.agent);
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
    const parts = PACKET_LAYERS.filter((layer) => packet.layers[layer].present);
    for (const layer of parts) {
      let raw = packet.layers[layer].raw;
      if (raw === undefined) {
        gaps.push({ gap: "part-content", subject: `${key}/${layer}` });
        continue;
      }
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
      parts,
      content,
    };
  });
  for (const key of unnamed) gaps.push({ gap: "unnamed-key", subject: key });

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
    // What the agent had not established for the message it answers, and for any action it then
    // tried before it replied. A reply that answers no message it received has neither.
    const about = received.findLast(
      (r) => r.event.packet?.id === answered(event) && r.event.agent === event.agent,
    )?.subject;
    const tried = about
      ? acted.filter((s) => s.agent === event.agent && s.first > about.first && s.first < event.seq)
      : [];
    const notEstablished = [about, ...tried].flatMap((s) => [...(s?.notEstablished ?? [])]);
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

/** `conformance/core-permitted-reasons.json`. */
export interface PermittedReasons {
  readonly schema: "agent-core-permitted-reasons/0.1";
  readonly scenarios: readonly {
    readonly scenario: string;
    readonly configuration: string;
    readonly subjects: readonly {
      readonly subject: SubjectKey;
      /** As in {@link ProjectedReason}. */
      readonly at: string;
      /** What the subject is, for the reader. */
      readonly what: string;
      readonly permitted: readonly string[];
      /** The facts of the scenario that leave these questions, and no others, open. */
      readonly why: string;
    }[];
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

/** Undefined when the reviewed data does not cover the scenario under this configuration. */
export function checkPermittedReasons(
  run: CoreProjection,
  reviewed: PermittedReasons,
): readonly ReasonFinding[] | undefined {
  const entry = reviewed.scenarios.find(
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
