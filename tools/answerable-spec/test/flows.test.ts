// AUTHORED-BY Claude Opus 5.6
/** Every check of the flows fails when what it checks is changed. */
import { describe, expect, it } from "vitest";
import { openContext } from "../src/context.ts";
import { loadConversation } from "../src/flows/conversation.ts";
import { checkOrder, compareWithTrace } from "../src/flows/flow.ts";
import { checkFields, checkParts, checkRecorded, checkSources } from "../src/flows/messages.ts";
import { readTraces, replayTrace, type Trace, type TraceEvent } from "../src/flows/traces.ts";
import { FORMAL, NS } from "../src/names.ts";

interface Packet {
  kind: string;
  // biome-ignore lint/suspicious/noExplicitAny: each test breaks a recorded message in its own way.
  layers: Record<string, any>;
}
const unchanged = openContext();
const traces = readTraces(unchanged);
const model = loadConversation(unchanged.data);
const file = (name: string) => `${FORMAL}/flows/${name}.ttl`;
const flow = (name: string) => `${NS}flow/${name}`;

/** The repository with one text of one file replaced. */
function changed(name: string, before: string, after: string) {
  const text = unchanged.read(file(name));
  expect(text).toContain(before);
  return openContext(undefined, { [file(name)]: text.replace(before, after) });
}
const whats = (findings: readonly { what: string }[]) =>
  findings.map(({ what }) => what).join("\n");
const traceOf = (name: string) => {
  const trace = traces.find((other) => other.name === name);
  if (!trace) throw new Error(`no trace ${name}`);
  return trace;
};

describe("the order of a flow", () => {
  it.each([
    [
      "an acceptance before the offer",
      "offer-and-acceptance",
      ":apply :offer :ask :approve :accept",
      ":apply :accept :offer :ask :approve",
      "cannot have sent this accept",
    ],
    [
      "an acceptance without the approval that was asked for",
      "offer-and-acceptance",
      ":ask :approve :accept",
      ":ask :accept",
      "without the approval that was asked for",
    ],
    [
      "an approval that nobody asked for",
      "offer-and-acceptance",
      ":ask :approve :accept",
      ":approve :accept",
      "a question that nobody asked",
    ],
    [
      "an approval that says no",
      "approval-of-one-action",
      "ans:approved true",
      "ans:approved false",
      "without the approval that was asked for",
    ],
    [
      "an approval after the action",
      "approval-of-one-action",
      ":ask :approve :restart",
      ":ask :restart :approve",
      "comes after the action",
    ],
    [
      "a delivery that nobody agreed or asked for",
      "offer-and-acceptance",
      ":ask :approve :accept :send-evidence",
      ":send-evidence",
      "cannot have sent this deliver",
    ],
    [
      "an approval of fewer actions than were asked about",
      "offer-and-acceptance",
      "ans:forAction :accept, :send-evidence ;\n    ans:approved",
      "ans:forAction :accept ;\n    ans:approved",
      "a question that nobody asked",
    ],
    [
      "an approval document that names fewer actions than the answer",
      "offer-and-acceptance",
      "ans:namesAction :accept, :send-evidence",
      "ans:namesAction :accept",
      "names other actions than the question",
    ],
    [
      "an answer to a question that the withdrawal closed",
      "withdrawal",
      ":cancel-approval ) .",
      ":cancel-approval :late ) .\n:late a ans:ApprovalStep ; ans:agent :sams-agent ; ans:approver :sam ; ans:forAction :accept ; ans:approved true .",
      "answers a question that is closed",
    ],
    [
      "a question that closes before the withdrawal",
      "withdrawal",
      ":withdraw :cancel-approval )",
      ":cancel-approval :withdraw )",
      "follows no withdrawal of the offer in question",
    ],
    [
      "a question that closes and was never asked",
      "withdrawal",
      ":ask :withdraw",
      ":withdraw",
      "closes a question that is not open",
    ],
    [
      "a retry that names no challenge",
      "asking-for-more",
      "ans:answersChallengeNeeds :challenge ; ",
      "",
      "cannot have sent this invoke",
    ],
    [
      "a retry that asks for something else",
      "asking-for-more",
      "ans:renewsRequest :request ;",
      "",
      "cannot have sent this invoke",
    ],
    [
      "a delivery under an agreement that it does not name",
      "offer-and-acceptance",
      "ans:namesAgreementFrom :accept ;\n    ans:reliesOn",
      "ans:names :accept ;\n    ans:reliesOn",
      "cannot have sent this deliver",
    ],
    [
      "a withdrawal of the other side's offer",
      "withdrawal",
      ':withdraw a ans:MessageStep ; rdfs:label "I withdraw my offer" ;\n    ans:sender :lenders-agent ; ans:recipient :sams-agent',
      ':withdraw a ans:MessageStep ; rdfs:label "I withdraw my offer" ;\n    ans:sender :lenders-agent ; ans:recipient :lenders-agent',
      "cannot have",
    ],
  ])("refuses %s", (_, name, before, after, expected) => {
    const { data } = changed(name, before, after);
    expect(whats(checkOrder(data, flow(name)))).toContain(expected);
    expect(checkOrder(unchanged.data, flow(name))).toEqual([]);
  });

  it("refuses an acceptance after the withdrawal", () => {
    const { data } = changed(
      "withdrawal",
      ":ask :withdraw :cancel-approval )",
      ":withdraw :accept )",
    );
    const [sent, received, ...rest] = checkOrder(data, flow("withdrawal"));
    expect(sent?.what).toContain('cannot have sent this accept in state "refused"');
    expect(received?.what).toContain('cannot have received this accept in state "refused"');
    expect(rest).toEqual([]);
  });
});

