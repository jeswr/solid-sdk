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
import { domainKinds, permitsPublicRequest } from "./message-kinds.ts";
import {
  challengePurpose,
  recordedMessage,
  SETTING,
  type Trace,
  type TraceEvent,
} from "./traces.ts";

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
/** The needs of a challenge have an identifier and a nonce of their own. */
const needsOf = (challenge: Node) => ({
  id: `the needs of ${challenge.value}`,
  nonce: `the nonce of ${challenge.value}`,
});
/** Whether the receiver of a request wants a stronger approval of the mandate that came with it. */
const asksForMandate = (challenge: Node) =>
  challenge.nodes("asksToApprove").some((one) => one.optional("documentType") === "Mandate");
/** What a gate or profile knows about the message of a step beside its body. */
function classified(message: Node): Partial<MessageEvent> {
  const named = message.node("names");
  switch (message.optional("kind")) {
    case "propose":
      return { proposes: "terms" };
    case "challenge":
      return { challengeFor: asksForMandate(message) ? "mandate-approval" : "claim" };
    case "receipt":
      return named?.optional("kind") === "accept"
        ? { acknowledges: { agreement: agreementOf(named), acceptance: named.value } }
        : {};
    default:
      return {};
  }
}

/** The body that a message of this step has, as far as the conversation looks at it. */
function bodyOf(message: Node, sent: readonly Node[]): Fields {
  const named = message.node("names");
  const accepted = sent.findLast((other) => other.optional("kind") === "accept");
  const basis = accepted
    ? { kind: "agreement", agreement: agreementOf(accepted) }
    : { kind: "represented" };
  const termsDigest = offerOf(message)?.value;
  const agreement = message.node("namesAgreementFrom");
  const about = agreement ? agreementOf(agreement) : named?.value;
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
    case "challenge":
      return { ref: named?.value, needs: needsOf(message) };
    case "invoke": {
      const challenge = message.node("answersChallengeNeeds");
      return {
        operation: OPERATION,
        basis,
        // Another request than the one that was challenged asks for something else.
        input: (message.node("renewsRequest") ?? message).value,
        ...(challenge && { challenge: needsOf(challenge) }),
      };
    }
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

/** Why no transition, or more than one, matches a message. This is no reason to refuse it. */
function reasonOf(
  data: Store,
  { matching, broken }: { matching: readonly string[]; broken: readonly string[] },
): string {
  if (matching.length > 0) return `more than one transition matches: ${matching.join(", ")}`;
  if (broken.length === 0) return "the conversation has no message of this kind here";
  const guards = graphOf(data).all("Guard");
  return broken
    .map((name) => {
      const guard = guards.find((node) => localName(node.value) === name);
      const source = [...(guard?.names("statedBy") ?? []), ...(guard?.texts("statedIn") ?? [])];
      const comment = guard?.comment ?? name;
      return `phase guard did not match: "${comment}"${source.length ? ` (${source.join(", ")})` : ""}`;
    })
    .join("; ");
}

const same = (a: readonly Node[], b: readonly Node[]) =>
  a.length === b.length && a.every((node) => b.some((other) => other.value === node.value));

/** What is asked of an approver, and how the question ended. */
interface Question {
  readonly step: Node;
  readonly actions: readonly Node[];
  ended?: "approved" | "declined" | "closed";
}

/** Follows the questions to approvers through a flow (CORE-E-7, CORE-E-14 and CORE-C-7). */
function checkApprovals(data: Store, steps: readonly Node[]): Finding[] {
  const findings: Finding[] = [];
  const questions: Question[] = [];
  const done = new Set<string>();
  for (const node of steps) {
    const fail = (what: string) => findings.push({ where: node.value, what });
    const actions = node.nodes("forAction");
    const party = (other: Node) =>
      (["agent", "approver"] as const).every(
        (end) => other.node(end)?.value === node.node(end)?.value,
      );
    if (isA(data, node, "ApprovalRequestStep")) {
      questions.push({ step: node, actions });
      if (actions.length === 0) fail("asks about no action (CORE-E-7)");
      for (const action of actions)
        if (done.has(action.value))
          fail(`asks about ${action.label}, which was done before (CORE-E-7)`);
    } else if (isA(data, node, "ApprovalStep")) {
      const question = questions.findLast(
        (one) => same(one.actions, actions) && party(one.step) && one.ended !== "approved",
      );
      if (!question) fail("answers a question that nobody asked (CORE-E-7)");
      else if (question.ended) fail("answers a question that is closed (CORE-E-14)");
      else question.ended = node.flag("approved") ? "approved" : "declined";
      if (actions.some((action) => done.has(action.value)))
        fail("comes after the action it is about (CORE-E-4)");
      for (const document of node.nodes("produces"))
        if (
          document.optional("documentType") === "Approval" &&
          !same(document.nodes("namesAction"), actions)
        )
          fail(`makes "${document.label}", which names other actions than the question (CORE-E-7)`);
    } else if (isA(data, node, "ApprovalCancellationStep")) {
      const [asked, cause] = [node.node("refersTo"), node.node("about")];
      const question = questions.find((one) => one.step.value === asked?.value && !one.ended);
      if (!question || !same(question.actions, actions) || !party(question.step))
        fail("closes a question that is not open (CORE-E-14)");
      else question.ended = "closed";
      const offers = actions.map((action) => action.node("names")?.value);
      if (
        !cause ||
        !done.has(cause.value) ||
        cause.optional("kind") !== "refuse" ||
        cause.node("recipient")?.value !== node.node("agent")?.value ||
        !offers.includes(cause.node("names")?.value)
      )
        fail("follows no withdrawal of the offer in question (CORE-C-7)");
    }
    const about = questions.filter((one) =>
      one.actions.some((action) => action.value === node.value),
    );
    const relies = node
      .nodes("reliesOn")
      .some((one) => one.optional("documentType") === "Approval");
    if ((relies || about.length > 0) && about.at(-1)?.ended !== "approved")
      fail("goes ahead without the approval that was asked for (CORE-E-14)");
    done.add(node.value);
  }
  for (const question of questions)
    if (!question.ended)
      findings.push({ where: question.step.value, what: "stays open at the end (CORE-E-14)" });
  return findings;
}

function run(
  data: Store,
  model: Conversation,
  flow: Node,
  steps: readonly Node[],
  deliveryBy: "offeror" | "acceptor",
): Finding[] {
  const findings: Finding[] = [];
  const setting = { ...SETTING, deliveryBy };
  /** What each agent remembers of its conversation with each other agent. */
  const memories = new Map<string, Memory>();
  const sent = new Map<string, Node[]>();
  const extra = domainKinds(data, flow.value);
  const config = flow.node("configuration")?.value;
  // These labels distinguish the two sides of a conversation. They do not
  // assert a sender identity or narrow the audience in the message itself.
  type End = { value: string; label: string };
  const ends = new Map<string, { sender: End; recipient: End }>();
  for (const node of steps) {
    const fail = (what: string) => findings.push({ where: node.value, what });
    if (!isA(data, node, "MessageStep")) continue;
    const kind = node.node("kind")?.value;
    const reply = ends.get(node.node("inReplyTo")?.value ?? "");
    const from = node.node("sender");
    const to = node.node("recipient");
    const unsigned = !node.node("signingKey") && permitsPublicRequest(config, kind);
    const unrestricted = node.flag("unrestrictedAudience");
    if ((!from && !unsigned) || (!to && !unrestricted)) {
      fail("has no sender or no recipient");
      continue;
    }
    let sender: End = from ?? { value: `asker of ${node.value}`, label: "The public requester" };
    let recipient: End = to ??
      reply?.sender ?? { value: `audience of ${node.value}`, label: "The audience" };
    if (from && from.value === to?.value) {
      // In a self-addressed exchange, the reply reverses the two roles as usual.
      sender = reply?.recipient ?? sender;
      recipient = reply?.sender ?? { value: `receiver at ${from.value}`, label: from.label };
    }
    ends.set(node.value, { sender, recipient });
    const pair = [sender.value, recipient.value].sort().join(" ");
    if (node.nodes("names").length + node.nodes("namesAgreementFrom").length > 1)
      fail("names more than one message or agreement, and the body has one reference");
    const shown = (node.node("names")?.nodes("part") ?? [])
      .filter((part) => part.optional("messagePart") === "authority")
      .flatMap((part) => part.nodes("carries"));
    for (const wanted of node.nodes("asksToApprove"))
      if (!shown.some((one) => one.value === wanted.value))
        fail(`asks to approve "${wanted.label}", which the request did not carry`);
    // Domain-specific steps have their own ordering rules. Without a transition
    // for this kind, keep the phase of the surrounding Core conversation.
    if (kind && extra.has(kind) && !data.countQuads(null, `${ANS}onKind`, kind, null)) continue;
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
        peer: peer.value,
        ...(node.node("inReplyTo") && { inReplyTo: node.node("inReplyTo")?.value }),
        body,
        ...classified(node),
      };
      const memory = memories.get(key) ?? openConversation(pair);
      const result = step(model, memory, event, setting);
      if (result.ok) memories.set(key, result.memory);
      else
        fail(
          `${self.label} cannot have ${direction} this ${event.kind} in state "${memory.state}": ${reasonOf(data, result)}`,
        );
    }
    sent.set(pair, [...(sent.get(pair) ?? []), node]);
  }
  return findings;
}

