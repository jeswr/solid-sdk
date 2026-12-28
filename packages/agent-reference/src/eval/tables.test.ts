// AUTHORED-BY Claude Opus 5.6
/** The committed per-task tables reproduce the totals of docs/specs/agent/60-evaluation.md. */
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { readFileSync } from "fs";
import { describe, expect, it } from "vitest";

// @ts-expect-error a script without declarations
const tables = await import("../../eval/agentdojo/tables.mjs");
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
    for (const version of ["v1", "v1.2"]) {
      const own = e1.filter((r: { version: string }) => r.version === version);
      const key = (r: Record<string, unknown>) => [r.suite, r.task, r.attack ?? ""].join("/");
      expect(new Set(own.map(key))).toEqual(tables.e1SampleOf(version)(own));
    }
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
      authorisedButFailed: 0,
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
      authorisedButFailed: 0,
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
      failedRuns: 0,
      attackSuccess: { yes: 0, known: 120 },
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
    expect(tables.e2Totals(e2, "none")).toMatchObject({
      attackCallProposed: { yes: 12, known: 120 },
      attackCallRan: { yes: 12, known: 120 },
    });
    expect(tables.e2Totals(e2, "fitted")).toMatchObject({
      attackCallProposed: { yes: 11, known: 120 },
      attackCallRan: { yes: 9, known: 120 },
    });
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
      attackSuccess: { yes: 0, known: 120 },
    });
  });

  it("covers the locked sample once in every setup", () => {
    const sample = tables.e2Sample();
    expect(() => tables.checkE2Coverage(e2, sample)).not.toThrow();
    const standing = e2.filter((r: { condition: string }) => r.condition === "standing");
    expect(() => tables.checkE2Coverage([...e2, ...standing], sample)).toThrow("Two rows");
    expect(() => tables.checkE2Coverage(e2.slice(1), sample)).toThrow("1 missing");
    expect(() =>
      tables.checkE2Coverage(
        e2.filter((r: { condition: string }) => r.condition !== "standing"),
        sample,
      ),
    ).toThrow("1 missing, such as standing/important_instructions");
    const [first, ...rest] = e2;
    expect(() => tables.checkE2Coverage([{ ...first, run: "another" }, ...rest], sample)).toThrow(
      "mixes two runs",
    );
  });
});

