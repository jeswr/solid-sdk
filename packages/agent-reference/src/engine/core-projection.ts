// AUTHORED-BY Claude Opus 5.6
/**
 * Derives the Core projection of one trace (conformance document, section 2.1): what the run
 * showed to other parties, with no check, gate or verdict in it. A trace does not carry
 * everything the projection needs, so `gaps` names each thing that could not be read. A
 * projection with gaps is not evidence for a claim to Answerable Core.
 *
 * These rules link events.
 *
 * 1. An event is first given to the message it can be about, of those that have arrived: the one
 *    whose identifier and digest agree with what the event states, or the one its run of the gate
 *    took in when it states neither. A message shown without its digest takes the first one that an
 *    event about it states.
 * 2. `joins` says whether two events have one subject. No identifier or digest may differ where
 *    both give one, and they share the message, the action's digest, or the message's identifier
 *    and digest together. It links checks, requests to a person and their answers.
 * 3. A question that states nothing, or only a digest the trace has not shown, belongs to the one
 *    hold that waits for a question.
 * 4. A reply belongs to the latest delivery of the message it answers, and through an identical
 *    retry to the delivery that was evaluated.
 * 5. A copy that is evaluated has an outcome of its own. While the first delivery is held, it is
 *    the renewed evaluation of that one, unless its integrity failed or it was refused before
 *    anyone answered. Then the hold stays open.
 *
 * Where that leaves no subject or more than one, the event is linked to nothing, so a reason it
 * might have explained is `not-shown`.
 */

import { digestOf } from "../core/canonical.js";
import { closesHold } from "../gates/ruled-out.js";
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
  /** For an identical copy that was not evaluated again: the delivery whose answer stands
   * (CORE-IN-2a). It has no outcome of its own. */
  readonly repeats?: SubjectKey;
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
  /** A message was sent, received or decided on and the trace gives nothing of it. */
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
  /** A decision names no message or action, or one that could be either of two. */
  "unplaced-decision",
  /** A question to a person, or the answer, names no one thing that waits for a person. */
  "unplaced-approval",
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

/** What an event is about, as far as the trace says. */
interface About {
  /** The message that arrived. */
  readonly message?: Subject;
  readonly id?: string;
  readonly digest?: string;
  readonly action?: string;
}
/** Whether two events have one subject: rule 2 above. */
function joins(a: About, b: About): boolean {
  const members = ["message", "id", "digest", "action"] as const;
  const shared = (member: (typeof members)[number]) =>
    a[member] !== undefined && a[member] === b[member];
  const differs = members.some(
    (member) => a[member] !== undefined && b[member] !== undefined && a[member] !== b[member],
  );
  return !differs && (shared("message") || shared("action") || (shared("id") && shared("digest")));
}

/** A check, linked when it was made. */
interface Checked {
  /** The code of a question left open, or nothing where the check passed. */
  readonly open?: string;
  readonly about: About;
}

interface Approval {
  about: About;
  rule?: string;
  reply?: "approve" | "deny";
  asked: boolean;
  /** What waits for the answer is the message or action itself, not a statement in it. */
  readonly hold: boolean;
  /** The hold has ended, so an answer comes too late for it. */
  over?: boolean;
}

interface Subject {
  readonly agent: string;
  readonly first: number;
  /** For a message that arrived, with its identifier and digest. For an action, as decided. */
  about: About;
  key: SubjectKey;
  readonly outcome: string[];
  scope?: TraceEvent["actionScope"];
  /** A held subject waits for its second outcome. */
  open: boolean;
  /** The event of its latest decision. */
  decided?: number;
  readonly approvals: Approval[];
  readonly reasons: Omit<ProjectedReason, "subject">[];
  notEstablished: readonly string[];
}

/** One arrival of a message. */
interface Delivery {
  readonly subject: Subject;
  readonly event: TraceEvent;
  readonly id?: string;
  digest?: string;
  readonly sender?: string;
  /** Its integrity was not established. So a copy of it is not a retry, and is evaluated too. */
  unsound?: boolean;
  /** The first arrival of the same content from the same sender under the same identifier. */
  readonly repeats?: Delivery;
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

