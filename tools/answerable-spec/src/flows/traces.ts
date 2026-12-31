// AUTHORED-BY Claude Opus 5.6
/**
 * Follows the recorded traces of the reference engine through the conversation in RDF. Every
 * message that an agent released or admitted has to match one transition. What a gate decided
 * before, and the deadline of an offer, are not in the conversation and are not judged here.
 */
import type { Context } from "../model.ts";
import {
  type Conversation,
  type Fields,
  knowsSubject,
  type Memory,
  type MessageEvent,
  openConversation,
  type Setting,
  step,
} from "./conversation.ts";

export const TRACES = "packages/agent-reference/traces";

export interface PacketLayer {
  readonly present: boolean;
  readonly raw?: unknown;
  readonly digest?: string;
}
/** The fields of a trace event that this area reads. */
export interface TraceEvent {
  readonly seq: number;
  readonly agent: string;
  readonly part: string;
  readonly kind: string;
  /** The run of a gate that this event belongs to. Each agent counts its own runs. */
  readonly gateRun?: number;
  readonly check?: string;
  readonly verdict?: string;
  readonly outcome?: string;
  readonly reason?: string;
  readonly rule?: { readonly id?: string };
  readonly messageId?: string;
  readonly messageDigest?: string;
  readonly actionDigest?: string;
  readonly approvalDecision?: string;
  readonly actionScope?: { readonly conversation?: string };
  readonly packet?: {
    readonly id: string;
    readonly kind: string;
    readonly layers: Readonly<Record<string, PacketLayer>>;
  };
}
export interface Trace {
  readonly name: string;
  readonly events: readonly TraceEvent[];
}

export function readTraces(context: Context): Trace[] {
  return context
    .list(`${TRACES}/*.json`)
    .filter((path) => !path.endsWith("/index.json"))
    .map((path) => ({
      name: path.slice(TRACES.length + 1, -".json".length),
      events: (JSON.parse(context.read(path)) as { events: TraceEvent[] }).events,
    }));
}

const fields = (value: unknown): Fields =>
  typeof value === "object" && value !== null ? (value as Fields) : {};

/**
 * The header and body of a recorded message. The objects of a payment scheme are recorded as
 * packets too. They travel outside a conversation, so there is nothing to give for them.
 */
export function recordedMessage(event: TraceEvent): Omit<MessageEvent, "direction"> | undefined {
  const header = fields(event.packet?.layers.header?.raw);
  if (typeof header.conversation !== "string" || !event.packet) return undefined;
  if (event.packet.id.startsWith("urn:settlement:")) return undefined;
  const content = fields(event.packet.layers.content?.raw);
  const peer = fields(event.kind === "message-in" ? header.from : header.to).actor;
  // A message with free text is recorded as its body beside that text.
  const body = "content" in content ? fields(content.body) : content;
  const { kind } = event.packet;
  const inReplyTo = typeof header.inReplyTo === "string" ? header.inReplyTo : undefined;
  const acknowledges = kind === "receipt" ? acknowledgement(body, inReplyTo) : undefined;
  return {
    kind,
    id: String(header.id),
    conversation: header.conversation,
    ...(inReplyTo && { inReplyTo }),
    ...(typeof peer === "string" && { peer }),
    body,
    ...("content" in content && { prose: true }),
    ...(kind === "propose" && {
      proposes: typeof body.termsDigest === "string" ? "terms" : "configuration",
    }),
    ...(acknowledges && { acknowledges }),
  };
}

/**
 * The acceptance that a recorded receipt acknowledges. It names the acceptance, reports on the
 * agreement and says that this was completed. Anything else is a report and no acknowledgement:
 * one that names the agreement, one about a delivery, and one with another outcome, also when its
 * header points back to the acceptance.
 */
export function acknowledgement(
  { ref, activity, outcome }: Fields,
  inReplyTo: string | undefined,
): MessageEvent["acknowledges"] {
  if (typeof ref !== "string" || typeof activity !== "string" || ref === activity) return undefined;
  if (outcome !== "completed" || (inReplyTo !== undefined && inReplyTo !== ref)) return undefined;
  return { agreement: activity, acceptance: ref };
}

/**
 * What a sent challenge asks for: the inbound run of its sender that judged the message says so.
 * The check of the authority asks for more when the approval of the mandate is too weak. Where
 * that run can't be found, or more than one check asked for more, nothing is known.
 */