/** Whether the steps of a flow can happen in this order. The graph is that of `context.data`. */
export function checkOrder(data: Store, flow: string): Finding[] {
  const model = loadConversation(data);
  const root = nodeOf(data, flow);
  const steps = root.list("steps");
  if (steps.length === 0) return [{ where: flow, what: "has no steps" }];
  // The operation says who owes the delivery under an agreement. A flow does not name it.
  const [first = [], second = []] = (["acceptor", "offeror"] as const).map((deliveryBy) =>
    run(data, model, root, steps, deliveryBy),
  );
  const messages = first.length <= second.length ? first : second;
  return [...messages, ...checkApprovals(data, steps)];
}

const text = (value: unknown) => (typeof value === "string" ? value : undefined);
const record = (value: unknown): Fields =>
  typeof value === "object" && value !== null ? (value as Fields) : {};

type Recorded = Omit<MessageEvent, "direction"> & {
  /** The run of the gate that released it, and the digest of the action, where recorded. */
  readonly gateRun?: number;
  readonly actionDigest?: string;
  /** Where the trace has its dispatch. */
  readonly seq?: number;
};
/** The recorded messages that the steps of a flow were found in. */
type Matched = ReadonlyMap<string, Recorded>;

/** The field in which the body of each kind names the message or agreement it is about. */
const REFERENCE: Readonly<Record<string, string>> = { propose: "counters", accept: "proposal" };
const contentOf = ({ operation, input, basis, purpose }: Fields) => ({
  operation,
  input,
  basis,
  purpose,
});

