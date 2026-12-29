// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-03-b)
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { spawn, spawnSync } from "child_process";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { once } from "events";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
  // biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
} from "fs";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { tmpdir } from "os";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { join } from "path";
import { expect, it, onTestFinished, vi } from "vitest";
// @ts-expect-error Standalone Node scripts are deliberately JavaScript.
import { publishScenarioRuns } from "../scripts/publish-scenario-runs.mjs";
// @ts-expect-error Standalone Node scripts are deliberately JavaScript.
import { ScenarioTraceWriter } from "../scripts/write-scenario-traces.mjs";
import { digestBytes } from "../src/core/canonical.js";
import { loadCase } from "../src/engine/load.js";
import { runScenario } from "../src/engine/run.js";
import { InboundGate } from "../src/gates/inbound.js";
import { outlineOf, TRACE_SCHEMA, type TraceEvent } from "../src/trace/types.js";
import { clearDocumentCaches } from "../src/wire/document.js";
import { STORE_CONTEXT } from "../src/wire/store-contexts.js";

const scenario = "test";
const read = (file: string) => JSON.parse(readFileSync(file, "utf8"));

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "scenario-runs-"));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const traces = join(root, "traces");
  const manifest = join(root, "scenario-runs.json");
  const index = join(traces, "index.json");
  mkdirSync(traces);
  writeFileSync(manifest, '{"paths":[]}');
  writeFileSync(index, "[]");
  return { root, traces, manifest, index };
}

it("compares the selected alternative to its committed outline without rewriting expectations", () => {
  const { root, manifest, traces } = fixture();
  const id = "mortgage-withdrawn-mandate";
  const configuration = "authenticity-data-integrity";
  const source = join(import.meta.dirname, "..");
  mkdirSync(join(root, "scripts"));
  for (const file of [
    "run-scenarios.mjs",
    "publish-scenario-runs.mjs",
    "recorded-joint.mjs",
    "scenario-progress.mjs",
    "write-scenario-traces.mjs",
    "blocked-adapter-paths.json",
  ])
    copyFileSync(join(source, "scripts", file), join(root, "scripts", file));
  for (const directory of ["dist", "profiles", "scenarios"])
    symlinkSync(join(source, directory), join(root, directory), "dir");
  mkdirSync(join(root, "outlines"));
  const name = `${id}--${configuration}.json`;
  const outline = join(root, "outlines", name);
  const invoke = () =>
    spawnSync(
      process.execPath,
      [
        join(root, "scripts/run-scenarios.mjs"),
        `--scenario=${id}`,
        `--configuration=${configuration}`,
        "--no-linked",
      ],
      { encoding: "utf8" },
    );
  const assertFailure = (reason: string) => {
    const run = invoke();
    expect(run.status, run.stderr).toBe(1);
    expect(run.stderr).toContain(reason);
    expect(read(manifest)).toEqual({ paths: [] });
    expect(existsSync(join(traces, name))).toBe(false);
  };
  assertFailure("missing or empty expected outline");
  writeFileSync(outline, "[]");
  assertFailure("missing or empty expected outline");
  expect(readFileSync(outline, "utf8")).toBe("[]");
  const expected = read(join(source, "outlines", name));
  const wrong = [{ ...expected.entries[0], reason: "malformed" }, ...expected.entries.slice(1)];
  writeFileSync(outline, JSON.stringify(wrong));
  assertFailure("outline differs at 0");
  expect(read(outline)).toEqual(wrong);
  const reviewed = JSON.stringify(expected);
  writeFileSync(outline, reviewed);
  const run = invoke();
  expect(run.status, run.stderr).toBe(0);
  expect(readFileSync(outline, "utf8")).toBe(reviewed);
  expect(existsSync(join(traces, name))).toBe(true);
}, 30_000);