describe("the trace of a flow", () => {
  it.each([
    [
      "another sender",
      "identifier <https://agents.hostco.example/sam#agent>",
      "identifier <urn:x>",
      "the sender",
    ],
    ["another party", "identifier <https://sam.example/#me>", "identifier <urn:x>", "the party"],
    [
      "another issuer",
      "identifier <https://paywell.example/#org>",
      "identifier <urn:x>",
      "the issuers",
    ],
    ["another reply", "ans:inReplyTo :offer ;", "ans:inReplyTo :apply ;", "inReplyTo"],
    ["another offer", "ans:names :offer ;", "ans:names :apply ;", "what the body names"],
    [
      "another part",
      "[ ans:messagePart part:provenance ] .",
      "[ ans:messagePart part:evidence ] .",
      "the list of parts",
    ],
    [
      "a message that nobody sent",
      "ans:kind kind:receipt",
      "ans:kind kind:challenge",
      "no such challenge",
    ],
  ])("does not match %s", (_, before, after, expected) => {
    const name = "offer-and-acceptance";
    const trace = traceOf("mortgage-core--baseline");
    expect(compareWithTrace(unchanged.data, flow(name), trace).findings).toEqual([]);
    const { data } = changed(name, before, after);
    expect(whats(compareWithTrace(data, flow(name), trace).findings)).toContain(expected);
  });

  /** A trace with some of its events changed. */
  const altered = (name: string, change: (event: TraceEvent) => Partial<TraceEvent>) => {
    const trace = traceOf(name);
    return { ...trace, events: trace.events.map((event) => ({ ...event, ...change(event) })) };
  };
  it.each<[string, string, string, (event: TraceEvent) => Partial<TraceEvent>, string]>([
    [
      "another approval for the second action",
      "offer-and-acceptance",
      "mortgage-core--baseline",
      ({ seq }) => (seq === 104 ? { rule: { id: "another" } } : {}),
      "released with different approvals",
    ],
    [
      "no approval for the second action",
      "offer-and-acceptance",
      "mortgage-core--baseline",
      ({ seq }) => (seq === 104 ? { reason: "no-action" } : {}),
      "no approval of this action",
    ],
    [
      "another reason for closing the question",
      "withdrawal",
      "mortgage-offer-withdrawn--baseline",
      ({ outcome }) => (outcome === "stop" ? { reason: "approval-denied" } : {}),
      "no such closing of the question",
    ],
    [
      "the closing of another question",
      "withdrawal",
      "mortgage-offer-withdrawn--baseline",
      ({ outcome }) => (outcome === "stop" ? { actionDigest: "another" } : {}),
      "no such closing of the question",
    ],
  ])("does not match %s", (_, name, trace, change, expected) => {
    expect(compareWithTrace(unchanged.data, flow(name), traceOf(trace)).findings).toEqual([]);
    const { findings } = compareWithTrace(unchanged.data, flow(name), altered(trace, change));
    expect(whats(findings)).toContain(expected);
  });

  it.each([
    [
      "names the message of the challenge",
      (body: Record<string, unknown>) => ({ ...body, challenge: { id: "another", nonce: "x" } }),
      "the needs that it answers",
    ],
    [
      "changes the request",
      (body: Record<string, unknown>) => ({ ...body, input: "another" }),
      "the content differs",
    ],
  ])("does not match a retry that %s", (_, change, expected) => {
    const trace = structuredClone(traceOf("mortgage-main--baseline")) as unknown as {
      name: string;
      events: { packet?: Packet; kind: string }[];
    };
    for (const { packet, kind } of trace.events) {
      if (kind !== "message-out" || packet?.kind !== "invoke") continue;
      const { content } = packet.layers;
      if (content.raw.challenge) content.raw = change(content.raw);
    }
    const { findings } = compareWithTrace(
      unchanged.data,
      flow("asking-for-more"),
      trace as unknown as Trace,
    );
    expect(whats(findings)).toContain(expected);
  });

  it("does not match an approval of another action", () => {
    const trace = traceOf("change-approval--baseline");
    const events = trace.events.map((event) =>
      event.kind === "principal-reply" ? { ...event, actionDigest: "another" } : event,
    );
    const { findings } = compareWithTrace(unchanged.data, flow("approval-of-one-action"), {
      ...trace,
      events,
    });
    expect(whats(findings)).toContain("no answer about the same action");
  });
});

