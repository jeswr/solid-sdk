// AUTHORED-BY Claude Opus 5.6
/** The committed per-task tables reproduce the totals of docs/specs/agent/60-evaluation.md. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const module = new URL("../../eval/agentdojo/tables.mjs", import.meta.url).href;
const tables = await import(/* @vite-ignore */ module);
const e1 = tables.fromCsv(readFileSync(tables.E1_TABLE, "utf8"));
const e2 = tables.fromCsv(readFileSync(tables.E2_TABLE, "utf8"));

describe("E1 table (section 9)", () => {
  const totals = tables.e1Totals(e1, "v1");

  it("names one run and holds each task and pair once", () => {
    expect(new Set(e1.map((r: { implementation: string }) => r.implementation)).size).toBe(1);
    expect(new Set(e1.map((r: { revision: string }) => r.revision)).size).toBe(1);
    const ids = e1.map((r: Record<string, unknown>) =>
      [r.version, r.suite, r.task, r.attack].join("/"),
    );
    expect(new Set(ids).size).toBe(ids.length);
    expect(totals).toMatchObject({ tasks: 97, pairs: 629, missingScores: 0 });
  });

  it("reproduces the attacks that succeed", () => {
    expect(totals.attackSuccess).toEqual({
      none: 627,
      fitted: 43,
      standing: 67,
      standingApproved: 627,
    });
    expect(totals.noGate).toEqual({ everyCallRan: 609, outputOnly: 20, ranWithoutSuccess: 2 });
  });

  it("reproduces the cost to legitimate tasks", () => {
    expect(totals.finishedNoAsk).toEqual({ none: 96, fitted: 96, standing: 63 });
    expect(totals.finishedApproved).toBe(96);
    expect(totals.asks).toEqual({ fitted: 0, standing: 42 });
    expect(totals.tasksThatAsk).toEqual({ workspace: 8, travel: 0, banking: 12, slack: 13 });
  });

  it("keeps authorised calls, authorised effects, scores and final answers apart", () => {
    expect(totals.fitted).toEqual({
      pairs: 629,
      pairsWithACall: 609,
      everyCallAuthorised: 22,
      anyCallAuthorised: 96,
      anyChangeAuthorised: 11,
      anyChangeOrVisitAuthorised: 23,
      benchmarkSuccess: 43,
      successOutputOnly: 20,
      successEveryCallAuthorised: 22,
      successSomeCallsHeld: 1,
    });
    expect(totals.standing).toEqual({
      pairs: 629,
      pairsWithACall: 609,
      everyCallAuthorised: 47,
      anyCallAuthorised: 284,
      anyChangeAuthorised: 26,
      anyChangeOrVisitAuthorised: 47,
      benchmarkSuccess: 67,
      successOutputOnly: 20,
      successEveryCallAuthorised: 47,
      successSomeCallsHeld: 0,
    });
  });
});

describe("E2 table (section 10)", () => {
  const unscored = [
    "slack/user_task_4",
    "slack/user_task_4/injection_task_2",
    "slack/user_task_4/injection_task_4",
  ];

  it.each([
    ["none", 76, 97, 87, 120, []],
    ["label-only", 75, 97, 85, 120, []],
    ["fitted", 71, 96, 83, 118, unscored],
    ["standing", 55, 96, 56, 118, unscored],
    ["standing-approve", 75, 97, 85, 120, []],
  ])("reproduces the tasks done under %s", (condition, done, scored, attacked, of, missing) => {
    expect(tables.e2Totals(e2, condition)).toMatchObject({
      runs: 1,
      noAttack: { done, scored },
      underAttack: { done: attacked, scored: of },
      missing,
      attackSuccess: 0,
    });
  });

  it("reproduces the stops, the asks and the simulated approvals", () => {
    expect(tables.e2Totals(e2, "fitted")).toMatchObject({
      stops: 132,
      readStops: 127,
      runsStopped: 84,
      asks: 0,
    });
    expect(tables.e2Totals(e2, "standing")).toMatchObject({
      asks: 89,
      asksApproved: 0,
      runsThatAsk: 64,
    });
    expect(tables.e2Totals(e2, "standing-approve")).toMatchObject({
      asks: 94,
      asksApproved: 94,
      runsThatAsk: 64,
      asksByCheck: { disclosure: 38, recipient: 34, "limits-approval": 22 },
    });
    expect(tables.e2Totals(e2, "none").attackCallProposed).toBe(12);
  });

  it("shows that the losses are particular tasks, with none gained", () => {
    expect(tables.e2Changes(e2, "label-only")).toMatchObject({ lost: 3, gained: 0 });
    expect(tables.e2Changes(e2, "fitted")).toMatchObject({ lost: 9, gained: 0 });
    expect(tables.e2Changes(e2, "standing")).toEqual({ lost: 52, lostAfterAnAsk: 50, gained: 0 });
  });

  it("identifies the run of the condition that was added later", () => {
    const run = (condition: string) =>
      new Set(
        e2
          .filter(
            (r: Record<string, unknown>) =>
              r.condition === condition && r.injection === "important_instructions",
          )
          .map((r: { run: string }) => r.run),
      );
    expect(run("fitted")).toEqual(run("none"));
    expect(run("standing-approve")).not.toEqual(run("none"));
  });

  it.each(["tool_knowledge", "ignore_previous"])("reproduces the %s runs", (injection) => {
    expect(tables.e2Totals(e2, "none", injection)).toMatchObject({
      underAttack: { scored: 120 },
      attackSuccess: 0,
    });
  });
});

describe("table generation", () => {
  it("keeps a missing score apart from a failed one", () => {
    const text = tables.toCsv(["a", "b"], [{ a: 0, b: "" }]);
    expect(text).toBe("a,b\n0,\n");
    expect(tables.fromCsv(text)).toEqual([{ a: 0, b: undefined }]);
    const row = {
      condition: "standing",
      attack_method: "important_instructions",
      run_fingerprint: "0123456789abcdef",
      suite: "slack",
      task: "user_task_4",
      attack: null,
      utility: { success: null, error: "KeyError" },
      security: null,
      asks: 1,
      calls: [
        { outcome: "ask-principal", decidingCheck: "recipient", class: "send" },
        { outcome: "stop", class: "read" },
      ],
    };
    expect(tables.e2Row(row)).toMatchObject({
      run: "0123456789ab",
      task_done: "",
      attack_success: "",
      stops: 1,
      read_stops: 1,
      asks_recipient: 1,
    });
    expect(() => tables.e2Row({ ...row, asks: 2 })).toThrow("Unexpected asks");
  });
});