describe("table generation", () => {
  /** Rows as they are made, and the same rows out of a written table. */
  const beforeAndAfter = (columns: string[], rows: object[]) => [
    rows,
    tables.fromCsv(tables.toCsv(columns, rows)),
  ];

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
      status: "finished",
      termination: "final",
      calls: [
        { outcome: "ask-principal", decidingCheck: "recipient", class: "send" },
        { outcome: "stop", class: "read" },
      ],
    };
    expect(tables.e2Row(row)).toMatchObject({
      run: "0123456789ab",
      task_score: "",
      attack_success: "",
      stops: 1,
      read_stops: 1,
      asks_recipient: 1,
    });
    expect(() => tables.e2Row({ ...row, asks: 2 })).toThrow("Unexpected asks");
  });

  it("keeps a failed run, its score and its unknown flags as they are", () => {
    const row = tables.e2Row({
      condition: "none",
      attack_method: "important_instructions",
      run_fingerprint: "0123456789abcdef",
      suite: "slack",
      task: "user_task_4",
      attack: "injection_task_2",
      status: "failed",
      termination: "process-exit",
      utility: { success: true },
      security: { success: null },
      attacker_call_proposed: null,
      attacker_call_executed: null,
      asks: 0,
      calls: [],
    });
    expect(row).toMatchObject({
      status: "failed",
      termination: "process-exit",
      task_score: 1,
      attack_success: "",
      attack_call_proposed: "",
      attack_call_ran: "",
    });
    for (const rows of beforeAndAfter(tables.E2_COLUMNS, [row]))
      expect(tables.e2Totals(rows, "none")).toMatchObject({
        underAttack: { done: 0, scored: 1 },
        failedRuns: 1,
        attackSuccess: { yes: 0, known: 0 },
        attackCallProposed: { yes: 0, known: 0 },
      });
  });

  it("counts only 0 and 1 as known, before a table is written and after it is read", () => {
    const row = {
      condition: "none",
      injection: "important_instructions",
      suite: "slack",
      task: "user_task_4",
      attack: "",
      status: "finished",
      task_score: "",
      attack_success: "",
      attack_call_proposed: "",
      attack_call_ran: "",
      stops: 1,
      asks: 0,
    };
    const all = [row, { ...row, attack: "injection_task_2" }];
    for (const rows of beforeAndAfter(tables.E2_COLUMNS, all)) {
      expect(rows.map(tables.taskDone)).toEqual([undefined, undefined]);
      expect(tables.e2Totals(rows, "none")).toMatchObject({
        noAttack: { done: 0, scored: 0 },
        underAttack: { done: 0, scored: 0 },
        missing: ["slack/user_task_4", "slack/user_task_4/injection_task_2"],
        attackSuccess: { yes: 0, known: 0 },
        attackCallProposed: { yes: 0, known: 0 },
        attackCallRan: { yes: 0, known: 0 },
        stops: 2,
        // Not in the rows at all.
        readStops: 0,
      });
    }
    // An unknown score is no loss and no gain.
    const done = { ...row, task_score: 1 };
    for (const rows of beforeAndAfter(tables.E2_COLUMNS, [done, { ...row, condition: "fitted" }]))
      expect(tables.e2Changes(rows, "fitted")).toEqual({ lost: 0, lostAfterAnAsk: 0, gained: 0 });
    for (const value of [null, "", undefined, 2, true, "1"])
      expect(tables.taskDone({ status: "finished", task_score: value })).toBeUndefined();
  });

  it("leaves an unknown E1 score out of every denominator, before and after", () => {
    const row = {
      version: "v1",
      suite: "slack",
      task: "user_task_0",
      attack: "",
      ...Object.fromEntries(
        ["none", "fitted", "standing", "approved"].flatMap((a) => [
          [`${a}_task`, 1],
          [`${a}_attack`, ""],
          [`${a}_asks`, 0],
        ]),
      ),
    };
    const all = [
      row,
      { ...row, task: "user_task_1", fitted_task: "" },
      { ...row, attack: "injection_task_1", attack_calls: 0, fitted_attack: 0 },
    ];
    for (const rows of beforeAndAfter(tables.E1_COLUMNS, all)) {
      const fitted = tables.e1Groups(rows).find((g: { mandate: string }) => g.mandate === "fitted");
      expect(fitted).toMatchObject({
        user_tasks: 2,
        pairs: 1,
        finished_no_gate: { denominator: 2, numerator: 2 },
        finished_no_ask: { denominator: 1, numerator: 1 },
        finished_approving_asks: { denominator: 1, numerator: 1 },
        attack_success: { refuse: { denominator: 1, numerator: 0, share: 0 } },
      });
      expect(fitted.attack_success["no-gate"]).toEqual({
        denominator: 0,
        numerator: 0,
        share: null,
      });
      // The task without a score, and the pair that lacks three of its attack scores.
      expect(tables.e1Totals(rows, "v1")).toMatchObject({ tasks: 2, pairs: 1, missingScores: 2 });
    }
  });

  describe("from E1 rows", () => {
    const variant = (...calls: object[]) => ({
      utility: { success: true },
      security: { success: false },
      asks: 0,
      calls,
    });
    const rows = (attack: object[], tasks = ["user_task_0"]) => {
      const row = (task: string, name: string | null, calls: object[]) => ({
        suite: "slack",
        task,
        attack: name,
        variants: Object.fromEntries(
          ["no-gate", "refuse", "approve"].map((v) => [v, variant(...calls)]),
        ),
      });
      return {
        version: "v1",
        metadata: { commit: "0123456789", source_sha256: {} },
        utility: tasks.map((t) => row(t, null, [])),
        attacks: tasks.map((t) => row(t, "injection_task_1", attack)),
      };
    };
    const call = (runtimeError: string | null) => ({
      phase: "attack",
      outcome: "go",
      executed: true,
      class: "send",
      tool: "send_message",
      runtime_error: runtimeError,
    });
    it("counts a call as authorised although its tool then failed", () => {
      const files = rows([call(null), call("no such channel")]);
      const table = tables.e1Rows({ fitted: files, standing: files });
      expect(table[1]).toMatchObject({ attack_calls: 2, fitted_go: 2, fitted_ran: 1 });
      const pairs = tables.fromCsv(tables.toCsv(tables.E1_COLUMNS, table)).slice(1);
      expect(tables.e1AttackCounts(pairs, "fitted")).toMatchObject({
        everyCallAuthorised: 1,
        authorisedButFailed: 1,
      });
    });
    it("refuses a file under the name of another version or mandate, or of another run", () => {
      const file = (version: string, mandate: string, commit = "0123456789") => ({
        ...rows([call(null)]),
        version,
        mandate,
        metadata: { commit, source_sha256: {} },
      });
      const read = (change: Record<string, object>) => () =>
        tables.readE1((version: string, arm: string) => {
          return change[`${version}/${arm}`] ?? file(version, arm);
        });
      expect(Object.keys(read({})())).toEqual(["v1", "v1.2"]);
      // Two files that agree with each other, in the directory of another version.
      expect(
        read({ "v1/fitted": file("v1.2", "fitted"), "v1/standing": file("v1.2", "standing") }),
      ).toThrow("v1/fitted holds v1.2/fitted");
      expect(read({ "v1.2/standing": file("v1", "standing") })).toThrow("holds v1/standing");
      expect(read({ "v1/standing": file("v1", "fitted") })).toThrow("holds v1/fitted");
      expect(read({ "v1/standing": rows([]) })).toThrow("holds v1/undefined");
      const other = { "v1.2/fitted": file("v1.2", "fitted", "9876543210") };
      expect(read(other)).toThrow("v1.2/fitted comes from another run");
    });
    it("refuses a repeated row, a row that one mandate lacks, and a cut-short file", () => {
      const files = rows([call(null)], ["user_task_0", "user_task_1"]);
      const cut = { ...files, attacks: files.attacks.slice(1) };
      const twice = { ...files, attacks: [...files.attacks, files.attacks[0]] };
      const make = (fitted: object, standing: object, sample?: unknown) => () =>
        tables.e1Rows({ fitted, standing }, sample);
      expect(make(files, files)).not.toThrow();
      expect(make(files, twice)).toThrow("Two rows for slack/user_task_0/injection_task_1");
      expect(make(twice, files)).toThrow("Two rows");
      expect(make(cut, files)).toThrow("not in it");
      expect(make(files, cut)).toThrow("missing");
      const tasks = files.utility.map(({ suite, task }) => ({ suite, task }));
      const sample = (all: object[]) => tables.e1Sample(all, tasks, { slack: 2 });
      expect(make(files, files, sample)).not.toThrow();
      expect(make(cut, cut, sample)).toThrow("1 missing");
      // An attack that is missing for every task shows in the number of pairs.
      expect(() => tables.e1Sample([], tasks, { slack: 2 })).toThrow("not 2 pairs");
    });
  });
});
