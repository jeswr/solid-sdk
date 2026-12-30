// AUTHORED-BY Claude Opus 5.6
/**
 * Runs a flow through the conversation in RDF, for both sides of every conversation in it, and
 * compares it with the trace that recorded it.
 */
import type { Store } from "n3";
import type { Finding } from "../model.ts";
import { ANS, RDF } from "../names.ts";
import {
  type Conversation,
  type Fields,
  loadConversation,
  type Memory,
  type MessageEvent,
  openConversation,
  step,
} from "./conversation.ts";
import { graphOf, localName, type Node, nodeOf } from "./graph.ts";
import { recordedMessage, SETTING, type Trace, type TraceEvent } from "./traces.ts";

const isA = (data: Store, node: Node, type: string) =>
  data.countQuads(node.value, `${RDF}type`, ANS + type, null) > 0;

/** The document whose terms a message offers, accepts or withdraws. */
const offerOf = (message: Node) =>
  message
    .nodes("part")
    .flatMap((part) => [...part.nodes("carries"), ...part.nodes("drawnFrom")])
    .find((document) => document.optional("documentType") === "Offer");
const claimsOf = (message: Node) =>
  message
    .nodes("part")
    .filter((part) => part.optional("messagePart") === "evidence")
    .flatMap((part) => part.nodes("carries"));

const OPERATION = { id: "the operation of the flow", version: "1" };
const agreementOf = (accept: Node) => `the agreement of ${accept.value}`;
/** A flow has no clock. Nothing in it expires. */
const NOW = "2026-01-01T00:00:00Z";
const LATER = "2026-01-02T00:00:00Z";

/** The body that a message of this step has, as far as the conversation looks at it. */
function bodyOf(message: Node, sent: readonly Node[]): Fields {
  const named = message.node("names");
  const accepted = sent.findLast((other) => other.optional("kind") === "accept");
  const basis = accepted
    ? { kind: "agreement", agreement: agreementOf(accepted) }
    : { kind: "represented" };
  const termsDigest = offerOf(message)?.value;
  const about = named?.optional("kind") === "accept" ? agreementOf(named) : named?.value;
  switch (message.optional("kind")) {
    case "propose":
      return {
        operation: OPERATION,
        termsDigest,
        round: named ? sent.filter((other) => other.optional("kind") === "propose").length + 1 : 1,
        ...(named && { counters: named.value }),
      };
    case "accept":
      return { proposal: named?.value, termsDigest, agreement: agreementOf(message) };
    case "refuse": {
      const own = named?.node("sender")?.value === message.node("sender")?.value;
      return { ref: named?.value, ...(own && { termsDigest }) };
    }
    case "challenge": {
      const kind = named?.optional("kind") === "deliver" ? "claim" : "approval";
      return {
        ref: named?.value,
        needs: { id: message.value, nonce: message.value, expiresAt: LATER, [kind]: "more" },
      };
    }
    case "invoke":
      return {
        operation: OPERATION,
        basis,
        ...(named && { challenge: { id: named.value, nonce: named.value } }),
      };
    case "deliver": {
      const request = named?.optional("kind") === "invoke" ? named : undefined;
      return {
        ref: about,
        operation: OPERATION,
        basis: request && !accepted ? { kind: "invocation", invocation: request.value } : basis,
      };
    }
    default:
      return { ref: about, outcome: "completed", final: false };
  }
}

/** Why a message cannot come now, with the text that says so. */
function reasonOf(data: Store, broken: readonly string[]): string {
  if (broken.length === 0) return "no message of this kind can come now";
  const guards = graphOf(data).all("Guard");
  return broken
    .map((name) => {
      const guard = guards.find((node) => localName(node.value) === name);
      const source = [...(guard?.names("statedBy") ?? []), ...(guard?.texts("statedIn") ?? [])];
      const comment = guard?.comment ?? name;
      return `it breaks the rule "${comment}"${source.length ? ` (${source.join(", ")})` : ""}`;
    })
    .join("; ");
}

