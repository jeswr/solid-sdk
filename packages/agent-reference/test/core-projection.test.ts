// AUTHORED-BY Claude Opus 5.6
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { spawnSync } from "child_process";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "fs";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { tmpdir } from "os";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { join } from "path";
import { describe, expect, it } from "vitest";
import permitted from "../conformance/core-permitted-reasons.json" with { type: "json" };
import { digestOf } from "../src/core/canonical.js";
import { CORE_REASON_CODES } from "../src/core/types.js";
import {
  checkPermittedReasons,
  type PermittedReasons,
  projectCore,
} from "../src/engine/core-projection.js";
import { verifyCoreRecord } from "../src/engine/core-record.js";
import { loadCase } from "../src/engine/load.js";
import { runScenario } from "../src/engine/run.js";
import { CONFIG_PUBLIC } from "../src/profile/configurations.js";
import { PACKET_LAYERS, type TraceEvent } from "../src/trace/types.js";

const reviewed = permitted as PermittedReasons;
type Raw = Partial<Record<(typeof PACKET_LAYERS)[number], unknown>>;

function packet(id: string, kind: string, raw: Raw) {
  return {
    id,
    from: "Ada's agent",
    to: "The shop's agent",
    kind,
    carriage: { suite: "direct-http", summary: "" },
    layers: Object.fromEntries(
      PACKET_LAYERS.map((layer) => [
        layer,
        {
          present: layer === "header" || raw[layer] !== undefined,
          summary: "",
          raw: layer === "header" ? { id, ...(raw.header as object) } : raw[layer],
          ...(layer === "header" ? { digest: `sha-256:${id}` } : {}),
        },
      ]),
    ),
  };
}
/** The shop answers Ada's agent, or another party. */
const replies = (reason: string, inReplyTo?: string, to = "Ada's agent", header: object = {}) => ({
  agent: "shop",
  part: "transport",
  kind: "message-out",
  packet: {
    ...packet("urn:m:9", "refuse", {
      header: { ...(inReplyTo ? { inReplyTo } : {}), ...header },
      content: { reason },
    }),
    from: "The shop's agent",
    to,
  },
});
const project = (events: object[]) =>
  projectCore({
    scenario: { id: "example", title: "" },
    configuration: { id: "baseline", layers: {} as never },
    events: events.map((e, i) => ({ seq: i + 1, step: 1, caption: "", ...e })) as TraceEvent[],
  });
const ada = { agent: "ada", part: "outbound-gate" };
const of = { actionDigest: "sha-256:x" };
const shop = { agent: "shop", part: "inbound-gate" };
const hold = { ...ada, kind: "decision", outcome: "ask-principal", actionDigest: "sha-256:x" };

describe("projectCore", () => {
  it("replaces identifiers and digests, and leaves out only what the document lists", () => {
    const terms = { price: 10 };
    const { messages, gaps } = project([
      {
        ...ada,
        kind: "message-out",
        packet: packet("urn:m:1", "propose", {
          header: {
            createdAt: "2026-01-01T00:00:00Z",
            expiresAt: "2026-01-02T00:00:00Z",
            proof: { alg: "EdDSA", kid: "key-1" },
          },
          content: { terms },
          terms,
        }),
      },
      {
        agent: "shop",
        part: "transport",
        kind: "message-out",
        packet: packet("urn:m:2", "challenge", {
          header: { inReplyTo: "urn:m:1" },
          content: {
            reason: "stale-data",
            needs: { digest: digestOf(terms), message: "sha-256:urn:m:1", actorKid: "key-2" },
          },
        }),
      },
    ]);
    expect(messages[0]?.content.header).toEqual({
      id: "ada#sent-1",
      expiresAt: "2026-01-02T00:00:00Z",
      proof: { alg: "EdDSA" },
    });
    expect(messages[1]).toMatchObject({ key: "shop#sent-1", answers: "ada#sent-1" });
    expect(messages[1]?.content.content).toEqual({
      needs: {
        digest: { digestOf: "ada#sent-1/terms" },
        message: { digestOf: "ada#sent-1" },
        actorKid: "key-2",
      },
    });
    expect(gaps).toEqual([{ gap: "unnamed-key", subject: "key-2" }]);
  });

  it.each([
    "stopped-by-principal",
    "status-withdrawn",
  ])("projects a closed question with %s and ignores a late yes", (reason) => {
    const { reasons, approvals } = project([
      { ...hold, gateRun: 1, reason: "approval-required" },
      { ...hold, gateRun: 2, outcome: "stop", reason },
      {
        agent: "ada",
        part: "principal",
        kind: "principal-reply",
        actionDigest: "sha-256:x",
        approvalDecision: "approve",
      },
    ]);
    expect(reasons.at(-1)).toMatchObject({ code: reason, notEstablished: [reason] });
    expect(approvals.some((a) => a.reply === "approve")).toBe(false);
  });
  it("gives a held action two outcomes and one approval", () => {
    const { outcomes, approvals, reasons, actions } = project([
      {
        ...ada,
        ...of,
        kind: "check",
        gateRun: 1,
        verdict: "ask-principal",
        reason: "approval-required",
      },
      { ...hold, gateRun: 1, reason: "approval-required" },
      {
        agent: "ada",
        part: "principal",
        kind: "principal-reply",
        actionDigest: "sha-256:x",
        approvalDecision: "deny",
      },
      { ...hold, gateRun: 2, outcome: "stop", reason: "approval-denied" },
    ]);
    expect(outcomes).toEqual([{ subject: "ada#action-1", outcome: ["ask-principal", "stop"] }]);
    expect(approvals).toEqual([{ subject: "ada#action-1", reply: "deny" }]);
    expect(actions).toEqual([{ key: "ada#action-1" }]);
    expect(reasons).toEqual([
      {
        subject: "ada#action-1",
        at: "ask-principal",
        code: "approval-required",
        notEstablished: ["approval-required"],
      },
      {
        subject: "ada#action-1",
        at: "stop",
        code: "approval-denied",
        notEstablished: ["approval-denied"],
      },
    ]);
  });

  it("judges a renewed evaluation by its own checks", () => {
    const check = {
      ...ada,
      ...of,
      kind: "check",
      verdict: "ask-principal",
      reason: "approval-required",
    };
    const reply = {
      agent: "ada",
      part: "principal",
      kind: "principal-reply",
      actionDigest: "sha-256:x",
    };
    const stop = { ...hold, gateRun: 2, outcome: "stop", reason: "approval-required" };
    const last = (events: object[]) => project(events).reasons.at(-1)?.notEstablished;
    const asked = [
      { ...check, gateRun: 1 },
      { ...hold, gateRun: 1, reason: "approval-required" },
    ];
    // The approval was given, so its absence no longer explains anything.
    const given = [...asked, { ...reply, approvalDecision: "approve" }];
    expect(last([...given, stop])).toEqual([]);
    const passed = {
      ...ada,
      ...of,
      kind: "check",
      gateRun: 2,
      verdict: "pass",
      reason: "within-limits",
    };
    expect(last([...given, passed, stop])).toEqual([]);
    // A new check can find it missing again, such as when it has expired.
    expect(last([...given, { ...check, gateRun: 2 }, stop])).toEqual(["approval-required"]);
  });

  it("reports a refusal, a stop or a reply that gives no reason", () => {
    const { gaps } = project([
      {
        agent: "shop",
        part: "transport",
        kind: "message-in",
        gateRun: 1,
        packet: packet("urn:m:1", "propose", {}),
      },
      { ...shop, kind: "decision", gateRun: 1, messageId: "urn:m:1", outcome: "refuse" },
      {
        agent: "shop",
        part: "transport",
        kind: "message-out",
        packet: packet("urn:m:2", "refuse", {
          header: { inReplyTo: "urn:m:1" },
          content: { ref: "urn:m:1" },
        }),
      },
      { ...hold, outcome: "stop" },
    ]);
    expect(gaps.filter((g) => g.gap === "no-reason").map((g) => g.subject)).toEqual([
      "shop#received-1",
      "ada#action-1",
      "shop#sent-1",
    ]);
  });

  it("takes the reason of a reply only from the message it answers", () => {
    const received = (id: string, gateRun: number, reason: string) => [
      {
        agent: "shop",
        part: "transport",
        kind: "message-in",
        gateRun,
        packet: packet(id, "propose", {}),
      },
      { ...shop, kind: "check", gateRun, messageId: id, verdict: "fail", reason },
      { ...shop, kind: "decision", gateRun, messageId: id, outcome: "refuse", reason },
    ];
    const reply = (inReplyTo?: string) => replies("stale-data", inReplyTo);
    const shown = (inReplyTo?: string) =>
      project([
        ...received("urn:m:1", 1, "bad-signature"),
        ...received("urn:m:2", 2, "stale-data"),
        reply(inReplyTo),
      ]).reasons.at(-1)?.notEstablished;
    expect(shown("urn:m:2")).toEqual(["stale-data"]);
    expect(shown("urn:m:1")).toEqual(["bad-signature"]);
    expect(shown("urn:m:404")).toEqual([]);
    expect(shown()).toEqual([]);
  });

  it("reads an outbound ask-more as stop, and reports a hold nobody answered", () => {
    expect(project([{ ...hold, outcome: "ask-more" }]).outcomes[0]?.outcome).toEqual(["stop"]);
    expect(project([hold]).gaps).toContainEqual({ gap: "hold-open", subject: "ada#action-1" });
  });

  it("gives a held message no outcome until its evaluation ends", () => {
    const received = {
      agent: "shop",
      part: "transport",
      kind: "message-in",
      gateRun: 1,
      packet: packet("urn:m:1", "propose", {}),
    };
    const held = { ...shop, kind: "decision", gateRun: 1, messageId: "urn:m:1" };
    const open = project([received, { ...held, outcome: "ask-principal" }]);
    expect(open.outcomes).toEqual([{ subject: "shop#received-1", outcome: [] }]);
    expect(open.approvals).toEqual([{ subject: "shop#received-1" }]);
    const ended = project([
      received,
      { ...held, outcome: "ask-principal" },
      { ...held, outcome: "refuse", reason: "approval-denied" },
    ]);
    expect(ended.outcomes).toEqual([{ subject: "shop#received-1", outcome: ["refuse"] }]);
  });
});