export function challengePurpose(
  trace: Trace,
  challenge: TraceEvent,
): MessageEvent["challengeFor"] {
  const sent = recordedMessage(challenge);
  const { agent } = challenge;
  const arrivals = trace.events.filter((event) => {
    if (event.kind !== "message-in" || event.agent !== agent || event.seq >= challenge.seq)
      return false;
    const message = recordedMessage(event);
    return (
      message !== undefined &&
      message.id === sent?.body.ref &&
      message.conversation === sent.conversation &&
      message.peer === sent.peer
    );
  });
  const asks = trace.events.filter(
    (event) =>
      event.kind === "check" &&
      event.part === "inbound-gate" &&
      event.agent === agent &&
      event.seq < challenge.seq &&
      event.gateRun !== undefined &&
      arrivals.some(({ gateRun }) => gateRun === event.gateRun) &&
      event.verdict === "ask-more",
  );
  const [ask, ...others] = asks;
  if (!ask || others.length > 0) return undefined;
  return ask.check === "authority" && ask.reason === "assurance-insufficient"
    ? "mandate-approval"
    : "claim";
}

/** The verdict of the check conversation, and the reply, while another acceptance waits. */
const isWait = (kind: unknown, reason: unknown) =>
  kind === "indeterminate" && reason === "missing-context";

/** What one agent saw of its conversations. */
export interface Observations {
  /** The messages that it released or admitted, by agent and conversation, in order. */
  readonly events: ReadonlyMap<string, readonly Observed[]>;
  /** How many received messages a gate refused, held or never decided. They are no events. */
  readonly unadmitted: number;
  /** Admissions that belong to no arrival, or to more than one. */
  readonly unjoined: readonly { readonly seq: number; readonly agent: string }[];
}
interface Observed {
  readonly seq: number;
  readonly event: MessageEvent;
}
interface Arrival {
  readonly agent: string;
  readonly message: MessageEvent;
  readonly content: string;
  /** The recorded digest of the message. An admission with another one is about other bytes. */
  readonly digest?: string | undefined;
  /** The gate runs that judged it. An identical repeat has a run of its own. */
  readonly runs: (number | undefined)[];
  decided: boolean;
  admitted: boolean;
  /** An acceptance that was refused because another one of the same offer awaited a decision. */
  waits?: boolean;
  /** The answer to such an acceptance. It changes nothing in the exchange. */
  readonly provisional?: boolean;
}

/** One sender never gives two messages of a conversation one identifier. */
const identity = (event: TraceEvent, { conversation, id }: { conversation: string; id: string }) =>
  [fields(fields(event.packet?.layers.header?.raw).from).actor, conversation, id].join(" ");

export function observations(trace: Trace): Observations {
  const events = new Map<string, Observed[]>();
  const arrivals: Arrival[] = [];
  const unjoined: { seq: number; agent: string }[] = [];
  const sent = new Set<string>();
  /** Gate runs, by agent, in which the check conversation found a waiting acceptance. */
  const waiting = new Set<string>();
  const provisional = new Set<string>();
  const purposes = new Map<string, MessageEvent["challengeFor"]>();
  const add = (agent: string, seq: number, event: MessageEvent) => {
    const key = `${agent} ${event.conversation}`;
    events.set(key, [...(events.get(key) ?? []), { seq, event }]);
  };
  for (const event of trace.events) {
    const { agent, seq } = event;
    const recorded = recordedMessage(event);
    const content = sorted(event.packet?.layers);
    if (event.kind === "message-in" && recorded) {
      const before = arrivals.find(
        (one) => one.agent === agent && one.message.id === recorded.id && one.content === content,
      );
      if (before) {
        before.runs.push(event.gateRun);
        continue;
      }
      const challengeFor = purposes.get(identity(event, recorded));
      const message = {
        ...recorded,
        direction: "received" as const,
        ...(challengeFor && { challengeFor }),
      };
      arrivals.push({
        agent,
        message,
        content,
        digest: event.messageDigest,
        runs: [event.gateRun],
        decided: false,
        admitted: false,
        provisional: provisional.has(identity(event, recorded)),
      });
    } else if (event.kind === "message-out" && recorded) {
      if (sent.has(`${agent} ${content}`)) continue;
      sent.add(`${agent} ${content}`);
      const about = arrivals.filter(
        ({ message, ...one }) =>
          one.agent === agent &&
          one.decided &&
          message.id === recorded.body.ref &&
          message.conversation === recorded.conversation &&
          message.peer === recorded.peer,
      );
      const [only] = about;
      const { id, kind, body } = only?.message ?? {};
      if (
        about.length === 1 &&
        only?.waits &&
        (recorded.inReplyTo ?? recorded.body.ref) === recorded.body.ref &&
        isWait(recorded.kind, recorded.body.reason)
      ) {
        provisional.add(identity(event, recorded));
        continue;
      }
      const challengeFor =
        recorded.kind === "challenge" ? challengePurpose(trace, event) : undefined;
      if (challengeFor) purposes.set(identity(event, recorded), challengeFor);
      add(agent, seq, {
        ...recorded,
        direction: "sent",
        ...(challengeFor && { challengeFor }),
        ...(about.length === 1 &&
          !only?.admitted &&
          id &&
          kind &&
          body && { unadmitted: { id, kind, body } }),
      });
    } else if (
      event.kind === "check" &&
      event.part === "inbound-gate" &&
      event.check === "conversation" &&
      isWait(event.verdict, event.reason)
    ) {
      waiting.add(`${agent} ${event.gateRun}`);
    } else if (event.kind === "decision" && event.part === "inbound-gate") {
      const own = arrivals.filter(
        (one) =>
          one.agent === agent &&
          (event.messageId === undefined || one.message.id === event.messageId) &&
          (!event.messageDigest || !one.digest || one.digest === event.messageDigest),
      );
      const inRun = own.filter(
        ({ runs }) => event.gateRun !== undefined && runs.includes(event.gateRun),
      );
      // A known run decides alone. Without one, only a single arrival is clear enough.
      const [about, ...others] = event.gateRun !== undefined || !event.messageId ? inRun : own;
      if (about && others.length === 0) {
        about.decided = true;
        about.waits =
          event.outcome === "refuse" &&
          about.message.kind === "accept" &&
          waiting.has(`${agent} ${event.gateRun}`);
      }
      // A document that no message brought is admitted without a message identifier.
      if (event.outcome !== "admit" || !event.messageId) continue;
      if (!about || others.length > 0) {
        if (!event.messageId.startsWith("urn:settlement:")) unjoined.push({ seq, agent });
        continue;
      }
      if (about.admitted) continue;
      about.admitted = true;
      if (about.provisional) continue;
      add(agent, seq, about.message);
    }
  }
  return { events, unjoined, unadmitted: arrivals.filter(({ admitted }) => !admitted).length };
}

