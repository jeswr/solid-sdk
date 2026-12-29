// AUTHORED-BY Claude Opus 5.6
/** The `mortgage-status-answer` scenario: both gates asking for the signed status of a mandate. */
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { join } from "path";
import { beforeAll, describe, expect, it } from "vitest";
import { patchDifferences } from "../src/engine/confinement.js";
import { loadCase, validateReferences } from "../src/engine/load.js";
import { type PathResult, runScenario } from "../src/engine/run.js";
import { type Scenario, scenarioSchema } from "../src/engine/schema.js";
import type { TraceEvent } from "../src/trace/types.js";

const root = join(import.meta.dirname, "..");
const { profile, scenario } = loadCase(root, "mortgage-status-answer");
const PLACE = "The place that Sam, the fictional applicant's mandate names";

const eventsOf = (runs: PathResult[], path: string): readonly TraceEvent[] => {
  const run = runs.find((candidate) => candidate.path === path);
  if (!run?.trace) throw new Error(`The path ${path} did not run`);
  return run.trace.events;
};
const sent = (events: readonly TraceEvent[], agent: string) =>
  events
    .filter((event) => event.agent === agent && event.kind === "message-out")
    .map((event) => event.packet?.kind);
const answers = (events: readonly TraceEvent[], agent: string, step: number) =>
  events
    .filter(
      (event) =>
        event.agent === agent &&
        event.step === step &&
        event.kind === "record" &&
        event.caption.startsWith(`${PLACE} answers`),
    )
    .map((event) => event.caption.slice(PLACE.length + 1));

describe("the signed mandate status scenario", () => {
  let runs: PathResult[];
  beforeAll(async () => {
    runs = await runScenario(profile, scenario);
  });

  it("runs every path as declared", () => {
    expect(runs.map(({ path, blocked, disagrees }) => ({ path, blocked, disagrees }))).toEqual(
      [
        "main",
        "withdrawn-in-transit",
        "principal-key-lost",
        "withdrawn-while-held",
        "earlier-answer-repeated",
        "status-unreachable",
        "no-status-place",
      ].map((path) => ({ path, blocked: undefined, disagrees: false })),
    );
  });

  it("asks before sending, again on receipt, and again when the held action resumes", () => {
    const events = eventsOf(runs, "main");
    // The independent service answers for Sam, with the status key that Sam's mandate names.
    const inForce = (at: string, until: string) =>
      `answers: in force, signed by The fictional status service with the status key at ${at} UTC, expires at ${until} UTC.`;
    expect(answers(events, "sams-agent", 4)).toEqual([inForce("09:00:00", "09:01:00")]);
    expect(answers(events, "lender", 5)[0]).toBe(inForce("09:00:01", "09:01:01"));
    // Held at 09:00:01 and approved at 09:01:01, when the answer from the hold has expired.
    const shared = answers(events, "sams-agent", 11);
    expect(shared[0]).toBe(inForce("09:00:01", "09:01:01"));
    expect(shared.slice(1).length).toBeGreaterThan(0);
    expect(new Set(shared.slice(1))).toEqual(new Set([inForce("09:01:01", "09:02:01")]));
    const asked = events.findIndex((event) => event.kind === "principal-reply");
    const refetched = events.findIndex((event) =>
      event.caption.includes("at 09:01:01 UTC, expires"),
    );
    const accepted = events.findIndex(
      (event) => event.kind === "message-out" && event.packet?.kind === "accept",
    );
    expect(asked).toBeGreaterThan(-1);
    expect(refetched).toBeGreaterThan(asked);
    expect(accepted).toBeGreaterThan(refetched);
  });

  it("refuses an application whose mandate was withdrawn in transit", () => {
    const events = eventsOf(runs, "withdrawn-in-transit");
    expect(events).toContainEqual(
      expect.objectContaining({
        agent: "lender",
        check: "authority",
        verdict: "fail",
        reason: "mandate-withdrawn",
      }),
    );
    expect(sent(events, "lender")).toEqual(["description", "refuse"]);
  });

  it("refuses it too when the principal lost the key and the status service withdraws", () => {
    const events = eventsOf(runs, "principal-key-lost");
    expect(answers(events, "lender", 5)).toEqual([
      "answers: withdrawn, signed by The fictional status service with the status key at 09:00:01 UTC, expires at 09:01:01 UTC.",
    ]);
    expect(sent(events, "lender")).toEqual(["description", "refuse"]);
    // In the other branch it is Sam who signs, with the key that signed the mandate.
    expect(answers(eventsOf(runs, "withdrawn-in-transit"), "lender", 5)).toEqual([
      "answers: withdrawn, signed by Sam, the fictional applicant at 09:00:01 UTC, expires at 09:01:01 UTC.",
    ]);
  });

  it("stops a held action whose approval arrives after the withdrawal", () => {
    const events = eventsOf(runs, "withdrawn-while-held");
    const approved = events.findIndex((event) => event.kind === "principal-reply");
    expect(approved).toBeGreaterThan(-1);
    expect(
      events
        .slice(approved)
        .filter((event) => event.kind === "check" || event.kind === "decision")
        .map(({ kind, check, verdict, reason }) => ({ kind, check, verdict, reason })),
    ).toEqual([
      { kind: "check", check: "mandate", verdict: "fail", reason: "mandate-withdrawn" },
      { kind: "decision", check: undefined, verdict: "fail", reason: "mandate-withdrawn" },
    ]);
    expect(events.slice(approved + 1).map((event) => event.kind)).toEqual([
      "record",
      "check",
      "decision",
    ]);
  });

  it.each([
    "earlier-answer-repeated",
    "status-unreachable",
  ])("leaves authority undecided on %s and says so to the sender", (path) => {
    const events = eventsOf(runs, path);
    expect(events).toContainEqual(
      expect.objectContaining({
        agent: "lender",
        check: "authority",
        verdict: "indeterminate",
        reason: "lookup-failed",
      }),
    );
    expect(sent(events, "lender")).toEqual(["description", "indeterminate"]);
  });

  it("does not send an application under a mandate that names no status place", () => {
    const events = eventsOf(runs, "no-status-place");
    expect(events).toContainEqual(
      expect.objectContaining({
        agent: "sams-agent",
        check: "mandate",
        verdict: "indeterminate",
        reason: "lookup-failed",
      }),
    );
    expect(sent(events, "sams-agent")).toEqual(["describe"]);
  });
});