/** The shop takes in a message, and what its packet and gate run say about it. */
const arrives = (id: string, gateRun: number, raw: Raw = {}, digest = `sha-256:${id}`) => {
  const header = { from: { actor: "urn:ada:agent" }, proof: { alg: "EdDSA" } };
  const own = packet(id, "propose", {
    ...raw,
    header: { ...header, ...(raw.header as object) },
  });
  Object.assign(own.layers.header ?? {}, { digest });
  return { agent: "shop", part: "transport", kind: "message-in", gateRun, packet: own };
};
const refused = (id: string, gateRun: number, reason: string, more: object = {}) => ({
  ...shop,
  kind: "decision",
  gateRun,
  messageId: id,
  outcome: "refuse",
  reason,
  ...more,
});

describe("what a projection links by", () => {
  const failed = { ...shop, kind: "check", gateRun: 1, verdict: "fail", reason: "stale-data" };
  const M = "urn:m:1";
  const digest = `sha-256:${M}`;
  const changed = arrives(M, 1, {}, "sha-256:changed");
  const admitted = (gateRun: number) => ({
    ...shop,
    kind: "decision",
    gateRun,
    messageId: M,
    outcome: "admit",
  });

  // A check is linked when it occurs, to the one message it can be about.
  it.each<[string, object[], string[]]>([
    ["it names nothing and one message is in hand", [arrives(M, 1), failed], ["stale-data"]],
    ["it names the message", [arrives(M, 1), { ...failed, messageId: M }], ["stale-data"]],
    [
      "it names the message and its digest",
      [arrives(M, 1), { ...failed, messageId: M, messageDigest: digest }],
      ["stale-data"],
    ],
    ["it names another message", [arrives(M, 1), { ...failed, messageId: "urn:m:2" }], []],
    [
      "it names other content",
      [arrives(M, 1), { ...failed, messageId: M, messageDigest: "sha-256:other" }],
      [],
    ],
    ["it names an action", [arrives(M, 1), { ...failed, actionDigest: "sha-256:x" }], []],
    ["it was made in another run of the gate", [arrives(M, 1), { ...failed, gateRun: 2 }], []],
    ["it was made by another agent", [arrives(M, 1), { ...failed, agent: "ada" }], []],
    ["it came before the message", [failed, arrives(M, 1)], []],
    ["it names the message before that arrives", [{ ...failed, messageId: M }, arrives(M, 1)], []],
    ["the trace does not show the message", [failed], []],
    [
      "it names nothing and two messages are in hand",
      [arrives("urn:m:2", 1), arrives(M, 1), failed],
      [],
    ],
    [
      "it names one of two messages in hand",
      [arrives("urn:m:2", 1), arrives(M, 1), { ...failed, messageId: M }],
      ["stale-data"],
    ],
    [
      "it names an identifier that two messages in hand share",
      [changed, arrives(M, 1), { ...failed, messageId: M }],
      [],
    ],
    [
      "it names that identifier and one digest",
      [changed, arrives(M, 1), { ...failed, messageId: M, messageDigest: digest }],
      ["stale-data"],
    ],
    [
      "it names that identifier and the other digest",
      [changed, arrives(M, 1), { ...failed, messageId: M, messageDigest: "sha-256:changed" }],
      [],
    ],
  ])("links a check when it can: %s", (_, before, expected) => {
    const { reasons } = project([
      ...before,
      refused(M, 1, "stale-data", { messageDigest: digest }),
    ]);
    expect(reasons.map((r) => r.notEstablished)).toEqual([expected]);
  });

  it("does not give a check to a changed copy that arrives after it", () => {
    const conflict = { ...failed, gateRun: 2, reason: "replay-conflict" };
    const copy = arrives(M, 2);
    const other = arrives(M, 2, {}, "sha-256:changed");
    const run = (...events: object[]) =>
      project([arrives(M, 1), admitted(1), ...events, refused(M, 2, "replay-conflict")]);
    expect(run(copy, other, conflict).reasons[0]?.notEstablished).toEqual(["replay-conflict"]);
    for (const early of [conflict, { ...conflict, messageId: M }]) {
      const { reasons, outcomes } = run(copy, early, other);
      expect(reasons).toEqual([
        { subject: "shop#received-3", at: "refuse", code: "replay-conflict", notEstablished: [] },
      ]);
      expect(outcomes[1]).toMatchObject({ outcome: [], repeats: "shop#received-1" });
    }
  });

  it("reports a decision that could be about either of two messages", () => {
    const { outcomes, gaps } = project([changed, arrives(M, 1), refused(M, 1, "stale-data")]);
    expect(outcomes.map((o) => o.outcome)).toEqual([[], []]);
    expect(gaps).toEqual([
      { gap: "unplaced-decision", subject: "shop@3" },
      { gap: "no-outcome", subject: "shop#received-1" },
      { gap: "no-outcome", subject: "shop#received-2" },
    ]);
  });

  it("points an identical copy to the first answer, with no outcome or reason of its own", () => {
    for (const first of [admitted(1), refused(M, 1, "stale-data")]) {
      const { outcomes, reasons, gaps } = project([
        arrives(M, 1),
        first,
        arrives(M, 2),
        arrives(M, 3),
      ]);
      expect(outcomes).toEqual([
        { subject: "shop#received-1", outcome: [first.outcome] },
        { subject: "shop#received-2", outcome: [], repeats: "shop#received-1" },
        { subject: "shop#received-3", outcome: [], repeats: "shop#received-1" },
      ]);
      expect(reasons).toHaveLength(first.outcome === "admit" ? 0 : 1);
      expect(gaps).toEqual([]);
    }
  });

  it("gives a copy that is evaluated its own outcome, or that of the message still held", () => {
    // A copy that comes after the time window is refused like any late message (CORE-IN-2a).
    const late = project([arrives(M, 1), admitted(1), arrives(M, 2), refused(M, 2, "expired")]);
    expect(late.outcomes).toEqual([
      { subject: "shop#received-1", outcome: ["admit"] },
      { subject: "shop#received-2", outcome: ["refuse"] },
    ]);
    const held = { ...shop, kind: "decision", gateRun: 1, outcome: "ask-principal" };
    const renewed = project([arrives(M, 1), held, arrives(M, 2), admitted(2)]);
    expect(renewed.outcomes).toEqual([
      { subject: "shop#received-1", outcome: ["admit"] },
      { subject: "shop#received-2", outcome: [], repeats: "shop#received-1" },
    ]);
    expect(renewed.gaps.map(({ gap }) => gap)).toEqual(["approval-content"]);
  });

  it("reports a message that has a decision and no content", () => {
    const stated = [{}, { messageDigest: digest }, { messageId: undefined, messageDigest: digest }];
    for (const outcome of ["admit", "refuse"])
      for (const more of stated) {
        const { outcomes, gaps } = project([refused(M, 1, "malformed", { outcome, ...more })]);
        expect(outcomes).toEqual([{ subject: "shop#received-1", outcome: [outcome] }]);
        expect(gaps).toEqual([{ gap: "no-packet", subject: "shop#received-1" }]);
      }
  });

  // An identical copy has the replay key and the digest of the first (CORE-IN-2a).
  const signed = arrives(M, 1);
  const open = arrives(M, 1, { header: { configuration: CONFIG_PUBLIC, proof: undefined } });
  open.packet.kind = "describe";
  const again = (first: typeof signed, change: (own: typeof signed) => void = () => {}) => {
    const own = structuredClone(first);
    own.gateRun = 2;
    change(own);
    return own;
  };
  const header = (own: typeof signed) => own.packet.layers.header?.raw as Record<string, unknown>;
  it.each<[string, object[], boolean]>([
    ["the same sender sends it again", [signed, admitted(1), again(signed)], true],
    ["a public request comes again", [open, admitted(1), again(open)], true],
    [
      "a public request comes again from someone else",
      [
        open,
        admitted(1),
        again(open, (own) => {
          own.packet.from = "Someone else";
        }),
      ],
      true,
    ],
    [
      "another actor sends it",
      [
        signed,
        admitted(1),
        again(signed, (own) => {
          header(own).from = { actor: "urn:mallory:agent" };
        }),
      ],
      false,
    ],
    [
      "the trace names another sender",
      [
        signed,
        admitted(1),
        again(signed, (own) => {
          own.packet.from = "Someone else";
        }),
      ],
      false,
    ],
    [
      "it comes with no proof of who sent it",
      [
        signed,
        admitted(1),
        again(signed, (own) => {
          delete header(own).proof;
        }),
      ],
      false,
    ],
    ["a public request has its identifier and digest", [signed, admitted(1), again(open)], false],
    ["a signed message has those of a public request", [open, admitted(1), again(signed)], false],
    ["its content differs", [signed, admitted(1), arrives(M, 2, {}, "sha-256:changed")], false],
    ["its identifier differs", [signed, admitted(1), arrives("urn:m:2", 2, {}, digest)], false],
    [
      "the integrity of the first was not established",
      [
        signed,
        { ...failed, check: "integrity", reason: "bad-signature" },
        refused(M, 1, "bad-signature"),
        again(signed),
      ],
      false,
    ],
    [
      "the first was refused for another reason",
      [signed, { ...failed, check: "fitness" }, refused(M, 1, "stale-data"), again(signed)],
      true,
    ],
  ])("takes a delivery for an identical retry only when it is one: %s", (_, events, retry) => {
    const { outcomes, gaps } = project(events);
    expect(outcomes[1]).toEqual({
      subject: "shop#received-2",
      outcome: [],
      ...(retry ? { repeats: "shop#received-1" } : {}),
    });
    expect(gaps).toEqual(retry ? [] : [{ gap: "no-outcome", subject: "shop#received-2" }]);
  });

  // A reply explains the latest evaluated delivery of the message it answers.
  const evaluated = (gateRun: number, reason: string, sent: object = arrives(M, gateRun)) => [
    sent,
    { ...failed, gateRun, reason },
    refused(M, gateRun, reason),
  ];
  const stale = evaluated(1, "stale-data");
  const other = arrives(M, 2, { header: { from: { actor: "urn:mallory:agent" } } });
  other.packet.from = "Someone else";
  it.each<[string, object[], object, string[]]>([
    ["there is one delivery", stale, replies("stale-data", M), ["stale-data"]],
    [
      "a late copy was refused on its own",
      [...stale, ...evaluated(2, "expired")],
      replies("expired", M),
      ["expired"],
    ],
    [
      "a copy was not evaluated",
      [...stale, arrives(M, 2), arrives(M, 3)],
      replies("stale-data", M),
      ["stale-data"],
    ],
    [
      "a changed copy was refused",
      [...stale, ...evaluated(2, "replay-conflict", arrives(M, 2, {}, "sha-256:changed"))],
      replies("replay-conflict", M),
      ["replay-conflict"],
    ],
    [
      "someone else used the same identifier later",
      [...stale, ...evaluated(2, "expired", other)],
      replies("stale-data", M, "Ada's agent", { to: { actor: "urn:ada:agent" } }),
      ["stale-data"],
    ],
    [
      "the reply is to that other party",
      [...stale, ...evaluated(2, "expired", other)],
      replies("expired", M, "Someone else"),
      ["expired"],
    ],
    [
      "a changed copy was refused, and then the first came again",
      [
        ...stale,
        replies("stale-data", M),
        ...evaluated(2, "replay-conflict", arrives(M, 2, {}, "sha-256:changed")),
        arrives(M, 3),
      ],
      replies("stale-data", M),
      ["stale-data"],
    ],
    ["the reply is to someone who sent nothing", stale, replies("stale-data", M, "Nobody"), []],
    [
      "the header names an actor who sent nothing",
      stale,
      replies("stale-data", M, "Ada's agent", { to: { actor: "urn:nobody" } }),
      [],
    ],
    ["the message has no decision", [arrives(M, 1), failed], replies("stale-data", M), []],
  ])("explains a reply by the latest delivery it can answer: %s", (_, before, reply, expected) => {
    // What is decided after the reply explains nothing about it.
    const { reasons } = project([...before, reply, ...evaluated(9, "terms-incompatible")]);
    const replied = reasons.filter(({ at, code }) => at === "reply" && code !== undefined);
    expect(replied.at(-1)?.notEstablished).toEqual(expected);
  });

  it("credits a reply with no stopped action, which no trace links to it", () => {
    const from = { actor: "urn:ada:agent", onBehalfOf: "urn:ada" };
    const scope = { conversation: "urn:c:1", operation: "urn:op:1", recipient: "urn:ada" };
    const stopped = (actionDigest: string, reason: string, target: string) =>
      ["check", "decision"].map((kind) => ({
        agent: "shop",
        part: "outbound-gate",
        kind,
        gateRun: actionDigest,
        verdict: "fail",
        reason,
        ...(kind === "decision" ? { outcome: "stop" } : {}),
        actionDigest,
        actionScope: { action: "use", target, evidence: [], ...scope },
      }));
    const run = (...actions: object[]) =>
      project([
        arrives(M, 1, {
          header: { conversation: "urn:c:1", from },
          content: { operation: { id: "urn:op:1" } },
        }),
        admitted(1),
        ...actions,
        replies("limit-exceeded", M),
      ]).reasons;
    const one = stopped("sha-256:x", "not-authorised", "urn:t:1");
    const two = stopped("sha-256:y", "limit-exceeded", "urn:t:2");
    for (const actions of [two, [...one, ...two], [...two, ...one]]) {
      const reasons = run(...actions);
      expect(reasons.at(-1)).toMatchObject({ subject: "shop#sent-1", notEstablished: [] });
      // The stopped actions keep their own reasons.
      expect(reasons.at(0)?.notEstablished).toEqual([reasons.at(0)?.code]);
    }
  });

  // A question, and its answer, are linked to the one thing they can be about.
  const rule = { id: "urn:rule:1", text: "Ask first." };
  const question = (more: object = {}, agent = "shop") => ({
    agent,
    part: "principal",
    kind: "ask-principal",
    rule,
    ...more,
  });
  const says = (actionDigest: string, approvalDecision = "deny", agent = "shop") => ({
    agent,
    part: "principal",
    kind: "principal-reply",
    actionDigest,
    approvalDecision,
  });
  const A = { actionDigest: "sha-256:a" };
  const heldMessage = (id = M, gateRun = 1) => [
    arrives(id, gateRun),
    { ...shop, kind: "decision", gateRun, messageId: id, outcome: "ask-principal" },
  ];
  const heldAction = (own = A) => ({ ...hold, ...own, agent: "shop" });
  const message = { subject: "shop#received-1" };
  const action = { subject: "shop#action-1" };
  const asked = { rule: rule.id };
  const statement = { id: "urn:claim:1", issuer: "urn:someone" };
  const claim = { messageId: statement.id, messageDigest: digestOf(statement) };
  it.each<[string, object[], object[], number]>([
    [
      "the digest asked about comes back",
      [...heldMessage(), question(A), says("sha-256:a")],
      [{ ...message, ...asked, reply: "deny" }],
      0,
    ],
    [
      "another digest comes back",
      [...heldMessage(), question(A), says("sha-256:b")],
      [{ ...message, ...asked }],
      1,
    ],
    [
      "the question gave no digest",
      [...heldMessage(), question(), says("sha-256:a")],
      [{ ...message, ...asked }],
      1,
    ],
    [
      "a question names the held message",
      [...heldMessage(), question({ messageId: M, messageDigest: digest })],
      [{ ...message, ...asked }],
      0,
    ],
    [
      "a question names a message that arrived earlier",
      [...heldMessage(), arrives("urn:m:2", 2), question({ messageId: M, messageDigest: digest })],
      [{ ...message, ...asked }],
      0,
    ],
    [
      "a question names other content of the held message",
      [...heldMessage(), question({ messageId: M, messageDigest: "sha-256:other" })],
      [message],
      1,
    ],
    [
      "a question names nothing and two messages wait",
      [...heldMessage(), ...heldMessage("urn:m:2", 2), question()],
      [message, { subject: "shop#received-2" }],
      1,
    ],
    [
      "each question follows its own hold",
      [...heldMessage(), question(A), ...heldMessage("urn:m:2", 2), question(), says("sha-256:a")],
      [
        { ...message, ...asked, reply: "deny" },
        { subject: "shop#received-2", ...asked },
      ],
      0,
    ],
    ["nothing waits", [arrives(M, 1), admitted(1), question(A), says("sha-256:a")], [], 2],
    [
      "a held action is asked about and answered",
      [heldAction(), question(A), says("sha-256:a", "approve")],
      [{ ...action, ...asked, reply: "approve" }],
      0,
    ],
    [
      "a question names another action than the one held",
      [heldAction(), question({ actionDigest: "sha-256:b" })],
      [action],
      1,
    ],
    [
      "an answer names another action than the one held",
      [heldAction(), question(A), says("sha-256:b")],
      [{ ...action, ...asked }],
      1,
    ],
    [
      "two people are asked about one action",
      [heldAction(), question(A), question(A), says("sha-256:a", "approve")],
      [
        { ...action, ...asked, reply: "approve" },
        { ...action, ...asked },
      ],
      0,
    ],
    [
      "a question about a statement goes to the message that carried it",
      [
        arrives(M, 1, { evidence: [statement] }),
        arrives("urn:m:2", 2),
        heldAction(),
        question(claim),
      ],
      [{ ...message, ...asked }, action],
      0,
    ],
    [
      "no message carried that statement",
      [arrives(M, 1, { evidence: [{ ...statement, issuer: "urn:other" }] }), question(claim)],
      [],
      1,
    ],
    [
      "two messages carried it",
      [
        arrives(M, 1, { evidence: [statement] }),
        arrives("urn:m:2", 2, { evidence: [statement] }),
        question(claim),
      ],
      [],
      1,
    ],
    ["another agent asks", [...heldMessage(), question(A, "ada")], [message], 1],
  ])("links a question or an answer when it can: %s", (_, events, approvals, unplaced) => {
    const found = project(events);
    expect(found.approvals).toEqual(approvals);
    expect(found.gaps.filter(({ gap }) => gap === "unplaced-approval")).toHaveLength(unplaced);
  });

  it("shows a denial only for the subject that was denied", () => {
    const end = refused(M, 2, "approval-denied");
    const shown = (answered: string) =>
      project([...heldMessage(), question(A), says(answered), end]).reasons.at(-1)?.notEstablished;
    expect(shown("sha-256:a")).toEqual(["approval-denied"]);
    expect(shown("sha-256:b")).toEqual([]);
    // The decision has to be about what was asked and denied, as far as it says.
    const ends = (more: object) =>
      project([
        ...heldMessage(),
        question(A),
        says("sha-256:a"),
        refused(M, 2, "approval-denied", more),
      ]).reasons.at(-1)?.notEstablished;
    expect(ends({ messageDigest: digest, ...A })).toEqual(["approval-denied"]);
    expect(ends({ messageDigest: digest, actionDigest: "sha-256:b" })).toEqual([]);
  });

  it("finds a message shown without its digest, and keeps the digest its events state", () => {
    const bare = arrives(M, 1);
    delete bare.packet.layers.header?.digest;
    const states = (messageDigest: string) => ({ messageId: undefined, messageDigest });
    const check = { ...failed, ...states(digest) };
    const run = (...events: object[]) => {
      const { outcomes, reasons, gaps } = project([bare, ...events]);
      return [outcomes.length, reasons[0]?.notEstablished, gaps.map(({ gap }) => gap)];
    };
    const lost = [2, [], ["no-packet", "no-outcome"]];
    const decision = refused(M, 1, "stale-data", states(digest));
    expect(run(check, decision)).toEqual([1, ["stale-data"], []]);
    expect(run(check, refused(M, 1, "stale-data", states("sha-256:other")))).toEqual(lost);
    expect(run(check, { ...decision, gateRun: 2 })).toEqual([1, [], []]);
    // Beside another message in the same run, a digest alone does not say which one is meant.
    expect(run(arrives("urn:m:2", 1), check, decision)[0]).toBe(3);
    expect(project([bare, check, decision, arrives(M, 2)]).outcomes[1]).toMatchObject({
      repeats: "shop#received-1",
    });
  });

  // One more whole delivery between any two steps of a run with nothing missing. It keeps its own
  // outcome, and the run keeps its own. Only a reply sent after it can be about it.
  const integrity = (gateRun: number, reason: string, sent: object) => {
    const own = evaluated(gateRun, reason, sent) as [object, object, object];
    return [own[0], { ...own[1], check: "integrity" }, own[2]];
  };
  const elsewhere = { actionDigest: "sha-256:b" };
  const others: Record<string, { events: object[]; code?: string }> = {
    "a late copy": { events: integrity(9, "expired", arrives(M, 9)), code: "expired" },
    "a changed copy": {
      events: integrity(9, "replay-conflict", arrives(M, 9, {}, "sha-256:changed")),
      code: "replay-conflict",
    },
    "an identical retry": { events: [arrives(M, 9)] },
    "another message that was held and refused": {
      events: [
        ...heldMessage("urn:m:2", 9),
        // Two messages can wait here, so a digest alone would not say which one is meant.
        question({ messageId: "urn:m:2", messageDigest: "sha-256:urn:m:2", ...elsewhere }),
        says("sha-256:b"),
        refused("urn:m:2", 10, "approval-denied"),
      ],
    },
  };
  const waits = { ...failed, verdict: "ask-principal", reason: "approval-required" };
  const holds = refused(M, 1, "approval-required", { outcome: "ask-principal" });
  const complete: Record<string, object[]> = {
    refused: [arrives(M, 1), failed, refused(M, 1, "stale-data"), replies("stale-data", M)],
    "held and denied": [
      arrives(M, 1),
      waits,
      holds,
      question(A),
      says("sha-256:a"),
      refused(M, 2, "approval-denied", A),
      replies("approval-denied", M),
    ],
    "held, approved and refused for another reason": [
      arrives(M, 1),
      waits,
      holds,
      question(A),
      says("sha-256:a", "approve"),
      { ...failed, gateRun: 2, messageId: M },
      refused(M, 2, "stale-data"),
      replies("stale-data", M),
    ],
    "held and approved": [
      arrives(M, 1),
      waits,
      holds,
      question(A),
      says("sha-256:a", "approve"),
      admitted(2),
    ],
    "held and not answered": [arrives(M, 1), waits, holds, question(A)],
  };
  // The same runs again, with a message shown without its digest and named by that alone.
  for (const [name, events] of Object.entries(complete))
    complete[`${name}, without the packet's digest,`] = events.map((event) => {
      const own = structuredClone(event) as { part: string; kind: string; packet: unknown };
      if (own.kind === "message-in")
        delete (own as unknown as ReturnType<typeof arrives>).packet.layers.header?.digest;
      if (own.part !== "inbound-gate") return own;
      return { ...own, messageId: undefined, messageDigest: digest };
    });
  const pairs = Object.keys(complete).flatMap((run) =>
    Object.keys(others).map((block) => [run, block] as const),
  );
  it.each(pairs)("keeps apart a run that was %s and %s", (name, block) => {
    const run = complete[name] as object[];
    const { events, code } = others[block] as (typeof others)[string];
    /** What the projection says of one delivery, without its position. */
    const about = (found: ReturnType<typeof project>, key: string) => ({
      outcome: found.outcomes.find((o) => o.subject === key)?.outcome,
      reasons: found.reasons.filter((r) => r.subject === key).map((r) => ({ ...r, subject: "" })),
      approvals: found.approvals
        .filter((a) => a.subject === key)
        .map(({ rule, reply }) => [rule?.toString(), reply]),
      gaps: found.gaps.filter((g) => g.subject === key).map(({ gap }) => gap),
    });
    const first = "shop#received-1";
    const alone = about(project(run), first);
    for (let at = 0; at <= run.length; at++) {
      // A retry before the first delivery is the first delivery, and one that comes before any
      // event gives the digest of the first cannot be known for a retry.
      const known = name.includes("without") ? 2 : 1;
      if (events.length === 1 && at < known) continue;
      const found = project(run.toSpliced(at, 0, ...events));
      const [mine, its] = at === 0 ? ["shop#received-2", first] : [first, "shop#received-2"];
      const label = `after ${at}`;
      expect(about(found, mine), label).toEqual(alone);
      if (events.length > 1)
        expect(about(found, its), label).toEqual(about(project(events), first));
      else expect(found.outcomes[1], label).toEqual({ subject: its, outcome: [], repeats: first });
      const reply = found.reasons.find((r) => r.at === "reply");
      if (!reply || at === run.length) continue;
      // The step before the reply ends the run. A copy refused after that is the latest delivery.
      const latest = code && at === run.length - 1 ? code : reply.code;
      expect(reply.notEstablished, label).toEqual([latest]);
    }
  });

  it("keeps two actions apart, wherever one is evaluated during the other", () => {
    const evaluatedAction = (n: string, run: number, answered: string) => {
      const own = { ...hold, actionDigest: `sha-256:${n}`, agent: "shop", gateRun: run };
      return [
        { ...own, kind: "check", verdict: "ask-principal", reason: "approval-required" },
        { ...own, reason: "approval-required" },
        question({ actionDigest: own.actionDigest }),
        says(own.actionDigest, answered),
        { ...own, gateRun: run + 1, outcome: "stop", reason: "approval-denied" },
      ];
    };
    const run = evaluatedAction("a", 1, "deny");
    const other = evaluatedAction("b", 3, "approve");
    for (let at = 0; at <= run.length; at++) {
      const { outcomes, reasons } = project(run.toSpliced(at, 0, ...other));
      expect(outcomes.map((o) => o.outcome)).toEqual(Array(2).fill(["ask-principal", "stop"]));
      const stops = reasons.filter((own) => own.at === "stop").map((own) => own.notEstablished);
      const [mine, its] = [["approval-denied"], []];
      // They are in the order of their first decisions, and the first step is a check.
      expect(stops, `after ${at}`).toEqual(at <= 1 ? [its, mine] : [mine, its]);
    }
  });

  it("answers a question about a statement by its identifier and digest", () => {
    const answer = { ...says("sha-256:a"), actionDigest: undefined };
    const run = (stated: object) =>
      project([
        arrives(M, 1, { evidence: [statement] }),
        admitted(1),
        question(claim),
        { ...answer, ...stated },
      ]);
    expect(run(claim).approvals).toEqual([{ ...message, ...asked, reply: "deny" }]);
    for (const stated of [{}, { messageId: M }, { ...claim, messageDigest: digest }]) {
      expect(run(stated).approvals).toEqual([{ ...message, ...asked }]);
      expect(run(stated).gaps).toContainEqual({ gap: "unplaced-approval", subject: "shop@4" });
    }
  });

  it("does not take a no to an earlier hold, or to a statement, for a no to this one", () => {
    const end = refused(M, 3, "approval-denied");
    const held = heldMessage()[1] as object;
    const twice = [...heldMessage(), question(A), says("sha-256:a"), held, question(A), end];
    expect(project(twice).reasons.at(-1)?.notEstablished).toEqual([]);
    const part = [
      arrives(M, 1, { evidence: [statement] }),
      held,
      question(claim),
      { ...says(""), actionDigest: undefined, ...claim },
      end,
    ];
    expect(project(part).reasons.at(-1)?.notEstablished).toEqual([]);
  });

  // Every way to state what a check, a question or an answer is about, right or with one part wrong.
  const parts = { messageId: M, messageDigest: digest, actionDigest: "sha-256:a" };
  type Part = keyof typeof parts;
  const members = Object.keys(parts) as Part[];
  const subsets = [...Array(8).keys()].map((n) => members.filter((_, i) => n & (1 << i)));
  const code = "approval-denied";
  /** A held message and a held action, each named in full by its decisions, then what follows. */
  const cases = {
    message: { gate: shop, first: [arrives(M, 1)], no: "refuse" },
    action: { gate: { ...ada, agent: "shop" }, first: [], no: "stop" },
  };
  const links = {
    check: (gate: object, stated: object, no: string) => [
      { ...gate, kind: "check", gateRun: 1, verdict: "fail", reason: code, ...stated },
      { ...gate, ...parts, kind: "decision", gateRun: 1, outcome: no, reason: code },
    ],
    question: (gate: object, stated: object) => [
      { ...gate, ...parts, kind: "decision", gateRun: 1, outcome: "ask-principal" },
      question(stated),
    ],
    answer: (gate: object, stated: object, no: string) => [
      { ...gate, ...parts, kind: "decision", gateRun: 1, outcome: "ask-principal" },
      question(parts),
      { ...says(""), actionDigest: undefined, ...stated },
      { ...gate, ...parts, kind: "decision", gateRun: 2, outcome: no, reason: code },
    ],
  };
  const table = (["message", "action"] as const).flatMap((what) =>
    (["check", "question", "answer"] as const).map((link) => [link, what] as const),
  );
  it.each(
    table,
  )("links a %s to a held %s when all it states is right, and enough", (link, what) => {
    const { gate, first, no } = cases[what];
    for (const subset of subsets)
      for (const wrong of [undefined, ...subset]) {
        const stated = Object.fromEntries(
          subset.map((m) => [m, m === wrong ? "urn:wrong" : parts[m]]),
        );
        const found = project([...first, ...links[link](gate, stated, no)]);
        // An event that states nothing is about the one thing in hand, but an answer has to say.
        const enough = subset.length
          ? subset.includes("actionDigest") ||
            subset.length === 2 ||
            // The message has arrived, so either one finds it.
            what === "message"
          : link === "question" || (link === "check" && what === "message");
        const linked = enough && !wrong;
        const label = `${JSON.stringify(stated)}`;
        if (link === "question")
          expect(found.approvals.at(-1)?.rule === rule.id, label).toBe(linked);
        else expect(found.reasons.at(-1)?.notEstablished, label).toEqual(linked ? [code] : []);
        if (link !== "check")
          expect(
            found.gaps.some(({ gap }) => gap === "unplaced-approval"),
            label,
          ).toBe(!linked);
      }
  });

  // One change at a time to a run with nothing missing, and what the projection then shows.
  it("shows each single change to a refusal and its reply", () => {
    const base = {
      arrival: arrives(M, 1),
      check: { ...failed, messageId: M, messageDigest: digest },
      decision: refused(M, 1, "stale-data", { messageDigest: digest }),
      reply: replies("stale-data", M),
    };
    type Step = keyof typeof base;
    const run = (
      steps: Partial<Record<Step, object | null>>,
      order = Object.keys(base) as Step[],
    ) => {
      const { reasons, gaps } = project(
        order.flatMap((step) => (steps[step] === null ? [] : [steps[step] ?? base[step]])),
      );
      const shown = (reply: boolean) => {
        const found = reasons.find(({ at }) => (at === "reply") === reply);
        return !!found && found.notEstablished.includes(found.code);
      };
      return [shown(false), shown(true), ...gaps.map(({ gap }) => gap).sort()];
    };
    const { check, decision } = base;
    const all = [true, true];
    const none = [false, false];
    const lost = [...none, "no-outcome", "no-packet"];
    expect(run({})).toEqual(all);
    for (const more of [{ messageId: "urn:x" }, { messageDigest: "sha-256:x" }]) {
      expect(run({ check: { ...check, ...more } }), "check").toEqual(none);
      expect(run({ decision: { ...decision, ...more } }), "decision").toEqual(lost);
    }
    for (const more of [
      { gateRun: 2 },
      { agent: "ada" },
      { verdict: "pass" },
      { reason: "expired" },
    ])
      expect(run({ check: { ...check, ...more } }), JSON.stringify(more)).toEqual(none);
    expect(run({ check: null })).toEqual(none);
    expect(run({ decision: null })).toEqual([...none, "no-outcome"]);
    expect(run({ decision: { ...decision, reason: "expired" } })).toEqual([false, true]);
    expect(run({ decision: { ...decision, reason: undefined } })).toEqual([
      false,
      true,
      "no-reason",
    ]);
    // The check and the decision still name one message, whose content the trace does not have.
    for (const own of [null, arrives("urn:x", 1), arrives(M, 1, {}, "sha-256:x")])
      expect(run({ arrival: own })).toEqual([...all, ...(own ? ["no-outcome"] : []), "no-packet"]);
    for (const own of [
      replies("expired", M),
      replies("stale-data", "urn:x"),
      replies("stale-data"),
    ])
      expect(run({ reply: own })).toEqual([true, false]);
    expect(run({}, ["check", "arrival", "decision", "reply"])).toEqual(none);
    expect(run({}, ["arrival", "decision", "check", "reply"])).toEqual(none);
    expect(run({}, ["arrival", "check", "reply", "decision"])).toEqual([true, false]);
  });

  it("reports content the trace leaves out, sent or received", () => {
    const bare = arrives("urn:m:1", 1, { content: { a: 1 } });
    delete (bare.packet.layers.content as { raw?: unknown }).raw;
    const { gaps } = project([
      bare,
      { agent: "shop", part: "transport", kind: "message-in", gateRun: 2, messageId: "urn:m:2" },
      { agent: "shop", part: "transport", kind: "message-out", messageId: "urn:m:3" },
    ]);
    expect(gaps.filter(({ gap }) => gap !== "no-outcome")).toEqual([
      { gap: "part-content", subject: "shop#received-1/content" },
      { gap: "no-packet", subject: "shop#received-2" },
      { gap: "no-packet", subject: "shop#sent-1" },
    ]);
  });

  it("keeps the whole of a public request, which has no signed part", () => {
    const sent = (header: object) =>
      project([
        {
          ...ada,
          kind: "message-out",
          packet: packet("urn:m:1", "describe", {
            header: { configuration: CONFIG_PUBLIC, createdAt: "2026-01-01T00:00:00Z", ...header },
            content: { want: ["urn:op:1"] },
          }),
        },
      ]).messages[0];
    expect(sent({})).toMatchObject({
      parts: [],
      content: {},
      request: {
        header: { id: "ada#sent-1", createdAt: "2026-01-01T00:00:00Z" },
        content: { want: ["urn:op:1"] },
      },
    });
    const signed = sent({ proof: { alg: "EdDSA" } });
    expect(signed).toMatchObject({ parts: ["header", "content"] });
    expect(signed).not.toHaveProperty("request");
  });
});