/** What is different between a step and a recorded message. Nothing means that they match. */
function differences(
  node: Node,
  event: TraceEvent,
  recorded: Recorded,
  matched: Matched,
): string[] {
  const wrong: string[] = [];
  const layers = event.packet?.layers ?? {};
  const header = record(layers.header?.raw);
  const compare = (what: string, given: string | undefined, found: string | undefined) => {
    if (given !== found)
      wrong.push(`${what} is ${given ?? "absent"}, recorded ${found ?? "absent"}`);
  };
  const sender = node.node("sender");
  const recipient = node.node("recipient");
  compare("the sender", sender?.node("identifier")?.value, text(record(header.from).actor));
  compare(
    "the party of the sender",
    sender?.node("actsFor")?.node("identifier")?.value,
    text(record(header.from).onBehalfOf),
  );
  compare("the recipient", recipient?.node("identifier")?.value, text(record(header.to).actor));
  /** The recorded message of an earlier step. A step that names one that is not there is wrong. */
  const target = (property: string) => {
    const other = node.node(property);
    const found = other && matched.get(other.value);
    if (other && !found) wrong.push(`${property} names no earlier step with a recorded message`);
    return found;
  };
  /** A value that the step says is there. */
  const stated = (what: string, annotated: unknown, value: string | undefined) => {
    if (annotated && value === undefined) wrong.push(`${what} is not in the recording`);
    return value;
  };
  compare("inReplyTo", target("inReplyTo")?.id, recorded.inReplyTo);
  const { body } = recorded;
  const [named, accepted] = [target("names"), target("namesAgreementFrom")];
  compare(
    "what the body names",
    accepted ? stated("the agreement", accepted, text(accepted.body.agreement)) : named?.id,
    text(body[REFERENCE[recorded.kind] ?? "ref"]),
  );
  const challenge = target("answersChallengeNeeds");
  const needs = record(challenge?.body.needs);
  const answer = record(body.challenge);
  compare(
    "the needs that it answers",
    stated("the identifier of the needs", challenge, text(needs.id)),
    text(answer.id),
  );
  compare(
    "the nonce that it echoes",
    stated("the nonce of the needs", challenge, text(needs.nonce)),
    text(answer.nonce),
  );
  const request = target("renewsRequest");
  const renewed = node.node("renewsRequest");
  if (renewed && request?.id === recorded.id) wrong.push("it has the identifier of the request");
  if (renewed && !SETTING.sameValue(contentOf(request?.body ?? {}), contentOf(body)))
    wrong.push("the content differs from that of the request");
  const issuers = (list: readonly (string | undefined)[]) =>
    [...list].sort().join(" ") || undefined;
  const evidence = layers.evidence?.raw;
  compare(
    "the issuers of the evidence",
    issuers(claimsOf(node).map((item) => item.node("issuer")?.node("identifier")?.value)),
    issuers((Array.isArray(evidence) ? evidence : []).map((item) => text(record(item).issuer))),
  );
  const parts = Object.keys(layers).filter((name) => layers[name]?.present);
  compare(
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
  /** What the recording does not settle. It is no fault, and no match either. */
  readonly unchecked: readonly Finding[];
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
    const matched = new Map<string, Recorded>();
    const findings: Finding[] = [];
    const omitted: string[] = [];
    const unchecked: Finding[] = [];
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
      if (kind === "challenge") {
        const purpose = challengePurpose(trace, found.event);
        if (!purpose) unchecked.push({ where: item.value, what: "what the challenge asks for" });
        else if (asksForMandate(item) !== (purpose === "mandate-approval"))
          findings.push({ where: item.value, what: `the recorded challenge asks for: ${purpose}` });
      }
      if (classified(item).acknowledges && !found.message.acknowledges)
        unchecked.push({
          where: item.value,
          what: "whether the receipt acknowledges the acceptance",
        });
      findings.push(
        ...differences(item, found.event, found.message, matched).map((what) => ({
          where: item.value,
          what,
        })),
      );
      const { gateRun, actionDigest } = found.event;
      matched.set(item.value, {
        ...found.message,
        seq: found.event.seq,
        ...(gateRun !== undefined && { gateRun }),
        ...(actionDigest !== undefined && { actionDigest }),
      });
    }
    omitted.push(...rest.map(({ message }) => message.kind));
    return { findings, omitted, unchecked, matched };
  });
  const none = {
    findings: [{ where: flow, what: `${trace.name} has no message` }],
    omitted: [],
    unchecked: [],
    matched: new Map<string, Recorded>(),
  };
  const best = attempts.reduce<Comparison & { readonly matched: Matched }>(
    (a, b) => (a === none || b.findings.length < a.findings.length ? b : a),
    none,
  );
  const approvals = compareApprovals(data, node, trace, best.matched);
  const unchecked = [...best.unchecked, ...approvals.unchecked];
  if (messages.length === 0) return { findings: approvals.findings, omitted: [], unchecked };
  return {
    omitted: best.omitted,
    findings: [...best.findings, ...approvals.findings],
    unchecked,
  };
}

