// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { readdirSync, readFileSync } from "fs";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { join } from "path";
import { describe, expect, it } from "vitest";
import { digestBytes } from "../src/core/canonical.js";
import { assertGateRuns, gateRunProblems } from "../src/engine/gate-runs.js";
import { readExpectedOutline } from "../src/engine/outline.js";
import type { TraceEvent, TraceFile } from "../src/trace/types.js";
import { outlineOf } from "../src/trace/types.js";

const root = join(import.meta.dirname, "..");
const read = (file: string) => JSON.parse(readFileSync(join(root, file), "utf8"));

/**
 * Recordings made before gate runs were sound, which need proof adapters that cannot be
 * installed here: the paths in scripts/blocked-adapter-paths.json and the recorded joint paths
 * of scripts/recorded-joint.mjs. Each one still breaks a rule. Recording it again with the
 * adapters makes the second assertion fail until it is taken off this list.
 */
const RECORDED_BEFORE = [
  "age-check--baseline.json",
  "cohort-count--baseline.json",
  "cohort-count--branch-1--baseline.json",
  "cohort-count--branch-2--baseline.json",
  "introduction--baseline.json",
  "mortgage-deposit--baseline.json",
  "mortgage-deposit--missing-completeness--baseline.json",
  "mortgage-deposit--wrong-subject--baseline.json",
  "mortgage-deposit-missing-attestation--baseline.json",
  "platform-income--baseline.json",
  "right-to-work--hidden-validity-proof--baseline.json",
  "salary-benchmark--baseline.json",
  "salary-benchmark--branch-1--baseline.json",
  "tenancy-application--baseline.json",
  "visa-application--baseline.json",
];

it("only exempts the exact reviewed recordings and still checks their outlines", () => {
  const pins = read("scripts/blocked-adapter-paths.json").traceSha256;
  const paths: { scenario: string; path: string; trace?: string; traceSha256?: string }[] =
    read("scenario-runs.json").paths;
  for (const file of RECORDED_BEFORE) {
    const row = paths.find((path) => path.trace === file);
    if (!row) throw new Error(`Missing recording: ${file}`);
    const bytes = readFileSync(join(root, "traces", file));
    expect(digestBytes(bytes), file).toBe(`sha-256:${row.traceSha256 ?? pins[file]}`);
    expect(outlineOf(JSON.parse(bytes.toString("utf8"))), file).toEqual(
      readExpectedOutline(row.scenario, row.path, "baseline"),
    );
  }
});

it("every scenario records sound gate runs: one evaluation, one decision, and no go over an ask", () => {
  const unsound = new Map<string, string[]>();
  let files = 0;
  for (const file of readdirSync(join(root, "traces"))) {
    if (!file.endsWith(".json") || file === "index.json") continue;
    files++;
    const trace: TraceFile = read(`traces/${file}`);
    const problems = gateRunProblems(trace.events);
    if (problems.length) unsound.set(file, problems);
  }
  // Every path the manifest says runs has its trace here, so none is left out in silence.
  const manifest: { paths: { status: string; trace?: string }[] } = read("scenario-runs.json");
  expect(files).toBe(manifest.paths.filter((path) => path.trace).length);
  expect(files).toBeGreaterThan(300);
  for (const file of RECORDED_BEFORE) {
    expect(unsound.has(file), `${file} is sound now: take it off the list`).toBe(true);
    unsound.delete(file);
  }
  expect(Object.fromEntries(unsound)).toEqual({});
});

type Event = Parameters<typeof gateRunProblems>[0][number];
const event = (over: Partial<TraceEvent>): Event => ({
  agent: "a",
  part: "outbound-gate",
  kind: "check",
  gateRun: 1,
  ...over,
});
const out = (check: string, verdict = "pass", gateRun = 1) =>
  event({ check, verdict, gateRun } as Partial<TraceEvent>);
const into = (check: string, verdict = "pass", gateRun = 1, reason?: string) =>
  event({ part: "inbound-gate", check, verdict, gateRun, reason } as Partial<TraceEvent>);
const decide = (outcome: string, over: Partial<TraceEvent> = {}) =>
  event({ kind: "decision", outcome, ...over } as Partial<TraceEvent>);
const action = ["mandate", "recipient", "disclosure", "data-terms", "limits-approval"];

