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

/** The shop takes in a message, and what its packet and gate run say about it. */
const arrives = (id: string, gateRun: number, raw: Raw = {}, digest = `sha-256:${id}`) => {
  const own = packet(id, "propose", raw);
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

describe("what a projection matches by", () => {
  it("explains an outcome only by a check of the same message", () => {
    const failed = { ...shop, kind: "check", gateRun: 1, verdict: "fail", reason: "stale-data" };
    const shown = (check: object, decision: object = {}) =>
      project([
        arrives("urn:m:1", 1),
        { ...failed, ...check },
        refused("urn:m:1", 1, "stale-data", decision),
      ]).reasons[0]?.notEstablished;
    expect(shown({})).toEqual(["stale-data"]);
    expect(shown({ messageId: "urn:m:1" })).toEqual(["stale-data"]);
    // One run of the gate, and a check of another message, of other content or of an action.
    expect(shown({ messageId: "urn:m:2" })).toEqual([]);
    expect(shown({ messageId: "urn:m:1", messageDigest: "sha-256:other" })).toEqual([]);
    expect(shown({ actionDigest: "sha-256:x" })).toEqual([]);
    // A message the trace does not show leaves no link to a check that names nothing.
    expect(
      project([failed, refused("urn:m:1", 1, "stale-data")]).reasons[0]?.notEstablished,
    ).toEqual([]);
  });

  it("explains a reply by the action its message led to, and by no other", () => {
    const from = { actor: "urn:ada:agent", onBehalfOf: "urn:ada" };
    const scope = { conversation: "urn:c:1", operation: "urn:op:1", recipient: "urn:ada" };
    const shown = (own: object) =>
      project([
        arrives("urn:m:1", 1, {
          header: { conversation: "urn:c:1", from },
          content: { operation: { id: "urn:op:1" } },
        }),
        { ...shop, kind: "decision", gateRun: 1, messageId: "urn:m:1", outcome: "admit" },
        ...["check", "decision"].map((kind) => ({
          agent: "shop",
          part: "outbound-gate",
          kind,
          gateRun: 2,
          verdict: "fail",
          reason: "limit-exceeded",
          ...(kind === "decision" ? { outcome: "stop" } : {}),
          ...of,
          actionScope: { action: "use", target: "urn:t", evidence: [], ...scope, ...own },
        })),
        {
          agent: "shop",
          part: "transport",
          kind: "message-out",
          packet: packet("urn:m:2", "refuse", {
            header: { inReplyTo: "urn:m:1" },
            content: { reason: "limit-exceeded" },
          }),
        },
      ]).reasons.at(-1)?.notEstablished;
    expect(shown({})).toEqual(["limit-exceeded"]);
    expect(shown({ conversation: "urn:c:2" })).toEqual([]);
    expect(shown({ operation: "urn:op:2" })).toEqual([]);
    expect(shown({ recipient: "urn:someone" })).toEqual([]);
  });

  it("gives an identical copy the first outcome, and a changed copy its own", () => {
    const { outcomes, gaps } = project([
      arrives("urn:m:1", 1),
      { ...shop, kind: "decision", gateRun: 1, messageId: "urn:m:1", outcome: "admit" },
      arrives("urn:m:1", 2),
      arrives("urn:m:1", 2, {}, "sha-256:changed"),
      refused("urn:m:1", 2, "replay-conflict"),
    ]);
    expect(outcomes.map((o) => o.outcome)).toEqual([["admit"], ["admit"], ["refuse"]]);
    expect(gaps).toEqual([]);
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

  it("reads the rule of an approval from the question about the same action", () => {
    const question = (more: object) =>
      project([
        { ...hold, gateRun: 1, reason: "approval-required" },
        { agent: "ada", part: "principal", kind: "ask-principal", ...more },
      ]).approvals;
    const rule = { id: "urn:rule:1", text: "Ask first." };
    expect(question({ ...of, rule })).toEqual([{ subject: "ada#action-1", rule: "urn:rule:1" }]);
    expect(question({ actionDigest: "sha-256:y", rule })).toEqual([{ subject: "ada#action-1" }]);
  });

  it("puts a question about a statement on the message that carried it, not on a held action", () => {
    const rule = { id: "urn:rule:source", text: "Only the principal adds a source." };
    const { approvals } = project([
      { ...hold, gateRun: 1, reason: "approval-required" },
      {
        agent: "ada",
        part: "transport",
        kind: "message-in",
        packet: packet("urn:m:1", "propose", {}),
      },
      {
        agent: "ada",
        part: "principal",
        kind: "ask-principal",
        messageId: "urn:claim:1",
        messageDigest: "sha-256:claim",
        rule,
      },
    ]);
    expect(approvals).toContainEqual({ subject: "ada#received-1", rule: rule.id });
    expect(approvals).toContainEqual({ subject: "ada#action-1" });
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
    expect(whole.stdout).toContain("10 of 10 reviewed recordings");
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
    // The published mandate grants no payment.
    expect(at("mortgage-injected-fee", "stop")[0]).toContain("not-authorised");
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

  it("holds for a live run, and says what its record does not show", async () => {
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
        const { clauses, findings } = verifyCoreRecord(entries, head);
        expect(clauses["CORE-R-3"]).toBe("holds");
        // The entry for a message sent gives another digest of it than the decision does. CORE-R-2
        // and CORE-E-4 do not hold yet either: see conformance/01-core.json.
        const missing = findings.filter(({ clause }) => clause === "CORE-R-1");
        expect(new Set(missing.map(({ problem }) => problem))).toEqual(
          new Set(["digest-not-comparable"]),
        );
      }
    }
  });
});