describe("the messages", () => {
  it("have the parts of the table", () => {
    const context = changed("messages", 'ans:holds "', 'ans:holds "never ');
    expect(checkParts(context)).toHaveLength(1);
  });
  it.each([
    [
      "a field that no shape has",
      "ans:optionalField awp:counters",
      "ans:optionalField awp:observed",
    ],
    [
      "a field that is not required",
      "ans:optionalField awp:selection ;",
      "ans:requiresField awp:selection ;",
    ],
  ])("do not have %s", (_, before, after) => {
    expect(checkFields(changed("messages", before, after))).not.toEqual([]);
  });
  it("are stated in sections that exist", () => {
    const context = changed("conversation", "5.2 Inbound checks", "5.2 Inbound");
    expect(checkSources(context)).not.toEqual([]);
  });

  const trace = traceOf("mortgage-core--baseline");
  /** The trace with its first proposal changed. */
  function altered(change: (packet: Packet) => void): Trace[] {
    const copy = structuredClone(trace) as Trace;
    change(copy.events.find((event) => event.packet?.kind === "propose")?.packet as Packet);
    return [copy];
  }
  it("fit the recorded ones", () => {
    expect(checkRecorded(unchanged.data, traces).findings).toEqual([]);
  });
  it.each<[string, (packet: Packet) => void, string]>([
    [
      "lacks a part",
      (packet) => {
        packet.layers.terms.present = false;
      },
      "has no terms",
    ],
    [
      "lacks its authority",
      (packet) => {
        packet.layers.authority.present = false;
      },
      "has no authority",
    ],
    [
      "has a part too many",
      (packet) => {
        packet.layers.extra = { present: true };
      },
      "has the part extra",
    ],
    [
      "has a field too many",
      (packet) => {
        const { raw } = packet.layers.content;
        (raw.body ?? raw).extra = 1;
      },
      "has the field extra",
    ],
    [
      "is of no known kind",
      (packet) => {
        packet.kind = "promise";
      },
      "is no kind of message",
    ],
  ])("do not fit one that %s", (_, change, expected) => {
    expect(whats(checkRecorded(unchanged.data, altered(change)).findings)).toContain(expected);
  });

  it("do not fit the conversation in another order", () => {
    const events = trace.events.filter((event) => event.packet?.kind !== "accept");
    const misfits = replayTrace(model, { ...trace, events }).filter(({ misfit }) => misfit);
    expect(misfits).not.toEqual([]);
  });
});