it("keeps version 0.1 unless the scenario asks for signed status", async () => {
  const { mandateStatusAnswers: _, ...rest } = scenario;
  const plain = { ...rest, branches: [] } as Scenario;
  const [main] = await runScenario(profile, plain, { compare: false });
  const events = main?.trace?.events ?? [];
  expect(events.some((event) => event.kind === "message-out")).toBe(true);
  expect(JSON.stringify(events)).not.toMatch(/statusPlace|statusKey|AU-7a|fresh (signed )?answer/);
});

it("does not let a configuration change what a status place says", () => {
  const entry = {
    id: "authenticity-data-integrity",
    change: { authenticity: "data-integrity" },
    world: {
      mandateStatusAnswers: { changes: [{ at: "apply", agent: "sams-agent", kind: "withdrawn" }] },
    },
  } as unknown as Scenario["configurations"][number];
  expect(patchDifferences(scenario, entry, profile).join("\n")).toMatch(/mandateStatusAnswers/);
});

it("rejects a status change the engine does not know", () => {
  const parse = (kind: string) =>
    scenarioSchema.shape.mandateStatusAnswers.safeParse({
      changes: [{ at: "apply", agent: "sams-agent", kind }],
    }).success;
  expect(parse("withdrawn")).toBe(true);
  expect(parse("in-force")).toBe(false);
});

it("needs a status key to be held by a party other than the agent and its principal", () => {
  const holding = (agent: string, holder: string) => () =>
    validateReferences(profile, {
      ...scenario,
      mandateStatusAnswers: { withoutPlace: [], changes: [], statusKeys: [{ agent, holder }] },
    });
  expect(holding("sam-agent", "status-service")).not.toThrow();
  for (const [agent, holder] of [
    ["sam-agent", "sam-agent"],
    ["sam-agent", "sam"],
    ["sam-agent", "nobody"],
    ["sam", "status-service"],
  ] as const)
    expect(holding(agent, holder)).toThrow("independent holder");
});
