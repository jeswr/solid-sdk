// AUTHORED-BY Claude Opus 5.6
/**
 * Replays the recorded traces of the reference engine through the conversation in RDF. Every
 * message that an agent sent or admitted has to be allowed, and every message that it refused
 * because of the conversation has to be refused, for the same reason.
 */
import type { Context } from "../model.ts";
import {
  type Conversation,
  type Fields,
  type Memory,
  type MessageEvent,
  openConversation,
  type Setting,
  type Side,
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
  readonly outcome?: string;
  readonly reason?: string;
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
    configuration: String(header.configuration),
    ...(typeof header.inReplyTo === "string" && { inReplyTo: header.inReplyTo }),
    ...(typeof peer === "string" && { peer }),
    // A message with free text is recorded as its body beside that text.
    body: "content" in content ? fields(content.body) : content,
    at: String(header.createdAt),
  };
}

/** The reasons that only the conversation gives. Another check can give any other one. */
const OF_CONVERSATION = new Set([
  "protocol-violation",
  "conversation-closed",
  "configuration-mismatch",
  "terms-digest-mismatch",
  "round-limit",
  "no-agreement",
]);

type Observation =
  | { readonly seq: number; readonly allowed: true; readonly event: MessageEvent }
  | {
      readonly seq: number;
      readonly allowed: false;
      readonly event: MessageEvent;
      readonly reason: string;
    };
/** What one agent saw of each conversation, in order. */
export function observations(trace: Trace): Map<string, Observation[]> {
  const seen = new Map<string, Observation[]>();
  const received = new Map<string, { message: MessageEvent; admitted: boolean }>();
  const sent = new Set<string>();
  const add = (agent: string, conversation: string, entry: Observation) => {
    const key = `${agent} ${conversation}`;
    seen.set(key, [...(seen.get(key) ?? []), entry]);
  };
  for (const event of trace.events) {
    const { agent, seq } = event;
    const recorded = recordedMessage(event);
    if (event.kind === "message-in" && recorded) {
      const key = `${agent} ${recorded.id}`;
      const before = received.get(key);
      // The same message, delivered again, changes nothing.
      if (!before?.admitted)
        received.set(key, { message: { ...recorded, direction: "received" }, admitted: false });
    } else if (event.kind === "message-out" && recorded) {
      // An agent can send the same message again, which changes nothing either.
      if (sent.has(`${agent} ${recorded.id}`)) continue;
      sent.add(`${agent} ${recorded.id}`);
      const about = received.get(`${agent} ${String(recorded.body.ref)}`);
      const open = about && !about.admitted ? about.message : undefined;
      add(agent, recorded.conversation, {
        seq,
        allowed: true,
        event: {
          ...recorded,
          direction: "sent",
          ...(open && { answersRefused: open.id }),
          ...(open &&
            recorded.kind === "challenge" && {
              challenged: { id: open.id, delivery: open.kind === "deliver", body: open.body },
            }),
        },
      });
    } else if (event.kind === "decision" && event.part === "inbound-gate" && event.messageId) {
      const about = received.get(`${agent} ${event.messageId}`);
      if (!about || about.admitted) continue;
      const { message } = about;
      if (event.outcome === "admit") {
        about.admitted = true;
        add(agent, message.conversation, { seq, allowed: true, event: message });
      } else if (event.outcome === "refuse" && event.reason && OF_CONVERSATION.has(event.reason))
        add(agent, message.conversation, {
          seq,
          allowed: false,
          event: message,
          reason: event.reason,
        });
    }
  }
  return seen;
}

/** What a trace does not record: who owes the delivery, and whose outcomes are required. */
export interface Assumption {
  readonly deliveryBy?: "offeror" | "acceptor";
  readonly required: readonly Side[];
}
const ASSUMPTIONS: readonly Assumption[] = [
  undefined,
  "acceptor" as const,
  "offeror" as const,
].flatMap((deliveryBy) =>
  ([[], ["self"], ["peer"], ["self", "peer"]] as const).map((required) => ({
    ...(deliveryBy && { deliveryBy }),
    required,
  })),
);

/** The configurations that the engine takes as [stronger, weaker]. */
const STRONGER: readonly (readonly [string, string])[] = [
  [
    "https://w3id.org/jeswr/awp#config/signed-ed25519/0.1",
    "https://w3id.org/jeswr/awp#config/entry-email/0.1",
  ],
];
export const SETTING: Setting = {
  maxMessages: 32,
  maxRounds: 3,
  atLeast: (offered, inForce) =>
    offered === inForce || STRONGER.some(([a, b]) => a === offered && b === inForce),
  sameValue: (a, b) => sorted(a) === sorted(b),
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
  readonly memory: Memory;
}

function replay(
  model: Conversation,
  conversation: string,
  entries: readonly Observation[],
  { deliveryBy, required }: Assumption,
): Replay {
  const setting = { ...SETTING, ...(deliveryBy && { deliveryBy }) };
  let memory: Memory = { ...openConversation(conversation), required };
  const transitions: string[] = [];
  for (const entry of entries) {
    const result = step(model, memory, entry.event, setting);
    const fail = (what: string) => ({ transitions, memory, misfit: { seq: entry.seq, what } });
    const name = `${entry.event.direction} ${entry.event.kind} in ${memory.state}`;
    if (entry.allowed) {
      if (!result.ok) return fail(`${name} is not allowed: ${result.reasons.join(", ")}`);
      memory = result.memory;
      transitions.push(result.transition);
    } else if (result.ok) return fail(`${name} is allowed, and the trace says ${entry.reason}`);
    else if (!result.reasons.includes(entry.reason))
      return fail(`${name} gives ${result.reasons.join(", ")}, and the trace says ${entry.reason}`);
  }
  return { transitions, memory };
}

/** The replay that gets furthest, over everything that the trace leaves out. */
export function replayTrace(model: Conversation, trace: Trace) {
  return [...observations(trace)].map(([key, entries]) => {
    const [agent = "", conversation = ""] = key.split(" ");
    const attempts = ASSUMPTIONS.map((assumption) =>
      replay(model, conversation, entries, assumption),
    );
    const best = attempts.reduce((a, b) =>
      (b.misfit?.seq ?? Number.POSITIVE_INFINITY) > (a.misfit?.seq ?? Number.POSITIVE_INFINITY)
        ? b
        : a,
    );
    return { agent, conversation, messages: entries.length, ...best };
  });
}
