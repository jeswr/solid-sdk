// AUTHORED-BY Claude Opus 5.6
import { beforeAll, describe, expect, it, vi } from "vitest";
import { type RecordReport, verifyCoreRecord } from "../src/engine/core-record.js";
import { loadCase } from "../src/engine/load.js";
import { type AgentRecord, runScenario } from "../src/engine/run.js";
import { AgentRuntime, type AgentRuntimeOptions } from "../src/runtime/agent.js";
import { checkCleanCuts } from "./helpers/core-record-cuts.js";
import { required } from "./helpers/runtime-controls.js";

const root = new URL("../", import.meta.url).pathname;
type Kept = AgentRecord & { report: RecordReport };
const kept = new Map<string, Kept>();
/** What a decision about a message gives when no entry names the action that its questions are about. */
const NOT_JOINED = new Set(["question-elsewhere", "run-shared"]);
/** What a record lacks, apart from that. */
const lacks = (key: string) => {
  const own = kept.get(key);
  if (!own) throw new Error(`${key} has no record`);
  return own.report.findings
    .filter(({ problem }) => !NOT_JOINED.has(problem))
    .map(({ clause, problem, detail }) => `${clause} ${problem}: ${detail.slice(0, 30)}`);
};
const rows = (key: string, ...types: string[]) =>
  (kept.get(key)?.entries ?? []).map(({ record }) => record).filter((r) => types.includes(r.type));

beforeAll(async () => {
  for (const id of [
    "consent-for-a-child",
    "flat-share",
    "master-data-change",
    "trip-booking",
    "mortgage-injected-fee",
    "mortgage-out-of-limit",
    "mortgage-forged-source",
    "repair-reply",
    "credit-file-dispute",
  ]) {
    const { profile, scenario } = loadCase(root, id);
    const paths = await runScenario(profile, scenario, { compare: false, collectRecords: true });
    for (const path of paths)
      for (const [agent, { entries, head }] of path.records ?? [])
        kept.set(`${id}/${path.path}/${agent}`, {
          entries,
          head,
          report: verifyCoreRecord(entries, head),
        });
  }
}, 240_000);