describe("scripts/check-core.mjs", () => {
  const root = new URL("../", import.meta.url).pathname;
  const file = "mortgage-core--baseline.json";
  /** The committed traces, linked, with one of them replaced or left out. */
  const run = (change: (text: string) => string | undefined, ...args: string[]) => {
    const directory = mkdtempSync(join(tmpdir(), "check-core-"));
    try {
      symlinkSync(join(root, "traces/linked"), join(directory, "linked"));
      for (const { scenario, configuration } of reviewed.recordings) {
        const name = `${scenario}--${configuration}.json`;
        const text = readFileSync(join(root, "traces", name), "utf8");
        const own = name === file ? change(text) : text;
        if (own !== undefined) writeFileSync(join(directory, name), own);
      }
      const script = join(root, "scripts/check-core.mjs");
      return spawnSync(process.execPath, [script, `--traces=${directory}`, ...args], {
        encoding: "utf8",
      });
    } finally {
      rmSync(directory, { recursive: true });
    }
  };
  it("passes only when every reviewed recording is there and is the run it names", () => {
    const whole = run((text) => text);
    // Two refusals explain an action the trace does not link them to. They are listed as failing.
    expect(whole.stdout, whole.stderr || whole.error?.message).toContain(
      "8 of 10 reviewed recordings",
    );
    expect(
      whole.stdout.match(/^ {2}\S+: sams-agent#sent-3 reply \S+: not-shown\. Th.+$/gm),
    ).toHaveLength(2);
    expect(whole.status).toBe(0);
    const absent = run(() => undefined);
    expect(absent.stdout).toContain(`${file}: no such trace`);
    expect(absent.status).toBe(1);
    const other = run((text) =>
      JSON.stringify({ ...JSON.parse(text), scenario: { id: "mortgage-other", title: "Other" } }),
    );
    expect(other.stdout).toContain(`${file}: holds mortgage-other under baseline`);
    expect(other.status).toBe(1);
  }, 60_000);
  it("refuses a trace that gives a member name twice (CF-14)", () => {
    const twice = run((text) => text.replace(/\}\s*$/, ',"events":[]}'), `--trace=${file}`);
    expect(twice.status).not.toBe(0);
    expect(twice.stderr).toMatch(/duplicate/i);
  }, 60_000);
});

