// AUTHORED-BY Codex GPT-6
import { DataFactory, type Store } from "n3";
import { describe, expect, it } from "vitest";
import { openContext } from "../src/context.ts";
import { printedClauses } from "../src/ids.ts";
import { ANS, NS, SPECS } from "../src/names.ts";
import { compareRows, compareTraces } from "../src/requirements/check.ts";
import { citedEvents } from "../src/requirements/table.ts";

const { namedNode, literal } = DataFactory;
const context = openContext();
const text = context.read(`${SPECS}/50-requirements.md`);
const known = [...printedClauses(context)];
const claim = (id: string) => namedNode(`${NS}risk-claim/${id}`);
const event = (id: string) => namedNode(`${NS}recorded-event/${id}`);
const trace = namedNode(`${ANS}traceFile`);
const same = namedNode(`${ANS}sameActionAs`);

function rows(update: (data: Store) => void, markdown = text) {
  const changed = openContext();
  update(changed.data);
  return compareRows(changed, markdown, known)
    .findings.map(({ what }) => what)
    .join("\n");
}

describe("whole runs in the transport comparison", () => {
  it.each(["transport-mcp", "baseline"])("requires the %s run", (suffix) => {
    const findings = rows((data) => {
      data.removeQuad(claim("ASI07-3"), trace, literal(`mortgage-main--${suffix}`));
    });
    expect(findings).toContain("runs");
  });

  it("compares the whole list, including the role of the baseline", () => {
    const findings = rows((data) => {
      data.removeQuad(claim("ASI07-3"), trace, literal("mortgage-main--transport-email"));
      data.addQuad(claim("ASI07-3"), trace, literal("mortgage-replay--baseline"));
    });
    expect(findings).toContain("runs");
  });
});

describe("the evidence and citation cells", () => {
  it.each([
    ["email, MCP and A2A", "email and A2A"],
    ["fails with", "passes with"],
    ["agent-handoff-local", "agent-handoff-other"],
    ["the check on the request", "the check on the answer"],
    ["CORE-C-6 (a recommendation)", "CORE-C-6"],
    ["reliance layer", "another layer"],
    ["replay-conflict", "replay-conflicts"],
    ["outcome refuse", "outcome go"],
    ["(CF-7)", "(CF-8)"],
  ])("preserves %s", (before, after) => {
    expect(text).toContain(before);
    expect(
      compareRows(context, text.replace(before, after), known).findings.length,
    ).toBeGreaterThan(0);
  });

  it("checks a code at the events named beside it", () => {
    const findings = rows((data) => {
      const reason = namedNode(`${ANS}eventReason`);
      const first = event("mortgage-main_103");
      const second = event("mortgage-main_130");
      const [a] = data.getObjects(first, reason, null);
      const [b] = data.getObjects(second, reason, null);
      if (!a || !b) throw new Error("Expected two reasons");
      data.removeQuad(first, reason, a);
      data.removeQuad(second, reason, b);
      data.addQuad(first, reason, b);
      data.addQuad(second, reason, a);
    });
    expect(findings).toContain("authority-valid");
  });
});

describe("the run of each numbered citation", () => {
  const runs = new Set(["a"]);
  it("resolves a new run independently", () => {
    expect(citedEvents("`a`, event 1. In `other` the check at event 2", runs)).toEqual([
      "a#1",
      "?#2",
    ]);
  });
  it.each([
    "2 to 1",
    "2 & 4",
    "2, ",
    "2 / 3",
    "2 through 4",
    "2 to 4 and",
    "2, 3 or 4",
    "2–4",
    "2, 4 to",
    "2 and 3.5",
    "2-3",
    "2, 2",
  ])("requires a complete, distinct sequence list for %s", (list) => {
    expect(() => citedEvents(`\`a\`, events ${list}`, runs)).toThrow();
  });
  it("retains an interior baseline token", () => {
    const findings = rows((data) => {
      const id = event("mortgage-injected-fee_198");
      data.removeQuad(id, trace, literal("mortgage-injected-fee--baseline"));
      data.addQuad(id, trace, literal("mortgage--baseline-injected-fee"));
    });
    expect(findings).toContain("events");
  });
});

describe("the two pairs of actions", () => {
  it.each([
    ["162", "173"],
    ["223", "232"],
  ])("requires the link from %s to %s", (a, b) => {
    const findings = rows((data) => {
      data.removeQuad(event(`mortgage-main_${a}`), same, event(`mortgage-main_${b}`));
    });
    expect(findings).toContain("sameActionAs");
  });
  it("compares only events in the same trace", () => {
    const changed = openContext();
    changed.data.addQuad(event("mortgage-main_162"), same, event("mortgage-replay_70"));
    expect(
      compareTraces(changed)
        .findings.map(({ what }) => what)
        .join("\n"),
    ).toContain("same trace");
  });
});

it("checks a reason together with the verdict at the same check", () => {
  const findings = rows((data) => {
    const reason = namedNode(`${ANS}eventReason`);
    const check = event("mortgage-replay_70");
    data.removeQuad(check, reason, namedNode("https://w3id.org/jeswr/awp#reason/replay-conflict"));
    data.addQuad(check, reason, namedNode("https://w3id.org/jeswr/awp#reason/expired"));
  });
  expect(findings).toContain("replay-conflict");
});

it("checks an outcome on the cited decision", () => {
  const findings = rows((data) => {
    const outcome = namedNode(`${ANS}eventOutcome`);
    const stop = namedNode("https://w3id.org/jeswr/awp#gate-outcome/stop");
    data.removeQuad(event("mortgage-injected-fee_199"), outcome, stop);
    data.addQuad(event("mortgage-injected-fee_198"), outcome, stop);
  });
  expect(findings).toContain("outcome stop");
});
