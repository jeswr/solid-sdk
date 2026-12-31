// AUTHORED-BY Claude Opus 5.6
/** Every check of the flows fails when what it checks is changed. */
import { describe, expect, it } from "vitest";
import { openContext } from "../src/context.ts";
import { loadConversation } from "../src/flows/conversation.ts";
import { checkOrder, compareWithTrace } from "../src/flows/flow.ts";
import { checkFields, checkParts, checkRecorded, checkSources } from "../src/flows/messages.ts";
import {
  acknowledgement,
  challengePurpose,
  observations,
  readTraces,
  replayTrace,
  type Trace,
  type TraceEvent,
} from "../src/flows/traces.ts";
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
      "a question that the withdrawal leaves open",
      "withdrawal",
      ":withdraw :cancel-approval )",
      ":withdraw )",
      "stays open at the end",
    ],
    [
      "an action whose question and approval were left out",
      "approval-of-one-action",
      ":ask :approve :restart",
      ":restart",
      "without the approval that was asked for",
    ],
    ["no steps at all", "approval-of-one-action", ":ask :approve :restart", "", "has no steps"],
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
      "a stronger approval of a mandate that the request did not carry",
      "asking-for-more",
      "ans:asksToApprove :sams-mandate ;",
      'ans:asksToApprove :other .\n:other a ans:Document ; rdfs:label "Another mandate" ; ans:documentType ans:Mandate .\n:challenge',
      "which the request did not carry",
    ],
    [
      "a receipt that names two messages",
      "offer-and-acceptance",
      "ans:kind kind:receipt ;",
      "ans:kind kind:receipt ; ans:names :accept, :propose ;",
      "the body has one reference",
    ],
    [
      "a receipt with two references",
      "offer-and-acceptance",
      "ans:kind kind:receipt ;",
      "ans:kind kind:receipt ; ans:names :accept ;",
      "the body has one reference",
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
    [
      "an approval that was denied",
      "approval-of-one-action",
      "change-approval--baseline",
      ({ kind }) => (kind === "principal-reply" ? { approvalDecision: "deny" } : {}),
      "no answer about the same action with this decision",
    ],
    ...(
      [
        ["without an identifier", { rule: undefined }],
        ["of another agent", { agent: "another" }],
        ["in another run of the gate", { gateRun: 999 }],
        ["at another gate", { part: "inbound-gate" }],
      ] as const
    ).map(
      ([what, change]): [
        string,
        string,
        string,
        (event: TraceEvent) => Partial<TraceEvent>,
        string,
      ] => [
        `an approval ${what}`,
        "offer-and-acceptance",
        "mortgage-core--baseline",
        ({ reason }) => (reason === "approval-given" ? change : {}),
        "no approval of this action",
      ],
    ),
    [
      "a release in another run than the dispatch",
      "offer-and-acceptance",
      "mortgage-core--baseline",
      ({ kind, part, outcome }) =>
        kind === "decision" && part === "outbound-gate" && outcome === "go" ? { gateRun: 999 } : {},
      "no such action that went ahead",
    ],
    [
      "a release after the dispatch",
      "offer-and-acceptance",
      "mortgage-core--baseline",
      ({ kind, seq }) => (kind === "message-out" ? { seq: seq - 1000 } : {}),
      "no such action that went ahead",
    ],
    [
      "a question that another gate closed",
      "withdrawal",
      "mortgage-offer-withdrawn--baseline",
      ({ outcome }) => (outcome === "stop" ? { part: "inbound-gate" } : {}),
      "no such closing of the question",
    ],
    [
      "a challenge for something else than the mandate",
      "asking-for-more",
      "mortgage-main--baseline",
      ({ check, verdict }) =>
        check === "authority" && verdict === "ask-more" ? { check: "source" } : {},
      "the recorded challenge asks for: claim",
    ],
  ])("does not match %s", (_, name, trace, change, expected) => {
    expect(compareWithTrace(unchanged.data, flow(name), traceOf(trace)).findings).toEqual([]);
    const { findings } = compareWithTrace(unchanged.data, flow(name), altered(trace, change));
    expect(whats(findings)).toContain(expected);
  });

  it.each<[string, string]>([
    ["ans:names :request ;\n    ans:asks", "ans:names :ask-again ;\n    ans:asks"],
    ["ans:answersChallengeNeeds :challenge", "ans:answersChallengeNeeds :statement"],
    ["ans:renewsRequest :request", "ans:renewsRequest :statement"],
    ["ans:reliesOn :sams-mandate, :approval", "ans:inReplyTo :statement"],
  ])("does not match a step that names a later one: %s", (before, after) => {
    const { data } = changed("asking-for-more", before, after);
    const trace = traceOf("mortgage-main--baseline");
    expect(whats(compareWithTrace(data, flow("asking-for-more"), trace).findings)).toContain(
      "names no earlier step with a recorded message",
    );
  });

  it.each([
    [
      "names other needs",
      (body: Record<string, unknown>) => ({
        ...body,
        challenge: { ...(body.challenge as object), id: "another" },
      }),
      "the needs that it answers",
    ],
    [
      "echoes another nonce",
      (body: Record<string, unknown>) => ({
        ...body,
        challenge: { ...(body.challenge as object), nonce: "another" },
      }),
      "the nonce that it echoes",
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

describe("the recorded messages of one side", () => {
  const trace = traceOf("benefit-claim--baseline");
  const arrival = trace.events.find(({ kind }) => kind === "message-in") as TraceEvent;
  const admission = trace.events.find(
    ({ kind, outcome, messageId }) =>
      kind === "decision" && outcome === "admit" && messageId === arrival.messageId,
  ) as TraceEvent;
  /** The arrival with its header changed, in another run of the gate. */
  const other = (gateRun: number, header: object): TraceEvent => {
    const copy = structuredClone(arrival) as TraceEvent & { packet: Packet };
    Object.assign(copy.packet.layers.header.raw, header);
    return { ...copy, gateRun };
  };
  const from = (actor: string) => ({ from: { actor } });
  const seen = (...events: TraceEvent[]) => {
    const { events: found, unjoined } = observations({ name: "test", events });
    return { found: [...found.values()].flat().map(({ event }) => event), unjoined };
  };

  it("joins a late admission to the arrival of its own run", () => {
    const { found, unjoined } = seen(arrival, other(77, from("urn:other")), admission);
    expect(unjoined).toEqual([]);
    expect(found).toHaveLength(1);
    expect(found[0]?.peer).not.toBe("urn:other");
  });
  it("reports an admission that fits two arrivals or none", () => {
    const { gateRun: _run, ...withoutRun } = admission;
    expect(seen(arrival, other(77, from("urn:other")), withoutRun).unjoined).toHaveLength(1);
    expect(seen(arrival, withoutRun).unjoined).toEqual([]);
    expect(seen(admission).unjoined).toHaveLength(1);
    // Nor does one with another digest.
    const digested = { ...arrival, messageDigest: "sha256:another" };
    expect(seen(digested, admission).unjoined).toHaveLength(1);
    expect(seen(digested, withoutRun).unjoined).toHaveLength(1);
    // An arrival in another run than that of the admission does not count.
    expect(seen(other(77, {}), admission).unjoined).toHaveLength(1);
  });
  it("takes the purpose of a challenge from the run that judged the request before it", () => {
    const main = traceOf("mortgage-main--baseline");
    const challenge = main.events.find(
      ({ kind, packet }) => kind === "message-out" && packet?.kind === "challenge",
    ) as TraceEvent;
    expect(challengePurpose(main, challenge)).toBe("mandate-approval");
    const { ref } = (challenge as TraceEvent & { packet: Packet }).packet.layers.content.raw;
    const elsewhere = main.events.map((event) => {
      if (event.kind !== "message-in" || event.messageId !== ref) return event;
      const copy = structuredClone(event) as TraceEvent & { packet: Packet };
      copy.packet.layers.header.raw.conversation = "urn:another";
      return copy;
    });
    expect(challengePurpose({ ...main, events: elsewhere }, challenge)).toBeUndefined();
    const twice = main.events.flatMap((event) =>
      event.kind === "check" && event.verdict === "ask-more"
        ? [event, { ...event, check: "source" }]
        : [event],
    );
    expect(challengePurpose({ ...main, events: twice }, challenge)).toBeUndefined();
    const unsettled = compareWithTrace(unchanged.data, flow("asking-for-more"), {
      ...main,
      events: twice,
    });
    expect(unsettled.findings).toEqual([]);
    expect(whats(unsettled.unchecked)).toContain("what the challenge asks for");
    const later = main.events.map((event) =>
      event.messageId === ref ? { ...event, seq: event.seq + 1000 } : event,
    );
    expect(challengePurpose({ ...main, events: later }, challenge)).toBeUndefined();
  });
  it("takes a reply for one about an unadmitted message only in the same conversation", () => {
    const refused = { ...admission, outcome: "refuse" };
    const reply = (conversation: string, to: unknown): TraceEvent => {
      const copy = structuredClone(arrival) as TraceEvent & { packet: Packet };
      Object.assign(copy.packet.layers.header.raw, { id: "urn:reply", conversation, to });
      copy.packet.layers.content.raw = { ref: arrival.messageId };
      return { ...copy, kind: "message-out", messageId: "urn:reply" };
    };
    const { conversation, from: sender } = (arrival as TraceEvent & { packet: Packet }).packet
      .layers.header.raw;
    const about = (...events: TraceEvent[]) => seen(...events).found[0]?.unadmitted?.id;
    expect(about(arrival, refused, reply(conversation, sender))).toBe(arrival.messageId);
    expect(about(arrival, refused, reply("urn:another", sender))).toBeUndefined();
    expect(about(arrival, refused, reply(conversation, { actor: "urn:x" }))).toBeUndefined();
    expect(about(arrival, reply(conversation, sender))).toBeUndefined();
  });

  it("leaves out the provisional answer to an acceptance while another one waits", () => {
    const recorded = traceOf("mortgage-core--baseline");
    const accept = recorded.events.find(
      ({ kind, packet }) => kind === "message-in" && packet?.kind === "accept",
    ) as TraceEvent & { packet: Packet };
    const { conversation, from, to } = accept.packet.layers.header.raw;
    const { agent, part } = accept;
    const run = 9_001;
    const second = structuredClone(accept);
    second.packet.layers.header.raw.id = "urn:second";
    const answer = structuredClone(accept);
    answer.packet.kind = "indeterminate";
    Object.assign(answer.packet.layers.header.raw, {
      id: "urn:answer",
      conversation,
      from: to,
      to: from,
    });
    const events = (
      reason: string,
      inReplyTo: string | undefined = undefined,
      ref = "urn:second",
    ): TraceEvent[] => {
      Object.assign(answer.packet.layers.header.raw, { inReplyTo });
      answer.packet.layers.content.raw = { ref, reason };
      const gate = { seq: 2, agent, part: "inbound-gate", gateRun: run };
      return [
        { ...second, seq: 1, messageId: "urn:second", gateRun: run },
        { ...gate, kind: "check", check: "conversation", verdict: "indeterminate", reason },
        { ...gate, kind: "decision", messageId: "urn:second", outcome: "refuse", reason },
        { ...answer, seq: 3, part, kind: "message-out", messageId: "urn:answer" },
        { ...answer, seq: 4, agent: "other", messageId: "urn:answer", gateRun: 1 },
        {
          ...gate,
          seq: 5,
          agent: "other",
          gateRun: 1,
          kind: "decision",
          messageId: "urn:answer",
          outcome: "admit",
        },
      ];
    };
    // The header may name the acceptance too. The body says which one the answer is about.
    for (const link of [undefined, "urn:second"])
      expect(seen(...events("missing-context", link))).toEqual({ found: [], unjoined: [] });
    // An answer that is bound to another message stays in.
    expect(seen(...events("missing-context", "urn:other")).found).not.toEqual([]);
    expect(seen(...events("missing-context", undefined, "urn:other")).found).not.toEqual([]);
    // Any other answer of this kind stays in, at both sides.
    expect(seen(...events("lookup-failed")).found.map(({ kind }) => kind)).toEqual([
      "indeterminate",
      "indeterminate",
    ]);
  });

  it.each([
    ["names the acceptance", { ref: "a", activity: "g", outcome: "completed" }, undefined, true],
    ["also answers it", { ref: "a", activity: "g", outcome: "completed" }, "a", true],
    ["answers something else", { ref: "a", activity: "g", outcome: "completed" }, "d", false],
    ["says it was not done", { ref: "a", activity: "g", outcome: "not-executed" }, "a", false],
    ["is uncertain", { ref: "a", activity: "g", outcome: "uncertain" }, undefined, false],
    ["names the agreement", { ref: "g", activity: "g", outcome: "completed" }, "a", false],
    ["reports on a delivery", { ref: "g", activity: "d", outcome: "completed" }, "a", false],
    ["names no activity", { ref: "a", outcome: "completed" }, undefined, false],
  ])("a receipt that %s", (_, body, inReplyTo, yes) => {
    expect(acknowledgement(body, inReplyTo)).toEqual(
      yes ? { agreement: "g", acceptance: "a" } : undefined,
    );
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

  it("leave a receipt about something unknown unchecked", () => {
    const ref = (value: string) => (event: TraceEvent) => {
      if (event.packet?.kind !== "receipt") return event;
      const copy = structuredClone(event) as TraceEvent & { packet: Packet };
      copy.packet.layers.content.raw.ref = value;
      return copy;
    };
    const about = { ...trace, events: trace.events.map(ref("urn:something-else")) };
    const sides = replayTrace(model, about);
    expect(sides.filter(({ misfit }) => misfit)).toEqual([]);
    expect(sides.some(({ unchecked }) => unchecked > 0)).toBe(true);
    expect(replayTrace(model, trace).every(({ unchecked }) => unchecked === 0)).toBe(true);
  });
  it("do not fit the conversation in another order", () => {
    const events = trace.events.filter((event) => event.packet?.kind !== "accept");
    const misfits = replayTrace(model, { ...trace, events }).filter(({ misfit }) => misfit);
    expect(misfits).not.toEqual([]);
  });
});