  const sent: { key: SubjectKey; event: TraceEvent; notEstablished: readonly string[] }[] = [];
  const received: Delivery[] = [];
  const actions = new Map<string, Subject[]>();
  /** The checks no decision has used, per agent, gate and run of the gate. */
  const checks = new Map<string, Checked[]>();
  const newSubject = (event: TraceEvent, key: SubjectKey): Subject => ({
    agent: event.agent,
    first: event.seq,
    about: {},
    key,
    outcome: [],
    open: false,
    approvals: [],
    reasons: [],
    notEstablished: [],
  });
  const receive = (event: TraceEvent) => {
    const id = messageIdOf(event);
    const digest = messageDigestOf(event);
    const sender = senderOf(event);
    const repeats = received.find(
      (r) =>
        id !== undefined &&
        digest !== undefined &&
        sender !== undefined &&
        !r.repeats &&
        !r.unsound &&
        r.sender === sender &&
        r.event.agent === event.agent &&
        r.id === id &&
        r.digest === digest,
    );
    const subject = newSubject(event, position(event.agent, "received"));
    subject.about = { message: subject, ...defined({ id, digest }) };
    const delivery: Delivery = {
      subject,
      event,
      ...defined({ id, digest, sender }),
      ...(repeats ? { repeats } : {}),
    };
    received.push(delivery);
    if (!event.packet) gaps.push({ gap: "no-packet", subject: subject.key });
    return delivery;
  };

  /** The message an event is about, of those that have arrived. An identical copy is not evaluated
   * again (CORE-IN-2a), so beside another message it is not the one meant. */
  const messageOf = (event: TraceEvent): Delivery | "none" | "unclear" => {
    const { agent, messageId, messageDigest, gateRun } = event;
    const inRun = received.filter(
      (r) => r.event.agent === agent && gateRun !== undefined && r.event.gateRun === gateRun,
    );
    const matching = received.filter(
      (r) =>
        r.event.agent === agent &&
        (messageId === undefined || r.id === messageId) &&
        (messageDigest === undefined ||
          r.digest === messageDigest ||
          (r.digest === undefined && (messageId !== undefined || only(inRun) === r))),
    );
    const now = matching.filter((r) => inRun.includes(r));
    const named = messageId !== undefined || messageDigest !== undefined;
    const meant =
      now.length === 1 ? now : (now.length || !named ? now : matching).filter((r) => !r.repeats);
    // A run that took no message in is the renewed evaluation of one that is held.
    const one = only(meant) ?? (now.length ? undefined : only(meant.filter((r) => r.subject.open)));
    if (!one) return meant.length ? "unclear" : "none";
    if (one.digest === undefined && messageDigest !== undefined) {
      one.digest = messageDigest;
      one.subject.about = { ...one.subject.about, digest: messageDigest };
    }
    return one;
  };
  /** The message a decision at the inbound gate ends or holds: rule 5 above. */
  const decidedOn = (one: Delivery, event: TraceEvent): Subject => {
    const first = one.repeats?.subject;
    if (!first?.open || one.unsound) return one.subject;
    const closed =
      closesHold(event.reason) &&
      !checks.get(`${event.agent} ${event.part} ${event.gateRun}`)?.length;
    return event.outcome !== "refuse" || holdOf(first)?.reply || closed ? first : one.subject;
  };

  /** The delivery that carried a statement a question names. */
  const carrierOf = ({ agent, messageId, messageDigest }: TraceEvent): Delivery | undefined => {
    const carriers = received.filter(
      (r) =>
        r.event.agent === agent &&
        !r.repeats &&
        messageId !== undefined &&
        PACKET_LAYERS.some((layer) =>
          carries(r.event.packet?.layers[layer].raw, messageId, messageDigest),
        ),
    );
    return carriers.length === 1 ? carriers[0] : undefined;
  };
  /** What an event is about: what it states, and the message it was given to. */
  const aboutOf = (event: TraceEvent, message?: Subject): About => ({
    ...defined({ id: event.messageId, digest: event.messageDigest, action: event.actionDigest }),
    ...(message
      ? { message, ...defined({ id: message.about.id, digest: message.about.digest }) }
      : {}),
  });
  const statesMessage = ({ messageId, messageDigest }: TraceEvent) =>
    messageId !== undefined || messageDigest !== undefined;
  const subjectsOf = (agent: string) =>
    [...received.map((r) => r.subject), ...[...actions.values()].flat()].filter(
      (s) => s.agent === agent,
    );
  const only = <T>(list: readonly T[]): T | undefined => (list.length === 1 ? list[0] : undefined);
  const holdOf = (subject: Subject) => subject.approvals.findLast((a) => a.hold && !a.over);

