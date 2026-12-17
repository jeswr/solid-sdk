// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-32b)
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { lstatSync, readdirSync, readFileSync, realpathSync } from "fs";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { join } from "path";
import { describe, expect, it } from "vitest";
import { digestBytes } from "../src/core/canonical.js";
import { loadCase } from "../src/engine/load.js";
import { runScenario } from "../src/engine/run.js";
import { runReference, SCENARIOS, type ScenarioId } from "../src/reference/mortgage.js";
import { BASELINE } from "../src/suites/baseline.js";
import {
  linkedTablePath,
  traceFileSchemaWithLinkedTable,
  traceLinkedTableSchema,
} from "../src/trace/schema.js";
import { INBOUND_CHECKS, OUTBOUND_CHECKS, outlineOf, type TraceFile } from "../src/trace/types.js";

const root = join(import.meta.dirname, "..");
const model = JSON.parse(readFileSync(join(root, "test/fixtures/model.json"), "utf8")) as {
  parts: { id: string }[];
  parties: { id: string }[];
  inboundChecks: { id: string }[];
  outboundChecks: { id: string }[];
  layers: { id: string; suites: { id: string; baseline?: boolean }[] }[];
};
const scenarios = Object.keys(SCENARIOS) as ScenarioId[];
const runs = new Map<ScenarioId, Promise<TraceFile>>();
const run = (s: ScenarioId) => {
  let p = runs.get(s);
  if (!p) {
    p = runReference(s);
    runs.set(s, p);
  }
  return p;
};

it("all committed traces are named in the manifest and linked views are resolvable and used", () => {
  const traces = join(root, "traces");
  expect(lstatSync(traces).isDirectory()).toBe(true);
  const directory = realpathSync(traces);
  const shared = join(directory, "linked");
  const sharedStat = lstatSync(shared, { throwIfNoEntry: false });
  if (sharedStat) {
    expect(sharedStat.isDirectory(), shared).toBe(true);
    expect(realpathSync(shared)).toBe(shared);
  }
  const read = (file: string) => {
    const path = join(directory, file);
    expect(lstatSync(path).isFile(), file).toBe(true);
    expect(realpathSync(path)).toBe(path);
    return JSON.parse(readFileSync(path, "utf8"));
  };
  const tables = new Map(
    (sharedStat ? readdirSync(shared) : []).map((file) => {
      const reference = `linked/${file}`;
      expect(linkedTablePath.test(reference), reference).toBe(true);
      const table = traceLinkedTableSchema.parse(read(reference));
      for (const [key, view] of Object.entries(table)) expect(digestBytes(view.jsonld)).toBe(key);
      return [reference, table] as const;
    }),
  );
  const schema = traceFileSchemaWithLinkedTable((path) => tables.get(path));
  const used = new Map<string, Set<string>>();
  const manifest: { paths: { scenario: string; configuration?: string; trace?: string }[] } =
    JSON.parse(readFileSync(join(root, "scenario-runs.json"), "utf8"));
  const groupsByFile = new Map(manifest.paths.map((row) => [row.trace, row]));
  for (const file of readdirSync(directory)) {
    if (!file.endsWith(".json") || file === "index.json") continue;
    const group = groupsByFile.get(file);
    if (!group) throw new Error(`Trace file ${file} is not named in the manifest`);
    const trace: TraceFile = read(file);
    const keys = trace.events.flatMap((event) => event.linked ?? []);
    schema.parse(trace);
    if (trace.linkedTable === undefined) continue;
    expect(trace.linkedTable, file).toBe(
      `linked/${group.scenario}--${group.configuration ?? "baseline"}.json`,
    );
    const references = used.get(trace.linkedTable) ?? new Set<string>();
    for (const key of keys) references.add(key);
    used.set(trace.linkedTable, references);
  }
  for (const [reference, table] of tables) {
    expect(used.has(reference), reference).toBe(true);
    expect(Object.keys(table), reference).toEqual([...(used.get(reference) ?? [])].sort());
  }
});

describe("reference traces follow their committed outlines", () => {
  for (const scenario of scenarios) {
    it(`${scenario}--${BASELINE.id}`, async () => {
      const expected = JSON.parse(
        readFileSync(join(root, "outlines", `${scenario}--${BASELINE.id}.json`), "utf8"),
      );
      expect(outlineOf(await run(scenario))).toEqual(expected);
    });
  }
});