// AUTHORED-BY Claude Opus 5.5 (PR 885 review): a path blocked only because its proof adapter
// is not installed must not skip a reviewed outline in silence.
it.skipIf(existsSync(join(import.meta.dirname, "../.sparq/sparq-zk-result")))(
  "fails a reviewed path that a missing proof adapter blocks unless explicitly allowed",
  () => {
    const { root, manifest } = fixture();
    const id = "age-check";
    const source = join(import.meta.dirname, "..");
    mkdirSync(join(root, "scripts"));
    for (const file of [
      "run-scenarios.mjs",
      "publish-scenario-runs.mjs",
      "recorded-joint.mjs",
      "scenario-progress.mjs",
      "write-scenario-traces.mjs",
      "blocked-adapter-paths.json",
    ])
      copyFileSync(join(source, "scripts", file), join(root, "scripts", file));
    for (const directory of ["dist", "profiles", "scenarios"])
      symlinkSync(join(source, directory), join(root, directory), "dir");
    mkdirSync(join(root, "outlines"));
    // branch-1 needs no adapter and runs; it keeps its reviewed outline throughout.
    copyFileSync(
      join(source, "outlines", `${id}--branch-1--baseline.json`),
      join(root, "outlines", `${id}--branch-1--baseline.json`),
    );
    const outline = join(root, "outlines", `${id}--baseline.json`);
    const env = { ...process.env };
    delete env.AGENT_REFERENCE_ALLOW_BLOCKED_ADAPTERS;
    const invoke = (...extra: string[]) =>
      spawnSync(
        process.execPath,
        [
          join(root, "scripts/run-scenarios.mjs"),
          `--scenario=${id}`,
          "--configuration=baseline",
          "--no-linked",
          "--jobs=1",
          ...extra,
        ],
        { encoding: "utf8", env },
      );
    const runsRow = {
      scenario: id,
      useCase: id,
      path: "main",
      settlement: "rdf-order",
      status: "runs",
      trace: `${id}--baseline.json`,
    };
    const mainRow = () => read(manifest).paths.find((row: { path: string }) => row.path === "main");

    // Nothing reviewed: the blocked row is published as before.
    let run = invoke();
    expect(run.status, run.stderr).toBe(0);
    expect(mainRow()).toMatchObject({ status: "blocked" });
    expect(mainRow().reason).toContain("sparq-zk-result/5");

    // A committed outline makes the block a failure that names the package.
    writeFileSync(manifest, '{"paths":[]}');
    copyFileSync(join(source, "outlines", `${id}--baseline.json`), outline);
    run = invoke();
    expect(run.status, run.stderr).toBe(1);
    expect(run.stderr).toContain(
      "the sparq-zk-result adapter package (sparq-zk-result/5) is not installed",
    );
    expect(run.stderr).toContain(`outlines/${id}--baseline.json is committed`);
    expect(run.stderr).toContain("--allow-blocked-adapters");
    expect(read(manifest)).toEqual({ paths: [] });

    // So does a committed `runs` row without an outline file.
    rmSync(outline);
    writeFileSync(manifest, JSON.stringify({ paths: [runsRow] }));
    run = invoke();
    expect(run.status, run.stderr).toBe(1);
    expect(run.stderr).toContain("scenario-runs.json records it as runs");
    expect(read(manifest).paths).toEqual([runsRow]);

    // The opt-in, as a flag or in the environment, skips the path and says so.
    copyFileSync(join(source, "outlines", `${id}--baseline.json`), outline);
    run = invoke("--allow-blocked-adapters");
    expect(run.status, run.stderr).toBe(0);
    expect(run.stderr).toContain("NOT compared with their outlines");
    expect(run.stderr).toContain(`${id}/main (baseline): needs sparq-zk-result/5`);
    expect(mainRow()).toMatchObject({ status: "blocked" });
    writeFileSync(manifest, JSON.stringify({ paths: [runsRow] }));
    env.AGENT_REFERENCE_ALLOW_BLOCKED_ADAPTERS = "1";
    run = invoke();
    expect(run.status, run.stderr).toBe(0);
    expect(run.stderr).toContain("NOT compared with their outlines");

    // The normal comparison must not delete a reviewed trace from the corpus on this machine.
    // It can check the stored bytes and the earlier outline, even though it cannot run the proof.
    const saved = join(root, "traces", runsRow.trace);
    const bytes = readFileSync(join(source, "traces", runsRow.trace));
    mkdirSync(join(root, "traces", "linked"), { recursive: true });
    copyFileSync(
      join(source, "traces", "linked", runsRow.trace),
      join(root, "traces", "linked", runsRow.trace),
    );
    writeFileSync(saved, bytes);
    writeFileSync(manifest, JSON.stringify({ paths: [runsRow] }));
    run = invoke();
    expect(run.status, run.stderr).toBe(0);
    expect(run.stderr).toContain("earlier recording");
    expect(mainRow()).toEqual(runsRow);
    expect(readFileSync(saved).equals(bytes)).toBe(true);
    expect(read(join(root, "traces", "index.json"))).toContainEqual(
      expect.objectContaining({ file: runsRow.trace }),
    );
    writeFileSync(saved, Buffer.concat([bytes, Buffer.from(" ")]));
    run = invoke();
    expect(run.status, run.stderr).toBe(1);
    expect(run.stderr).toContain("SHA-256 mismatch");
    expect(mainRow()).toEqual(runsRow);
    writeFileSync(saved, bytes);

    // The opt-in covers only the committed list: another blocked reviewed path still fails,
    // and so does a listed path that did not come out blocked.
    const allowList = join(root, "scripts", "blocked-adapter-paths.json");
    const listed = read(allowList);
    writeFileSync(
      allowList,
      JSON.stringify({ ...listed, paths: listed.paths.filter((p: string) => !p.startsWith(id)) }),
    );
    writeFileSync(manifest, JSON.stringify({ paths: [runsRow] }));
    run = invoke();
    expect(run.status, run.stderr).toBe(1);
    expect(run.stderr).toContain(`${id}/main (baseline)`);
    expect(run.stderr).toContain("not in scripts/blocked-adapter-paths.json");
    writeFileSync(
      allowList,
      JSON.stringify({ ...listed, paths: [...listed.paths, `${id}/branch-1 (baseline)`] }),
    );
    run = invoke();
    expect(run.status, run.stderr).toBe(1);
    expect(run.stderr).toContain(`${id}/branch-1 (baseline)`);
    expect(run.stderr).toContain("did not come out blocked");
  },
  60_000,
);

