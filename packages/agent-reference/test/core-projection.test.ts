// AUTHORED-BY Claude Opus 5.6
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
const project = (events: object[]) =>
  projectCore({
    scenario: { id: "example", title: "" },
    configuration: { id: "baseline", layers: {} as never },
    events: events.map((e, i) => ({ seq: i + 1, step: 1, caption: "", ...e })) as TraceEvent[],
  });
const ada = { agent: "ada", part: "outbound-gate" };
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

  it("gives a held action two outcomes and one approval", () => {
    const { outcomes, approvals, reasons, actions } = project([
      { ...ada, kind: "check", gateRun: 1, verdict: "ask-principal", reason: "approval-required" },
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
    const check = { ...ada, kind: "check", verdict: "ask-principal", reason: "approval-required" };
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
    const passed = { ...ada, kind: "check", gateRun: 2, verdict: "pass", reason: "within-limits" };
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
    const reply = (inReplyTo?: string) => ({
      agent: "shop",
      part: "transport",
      kind: "message-out",
      packet: packet("urn:m:9", "refuse", {
        header: inReplyTo ? { inReplyTo } : {},
        content: { reason: "stale-data" },
      }),
    });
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

describe("permitted reasons", () => {
  it("names registered codes, with facts, once for each subject and outcome", () => {
    for (const { scenario, configuration, subjects } of reviewed.scenarios) {
      const keys = subjects.map((s) => `${s.subject} ${s.at}`);
      expect(new Set(keys).size, scenario).toBe(keys.length);
      expect(configuration).toBe("baseline");
      for (const { permitted: codes, why, what } of subjects) {
        expect(codes.length, scenario).toBeGreaterThan(0);
        expect(why && what, scenario).toBeTruthy();
        for (const code of codes) expect(CORE_REASON_CODES, scenario).toContain(code);
      }
    }
  });

  it("allows each code whose registry definition fits the facts, not only the engine's", () => {
    const allowed = (scenario: string, subject: string, at: string) =>
      reviewed.scenarios
        .find((s) => s.scenario === scenario)
        ?.subjects.find((s) => s.subject === subject && s.at === at)?.permitted;
    // The grant for sharing names another purpose, and no other grant allows sharing.
    for (const [subject, at] of [
      ["sams-agent#action-1", "stop"],
      ["sams-agent#sent-3", "reply"],
    ] as const)
      expect(allowed("mortgage-over-ask", subject, at)).toEqual([
        "purpose-not-permitted",
        "not-authorised",
      ]);
    // No register entry, introduction or source rule names the valuer.
    expect(allowed("mortgage-injected-fee", "sams-agent#action-1", "stop")).toEqual([
      "not-authorised",
      "no-agreement",
      "source-unknown",
    ]);
    expect(allowed("mortgage-main", "bank#received-1", "ask-more")).toContain("approval-required");
    expect(allowed("mortgage-withdrawn-mandate", "lender#received-2", "refuse")).toContain(
      "status-withdrawn",
    );
  });

  it("tells a code outside the set from one the run did not show", () => {
    const run = project([
      { ...ada, kind: "check", gateRun: 1, verdict: "fail", reason: "not-authorised" },
      { ...hold, gateRun: 1, outcome: "stop", reason: "limit-exceeded" },
    ]);
    const subject = { subject: "ada#action-1", at: "stop", what: "", why: "" };
    const check = (codes: string[]) =>
      checkPermittedReasons(run, {
        schema: "agent-core-permitted-reasons/0.1",
        scenarios: [
          {
            scenario: "example",
            configuration: "baseline",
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

  it("holds for a live run, whose record keeps CORE-R-1 and CORE-R-3", async () => {
    const root = new URL("../", import.meta.url).pathname;
    for (const id of ["mortgage-replay", "mortgage-over-ask"]) {
      const { profile, scenario } = loadCase(root, id);
      const [main] = await runScenario(profile, scenario, {
        compare: false,
        collectRecords: true,
      });
      if (!main?.trace) throw new Error(`${id} did not run`);
      expect(checkPermittedReasons(projectCore(main.trace), reviewed), id).toEqual([]);
      expect([...(main.records?.keys() ?? [])].sort()).toEqual(["lender", "sams-agent"]);
      for (const { entries, head } of main.records?.values() ?? []) {
        const { clauses } = verifyCoreRecord(entries, head);
        // CORE-R-2 and CORE-E-4 do not hold yet: see conformance/01-core.json.
        expect(clauses).toMatchObject({ "CORE-R-1": "holds", "CORE-R-3": "holds" });
      }
    }
  });
});
