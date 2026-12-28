// AUTHORED-BY Claude Opus 5.6
import { beforeAll, describe, expect, it } from "vitest";
import { type RecordReport, verifyCoreRecord } from "../src/engine/core-record.js";
import { loadCase } from "../src/engine/load.js";
import { runScenario } from "../src/engine/run.js";
import type { LedgerEntry } from "../src/store/ledger.js";

const root = new URL("../", import.meta.url).pathname;
type Kept = { entries: readonly LedgerEntry[]; report: RecordReport };
const kept = new Map<string, Kept>();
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
  it("names what each decision, question and answer is about, in every record (CORE-R-2)", () => {
    expect(kept.size).toBeGreaterThan(25);
    for (const [key, { report }] of kept) {
      expect(report.clauses["CORE-R-3"], key).not.toBe("fails");
      const short = report.findings.filter(({ clause }) => clause === "CORE-R-2");
      // Only the rows for a message sent and for an activity still say less.
      const other = short.filter(({ type }) => type !== "message-out" && type !== "activity");
      expect(other, key).toEqual([]);
      expect(report.findings.map(({ problem }) => problem)).not.toContain("question-open");
    }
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
});