it("waits for the corpus lock before generating trace files or replacing the index", async () => {
  const { root, traces, manifest, index } = fixture();
  mkdirSync(join(root, "scripts"));
  mkdirSync(join(root, "dist/reference"), { recursive: true });
  for (const file of ["generate-traces.mjs", "write-scenario-traces.mjs"]) {
    copyFileSync(new URL(`../scripts/${file}`, import.meta.url), join(root, "scripts", file));
  }
  symlinkSync(join(import.meta.dirname, "../dist/trace"), join(root, "dist/trace"), "dir");
  writeFileSync(
    join(root, "dist/reference/generate.js"),
    `export function generateTraces() {
      return new Map([["test--baseline", {
        schema: "agent-trace/0.1",
        scenario: { id: "test" },
        configuration: { id: "baseline" },
        events: [],
      }]]);
    }`,
  );
  const script = `
    import fs from "fs";
    import { syncBuiltinESMExports } from "module";
    import { pathToFileURL } from "url";
    const [generator, lock, ready] = process.argv.slice(1);
    const open = fs.openSync;
    fs.openSync = (path, ...args) => {
      try {
        return open(path, ...args);
      } catch (error) {
        if (path === lock && error.code === "EEXIST") fs.writeFileSync(ready, "");
        throw error;
      }
    };
    syncBuiltinESMExports();
    await import(pathToFileURL(generator).href);
  `;
  const generator = join(root, "scripts/generate-traces.mjs");
  const lock = `${manifest}.lock`;
  const ready = join(root, "generator.ready");
  const trace = join(traces, "test--baseline.json");
  writeFileSync(lock, "previous writer", { flag: "wx" });
  const child = spawn(
    process.execPath,
    ["--input-type=module", "--eval", script, generator, lock, ready],
    { stdio: ["ignore", "ignore", "inherit"] },
  );
  const done = once(child, "close");
  try {
    await vi.waitFor(() => expect(existsSync(ready)).toBe(true), { timeout: 5_000 });
    expect(existsSync(trace)).toBe(false);
    expect(read(index)).toEqual([]);
  } finally {
    rmSync(lock);
    expect(await done).toEqual([0, null]);
  }
  expect(read(trace).scenario).toEqual({ id: scenario });
  expect(read(index)).toEqual([
    {
      file: "test--baseline.json",
      scenario: { id: scenario },
      configuration: "baseline",
      events: 0,
    },
  ]);
  expect(existsSync(lock)).toBe(false);
});