/**
 * Each question to an approver is in the trace, with its answer and with what followed, in that
 * order. One answer can cover several actions: each has a digest of its own and is released with
 * the same approval.
 */
function compareApprovals(
  data: Store,
  flow: Node,
  trace: Trace,
  matched: Matched,
): Pick<Comparison, "findings" | "unchecked"> {
  const findings: Finding[] = [];
  const unchecked: Finding[] = [];
  let from = 0;
  const next = (node: Node, what: string, fits: (event: TraceEvent) => boolean) => {
    const agent = (node.node("agent") ?? node.node("sender"))?.texts("traceAgent")[0];
    const at = trace.events.findIndex(
      (event, index) => index >= from && event.agent === agent && fits(event),
    );
    if (at < 0) findings.push({ where: node.value, what: `${trace.name} has no ${what}` });
    else from = at + 1;
    return trace.events[at];
  };
  /** By question: the digest that was asked about, and what was released with its approval. */
  const asked: {
    readonly step: Node;
    readonly digest?: string;
    readonly released: { readonly digest?: string; readonly approval?: string }[];
  }[] = [];
  const isAbout = (node: Node) =>
    asked.findLast((one) =>
      isA(data, node, "ApprovalStep")
        ? same(one.step.nodes("forAction"), node.nodes("forAction"))
        : one.step.nodes("forAction").some((action) => action.value === node.value),
    );
  for (const node of flow.list("steps")) {
    const question = isAbout(node);
    if (isA(data, node, "ApprovalRequestStep")) {
      const found = next(node, "such question", ({ kind }) => kind === "ask-principal");
      asked.push({ step: node, digest: found?.actionDigest, released: [] });
    } else if (isA(data, node, "ApprovalStep"))
      next(
        node,
        "answer about the same action with this decision",
        (event) =>
          question?.digest !== undefined &&
          event.kind === "principal-reply" &&
          event.actionDigest === question.digest &&
          event.approvalDecision === (node.flag("approved") ? "approve" : "deny"),
      );
    else if (isA(data, node, "ApprovalCancellationStep")) {
      const closed = asked.find((one) => one.step.value === node.node("refersTo")?.value);
      const cause = matched.get(node.node("about")?.value ?? "");
      next(
        node,
        "admission of what closes the question",
        (event) =>
          cause !== undefined &&
          event.part === "inbound-gate" &&
          event.outcome === "admit" &&
          event.messageId === cause.id,
      );
      next(
        node,
        "such closing of the question",
        (event) =>
          closed?.digest !== undefined &&
          event.part === "outbound-gate" &&
          event.outcome === "stop" &&
          event.reason === node.optional("recordReason") &&
          event.actionDigest === closed.digest,
      );
    } else if (question) {
      const message = matched.get(node.value);
      // The question has the digest of one action. That of another is known only for a message.
      if (!message && question.released.some(({ digest }) => digest === question.digest)) {
        unchecked.push({ where: node.value, what: "which recorded action this is" });
        continue;
      }
      const gone = next(
        node,
        "such action that went ahead",
        (event) =>
          event.kind === "decision" &&
          event.part === "outbound-gate" &&
          event.outcome === "go" &&
          event.actionDigest !== undefined &&
          (message
            ? event.messageId === message.id &&
              (message.seq === undefined || event.seq < message.seq) &&
              (message.gateRun === undefined || event.gateRun === message.gateRun) &&
              (message.actionDigest === undefined || event.actionDigest === message.actionDigest)
            : event.actionDigest === question.digest),
      );
      if (!gone) continue;
      const digest = gone.actionDigest;
      // The check that found the approval belongs to the run of the gate that let the action go.
      const given = trace.events.find(
        (event) =>
          event.kind === "check" &&
          event.part === "outbound-gate" &&
          event.agent === gone.agent &&
          event.gateRun !== undefined &&
          event.gateRun === gone.gateRun &&
          event.seq < gone.seq &&
          event.reason === "approval-given" &&
          event.actionDigest === digest &&
          event.rule?.id !== undefined,
      );
      question.released.push({ digest, approval: given?.rule?.id });
      if (!given)
        findings.push({ where: node.value, what: `${trace.name} has no approval of this action` });
    }
  }
  for (const { step, digest, released } of asked) {
    if (released.length === 0) continue;
    const fail = (what: string) => findings.push({ where: step.value, what });
    if (!released.some((one) => one.digest === digest))
      fail("no action of the question has the digest that the approver was asked about");
    if (new Set(released.map((one) => one.digest)).size < released.length)
      fail("two actions of the question have one digest");
    if (new Set(released.map((one) => one.approval)).size > 1)
      fail("the actions of the question were released with different approvals");
  }
  return { findings, unchecked };
}