describe("the rules for a gate run", () => {
  it.each([
    0,
    -1,
    1.5,
    Number.NaN,
    Number.MAX_SAFE_INTEGER + 1,
  ])("rejects the invalid run number %s", (gateRun) => {
    expect(
      gateRunProblems([out("mandate", "pass", gateRun), decide("go", { gateRun })]),
    ).not.toEqual([]);
  });
  it("accepts both stages of an action, a settlement check, and two runs side by side", () => {
    expect(
      gateRunProblems([
        ...action.map((check) => out(check)),
        into("integrity"),
        out("disclosure"),
        out("P1"),
        out("data-terms"),
        out("evidence"),
        decide("go"),
        into("source"),
        decide("admit", { part: "inbound-gate" }),
        out("mandate", "pass", 2),
        decide("stop", { gateRun: 2 }),
        event({ part: "core", kind: "propose" } as Partial<TraceEvent>),
        event({ kind: "message-out", gateRun: undefined } as Partial<TraceEvent>),
      ]),
    ).toEqual([]);
    expect(() => assertGateRuns("a", [out("mandate"), decide("go")])).not.toThrow();
  });
  it("ends an evaluation that waited for the record without a decision, when a run follows it", () => {
    const wait = event({ part: "record", kind: "record", reason: "record-unavailable" });
    const suspended = [...action.map((check) => out(check)), wait];
    const again = action.map((check) => out(check, "pass", 2));
    const undecided = "a outbound-gate run 1 has verdicts and no decision";
    expect(gateRunProblems([...suspended, ...again, decide("go", { gateRun: 2 })])).toEqual([]);
    const refused = [out("mandate", "fail", 2), decide("stop", { gateRun: 2 })];
    expect(gateRunProblems([...suspended, ...refused])).toEqual([]);
    // Nothing answers for the action, or the first run goes on after its wait.
    expect(gateRunProblems(suspended)).toEqual([undecided]);
    expect(gateRunProblems([...suspended, decide("go")])).not.toEqual([]);
    expect(gateRunProblems([...suspended, out("evidence"), decide("go")])).not.toEqual([]);
  });
  it("ends an evaluation that the principal's stop interrupts in that run, not in a later one", () => {
    const waiting = [...action, "evidence"].map((check) => out(check));
    const reason = "stopped-by-principal";
    expect(
      gateRunProblems([...waiting, out("evidence", "fail"), decide("stop", { reason })]),
    ).toEqual([]);
    // A stop of something else leaves the missing decision in view.
    const stop = [out("limits-approval", "fail", 2), decide("stop", { gateRun: 2, reason })];
    expect(gateRunProblems([...waiting, ...stop])).toEqual([
      "a outbound-gate run 1 has verdicts and no decision",
    ]);
  });
  it.each([
    ["fail", "go"],
    ["indeterminate", "go"],
    ["ask-more", "go"],
    ["ask-principal", "go"],
    ["fail", "ask-principal"],
    ["ask-more", "ask-principal"],
    ["fail", "ask-more"],
  ])("finds an action with a verdict %s that ends in %s", (verdict, outcome) => {
    const events = [out("mandate"), out("fitness", verdict), decide(outcome)];
    expect(gateRunProblems(events)).toEqual([
      `event 2: a outbound-gate run 1 ends in ${outcome} over ${verdict}`,
    ]);
    expect(() => assertGateRuns("scenario/main", events)).toThrow(
      /scenario\/main: gate runs are not sound\n {2}event 2/,
    );
  });
  it("finds a message admitted over a question for the principal, and allows a failed item", () => {
    const admit = decide("admit", { part: "inbound-gate" });
    expect(gateRunProblems([into("source", "ask-principal"), admit])).toHaveLength(1);
    // CORE-C-3a: nobody is asked to approve a message that the same run already refuses.
    const hold = { ...admit, outcome: "ask-principal" } as const;
    expect(gateRunProblems([into("authority", "ask-principal"), hold])).toEqual([]);
    // An item that failed is left out of a held message, as it is of an admitted one.
    expect(
      gateRunProblems([into("source", "indeterminate"), into("authority", "ask-principal"), hold]),
    ).toEqual([]);
    expect(
      gateRunProblems([
        into("authority", "indeterminate"),
        into("authority", "ask-principal"),
        hold,
      ]),
    ).toHaveLength(1);
    expect(
      gateRunProblems([into("authority", "fail"), into("authority", "ask-principal"), hold]),
    ).toHaveLength(1);
    expect(gateRunProblems([into("source"), into("source", "fail"), admit])).toEqual([]);
  });
  it("takes the hold before the ask for more, and a refusal before both (CORE-C-3a)", () => {
    const ends = (outcome: string, ...checks: Event[]) =>
      gateRunProblems([...checks, decide(outcome, { part: "inbound-gate" })]);
    const hold = into("authority", "ask-principal");
    const askMore = into("authority", "ask-more");
    expect(ends("ask-principal", askMore, hold)).toEqual([]);
    expect(ends("ask-principal", hold, into("fitness", "ask-more"))).toEqual([
      "event 1: a inbound-gate run 1 checks fitness after a hold",
    ]);
    expect(ends("refuse", hold, into("terms", "fail"))).toHaveLength(2);
    expect(ends("ask-more", askMore)).toEqual([]);
    expect(ends("ask-more", askMore, hold)).toHaveLength(1);
    // The hold is the decision of its run, with its own reason.
    expect(ends("refuse", askMore, hold)).toEqual([
      "event 2: a inbound-gate run 1 ends in refuse for undefined after a hold for undefined",
    ]);
    const asked = into("authority", "ask-principal", 1, "approval-required");
    const decided = (reason: string) =>
      gateRunProblems([
        askMore,
        asked,
        decide("ask-principal", { part: "inbound-gate", reason } as Partial<TraceEvent>),
      ]);
    expect(decided("approval-required")).toEqual([]);
    expect(decided("representation-out-of-scope")).toHaveLength(1);
    // No message waits for a person that no check asked for.
    expect(ends("ask-principal", askMore)).toEqual([
      "event 1: a inbound-gate run 1 asks the principal without a hold",
    ]);
    expect(ends("ask-principal", into("authority"))).toHaveLength(1);
    for (const verdict of ["fail", "indeterminate"]) {
      const refused = into("authority", verdict, 1, "representation-invalid");
      // A candidate reason cures an item. It says nothing about the message as a whole, so a
      // mandate that the sender can replace gives ask-more itself.
      const outOfScope = into("authority", verdict, 1, "representation-out-of-scope");
      const stale = into("authority", verdict, 1, "stale-data");
      const integrity = into("integrity", verdict, 1, "stale-data");
      for (const outcome of ["ask-principal", "ask-more"]) {
        const asked = outcome === "ask-more" ? askMore : hold;
        expect(ends(outcome, refused, asked)).toHaveLength(1);
        expect(ends(outcome, outOfScope, asked)).toHaveLength(1);
        expect(ends(outcome, stale, asked)).toHaveLength(1);
        expect(ends(outcome, integrity)).toHaveLength(1);
      }
    }
  });
  it("finds a message admitted or held over a failure of its own terms or needed evidence", () => {
    const text = "A rule.";
    const verdict = (check: string, verdict: string, rule?: string, reason?: string) => ({
      ...into(check, verdict, 1, reason),
      ...(rule ? { rule: { id: rule, text } } : {}),
    });
    for (const outcome of ["admit", "ask-principal"]) {
      const end = decide(outcome, { part: "inbound-gate" });
      const hold = outcome === "admit" ? [] : [into("authority", "ask-principal")];
      // Only what is wrong with the decision counts here, and not the order of the checks.
      const run = (event: Event) =>
        gateRunProblems([into("source"), event, ...hold, end]).filter((p) => p.includes("ends in"));
      for (const failed of ["fail", "indeterminate"]) {
        expect(run(verdict("terms", failed))).toHaveLength(1);
        expect(run(verdict("terms", failed, "default-terms"))).toEqual([]);
        // Terms that cannot be read refuse the message, also where only one item carries them.
        // A term that could not be decided leaves that item out (section 5.2).
        expect(run(verdict("terms", failed, "default-terms", "unsupported-term"))).toHaveLength(1);
        expect(run(verdict("terms", failed, "default-terms", "indeterminate-policy"))).toEqual([]);
        // A source failure that the gate marks as the message's own cannot be left out.
        expect(run({ ...verdict("source", failed), decidesMessage: true })).toHaveLength(1);
        expect(run(verdict("source", failed))).toEqual([]);
      }
      // The hold comes before an ask for more (CORE-C-3a).
      expect(run(verdict("fitness", "ask-more", "CORE-IN-21"))).toHaveLength(
        outcome === "admit" ? 1 : 0,
      );
      expect(run(verdict("fitness", "fail", "CORE-IN-20"))).toHaveLength(1);
      expect(run(verdict("fitness", "fail", "urn:rule:fitness"))).toEqual([]);
    }
  });
  it("asks for a needed kind that never arrived before an item's unreadable terms refuse", () => {
    const text = "A rule.";
    const unreadable = {
      ...into("terms", "fail", 1, "unsupported-term"),
      rule: { id: "default-terms", text },
    };
    const uncovered = (verdict: string) => ({
      ...into("fitness", verdict, 1, "evidence-missing"),
      rule: { id: "CORE-IN-21", text },
    });
    const ends = (outcome: string, ...events: Event[]) =>
      gateRunProblems([unreadable, ...events, decide(outcome, { part: "inbound-gate" })]);
    // Section 5.2: the coverage rule comes first, and it asks for more.
    expect(ends("ask-more", uncovered("ask-more"))).toEqual([]);
    expect(ends("refuse", uncovered("ask-more"))).toEqual([]);
    expect(ends("admit", uncovered("ask-more"))).toHaveLength(1);
    expect(ends("admit", uncovered("pass"))).toHaveLength(1);
    // Nothing else that could be asked for comes before those terms, and no other failure waits.
    expect(ends("ask-more", uncovered("pass"))).toHaveLength(1);
    expect(ends("ask-more", into("fitness", "ask-more"))).toHaveLength(1);
    expect(
      ends("ask-more", { ...uncovered("fail"), rule: { id: "CORE-IN-20", text } }),
    ).toHaveLength(1);
    expect(ends("ask-more", into("terms", "fail"), uncovered("ask-more"))).toHaveLength(1);
    expect(
      ends("ask-principal", uncovered("ask-more"), into("authority", "ask-principal")),
    ).not.toEqual([]);
  });
  it("finds a run that starts again, goes on after its decision, or never decides", () => {
    expect(gateRunProblems([out("recipient"), out("mandate"), decide("go")])).toEqual([
      "event 1: a outbound-gate run 1 goes back to mandate",
    ]);
    expect(gateRunProblems([out("mandate"), decide("go"), out("recipient")])).toEqual([
      "event 2: a outbound-gate run 1 has a check after its decision",
    ]);
    expect(gateRunProblems([out("mandate"), decide("stop"), decide("go")])).toHaveLength(1);
    expect(gateRunProblems([out("mandate")])).toEqual([
      "a outbound-gate run 1 has verdicts and no decision",
    ]);
  });
  it("places conversation between integrity and source and ends on failure", () => {
    const refuse = decide("refuse", { part: "inbound-gate", reason: "protocol-violation" });
    const failed = into("conversation", "fail", 1, "protocol-violation");
    expect(gateRunProblems([into("integrity"), failed, refuse])).toEqual([]);
    expect(gateRunProblems([into("integrity"), failed, into("source"), refuse])).not.toEqual([]);
    expect(gateRunProblems([into("integrity"), into("source"), failed, refuse])).not.toEqual([]);
  });
  it("finds a check after integrity failed, and an event with no run", () => {
    const refuse = decide("refuse", { part: "inbound-gate" });
    expect(gateRunProblems([into("integrity", "fail"), into("source"), refuse])).toEqual([
      "event 1: a inbound-gate run 1 checks source after integrity failed",
    ]);
    expect(gateRunProblems([event({ gateRun: undefined })])).toEqual([
      "event 0: a check of the a outbound-gate names no gate run",
    ]);
  });
  it.each([
    "stopped-by-principal",
    "status-withdrawn",
    "approval-denied",
  ])("requires an open hold for %s", (reason) => {
    const subject = { actionDigest: "sha-256:x" };
    const held = [out("limits-approval", "ask-principal"), decide("ask-principal", subject)];
    const request = event({ ...subject, kind: "ask-principal", part: "principal" });
    const close = decide("stop", { ...subject, reason, gateRun: 3 });
    const go = [out("mandate", "pass", 2), decide("go", { actionDigest: "sha-256:y", gateRun: 2 })];
    expect(gateRunProblems([...held, close])).not.toEqual([]);
    expect(gateRunProblems([...held, request, ...go, close])).toEqual([]);
    expect(
      gateRunProblems([...go, ...held, request, { ...close, actionDigest: "sha-256:y" }]),
    ).not.toEqual([]);
    expect(gateRunProblems([close])).not.toEqual([]);
    expect(gateRunProblems([...held, { ...close, actionDigest: "sha-256:y" }])).not.toEqual([]);
    expect(gateRunProblems([...held, request, close, { ...close, gateRun: 4 }])).not.toEqual([]);
  });
  it("requires the inbound request for this exact message", () => {
    const subject = { messageId: "urn:test:request", messageDigest: "sha-256:x" };
    const held = [
      into("source", "ask-principal"),
      decide("ask-principal", { part: "inbound-gate", ...subject }),
    ];
    const request = event({ ...subject, kind: "ask-principal", part: "principal" });
    const close = decide("refuse", {
      ...subject,
      part: "inbound-gate",
      gateRun: 2,
      reason: "approval-denied",
    });
    expect(gateRunProblems([...held, request, close])).toEqual([]);
    expect(
      gateRunProblems([...held, { ...request, messageDigest: "sha-256:y" }, close]),
    ).not.toEqual([]);
    expect(
      gateRunProblems([...held, request, { ...close, messageId: "urn:test:other" }]),
    ).not.toEqual([]);
  });
  it("allows a decision without a verdict only where nothing goes ahead", () => {
    const alone = (outcome: string, reason: string) =>
      gateRunProblems([decide(outcome, { reason } as Partial<TraceEvent>)]);
    expect(alone("stop", "approval-denied")).toHaveLength(1);
    // DA-13: a holder's refusal of a query does not show which check gave it.
    expect(alone("refuse", "rule-not-accepted")).toEqual([]);
    expect(alone("stop", "not-authorised")).toHaveLength(1);
    expect(alone("go", "approval-denied")).toHaveLength(1);
  });
});