describe("the records that live runs write", () => {
  it("introduces no finding when a prefix of a clean record is removed", () => {
    let cuts = 0;
    for (const [key, record] of kept) cuts += checkCleanCuts(key, record);
    expect(cuts).toBeGreaterThan(0);
  });

  it("states what CORE-R-2 asks for, and what came of each decision to act, in every record", () => {
    expect(kept.size).toBeGreaterThan(25);
    for (const [key, { report }] of kept) {
      expect(report.clauses["CORE-R-2"], key).not.toBe("fails");
      expect(report.clauses["CORE-R-3"], key).not.toBe("fails");
      expect(report.clauses["CORE-E-4"], key).not.toBe("fails");
      expect(report.clauses["CORE-E-1"], key).not.toBe("fails");
      expect(report.unjudged, key).toEqual([]);
    }
  });

  it("gives these numbers of findings about a message apart from its action", () => {
    const count = ({ report }: Kept) =>
      report.findings.filter(({ problem }) => NOT_JOINED.has(problem)).length;
    const missing = [...kept].map(([key, own]) => [key, count(own)]).filter(([, n]) => n);
    expect(Object.fromEntries(missing)).toEqual({
      // These messages went out after an approval. No entry says which hold the decision to send
      // closes, so it gets every finding.
      "master-data-change/main/finance-agent": 9,
      "mortgage-forged-source/main/sams-agent": 21,
      "mortgage-injected-fee/main/sams-agent": 21,
      // The message was held or stopped, so there is no entry for an action taken.
      "repair-reply/answer-declined/receiver-agent": 15,
      // The entry names the action by the digest from before the approval, and the questions after
      // the approval by the new one. The first run was held.
      "repair-reply/main/receiver-agent": 33,
      "trip-booking/branch-1/owner-agent": 29,
      // Stopped too.
      "trip-booking/branch-2/receiver-agent": 7,
    });
  });

  it.each([
    ["mortgage-injected-fee/main/sams-agent", ["CORE-R-1 hold-open: answered, no final outcome"]],
    ["master-data-change/main/finance-agent", ["CORE-R-1 hold-open: answered, no final outcome"]],
    ["mortgage-out-of-limit/main/sams-agent", []],
    ["trip-booking/main/owner-agent", []],
    ["flat-share/main/blair-agent", []],
    ["trip-booking/branch-1/owner-agent", []],
    // Nobody answers in this scenario.
    ["consent-for-a-child/branch-1/receiver-agent", ["CORE-R-1 hold-open: no answer"]],
    ["flat-share/branch-1/blair-agent", []],
  ])("joins each question to a person and its answer to the hold: %s", (key, expected) => {
    expect(lacks(key)).toEqual(expected);
  });

  it("gives the decision after a no the message that was held, and its question", () => {
    const key = "repair-reply/answer-declined/receiver-agent";
    const [held] = rows(key, "approval-requested");
    const last = rows(key, "gate-decision").at(-1);
    expect(last).toMatchObject({ outcome: "stop", reason: "approval-denied" });
    for (const name of ["messageId", "messageDigest", "digestBasis", "check"])
      expect(last?.[name], name).toBe(held?.[name]);
    expect(kept.get(key)?.report.clauses["CORE-E-9"]).not.toBe("fails");
  });

  it("records the question about a batch whose statements were checked, for its decision", () => {
    let decided = 0;
    for (const key of kept.keys()) {
      if (!key.startsWith("credit-file-dispute/")) continue;
      const checks = rows(key, "gate-check");
      for (const decision of rows(key, "gate-decision")) {
        if (decision.digestBasis !== "statement-batch") continue;
        decided++;
        const own = checks.filter(
          ({ gate, gateRun, messageId }) =>
            gate === decision.gate &&
            gateRun === decision.gateRun &&
            messageId === decision.messageId,
        );
        expect(own.map(({ check }) => check)).toContain("fitness");
      }
    }
    expect(decided).toBeGreaterThan(0);
  });

  it("says which statement failed when the message is admitted without it", () => {
    const key = "mortgage-forged-source/main/lender";
    const failed = rows(key, "gate-check").filter(({ reason }) => reason === "unknown-key");
    expect(failed.length).toBeGreaterThan(0);
    for (const row of failed) expect(row.statementDigest).toMatch(/^sha-256:/);
    // Only a check on one statement of a message names one, and a decision is about the message.
    const all = [...kept.keys()].flatMap((own) => rows(own, "gate-check", "gate-decision"));
    for (const row of all.filter(({ statementDigest }) => statementDigest))
      expect([row.type, row.gate, !!row.messageId]).toEqual(["gate-check", "inbound-gate", true]);
    expect(all.some((row) => row.check === "integrity" && row.statementDigest)).toBe(false);
  });

  it("asks a person about what is held, by identifier and digest", () => {
    const about = (key: string) =>
      rows(key, "approval-requested", "trust-requested", "approval", "organisation-approval").map(
        ({ type, messageId, actionId, check, verdict, decision }) => [
          type,
          messageId ? "message" : actionId ? "action" : "nothing",
          check,
          verdict ?? decision,
        ],
      );
    expect(about("consent-for-a-child/branch-1/receiver-agent")).toEqual([
      ["approval-requested", "message", "authority", "ask-principal"],
    ]);
    expect(about("flat-share/main/blair-agent")).toEqual([
      ["trust-requested", "message", "source", "ask-principal"],
      ["approval", "message", "source", "approve"],
    ]);
    const twice = [
      ["approval-requested", "action", "limits-approval", "ask-principal"],
      ["organisation-approval", "action", "limits-approval", "approve"],
    ];
    expect(about("master-data-change/main/finance-agent")).toEqual([...twice, ...twice]);
    // The text of a message is what the person approves here.
    expect(about("trip-booking/branch-1/owner-agent")).toEqual([
      ["approval-requested", "message", "data-terms", "ask-principal"],
      ["approval", "message", "data-terms", "approve"],
    ]);
  });

  it("writes the action and its result after the decision, for a message and for an effect", () => {
    const steps = (key: string) => {
      const all = kept.get(key)?.entries.map(({ record }) => record) ?? [];
      return all
        .filter(
          ({ type, gate }) =>
            type === "activity" ||
            type === "outcome" ||
            (type === "gate-decision" && gate === "outbound-gate"),
        )
        .map(({ type, outcome, status, conclusion }) =>
          [type, outcome ?? status ?? conclusion].join(" "),
        );
    };
    expect(steps("trip-booking/main/airline-agent").slice(0, 4)).toEqual([
      "activity intended",
      "gate-decision go",
      "activity started",
      "outcome completed",
    ]);
    expect(steps("flat-share/main/blair-agent").slice(-3)).toEqual([
      "gate-decision go",
      "activity started",
      "outcome queued",
    ]);
    expect(steps("mortgage-injected-fee/main/sams-agent").slice(-3)).toEqual([
      "gate-decision stop",
      "activity intended",
      "outcome not-executed",
    ]);
  });

  // An effect that is known not to have run is tried again under a decision of its own.
  it.each([
    "completed",
    "not-executed",
  ])("gives a late result the decision that began it: found %s", async (found) => {
    const { profile, scenario } = loadCase(root, "sell-a-car");
    scenario.branches = [];
    scenario.expect = [];
    const owner = required(scenario.parties.find(({ id }) => id === "owner-agent")).actor;
    const execute = vi
      .fn()
      .mockResolvedValueOnce({ conclusion: "uncertain", reason: "provider timed out" })
      .mockResolvedValue({ conclusion: "completed", observed: {} });
    const reconcile = vi.fn().mockResolvedValue({ conclusion: found, observed: {}, reason: "x" });
    const create = AgentRuntime.create.bind(AgentRuntime);
    let saved: AgentRuntimeOptions | undefined;
    const capture = vi.spyOn(AgentRuntime, "create").mockImplementation((options) => {
      if (options.identity.actor !== owner || !options.gates?.singleUse) return create(options);
      const effects = options.effects?.map((effect) =>
        effect.id === "urn:scenario:effect" ? { ...effect, execute, reconcile } : effect,
      );
      saved = { ...options, effects };
      return create(saved);
    });
    try {
      await runScenario(profile, scenario, { compare: false });
      const options = required(saved);
      const runtime = await create({
        ...options,
        gates: { ...options.gates, singleUse: undefined },
      });
      const all = () => options.ledger.entries().map(({ record }) => record);
      const began = required(all().findLast(({ status }) => status === "started"));
      // The gate has since decided on the same action under another configuration.
      Object.assign(runtime, {
        decided: { outcome: "stop", about: { ...began, configuration: "urn:example:later" } },
      });
      await runtime.recover();
      const own = all().filter(({ id, activity }) => (activity ?? id) === began.id);
      const later = own.filter(({ type, status }) => type === "outcome" || status === "started");
      expect(later.map(({ status, conclusion }) => status ?? conclusion)).toEqual([
        "started",
        "uncertain",
        ...(found === "completed" ? [] : ["not-executed", "started"]),
        "completed",
      ]);
      // The reason is the registered code, and what the adapter said stands beside it.
      expect(later[1]).toMatchObject({ reason: "result-uncertain", detail: "provider timed out" });
      if (found === "not-executed") expect(later[2]).toMatchObject({ reason: "execution-failed" });
      expect(later.at(-1)).toMatchObject({ reason: began.reason });
      expect(execute).toHaveBeenCalledTimes(found === "completed" ? 1 : 2);
      for (const { configuration, actionDigest } of later)
        expect({ configuration, actionDigest }).toEqual({
          configuration: began.configuration,
          actionDigest: began.actionDigest,
        });
      const { clauses } = verifyCoreRecord(options.ledger.entries(), options.ledger.head?.());
      expect(clauses["CORE-E-4"]).toBe("holds");
    } finally {
      capture.mockRestore();
    }
  }, 60_000);
});