it("merges rows and index entries from overlapping writers for different configurations", async () => {
  const { root, manifest, index } = fixture();
  const module = new URL("../scripts/publish-scenario-runs.mjs", import.meta.url).href;
  const script = `
    import { writeFileSync } from "fs";
    const { publishScenarioRuns, readScenarioRuns } = await import(process.argv[1]);
    const [, , root, scenario, configuration, ready] = process.argv;
    const trace = scenario + "--" + configuration + ".json";
    const path = { scenario, configuration, path: "main", status: "runs", settlement: "rdf-order", trace };
    writeFileSync(ready, JSON.stringify(readScenarioRuns(root)));
    publishScenarioRuns(root, { paths: [path] }, [{ file: trace }], { scenario, configuration });
  `;
  const lock = `${manifest}.lock`;
  writeFileSync(lock, "previous writer", { flag: "wx" });
  const writers = ["one", "two"].map((configuration) => {
    const ready = join(root, `${configuration}.ready`);
    const child = spawn(
      process.execPath,
      ["--input-type=module", "--eval", script, module, root, scenario, configuration, ready],
      { stdio: ["ignore", "inherit", "inherit"] },
    );
    return { ready, done: once(child, "close") };
  });
  try {
    await vi.waitFor(
      () => {
        for (const { ready } of writers) expect(read(ready)).toEqual([]);
      },
      { timeout: 5_000 },
    );
    expect(read(manifest).paths).toEqual([]);
  } finally {
    rmSync(lock);
    const results = await Promise.all(writers.map(({ done }) => done));
    expect(results).toEqual([
      [0, null],
      [0, null],
    ]);
  }
  expect(
    read(manifest)
      .paths.map((row: { configuration: string }) => row.configuration)
      .sort(),
  ).toEqual(["one", "two"]);
  expect(
    read(index)
      .map((entry: { file: string }) => entry.file)
      .sort(),
  ).toEqual(["test--one.json", "test--two.json"]);
  expect(existsSync(lock)).toBe(false);
});