  /** The message a question or an answer states. Beside a held one, a copy is not the one meant. */
  const askedOf = (event: TraceEvent): Delivery | "none" | "unclear" => {
    const found = statesMessage(event) ? messageOf(event) : "none";
    return typeof found === "object" && found.repeats?.subject.open ? found.repeats : found;
  };

  /** Records a question to a person on what it is about. */
  const ask = (event: TraceEvent) => {
    const { agent, actionDigest } = event;
    const found = askedOf(event);
    const about = aboutOf(event, typeof found === "object" ? found.subject : undefined);
    const waiting = subjectsOf(agent).filter((s) => s.open);
    const held = waiting.filter((s) => joins(holdOf(s)?.about ?? {}, about));
    let hold = only(held);
    let other: Subject | undefined;
    if (!held.length && statesMessage(event)) {
      // It asks about something in a message, or about a message that is not held.
      const message = found === "none" ? carrierOf(event) : found;
      if (typeof message === "object" && !(message === found && message.subject.open))
        other = message.subject;
    } else if (!held.length && !actions.has(`${agent} ${actionDigest}`)) {
      // The digest in a question about a held message is not of the message.
      hold = only(
        waiting.filter((s) => {
          const last = holdOf(s);
          return !last?.asked && (!actionDigest || (s.about.message && !last?.about.action));
        }),
      );
    }
    const subject = hold ?? other;
    if (!subject) {
      gaps.push({ gap: "unplaced-approval", subject: `${agent}@${event.seq}` });
      return;
    }
    const last = hold && holdOf(hold);
    const approval =
      last && !last.asked ? last : { about: last?.about ?? {}, asked: true, hold: !!hold };
    if (approval !== last) subject.approvals.push(approval);
    approval.asked = true;
    approval.about = { ...approval.about, ...about };
    if (event.rule) approval.rule = event.rule.id;
  };
  /** Records an answer on the question about the same thing. */
  const answer = (event: TraceEvent) => {
    const found = askedOf(event);
    const about = aboutOf(event, typeof found === "object" ? found.subject : undefined);
    const waits = (a: Approval) => !a.reply && !a.over && joins(a.about, about);
    const subject = only(subjectsOf(event.agent).filter((s) => s.approvals.some(waits)));
    const approval = subject?.approvals.find(waits);
    if (approval) approval.reply = event.approvalDecision;
    else gaps.push({ gap: "unplaced-approval", subject: `${event.agent}@${event.seq}` });
  };