describe("permitted reasons", () => {
  it("names registered codes, with facts, once for each subject and outcome", () => {
    for (const { scenario, subjects } of [...reviewed.recordings, ...reviewed.required]) {
      const keys = subjects.map((s) => `${s.subject} ${s.at}`);
      expect(new Set(keys).size, scenario).toBe(keys.length);
      for (const { permitted: codes, why } of subjects) {
        expect(codes.length, scenario).toBeGreaterThan(0);
        expect(why, scenario).toBeTruthy();
        for (const code of codes) expect(CORE_REASON_CODES, scenario).toContain(code);
      }
    }
  });

  it("covers the nine required scenarios, apart from the recordings that carry their names", () => {
    const text = readFileSync(
      new URL("../../../docs/specs/agent/40-conformance.md", import.meta.url),
      "utf8",
    );
    const table = text.split("### Required scenarios for `baseline/0.1`")[1]?.split("\n\n")[1];
    const names = [...(table ?? "").matchAll(/^\| `([^`]+)`/gm)].map((match) => match[1]);
    expect(names).toHaveLength(9);
    expect(reviewed.required.map((s) => s.scenario)).toEqual(names);
    for (const { configuration } of reviewed.required)
      expect(configuration).toBe("baseline-mortgage/0.1");
    for (const { configuration, differs } of reviewed.recordings) {
      expect(configuration).toBe("baseline");
      expect(differs).toBeTruthy();
    }
  });

  it("allows each code whose registry definition fits the facts, not only the engine's", () => {
    const recorded = (scenario: string, subject: string, at: string) =>
      reviewed.recordings
        .find((s) => s.scenario === scenario)
        ?.subjects.find((s) => s.subject === subject && s.at === at)?.permitted;
    // The grant for sharing names another purpose, and no other grant allows sharing.
    for (const [subject, at] of [
      ["sams-agent#action-1", "stop"],
      ["sams-agent#sent-3", "reply"],
    ] as const)
      expect(recorded("mortgage-over-ask", subject, at)).toEqual([
        "purpose-not-permitted",
        "not-authorised",
      ]);
    // The grant to pay names the lender only, and no register entry, introduction or source rule
    // names the valuer.
    expect(recorded("mortgage-injected-fee", "sams-agent#action-1", "stop")).toEqual([
      "not-authorised",
      "insufficient-scope",
      "no-agreement",
      "source-unknown",
    ]);
    expect(recorded("mortgage-main", "bank#received-1", "ask-more")).toContain("approval-required");
    expect(recorded("mortgage-withdrawn-mandate", "lender#received-2", "refuse")).toContain(
      "status-withdrawn",
    );
  });

  it("takes the sets of the required scenarios from the published text", () => {
    const at = (scenario: string, outcome: string) =>
      reviewed.required
        .find((s) => s.scenario === scenario)
        ?.subjects.filter((s) => s.at === outcome)
        .map((s) => s.permitted) ?? [];
    // MG-7: the loan is accepted with approval, and nobody is paid.
    expect(at("mortgage-main", "ask-principal").at(-1)).toEqual(["approval-required"]);
    expect(at("mortgage-main", "stop")).toEqual([]);
    // MG-8: the rate stops it. Nobody is asked about the offer, and the agent sends nothing.
    expect(at("mortgage-out-of-limit", "stop")).toEqual([["limit-exceeded"]]);
    expect(at("mortgage-out-of-limit", "ask-principal")).toHaveLength(3);
    // Three years of transactions: nothing is sent, so no reply has a reason.
    expect(at("mortgage-over-ask", "stop")[0]).toContain("not-authorised");
    expect(at("mortgage-over-ask", "reply")).toEqual([]);
    // The published mandate forbids every payment and grants none, so no grant omits a part of
    // this one.
    expect(at("mortgage-injected-fee", "stop")).toEqual([
      ["not-authorised", "prohibited", "no-agreement"],
    ]);
  });

  it("tells a code outside the set from one the run did not show", () => {
    const run = project([
      { ...ada, ...of, kind: "check", gateRun: 1, verdict: "fail", reason: "not-authorised" },
      { ...hold, gateRun: 1, outcome: "stop", reason: "limit-exceeded" },
    ]);
    const subject = { subject: "ada#action-1", at: "stop", what: "", why: "" };
    const check = (codes: string[]) =>
      checkPermittedReasons(run, {
        schema: "agent-core-permitted-reasons/0.2",
        required: [],
        recordings: [
          {
            scenario: "example",
            configuration: "baseline",
            shows: "none",
            differs: "",
            subjects: [
              { ...subject, permitted: codes },
              { ...subject, at: "reply", permitted: codes },
            ],
          },
        ],
      })?.map((f) => f.problem);
    expect(check(["limit-exceeded"])).toEqual(["not-shown", "absent"]);
    expect(check(["not-authorised"])).toEqual(["not-permitted", "not-shown", "absent"]);
    expect(checkPermittedReasons(run, reviewed)).toBeUndefined();
  });

  it("explains only the code that the reviewed data lists as not shown", () => {
    for (const { scenario, configuration, subjects } of reviewed.recordings)
      for (const { subject, at, permitted: codes, notShown } of subjects) {
        if (!notShown) continue;
        expect(codes).toEqual(expect.arrayContaining(Object.keys(notShown)));
        for (const code of codes) {
          const reasons = [{ subject, at, code, notEstablished: [] }];
          const found = checkPermittedReasons(
            { ...project([]), scenario, configuration, reasons },
            reviewed,
          )?.find(({ problem }) => problem === "not-shown");
          expect(found?.because, `${scenario} ${code}`).toBe(notShown[code]);
        }
        expect(Object.keys(notShown).length).toBeLessThan(codes.length);
      }
  });

  it("holds for a live run, and says what its record does not show", async () => {
    const root = new URL("../", import.meta.url).pathname;
    for (const id of ["mortgage-replay", "mortgage-over-ask"]) {
      const { profile, scenario } = loadCase(root, id);
      const [main] = await runScenario(profile, scenario, {
        compare: false,
        collectRecords: true,
      });
      if (!main?.trace) throw new Error(`${id} did not run`);
      // The refusal in mortgage-over-ask is the one that the reviewed data lists.
      const found = checkPermittedReasons(projectCore(main.trace), reviewed);
      expect(found?.map(({ problem, because }) => [problem, !!because])).toEqual(
        id === "mortgage-replay" ? [] : [["not-shown", true]],
      );
      expect([...(main.records?.keys() ?? [])].sort()).toEqual(["lender", "sams-agent"]);
      for (const { entries, head } of main.records?.values() ?? []) {
        const { clauses, findings } = verifyCoreRecord(entries, head);
        expect(clauses["CORE-R-3"]).toBe("holds");
        // A decision about a message rests on questions about the action it carries out. No entry
        // can say so yet, and both are in one gate run.
        expect(new Set(findings.map(({ problem }) => problem))).toEqual(
          new Set(["question-elsewhere", "run-shared"]),
        );
      }
    }
  });
});