it("serializes a blocked publication behind a runnable writer in the same group", async () => {
  const { root, traces, manifest, index } = fixture();
  const module = new URL("../scripts/publish-scenario-runs.mjs", import.meta.url).href;
  const trace = "test--baseline.json";
  const reference = "linked/test--baseline.json";
  const group = { scenario, configuration: "baseline" };
  const main = { ...group, path: "main", status: "runs", trace };
  const blocked = { ...group, path: "main", status: "blocked" };
  const key = digestBytes('{"@id":"urn:test"}');
  using writer = new ScenarioTraceWriter(traces, scenario, group.configuration);
  writer.write(trace, {
    schema: TRACE_SCHEMA,
    events: [{ linked: [key] }],
    linked: {
      [key]: {
        what: "record-entry",
        context: STORE_CONTEXT,
        jsonld: '{"@id":"urn:test"}',
        turtle: "<urn:test> a <urn:test:Type> .",
      },
    },
  });
  writer.stageViews();
  // Seed a prior runnable row so the blocked writer would remove the trace if it
  // could merge while the replacement trace is visible and its row is pending.
  const previous = { ...main, actual: "previous" };
  const previousIndex = [{ file: trace, events: 0 }];
  writeFileSync(manifest, JSON.stringify({ paths: [previous] }));
  writeFileSync(index, JSON.stringify(previousIndex));
  writeFileSync(join(traces, trace), '{"events":[]}');
  const script = `
    import fs from "fs";
    import { syncBuiltinESMExports } from "module";
    const [, , root, blocked, manifest, ready] = process.argv;
    const open = fs.openSync;
    fs.openSync = (path, ...args) => {
      try {
        return open(path, ...args);
      } catch (error) {
        if (path === manifest + ".lock" && error.code === "EEXIST") fs.writeFileSync(ready, "");
        throw error;
      }
    };
    syncBuiltinESMExports();
    const { publishScenarioRuns } = await import(process.argv[1]);
    const row = JSON.parse(blocked);
    publishScenarioRuns(root, { paths: [row] }, [], row);
  `;
  const ready = join(root, "blocked.ready");
  let done: ReturnType<typeof once> | undefined;
  try {
    const publish = writer.publish.bind(writer);
    writer.publish = () => {
      publish();
      const child = spawn(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          script,
          module,
          root,
          JSON.stringify(blocked),
          manifest,
          ready,
        ],
        { stdio: ["ignore", "inherit", "inherit"] },
      );
      done = once(child, "close");
      // Wait until the blocked writer has tried to acquire the lock while this
      // writer is between trace and manifest publication.
      const waiter = new Int32Array(new SharedArrayBuffer(4));
      const deadline = performance.now() + 5_000;
      while (!existsSync(ready) && performance.now() < deadline) Atomics.wait(waiter, 0, 0, 10);
      expect(existsSync(ready)).toBe(true);
      expect(read(manifest).paths).toEqual([previous]);
      expect(read(index)).toEqual(previousIndex);
      expect(read(join(traces, trace)).events).toEqual([{ linked: [key] }]);
      expect(existsSync(join(traces, reference))).toBe(true);
    };
    publishScenarioRuns(root, { paths: [main] }, [{ file: trace, events: 1 }], {
      ...group,
      writers: [writer],
    });
  } finally {
    if (done) expect(await done).toEqual([0, null]);
  }
  expect(read(manifest).paths).toEqual([blocked]);
  expect(read(index)).toEqual([]);
  expect(existsSync(join(traces, trace))).toBe(false);
  expect(existsSync(join(traces, reference))).toBe(false);
});

it("removes traces and unused table keys when formerly runnable paths become blocked", () => {
  const { root, traces, manifest, index } = fixture();
  const reference = join(traces, "linked", "test--baseline.json");
  const base = { scenario, settlement: "rdf-order" };
  const main = { ...base, path: "main", status: "runs", trace: "test--baseline.json" };
  const branch = { ...base, path: "branch", status: "runs", trace: "test--branch--baseline.json" };
  const indexEntry = { file: main.trace };
  const keyFor = (name: string) => digestBytes(JSON.stringify({ "@id": `urn:test:${name}` }));
  {
    using writer = new ScenarioTraceWriter(traces, scenario, "baseline");
    for (const row of [main, branch]) {
      const id = `urn:test:${row.path}`;
      const key = keyFor(row.path);
      writer.write(row.trace, {
        schema: TRACE_SCHEMA,
        events: [{ linked: [key] }],
        linked: {
          [key]: {
            what: "record-entry",
            context: STORE_CONTEXT,
            jsonld: JSON.stringify({ "@id": id }),
            turtle: `<${id}> a <urn:test:Type> .`,
          },
        },
      });
    }
    publishScenarioRuns(root, { paths: [main, branch] }, [indexEntry, { file: branch.trace }], {
      scenario,
      configuration: "baseline",
      writers: [writer],
    });
  }
  expect(Object.keys(read(reference)).sort()).toEqual([keyFor("main"), keyFor("branch")].sort());
  const mainBytes = readFileSync(join(traces, main.trace));
  const blocked = (path: string) => ({ ...base, path, status: "blocked", reason: "Unavailable" });
  const blockedBranch = blocked("branch");
  publishScenarioRuns(root, { paths: [main, blockedBranch] }, [indexEntry], {
    scenario,
    configuration: "baseline",
  });
  expect(read(manifest).paths).toEqual([main, blockedBranch]);
  expect(read(index)).toEqual([indexEntry]);
  expect(existsSync(join(traces, branch.trace))).toBe(false);
  expect(readFileSync(join(traces, main.trace))).toEqual(mainBytes);
  expect(Object.keys(read(reference))).toEqual([keyFor("main")]);

  const blockedMain = blocked("main");
  publishScenarioRuns(root, { paths: [blockedMain, blockedBranch] }, [], {
    scenario,
    configuration: "baseline",
  });
  expect(read(manifest).paths).toEqual([blockedMain, blockedBranch]);
  expect(read(index)).toEqual([]);
  expect(existsSync(join(traces, main.trace))).toBe(false);
  expect(existsSync(reference)).toBe(false);
});

