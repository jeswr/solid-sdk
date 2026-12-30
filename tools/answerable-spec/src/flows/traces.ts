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
  readonly check?: string;
  readonly verdict?: string;
  readonly gateRun?: number;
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
  return {
    kind: event.packet.kind,
    id: String(header.id),
    conversation: header.conversation,
    ...(typeof header.inReplyTo === "string" && { inReplyTo: header.inReplyTo }),
    ...(typeof peer === "string" && { peer }),
    // A message with free text is recorded as its body beside that text.
    body: "content" in content ? fields(content.body) : content,
    ...("content" in content && { prose: true }),
    at: String(header.createdAt),
  };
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
}
interface Observed {
  readonly seq: number;
  readonly event: MessageEvent;
}

export function observations(trace: Trace): Observations {
  const events = new Map<string, Observed[]>();
  interface Received {
    readonly message: MessageEvent;
    readonly content: string;
    admitted: boolean;
    /** Another acceptance of the same offer awaited a decision when this one came. */
    waits?: boolean;
  }
  const all: Received[] = [];
  /** The last message received under an identifier, by who received it. */
  const received = new Map<string, Received>();
  const sent = new Set<string>();
  /** Runs of the check conversation that ended because another acceptance waited. */
  const waiting = new Set<string>();
  /** The answers to those. They are provisional and change nothing in the exchange. */
  const provisional = new Set<string>();
  const add = (agent: string, seq: number, event: MessageEvent) => {
    const key = `${agent} ${event.conversation}`;
    events.set(key, [...(events.get(key) ?? []), { seq, event }]);
  };
  for (const event of trace.events) {
    const { agent, seq } = event;
    const recorded = recordedMessage(event);
    const content = sorted(event.packet?.layers);
    if (event.kind === "message-in" && recorded) {
      if (provisional.has(recorded.id)) continue;
      const key = `${agent} ${recorded.id}`;
      const before = received.get(key);
      // An identical repeat is no event. Another message under the same identifier is judged anew.
      if (before?.content === content) continue;
      const entry: Received = {
        message: { ...recorded, direction: "received" },
        content,
        admitted: false,
      };
      received.set(key, entry);
      all.push(entry);
    } else if (event.kind === "message-out" && recorded) {
      if (sent.has(`${agent} ${content}`)) continue;
      sent.add(`${agent} ${content}`);
      const about = received.get(`${agent} ${String(recorded.body.ref)}`);
      const { id, kind, body } = about?.message ?? {};
      if (about?.waits && isWait(recorded.kind, recorded.body.reason)) {
        provisional.add(recorded.id);
        continue;
      }
      add(agent, seq, {
        ...recorded,
        direction: "sent",
        ...(about && !about.admitted && id && kind && body && { unadmitted: { id, kind, body } }),
      });
    } else if (
      event.kind === "check" &&
      event.part === "inbound-gate" &&
      event.check === "conversation" &&
      isWait(event.verdict, event.reason)
    ) {
      waiting.add(`${agent} ${event.gateRun}`);
    } else if (event.kind === "decision" && event.part === "inbound-gate" && event.messageId) {
      const about = received.get(`${agent} ${event.messageId}`);
      if (about)
        about.waits =
          event.outcome === "refuse" &&
          about.message.kind === "accept" &&
          waiting.has(`${agent} ${event.gateRun}`);
      if (!about || about.admitted || event.outcome !== "admit") continue;
      about.admitted = true;
      add(agent, seq, about.message);
    }
  }
  return { events, unadmitted: all.filter(({ admitted }) => !admitted).length };
}

/** What a trace does not record: who owes a delivery under an agreement. */
const ASSUMPTIONS = [undefined, "acceptor", "offeror"] as const;

export const SETTING: Setting = { sameValue: (a, b) => sorted(a) === sorted(b) };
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
  for (const { seq, event } of entries) {
    const result = step(model, memory, event, setting);
    if (!result.ok) {
      const name = `${event.direction} ${event.kind} in ${memory.state}`;
      const what = result.matching.length
        ? `${name} matches ${result.matching.join(" and ")}`
        : `the model has no ${name}: ${result.broken.join(", ") || "no transition starts there"}`;
      return { transitions, memory, misfit: { seq, what } };
    }
    memory = result.memory;
    transitions.push(result.transition);
  }
  return { transitions, memory };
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
