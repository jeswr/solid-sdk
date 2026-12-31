// AUTHORED-BY Codex GPT-6
import { DataFactory, type Store } from "n3";
import { describe, expect, it } from "vitest";
import { openContext } from "../src/context.ts";
import { TRACES } from "../src/flows/traces.ts";
import { ANS, AWP, NS, RDF } from "../src/names.ts";
import requirements from "../src/parts/requirements.ts";
import { compareTraces } from "../src/requirements/check.ts";

const { namedNode, literal } = DataFactory;
const context = openContext();
const trace = `${TRACES}/mortgage-main--baseline.json`;
const event = (seq: number) => namedNode(`${NS}recorded-event/mortgage-main_${seq}`);
const property = (local: string) => namedNode(ANS + local);
const type = namedNode(`${RDF}type`);

function graph(update: (data: Store) => void) {
  const changed = openContext();
  update(changed.data);
  return compareTraces(changed);
}

type Entry = { seq: number; [key: string]: unknown };
function recording(seq: number, update: (entry: Entry, events: Entry[]) => void) {
  const run = JSON.parse(context.read(trace)) as { events: Entry[] };
  const entry = run.events.find((item) => item.seq === seq);
  if (!entry) throw new Error(`Expected event ${seq}`);
  update(entry, run.events);
  return compareTraces({
    ...context,
    read: (path) => (path === trace ? JSON.stringify(run) : context.read(path)),
  });
}

it("requires equal action digests to belong to the same trace", () => {
  const copy = openContext(undefined, { [`${TRACES}/copy.json`]: context.read(trace) });
  copy.data.removeQuad(event(173), property("traceFile"), literal("mortgage-main--baseline"));
  copy.data.addQuad(event(173), property("traceFile"), literal("copy"));
  expect(
    compareTraces(copy)
      .findings.map(({ what }) => what)
      .join(),
  ).toContain("same trace");
});

describe("the cited event inventory", () => {
  it("requires each citation to name a recorded event", () => {
    const result = graph((data) => {
      data.removeQuad(event(57), type, property("RecordedEvent"));
    });
    expect(result.findings.map(({ what }) => what).join()).toContain("RecordedEvent");
  });

  it("counts only events cited by the rows", () => {
    const result = graph((data) => {
      data.removeQuad(namedNode(`${NS}risk-claim/ASI06-3`), property("evidenceEvent"), event(57));
    });
    expect(result.findings.map(({ what }) => what).join()).toContain("not cited");
    expect(result.events).toBe(compareTraces(context).events - 1);
  });

  it("counts links from claims only", () => {
    const result = graph((data) => {
      data.removeQuad(namedNode(`${NS}risk-claim/ASI06-3`), property("evidenceEvent"), event(57));
      data.addQuad(event(58), property("evidenceEvent"), event(57));
    });
    expect(result.findings.map(({ what }) => what).join()).toContain("RiskClaim");
    expect(result.events).toBe(compareTraces(context).events - 1);
  });

  it("requires one event node per trace and number", () => {
    const result = graph((data) => {
      const copy = namedNode(`${NS}recorded-event/copy`);
      for (const { predicate, object } of data.getQuads(event(57), null, null, null))
        data.addQuad(copy, predicate, object);
      data.addQuad(namedNode(`${NS}risk-claim/ASI06-3`), property("evidenceEvent"), copy);
    });
    expect(result.findings.map(({ what }) => what).join()).toContain("same trace and number");
  });

  it("requires a unique sequence number even for identical events", () => {
    const result = recording(57, (entry, events) => events.push(entry));
    expect(result.findings.map(({ what }) => what).join()).toContain("duplicate sequence");
  });
});

describe("a recorded event's identity", () => {
  it.each([
    [53, "agent", "bank"],
    [53, "part", "outbound-gate"],
    [53, "gateRun", 99],
    [55, "caption", "A different product"],
    [57, "messageId", "urn:example:other-message"],
    [154, "actionDigest", "other-action"],
  ] as const)("checks event %i's %s", (seq, field, value) => {
    const result = recording(seq, (entry) => {
      expect(entry[field]).toBeDefined();
      expect(entry[field]).not.toEqual(value);
      entry[field] = value;
    });
    expect(result.findings.map(({ what }) => what).join()).toContain("identity");
  });

  it("compares values independently of JSON key order", () => {
    const result = recording(53, (entry, events) => {
      events[events.indexOf(entry)] = {
        seq: entry.seq,
        rule: Object.fromEntries(Object.entries(entry.rule as object).reverse()),
        ...Object.fromEntries(
          Object.entries(entry)
            .filter(([key]) => key !== "rule")
            .reverse(),
        ),
      };
    });
    expect(result.findings).toEqual([]);
  });

  it.each(["pass", "fail"])("checks the printed decision verdict %s", (verdict) => {
    const result = graph((data) => {
      data.addQuad(event(57), property("eventVerdict"), namedNode(`${AWP}verdict/${verdict}`));
    });
    if (verdict === "pass") expect(result.findings).toEqual([]);
    else expect(result.findings.map(({ what }) => what).join()).toContain("verdict");
  });
});

describe("the trace files in the checkout", () => {
  it("reports a missing cited file when other recordings are present", async () => {
    const { findings } = await requirements.run({
      ...context,
      exists: (path) => path !== trace && context.exists(path),
      list: (pattern) => context.list(pattern).filter((path) => path !== trace),
    });
    expect(findings?.map(({ where }) => where)).toContain("mortgage-main--baseline");
  });

  it.each([
    [],
    [`${TRACES}/index.json`],
  ] as string[][])("reports a skipped trace comparison", async (...paths) => {
    const { notes } = await requirements.run({
      ...context,
      list: (pattern) => (pattern === `${TRACES}/*.json` ? paths : context.list(pattern)),
    });
    expect(notes?.join()).toContain("trace comparison skipped");
  });
});