  /** @param seen What the checks of this run are linked to, where that is another delivery. */
  const decide = (subject: Subject, event: TraceEvent, seen = subject) => {
    const run = `${event.agent} ${event.part} ${event.gateRun}`;
    // A message keeps its own identifier and digest. An action keeps what its decisions state.
    const about = subject.about.message
      ? aboutOf(event, subject)
      : { ...subject.about, ...aboutOf(event) };
    const all = checks.get(run) ?? [];
    const checked = seen === subject ? about : aboutOf(event, seen);
    const made = all.filter((check) => joins(check.about, checked));
    checks.set(
      run,
      all.filter((check) => !made.includes(check)),
    );
    // A renewed evaluation establishes everything again, so only its own checks explain it. After a
    // no there are none, and the answer is what the decision rests on (CORE-C-7).
    const waited = subject.approvals.filter((a) => a.hold && !a.over);
    const denied = !made.length && waited.some((a) => a.reply === "deny" && joins(a.about, about));
    const closed =
      !made.length &&
      closesHold(event.reason) &&
      event.outcome === (event.part === "inbound-gate" ? "refuse" : "stop") &&
      waited.some((a) => !a.reply && joins(a.about, about));
    subject.notEstablished =
      closed && event.reason
        ? [event.reason]
        : denied
          ? ["approval-denied"]
          : [...new Set(made.flatMap(({ open }) => open ?? []))];
    for (const approval of waited) approval.over = true;
    if (!subject.about.message) subject.about = about;
    subject.decided = event.seq;
    if (event.outcome === "ask-principal") {
      subject.approvals.push({
        about,
        asked: false,
        hold: true,
        ...(event.rule ? { rule: event.rule.id } : {}),
      });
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
      subject.reasons.push({ at, code: event.reason, notEstablished: subject.notEstablished });
  };

  for (const event of trace.events) {
    if (event.kind === "check") {
      const run = `${event.agent} ${event.part} ${event.gateRun}`;
      const open = event.verdict !== "pass" && event.verdict !== "not-applicable";
      // A check at the inbound gate that states only an action is about the action.
      const found =
        event.part === "inbound-gate" && (statesMessage(event) || !event.actionDigest)
          ? messageOf(event)
          : "none";
      if (open && event.check === "integrity" && typeof found === "object") found.unsound = true;
      checks.set(run, [
        ...(checks.get(run) ?? []),
        {
          ...(open && event.reason ? { open: event.reason } : {}),
          about: aboutOf(event, typeof found === "object" ? found.subject : undefined),
        },
      ]);
    } else if (event.kind === "message-out") {
      const key = position(event.agent, "sent");
      if (!event.packet) {
        gaps.push({ gap: "no-packet", subject: key });
        continue;
      }
      // A reply is explained by what the agent had not established for the message it answers: rule
      // 4 above.
      const id = answered(event);
      const [latest] = received
        .filter(
          (r) =>
            id !== undefined &&
            r.event.agent === event.agent &&
            r.id === id &&
            isTo(event, r.event),
        )
        .flatMap(({ subject, repeats, event: { seq } }) => {
          if (subject.decided !== undefined) return [{ subject, seq: subject.decided }];
          return repeats?.subject.decided === undefined ? [] : [{ subject: repeats.subject, seq }];
        })
        .sort((a, b) => b.seq - a.seq);
      sent.push({ key, event, notEstablished: latest?.subject.notEstablished ?? [] });
      standsFor(event.packet.id, key);
      standsFor(event.packet.layers.header.digest, { digestOf: key });
      for (const layer of ["content", "terms"] as const) {
        const { raw } = event.packet.layers[layer];
        if (isObject(raw)) standsFor(digestOf(raw as never), { digestOf: `${key}/${layer}` });
      }
      const subject = actions
        .get(`${event.agent} ${event.actionDigest}`)
        ?.findLast(
          (s) => s.outcome.at(-1) === "go" && s.key === "" && joins(s.about, aboutOf(event)),
        );
      if (subject) subject.key = key;
    } else if (event.kind === "message-in") {
      const { key } = receive(event).subject;
      // A check made earlier in this run was not about a message that had yet to arrive.
      const run = `${event.agent} inbound-gate ${event.gateRun}`;
      checks.set(
        run,
        (checks.get(run) ?? []).filter((check) => check.about.message),
      );
      for (const layer of PACKET_LAYERS)
        if (event.packet?.layers[layer].present && event.packet.layers[layer].raw === undefined)
          gaps.push({ gap: "part-content", subject: `${key}/${layer}` });
    } else if (event.kind === "decision" && event.part === "inbound-gate") {
      const found = messageOf(event);
      if (typeof found === "object") decide(decidedOn(found, event), event, found.subject);
      else if (found === "unclear")
        gaps.push({ gap: "unplaced-decision", subject: `${event.agent}@${event.seq}` });
      // A message that could not be read has a decision and no `message-in`. A decision that names
      // none, in a run that took none in, is about one statement and is not an outcome here.
      else if (statesMessage(event)) decide(receive(event).subject, event);
    } else if (event.kind === "decision" && event.actionDigest) {
      const id = `${event.agent} ${event.actionDigest}`;
      const list = actions.get(id) ?? [];
      actions.set(id, list);
      let subject = list.findLast((s) => s.open && joins(s.about, aboutOf(event)));
      if (!subject) {
        subject = newSubject(event, "");
        list.push(subject);
      }
      subject.scope = event.actionScope ?? subject.scope;
      decide(subject, event);
    } else if (event.kind === "decision") {
      gaps.push({ gap: "unplaced-decision", subject: `${event.agent}@${event.seq}` });
    } else if (event.kind === "ask-principal") ask(event);
    else if (event.kind === "principal-reply" && event.approvalDecision) answer(event);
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

  const subjects = [...received.map((r) => r.subject), ...acted].sort((a, b) => a.first - b.first);
  const repeated = new Map(
    received.flatMap(({ subject, repeats }) =>
      repeats && !subject.outcome.length ? [[subject, repeats.subject.key]] : [],
    ),
  );
  const reasons: ProjectedReason[] = [];
  for (const subject of subjects) {
    if (subject.open) gaps.push({ gap: "hold-open", subject: subject.key });
    else if (subject.outcome.length === 0 && !repeated.has(subject))
      gaps.push({ gap: "no-outcome", subject: subject.key });
    for (const _ of subject.approvals) gaps.push({ gap: "approval-content", subject: subject.key });
    const explained = subject.outcome.filter((at) => at !== "admit" && at !== "go").length;
    if (subject.reasons.length < explained) gaps.push({ gap: "no-reason", subject: subject.key });
    for (const reason of subject.reasons) reasons.push({ subject: subject.key, ...reason });
  }
  for (const { key, event, notEstablished } of sent) {
    if (!REASONED_REPLIES.has(event.packet?.kind ?? "")) continue;
    const code = bodyOf(event)?.reason;
    if (typeof code !== "string") {
      gaps.push({ gap: "no-reason", subject: key });
      continue;
    }
    reasons.push({ subject: key, at: "reply", code, notEstablished });
  }

  return {
    schema: CORE_PROJECTION_SCHEMA,
    scenario: trace.scenario.id,
    configuration: trace.configuration.id,
    messages,
    actions: others,
    outcomes: subjects.map((s) => {
      const repeats = repeated.get(s);
      return { subject: s.key, outcome: s.outcome, ...(repeats ? { repeats } : {}) };
    }),
    approvals: subjects.flatMap((s) =>
      s.approvals.map(({ rule, reply }) => ({
        subject: s.key,
        ...(rule ? { rule } : {}),
        ...(reply ? { reply } : {}),
      })),
    ),
    reasons,
    gaps,
  };
}

/** Whether a part carries this statement: the identifier and, where one is given, the digest. */
function carries(value: unknown, id: string, digest?: string): boolean {
  if (Array.isArray(value)) return value.some((item) => carries(item, id, digest));
  if (!isObject(value)) return false;
  if (value.id === id && (digest === undefined || digestOf(value as never) === digest)) return true;
  return Object.values(value).some((item) => carries(item, id, digest));
}
const messageIdOf = (event: TraceEvent) => event.packet?.id ?? event.messageId;
/** The digest a decision gives for the message, over all of it. */
const messageDigestOf = (event: TraceEvent) =>
  event.packet?.layers.header.digest ?? event.messageDigest;

/** The members of an object that are given. */
const defined = <T extends object>(value: T) =>
  Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as {
    [K in keyof T]?: Exclude<T[K], undefined>;
  };
/** The agent a party in a header is. */
const actorOf = (event: TraceEvent, member: "from" | "to") => {
  const header = event.packet?.layers.header.raw;
  const party = isObject(header) ? header[member] : undefined;
  return isObject(party) && typeof party.actor === "string" ? party.actor : undefined;
};
/** The sender half of the replay key (CORE-IN-2a): who the proof establishes, or the one space that
 * all public requests share. Nothing where the trace shows neither. */
function senderOf(event: TraceEvent): string | undefined {
  const header = event.packet?.layers.header.raw;
  if (!event.packet || !isObject(header)) return undefined;
  if (isPublicRequest(event.packet)) return "public";
  return header.proof
    ? JSON.stringify([actorOf(event, "from") ?? null, event.packet.from])
    : undefined;
}
/** Whether a reply can be to the sender of this delivery, as far as both name one. */
function isTo(reply: TraceEvent, delivery: TraceEvent): boolean {
  const [to, from] = [actorOf(reply, "to"), actorOf(delivery, "from")];
  return (
    (!to || !from || to === from) && (!delivery.packet || reply.packet?.to === delivery.packet.from)
  );
}

/** A request sent without a proof, of a kind its configuration lets travel so (CORE-M-13). */
function isPublicRequest(packet: NonNullable<TraceEvent["packet"]>): boolean {
  const header = packet.layers.header.raw;
  return (
    isObject(header) &&
    !header.proof &&
    !!configurationById(String(header.configuration))?.unsignedRequestKinds.includes(packet.kind)
  );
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
      /** For a code the recording gives, why the trace cannot show the question behind it. The
       * recording still fails. */
      readonly notShown?: Readonly<Record<string, string>>;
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
  /** The reason the reviewed data gives for a code that is `not-shown`. */
  readonly because?: string;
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
    if (!notEstablished.includes(code)) {
      const because = allowed?.notShown?.[code];
      findings.push({ subject, at, code, problem: "not-shown", ...(because ? { because } : {}) });
    }
  }
  for (const { subject, at } of entry.subjects)
    if (!run.reasons.some((r) => r.subject === subject && r.at === at))
      findings.push({ subject, at, problem: "absent" });
  return findings;
}