function run(
  data: Store,
  model: Conversation,
  flow: Node,
  deliveryBy: "offeror" | "acceptor",
): Finding[] {
  const findings: Finding[] = [];
  const setting = { ...SETTING, deliveryBy };
  /** What each agent remembers of its conversation with each other agent. */
  const memories = new Map<string, Memory>();
  const sent = new Map<string, Node[]>();
  const steps = flow.list("steps");
  const asked = new Set<string>();
  const answered = new Map<string, boolean>();
  const done = new Set<string>();
  for (const node of steps) {
    const fail = (what: string) => findings.push({ where: node.value, what });
    const [agent, other] = [node.node("agent"), node.node("forAction")];
    if (isA(data, node, "MessageStep")) {
      const [sender, recipient] = [node.node("sender"), node.node("recipient")];
      if (!sender || !recipient) {
        fail("has no sender or no recipient");
        continue;
      }
      const pair = [sender.value, recipient.value].sort().join(" ");
      const body = bodyOf(node, sent.get(pair) ?? []);
      const sides = [
        [sender, recipient, "sent"],
        [recipient, sender, "received"],
      ] as const;
      for (const [self, peer, direction] of sides) {
        const key = `${self.value} ${peer.value}`;
        const event: MessageEvent = {
          kind: node.optional("kind") ?? "",
          direction,
          id: node.value,
          conversation: pair,
          configuration: flow.node("configuration")?.value ?? "",
          peer: peer.value,
          ...(node.node("inReplyTo") && { inReplyTo: node.node("inReplyTo")?.value }),
          body,
          at: NOW,
        };
        const memory = memories.get(key) ?? openConversation(pair);
        const result = step(model, memory, event, setting);
        if (result.ok) memories.set(key, result.memory);
        else
          fail(
            `${self.label} cannot have ${direction} this ${event.kind} in state "${memory.state}": ${reasonOf(data, result.broken)}`,
          );
      }
      sent.set(pair, [...(sent.get(pair) ?? []), node]);
    } else if (isA(data, node, "ApprovalRequestStep") && other) {
      asked.add(other.value);
      if (done.has(other.value))
        fail(`asks about ${other.label}, which was done before (CORE-E-7)`);
    } else if (isA(data, node, "ApprovalStep") && other) {
      if (!asked.has(other.value)) fail(`answers a question that nobody asked (CORE-E-7)`);
      if (done.has(other.value)) fail(`comes after the action it is about (CORE-E-4)`);
      answered.set(other.value, node.flag("approved"));
    }
    if (asked.has(node.value) && answered.get(node.value) !== true)
      fail("goes ahead without the approval that was asked for (CORE-E-14)");
    done.add(node.value);
    if (agent && other)
      hold(model, memories, agent, other, setting, isA(data, node, "ApprovalStep"));
  }
  return findings;
}

/** An approval request holds the conversation that its action belongs to, where it has begun. */
function hold(
  model: Conversation,
  memories: Map<string, Memory>,
  agent: Node,
  action: Node,
  setting: Parameters<typeof step>[3],
  answered: boolean,
) {
  const key = `${agent.value} ${action.node("recipient")?.value}`;
  const memory = memories.get(key);
  if (!memory) return;
  const event = answered ? "approval-answered" : "approval-requested";
  const result = step(model, memory, { event, at: NOW }, setting);
  if (result.ok) memories.set(key, result.memory);
}

/** Whether the steps of a flow can happen in this order. The graph is that of `context.data`. */
export function checkOrder(data: Store, flow: string): Finding[] {
  const model = loadConversation(data);
  const node = nodeOf(data, flow);
  // The operation says who owes the delivery under an agreement. A flow does not name it.
  const [first = [], second = []] = (["acceptor", "offeror"] as const).map((deliveryBy) =>
    run(data, model, node, deliveryBy),
  );
  return first.length <= second.length ? first : second;
}

const text = (value: unknown) => (typeof value === "string" ? value : undefined);
const record = (value: unknown): Fields =>
  typeof value === "object" && value !== null ? (value as Fields) : {};

/** What is different between a step and a recorded message. Nothing means that they match. */
function differences(
  node: Node,
  event: TraceEvent,
  recorded: Omit<MessageEvent, "direction">,
  matched: ReadonlyMap<string, string>,
): string[] {
  const wrong: string[] = [];
  const layers = event.packet?.layers ?? {};
  const header = record(layers.header?.raw);
  const same = (what: string, given: string | undefined, found: string | undefined) => {
    if (given !== found)
      wrong.push(`${what} is ${given ?? "absent"}, recorded ${found ?? "absent"}`);
  };
  const sender = node.node("sender");
  const recipient = node.node("recipient");
  same("the sender", sender?.node("identifier")?.value, text(record(header.from).actor));
  same(
    "the party of the sender",
    sender?.node("actsFor")?.node("identifier")?.value,
    text(record(header.from).onBehalfOf),
  );
  same("the recipient", recipient?.node("identifier")?.value, text(record(header.to).actor));
  const reply = node.node("inReplyTo");
  same("inReplyTo", reply && matched.get(reply.value), recorded.inReplyTo);
  const issuers = (list: readonly (string | undefined)[]) =>
    [...list].sort().join(" ") || undefined;
  const evidence = layers.evidence?.raw;
  same(
    "the issuers of the evidence",
    issuers(claimsOf(node).map((item) => item.node("issuer")?.node("identifier")?.value)),
    issuers((Array.isArray(evidence) ? evidence : []).map((item) => text(record(item).issuer))),
  );
  const parts = Object.keys(layers).filter((name) => layers[name]?.present);
  same(
    "the list of parts",
    issuers(node.nodes("part").map((part) => part.optional("messagePart"))),
    issuers(parts),
  );
  return wrong;
}

