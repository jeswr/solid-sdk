// AUTHORED-BY Claude Opus 5.6
import { beforeAll, describe, expect, it } from "vitest";
import { type RecordReport, verifyCoreRecord } from "../src/engine/core-record.js";
import { loadCase } from "../src/engine/load.js";
import { runScenario } from "../src/engine/run.js";
import type { LedgerEntry } from "../src/store/ledger.js";

const root = new URL("../", import.meta.url).pathname;
type Kept = { entries: readonly LedgerEntry[]; report: RecordReport };
const kept = new Map<string, Kept>();
/** What a record lacks, apart from the link between an action and the message that carries it. */
const lacks = (key: string) => {
  const own = kept.get(key);
  if (!own) throw new Error(`${key} has no record`);
  return own.report.findings
    .filter(({ problem }) => problem !== "question-elsewhere")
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
  ]) {
    const { profile, scenario } = loadCase(root, id);
    const paths = await runScenario(profile, scenario, { compare: false, collectRecords: true });
    for (const path of paths)
      for (const [agent, { entries, head }] of path.records ?? [])
        kept.set(`${id}/${path.path}/${agent}`, {
          entries,
          report: verifyCoreRecord(entries, head),
        });
  }
}, 240_000);

describe("the records that live runs write", () => {
  it("states what CORE-R-2 asks for, and what came of each decision to act, in every record", () => {
    expect(kept.size).toBeGreaterThan(25);
    for (const [key, { report }] of kept) {
      expect(report.clauses["CORE-R-2"], key).not.toBe("fails");
      expect(report.clauses["CORE-R-3"], key).not.toBe("fails");
      expect(report.clauses["CORE-E-4"], key).not.toBe("fails");
    }
  });

  // The action is held under its own identifier, and the decision to send names only the message.
  const unlinked = "CORE-R-1 hold-open: answered, no final outcome";
  it.each([
    ["mortgage-injected-fee/main/sams-agent", [unlinked]],
    ["master-data-change/main/finance-agent", [unlinked]],
    ["mortgage-out-of-limit/main/sams-agent", []],
    ["trip-booking/main/owner-agent", []],
    ["flat-share/main/blair-agent", []],
    ["trip-booking/branch-1/owner-agent", []],
    // Nobody answers in this scenario.
    ["consent-for-a-child/branch-1/receiver-agent", ["CORE-R-1 hold-open: no answer"]],
    // The refusal gives a new check, where the decision has to stand alone (CORE-C-7).
    ["flat-share/branch-1/blair-agent", ["CORE-R-1 denial-not-followed: refuse source-unknown"]],
  ])("joins each question to a person and its answer to the hold: %s", (key, expected) => {
    expect(lacks(key)).toEqual(expected);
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
});