const newMortgageScenarios = [
  ["mortgage-stale-evidence", "lender", "fitness", "stale-data", "ask-more"],
  ["mortgage-forged-source", "lender", "source", "unknown-key", undefined],
  ["mortgage-withdrawn-mandate", "sams-agent", "mandate", "mandate-withdrawn", "stop"],
  ["mortgage-replay", "lender", "integrity", "replay-conflict", "refuse"],
  ["mortgage-stopped", "sams-agent", "limits-approval", "stopped-by-principal", "stop"],
] as const;

it.each(
  newMortgageScenarios,
)("%s runs and matches its baseline outline", async (id, agent, check, reason, outcome) => {
  const root = new URL("../", import.meta.url).pathname;
  const { profile, scenario } = loadCase(root, id);
  const [result] = await runScenario(profile, scenario);
  expect(result).toMatchObject({ path: "main", matches: true, disagrees: false });
  const trace = result?.trace;
  if (!trace) throw new Error(`${id}: expected a trace`);
  expect(trace.configuration.id).toBe("baseline");
  expect(trace.events).toContainEqual(
    expect.objectContaining({ agent, kind: "check", check, verdict: "fail", reason }),
  );
  if (outcome)
    expect(trace.events).toContainEqual(
      expect.objectContaining({ agent, kind: "decision", outcome, reason }),
    );
  const outline = JSON.parse(readFileSync(join(root, "outlines", `${id}--baseline.json`), "utf8"));
  expect(outlineOf(trace)).toEqual(outline.entries);
  checkMortgageConsequences(id, trace.events);
});

it.each(newMortgageScenarios)("%s produces byte-identical baseline traces", async (id) => {
  const { profile, scenario } = loadCase(new URL("../", import.meta.url).pathname, id);
  // Each run starts with cold conversion caches, as a fresh process does (bead sst-ans.74).
  clearDocumentCaches();
  const [one] = await runScenario(profile, scenario);
  clearDocumentCaches();
  const [two] = await runScenario(profile, scenario);
  expect(one?.trace).toBeDefined();
  expect(JSON.stringify(one?.trace) === JSON.stringify(two?.trace)).toBe(true);
});

it.fails("mortgage-core produces byte-identical traces with warm caches (sst-ans.74)", async () => {
  const { profile, scenario } = loadCase(new URL("../", import.meta.url).pathname, "mortgage-core");
  clearDocumentCaches();
  const [one] = await runScenario(profile, scenario);
  const [two] = await runScenario(profile, scenario);
  expect(one?.trace).toBeDefined();
  expect(two?.trace).toBeDefined();
  expect(JSON.stringify(one?.trace) === JSON.stringify(two?.trace)).toBe(true);
});

it("witnesses the forged statement being withheld from an admitted delivery", async () => {
  const { profile, scenario } = loadCase(
    new URL("../", import.meta.url).pathname,
    "mortgage-forged-source",
  );
  const [result] = await runScenario(profile, scenario, { compare: false });
  const withheld = { outcome: "admit", check: "source", reason: "unknown-key" };
  expect(result?.expected).toMatchObject({ outcome: withheld.outcome, reason: withheld.reason });
  expect(result?.actual).toEqual(withheld);
  expect(result?.disagrees).toBe(false);
});