export interface Comparison {
  readonly findings: readonly Finding[];
  /** The kinds of the messages between the same agents that the flow leaves out. */
  readonly omitted: readonly string[];
}

/** Finds the messages of a flow in one conversation of the trace that recorded it, in order. */
export function compareWithTrace(data: Store, flow: string, trace: Trace): Comparison {
  const node = nodeOf(data, flow);
  const steps = node.list("steps");
  const messages = steps.filter((item) => isA(data, item, "MessageStep"));
  const recorded = trace.events.flatMap((event) => {
    const message = event.kind === "message-out" ? recordedMessage(event) : undefined;
    return message ? [{ event, message }] : [];
  });
  const conversations = new Set(recorded.map(({ message }) => message.conversation));
  const attempts = [...conversations].map((conversation) => {
    const rest = recorded.filter(({ message }) => message.conversation === conversation);
    const matched = new Map<string, string>();
    const findings: Finding[] = [];
    const omitted: string[] = [];
    for (const item of messages) {
      const kind = item.optional("kind");
      const agent = item.node("sender")?.texts("traceAgent")[0];
      const same = rest.findIndex(
        ({ event, message }) => message.kind === kind && event.agent === agent,
      );
      const found = rest[same];
      if (!found) {
        findings.push({ where: item.value, what: `${trace.name} has no such ${kind} here` });
        continue;
      }
      omitted.push(
        ...rest
          .splice(0, same + 1)
          .slice(0, -1)
          .map(({ message }) => message.kind),
      );
      findings.push(
        ...differences(item, found.event, found.message, matched).map((what) => ({
          where: item.value,
          what,
        })),
      );
      matched.set(item.value, found.message.id);
    }
    omitted.push(...rest.map(({ message }) => message.kind));
    return { findings, omitted };
  });
  const none = { findings: [{ where: flow, what: `${trace.name} has no message` }], omitted: [] };
  const best = attempts.reduce<Comparison>(
    (a, b) => (a === none || b.findings.length < a.findings.length ? b : a),
    none,
  );
  const approvals = compareApprovals(data, node, trace);
  if (messages.length === 0) return { findings: approvals, omitted: [] };
  return { ...best, findings: [...best.findings, ...approvals] };
}

/** Each question to an approver, its answer and what followed are in the trace, in that order. */
function compareApprovals(data: Store, flow: Node, trace: Trace): Finding[] {
  const findings: Finding[] = [];
  let from = 0;
  const next = (node: Node, what: string, fits: (event: TraceEvent) => boolean) => {
    const agent = node.node("agent")?.texts("traceAgent")[0];
    const at = trace.events.findIndex(
      (event, index) => index >= from && event.agent === agent && fits(event),
    );
    if (at < 0) findings.push({ where: node.value, what: `${trace.name} has no ${what}` });
    else from = at + 1;
    return trace.events[at];
  };
  const digests = new Map<string, string | undefined>();
  for (const node of flow.list("steps")) {
    const about = node.node("forAction")?.value ?? node.value;
    if (isA(data, node, "ApprovalRequestStep"))
      digests.set(
        about,
        next(node, "such question", ({ kind }) => kind === "ask-principal")?.actionDigest,
      );
    else if (isA(data, node, "ApprovalStep"))
      next(
        node,
        "answer about the same action",
        (event) => event.kind === "principal-reply" && event.actionDigest === digests.get(about),
      );
    else if (isA(data, node, "ActionStep"))
      next(
        node,
        "such action that went ahead",
        (event) =>
          event.kind === "decision" &&
          event.outcome === "go" &&
          event.actionDigest === digests.get(about),
      );
  }
  return findings;
}
