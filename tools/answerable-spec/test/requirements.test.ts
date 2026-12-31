// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
import { describe, expect, it } from "vitest";
import { openContext } from "../src/context.ts";
import { ANS, FORMAL, NS, SPECS } from "../src/names.ts";
import citations from "../src/parts/citations.ts";
import requirements from "../src/parts/requirements.ts";
import { compareTraces, hasTraces } from "../src/requirements/check.ts";
import { citedEvents } from "../src/requirements/table.ts";
import { inspect } from "../src/run.ts";

const TEXT = `${SPECS}/50-requirements.md`;
const RDF = `${FORMAL}/requirements/50-requirements.ttl`;

function changed(path: string, before: string, after: string) {
  const text = openContext().read(path);
  expect(text).toContain(before);
  return openContext(undefined, { [path]: text.replace(before, after) });
}

describe("the events that a row cites", () => {
  const runs = new Set(["a", "b--c"]);
  it.each([
    ["`a`, events 1 to 3 (`fail`) and event 7", ["a#1", "a#2", "a#3", "a#7"]],
    ["`a`, events 1 and 4 to 5. In `b--c` the check at event 2", ["a#1", "a#4", "a#5", "b--c#2"]],
    ["`other`, event 1", ["?#1"]],
    ["By design: no event is cited", []],
  ])("%s", (text, events) => {
    expect(citedEvents(text, runs)).toEqual(events);
  });
});

describe("the tables of the requirements document", () => {
  it("say what the RDF says", async () => {
    const { findings } = await inspect([requirements], openContext());
    expect(findings).toEqual([]);
  });

  it("names at least one event for each claim marked Partly", () => {
    const { data } = openContext();
    const partial = data.getSubjects(`${ANS}evidenceStatus`, `${ANS}PartlyShown`, null);
    expect(partial.length).toBeGreaterThan(0);
    for (const claim of partial) {
      expect(
        data.getObjects(claim, `${ANS}evidenceEvent`, null).length,
        claim.value,
      ).toBeGreaterThan(0);
    }
  });

  it("links both approval prompts to their replies and the actions sent", () => {
    const { data } = openContext();
    const events = data.getObjects(`${NS}risk-claim/ASI09-1`, `${ANS}evidenceEvent`, null);
    const ofKind = (kind: string) =>
      events
        .filter((event) => data.getObjects(event.value, `${ANS}eventKind`, null)[0]?.value === kind)
        .map(({ value }) => value);
    const targets = (ids: string[]) =>
      ids
        .map((id) => {
          const links = data.getObjects(id, `${ANS}sameActionAs`, null);
          expect(links, id).toHaveLength(1);
          return links[0]?.value;
        })
        .sort();
    const prompts = ofKind("ask-principal");
    const replies = ofKind("principal-reply");
    const messages = ofKind("message-out");
    expect(prompts).toHaveLength(2);
    expect(replies).toHaveLength(2);
    expect(targets(prompts)).toEqual(replies.sort());
    expect(messages).toHaveLength(3);
    const actions = targets(replies);
    expect(new Set(actions).size).toBe(2);
    expect(messages).toEqual(expect.arrayContaining(actions));
  });

  it.each([
    ["a clause in the text", TEXT, "CORE-D-6, CORE-IN-16", "CORE-IN-16", "clauses"],
    ["a clause in the RDF", RDF, "c:CORE-D-6, ", "", "clauses"],
    [
      "a claim",
      TEXT,
      "The reference architecture keeps keys out of the core |",
      "The reference architecture keeps a key in the core |",
      "no row prints",
    ],
    ["the name of a risk", TEXT, "| ASI10 Rogue agents", "| ASI10 Rogue", "no row prints"],
    [
      "the evidence word",
      TEXT,
      "| Shown: `mortgage-over-ask`",
      "| Partly: `mortgage-over-ask`",
      "status",
    ],
    ["an event in the text", TEXT, "events 81 to 82", "events 81 to 83", "events"],
    ["the run in the text", TEXT, "`mortgage-over-ask`", "`mortgage-over`", "events"],
    [
      "a reason in the text",
      TEXT,
      "fails with `replay-conflict`",
      "fails with `expired`",
      "expired",
    ],
    [
      "an outcome in the text",
      TEXT,
      "`replay-conflict`; outcome refuse",
      "`replay-conflict`; outcome stop",
      "outcome stop",
    ],
  ])("a change of %s is a finding", async (_, path, before, after, what) => {
    const { findings } = await inspect([requirements], changed(path, before, after));
    expect(findings.map((finding) => finding.what).join("\n")).toContain(what);
  });

  it("a row that is only in the text is a finding", async () => {
    const row =
      "| ASI10 | Something new | CORE-S-1 | By design |\n| ASI10 | The principal can stop";
    const context = changed(TEXT, "| ASI10 | The principal can stop", row);
    const { findings } = await inspect([requirements], context);
    expect(findings.map(({ where }) => where)).toEqual(["text"]);
  });
});

// Some jobs of CI leave the recorded runs out.
describe.skipIf(!hasTraces(openContext()))("the recorded events", () => {
  it.each([
    ["a number", "ans:eventNumber 198", "ans:eventNumber 197", "198"],
    ["a check", "ans:eventCheck check:mandate", "ans:eventCheck check:recipient", "check"],
    ["a reason", "ans:eventReason r:not-authorised", "ans:eventReason r:prohibited", "reason"],
    ["an outcome", "ans:eventOutcome o:stop", "ans:eventOutcome o:refuse", "outcome"],
    [
      "the same action",
      "ans:sameActionAs event:mortgage-main_173",
      "ans:sameActionAs event:mortgage-main_232",
      "digest",
    ],
    [
      "a trace",
      '"mortgage-replay--baseline"',
      '"mortgage-replays--baseline"',
      "not a committed trace",
    ],
  ])("a change of %s is a finding", (_, before, after, what) => {
    const { findings } = compareTraces(changed(RDF, before, after));
    expect(findings.length).toBeGreaterThan(0);
    if (what !== "198") expect(findings.map((finding) => finding.what).join("\n")).toContain(what);
  });
});

describe("the clauses that any sentence names", () => {
  it("exist", async () => {
    expect((await inspect([citations], openContext())).findings).toEqual([]);
  });

  it.each([
    ["70-ideal-architecture", "(MW-15)", "(MW-1500)"],
    ["60-evaluation", "CF-8", "CF-800"],
    ["22-baseline-threat-model", "(DER-27)", "(DER-2700)"],
  ])("and one that does not is a finding in %s", async (name, before, after) => {
    const { findings } = await inspect([citations], changed(`${SPECS}/${name}.md`, before, after));
    expect(findings).toHaveLength(1);
  });
});