/** What a trace does not record: who owes a delivery under an agreement. */
const ASSUMPTIONS = [undefined, "acceptor", "offeror"] as const;

/** The conventions of the recordings, beside what the text and the published shapes say. */
export const SETTING: Setting = {
  sameValue: (a, b) => sorted(a) === sorted(b),
  agreementById: true,
  requireNeedsId: true,
};
/** One text for one JSON value, whatever the order of its keys. */
function sorted(value: unknown): string {
  return JSON.stringify(value, (_key, inner: unknown) =>
    typeof inner === "object" && inner !== null && !Array.isArray(inner)
      ? Object.fromEntries(Object.entries(inner).sort(([a], [b]) => (a < b ? -1 : 1)))
      : inner,
  );
}

export interface Misfit {
  readonly seq: number;
  readonly what: string;
}
export interface Replay {
  readonly transitions: readonly string[];
  readonly misfit?: Misfit;
  /** How many receipts name something that this side does not know. They are not judged. */
  readonly unchecked: number;
  readonly memory: Memory;
}

function replay(
  model: Conversation,
  conversation: string,
  entries: readonly Observed[],
  deliveryBy: (typeof ASSUMPTIONS)[number],
): Replay {
  const setting = { ...SETTING, ...(deliveryBy && { deliveryBy }) };
  let memory = openConversation(conversation);
  const transitions: string[] = [];
  let unchecked = 0;
  for (const { seq, event } of entries) {
    if (event.kind === "receipt" && !knowsSubject(memory, event)) {
      unchecked++;
      continue;
    }
    const result = step(model, memory, event, setting);
    if (!result.ok) {
      const name = `${event.direction} ${event.kind} in ${memory.state}`;
      const what = result.matching.length
        ? `${name} matches ${result.matching.join(" and ")}`
        : `the model has no ${name}: ${result.broken.join(", ") || "no transition starts there"}`;
      return { transitions, unchecked, memory, misfit: { seq, what } };
    }
    memory = result.memory;
    transitions.push(result.transition);
  }
  return { transitions, unchecked, memory };
}

/** The replay that gets furthest, over everything that the trace leaves out. */
export function replayTrace(model: Conversation, trace: Trace) {
  return [...observations(trace).events].map(([key, entries]) => {
    const [agent = "", conversation = ""] = key.split(" ");
    const attempts = ASSUMPTIONS.map((deliveryBy) =>
      replay(model, conversation, entries, deliveryBy),
    );
    const best = attempts.reduce((a, b) =>
      (b.misfit?.seq ?? Number.POSITIVE_INFINITY) > (a.misfit?.seq ?? Number.POSITIVE_INFINITY)
        ? b
        : a,
    );
    return { agent, conversation, messages: entries.length, ...best };
  });
}