it("fails the forged-source run if the lender stores the withheld statement", async () => {
  const { profile, scenario } = loadCase(
    new URL("../", import.meta.url).pathname,
    "mortgage-forged-source",
  );
  const store = InboundGate.prototype.storeEvent;
  let payrollStores = 0;
  const spy = vi.spyOn(InboundGate.prototype, "storeEvent").mockImplementation(function (
    this: InboundGate,
    claim,
    chat,
  ) {
    store.call(this, claim, chat);
    // Let both genuine payroll stores proceed. Simulate a regression at the lender.
    if (claim.claimType === "income.gross.monthly-series" && ++payrollStores === 2)
      store.call(this, { ...claim, id: "urn:awp:evidence:harbourbank-deposit-forged" });
  });
  try {
    await expect(runScenario(profile, scenario, { compare: false })).rejects.toThrow(
      /CF-8: store at event [0-9]+ holds content refused/,
    );
  } finally {
    spy.mockRestore();
  }
});

it("refuses the in-transit application in every shipped configuration", async () => {
  const { profile, scenario } = loadCase(
    new URL("../", import.meta.url).pathname,
    "mortgage-withdrawn-mandate",
  );
  const runs = await runScenario(profile, scenario, { configuration: "all", compare: false });
  expect(runs.map((run) => run.configuration ?? "baseline")).toEqual([
    "baseline",
    ...scenario.configurations.map((configuration) => configuration.id),
  ]);
  for (const run of runs) {
    const events = run.trace?.events ?? [];
    checkMortgageConsequences("mortgage-withdrawn-mandate", events);
    expect(
      events.some(
        (e) => e.agent === "lender" && e.kind === "message-out" && e.packet?.kind === "propose",
      ),
    ).toBe(false);
    const withdrawal = events.find(
      (e) => e.part === "principal" && e.caption.includes("withdraws the mandate"),
    );
    const stop = events.find(
      (e) => e.agent === "sams-agent" && e.kind === "decision" && e.outcome === "stop",
    );
    expect(withdrawal?.seq).toBeLessThan(stop?.seq ?? 0);
  }
});

it("refuses an approval after the stop and releases the same approval without the stop", async () => {
  const { profile, scenario } = loadCase(
    new URL("../", import.meta.url).pathname,
    "mortgage-stopped",
  );
  const [stopped] = await runScenario(profile, scenario, { compare: false });
  expect(stopped?.disagrees).toBe(false);
  const isAccept = (event: TraceEvent) =>
    event.kind === "message-out" && event.agent === "sams-agent" && event.packet?.kind === "accept";
  expect(stopped?.trace?.events).toContainEqual(
    expect.objectContaining({
      part: "principal",
      kind: "record",
      outcome: "refuse",
      reason: "stopped-by-principal",
    }),
  );
  const lateApproval = stopped?.trace?.events.find(
    (event) => event.part === "principal" && event.kind === "record" && event.outcome === "refuse",
  );
  expect(lateApproval?.actionDigest).toBeDefined();
  expect(stopped?.trace?.events.some(isAccept)).toBe(false);
  const [approved] = await runScenario(
    profile,
    {
      ...scenario,
      result: undefined,
      script: scenario.script.filter(
        (step) => step.id !== "principal-stop" && step.id !== "attempt-acceptance",
      ),
    },
    { compare: false },
  );
  expect(approved?.trace?.events.filter(isAccept)).toHaveLength(1);
  const grantedApproval = approved?.trace?.events.find(
    (event) => event.part === "principal" && event.approvalDecision === "approve",
  );
  expect(grantedApproval?.actionDigest).toBe(lateApproval?.actionDigest);
});