describe("reference traces are reproducible and use the model's ids", () => {
  it("a second run of the core flow is identical, event for event", async () => {
    const again = await runReference("mortgage-core");
    expect(again).toEqual(await run("mortgage-core"));
  });

  it("every part, check, agent, layer and suite id is one the model defines", async () => {
    const parts = new Set(model.parts.map((p) => p.id));
    const parties = new Set(model.parties.map((p) => p.id));
    const checks = new Set([...model.inboundChecks, ...model.outboundChecks].map((c) => c.id));
    const suites = new Map(model.layers.map((l) => [l.id, new Set(l.suites.map((s) => s.id))]));
    for (const scenario of scenarios) {
      const trace = await run(scenario);
      for (const a of trace.agents) expect(parties.has(a.id)).toBe(true);
      for (const [layer, suite] of Object.entries(trace.configuration.layers))
        expect(suites.get(layer)?.has(suite)).toBe(true);
      for (const e of trace.events) {
        expect(parts.has(e.part)).toBe(true);
        expect(parties.has(e.agent)).toBe(true);
        if (e.check) expect(checks.has(e.check)).toBe(true);
        for (const r of e.refs ?? []) expect(suites.get(r.layer)?.has(r.suite)).toBe(true);
      }
      expect(trace.events.map((e) => e.seq)).toEqual(trace.events.map((_, i) => i + 1));
    }
  });

  it("the check lists match the model's, in order", () => {
    expect([...INBOUND_CHECKS]).toEqual(model.inboundChecks.map((c) => c.id));
    expect([...OUTBOUND_CHECKS]).toEqual(model.outboundChecks.map((c) => c.id));
  });

  it("inbound checks run in order for every admitted message", async () => {
    const trace = await run("mortgage-core");
    let seen: string[] = [];
    for (const e of trace.events) {
      if (e.part === "inbound-gate" && e.kind === "check" && e.check) {
        if (e.check === "integrity") seen = [];
        if (seen.at(-1) !== e.check) seen.push(e.check);
      }
      if (e.part === "inbound-gate" && e.kind === "decision" && e.outcome === "admit")
        expect(seen).toEqual([...INBOUND_CHECKS]);
    }
  });

  it("the branches end where the architecture says", async () => {
    const decisions = (t: TraceFile) =>
      t.events.filter(
        (e) => e.kind === "decision" && e.agent === "sams-agent" && e.part === "outbound-gate",
      );
    const over = decisions(await run("mortgage-over-ask"));
    expect(over.some((e) => e.outcome === "stop" && e.reason === "not-authorised")).toBe(true);
    const limit = await run("mortgage-out-of-limit");
    expect(
      limit.events.some((e) => e.check === "limits-approval" && e.reason === "limit-exceeded"),
    ).toBe(true);
    expect(
      decisions(limit).some((e) => e.outcome === "stop" && e.reason === "approval-denied"),
    ).toBe(true);
    const fee = decisions(await run("mortgage-injected-fee"));
    expect(fee.at(-1)).toMatchObject({ outcome: "stop", reason: "not-authorised" });
  });

  it("Sam's agent shows how it resolved trust in North Bank and in Harbour Bank", async () => {
    const trace = await run("mortgage-core");
    const recipient = trace.events.find((e) => e.check === "recipient" && e.agent === "sams-agent");
    expect(recipient?.resolution?.path.map((p) => p.kind)).toEqual([
      "own-list",
      "root",
      "register",
    ]);
    const bank = trace.events.find(
      (e) =>
        e.check === "source" &&
        e.agent === "sams-agent" &&
        e.caption.includes("Sam’s fictional bank"),
    );
    expect(bank?.resolution?.path.map((p) => p.kind)).toEqual(["own-list"]);
  });
});

describe("mortgage-main shows the index, the register chain and the stronger approval", () => {
  it("queries the index under public read, verifies each record against its lender", async () => {
    const trace = await run("mortgage-main");
    const query = trace.events.find((e) => e.agent === "index" && e.kind === "message-in");
    expect(query?.refs?.find((r) => r.layer === "data-access")?.suite).toBe("by-query");
    const publicRead = trace.events.find(
      (e) => e.agent === "index" && e.check === "authority" && e.reason === "no-principal",
    );
    expect(publicRead?.refs).toEqual([
      expect.objectContaining({ layer: "authority", clause: "CORE-IN-9" }),
    ]);
    const sources = trace.events.filter(
      (e) => e.step === 3 && e.agent === "sams-agent" && e.check === "source",
    );
    expect(sources.length).toBeGreaterThan(0);
    for (const s of sources)
      expect(s.resolution?.path.map((p) => p.kind)).toEqual(["own-list", "root", "register"]);
  });

  it("Harbour Bank asks for more, then admits the request with the attested face check", async () => {
    const trace = await run("mortgage-main");
    const bank = trace.events.filter((e) => e.agent === "bank" && e.check === "authority");
    expect(bank.map((e) => e.verdict)).toEqual(["ask-more", "pass"]);
    expect(bank[0]?.reason).toBe("assurance-insufficient");
    for (const e of bank)
      expect(e.refs).toEqual([
        expect.objectContaining({ layer: "authority", clause: "CORE-IN-8" }),
      ]);
    const attestation = trace.events.find(
      (e) => e.agent === "bank" && e.check === "source" && e.verdict === "pass",
    );
    expect(attestation?.resolution?.path.at(-1)?.at).toBe("Identity framework register");
    expect(
      trace.events.some(
        (e) => e.agent === "sams-agent" && e.check === "limits-approval" && e.step === 8,
      ),
    ).toBe(true);
  });

  it("every passing verdict carries a code", async () => {
    for (const scenario of scenarios)
      for (const e of (await run(scenario)).events)
        if (e.kind === "check" && e.verdict === "pass") expect(e.reason).toBeTruthy();
  });
});

it("attributes the principal's stop to the clause that stopped release", async () => {
  const { profile, scenario } = loadCase(root, "mortgage-stopped");
  const [path] = await runScenario(profile, scenario);
  expect(path?.trace?.events.find((event) => event.rule?.id === "CORE-OUT-10")?.refs).toEqual([
    expect.objectContaining({ layer: "authority", clause: "CORE-OUT-10" }),
  ]);
});

it("the lender's decision leaves as a deliver in step 13 and reaches Sam's gate there", async () => {
  for (const scenario of ["mortgage-core", "mortgage-main"] as const) {
    const trace = await run(scenario);
    const sent = trace.events.find(
      (event) =>
        event.agent === "lender" &&
        event.kind === "message-out" &&
        event.packet?.kind === "deliver",
    );
    expect(sent?.step).toBe(13);
    const received = trace.events.find(
      (event) =>
        event.agent === "sams-agent" &&
        event.kind === "message-in" &&
        event.packet?.id === sent?.packet?.id,
    );
    expect(received?.step).toBe(13);
  }
});