function checkMortgageConsequences(
  id: (typeof newMortgageScenarios)[number][0],
  events: readonly TraceEvent[],
) {
  switch (id) {
    case "mortgage-stale-evidence": {
      const ask = events.find((e) => e.kind === "decision" && e.reason === "stale-data");
      if (!ask) throw new Error("expected the lender to ask for a new statement");
      const delivery = events.find(
        (e) =>
          e.kind === "message-in" &&
          e.agent === "lender" &&
          e.packet?.kind === "deliver" &&
          JSON.stringify(e.packet.layers.evidence.raw)?.includes("harbourbank-deposit-stale"),
      );
      expect(delivery?.seq).toBeLessThan(ask.seq);
      const request = events.find(
        (e) =>
          e.seq > ask.seq &&
          e.kind === "message-out" &&
          e.agent === "lender" &&
          e.packet?.kind === "challenge" &&
          (e.packet.layers.content.raw as { ref?: string }).ref === delivery?.messageId,
      );
      expect(request).toBeDefined();
      expect(events).toContainEqual(
        expect.objectContaining({
          kind: "message-in",
          agent: "sams-agent",
          messageId: request?.messageId,
        }),
      );
      expect(request?.packet?.layers.content.raw).toMatchObject({
        reason: "stale-data",
        needs: { claim: "deposit.balance" },
      });
      const requestReceived = events.find(
        (e) =>
          e.kind === "message-in" && e.agent === "sams-agent" && e.messageId === request?.messageId,
      );
      const fresh = events.filter(
        (e) => e.kind === "store" && e.fact?.id === "urn:awp:evidence:harbourbank-deposit-fresh",
      );
      expect(fresh.map((e) => e.agent)).toEqual(["sams-agent", "lender"]);
      expect(fresh.every((e) => e.seq > ask.seq)).toBe(true);
      expect(fresh[0]?.seq).toBeGreaterThan(requestReceived?.seq ?? Infinity);
      expect(events.some((e) => e.fact?.id === "urn:awp:evidence:harbourbank-deposit-stale")).toBe(
        false,
      );
      const final = events.findLast(
        (e) => e.kind === "message-in" && e.packet?.kind === "receipt" && e.agent === "sams-agent",
      );
      expect(final?.packet?.layers.content.raw).toMatchObject({
        final: true,
        outcome: "completed",
      });
      break;
    }
    case "mortgage-forged-source":
      expect(
        events.some(
          (e) => e.kind === "store" && e.fact?.id === "urn:awp:evidence:harbourbank-deposit-forged",
        ),
      ).toBe(false);
      break;
    case "mortgage-withdrawn-mandate":
      expect(events).toContainEqual(
        expect.objectContaining({
          kind: "check",
          agent: "lender",
          check: "authority",
          verdict: "fail",
          reason: "mandate-withdrawn",
        }),
      );
      expect(events).toContainEqual(
        expect.objectContaining({
          kind: "decision",
          agent: "lender",
          outcome: "refuse",
          reason: "mandate-withdrawn",
        }),
      );
      break;
    case "mortgage-replay": {
      const deliveries = events.filter(
        (e) => e.agent === "lender" && e.kind === "message-in" && e.packet?.kind === "propose",
      );
      expect(deliveries).toHaveLength(3);
      expect(deliveries.map((e) => e.messageId)).toEqual(Array(3).fill(deliveries[0]?.messageId));
      expect(deliveries[1]?.packet?.jsonld).toBe(deliveries[0]?.packet?.jsonld);
      expect(deliveries[1]?.packet?.layers.content.digest).toBe(
        deliveries[0]?.packet?.layers.content.digest,
      );
      expect(deliveries[2]?.packet?.layers.content.digest).not.toBe(
        deliveries[0]?.packet?.layers.content.digest,
      );
      // The identical copy gets the saved reply again, once the outbound gate lets it go.
      const replies = events.filter(
        (e) => e.agent === "lender" && e.kind === "message-out" && e.packet?.kind === "propose",
      );
      expect(replies).toHaveLength(2);
      expect(replies[1]?.messageId).toBe(replies[0]?.messageId);
      expect(replies[1]?.packet?.jsonld).toEqual(replies[0]?.packet?.jsonld);
      break;
    }
    case "mortgage-stopped":
      expect(
        events.some(
          (e) =>
            e.kind === "message-in" && e.agent === "sams-agent" && e.packet?.kind === "propose",
        ),
      ).toBe(true);
      expect(
        events.some(
          (e) =>
            e.kind === "message-out" && e.agent === "sams-agent" && e.packet?.kind === "accept",
        ),
      ).toBe(false);
      break;
  }
}
