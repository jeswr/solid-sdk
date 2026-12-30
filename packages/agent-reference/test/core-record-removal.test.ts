// AUTHORED-BY Codex GPT-6.2 Sol
import { expect, it } from "vitest";
import {
  type CoreRecordEntry,
  checkCoreRecord,
  readReferenceRecord,
  verifyCoreRecord,
} from "../src/engine/core-record.js";
import { loadCase } from "../src/engine/load.js";
import { runScenario } from "../src/engine/run.js";
import { MemoryLedger } from "../src/store/ledger.js";
import { checkCleanCuts, findingsApartFromCutRuns } from "./helpers/core-record-cuts.js";
import { controlsFixture } from "./helpers/runtime-controls.js";

const base = {
  time: "2026-11-13T09:00:00.000Z",
  rule: "r",
  configuration: "c",
  subject: { id: "A", digest: "sha-256:A" },
};
type Draft = Omit<CoreRecordEntry, "position">;
const q = (id: string, question: string, reason = "ok"): Draft => ({
  ...base,
  kind: "question",
  label: "question",
  id,
  question,
  reason,
  result: reason === "expired" ? "not established" : "established",
});
const outcome = (result: string, reason: string, names: string[], question?: string): Draft => ({
  ...base,
  kind: "outcome",
  label: "outcome",
  result,
  reason,
  names,
  question,
});
const action = (id: string): Draft => ({
  ...base,
  kind: "action",
  label: "action",
  id,
  question: "x",
  result: "taken",
  reason: "y",
});
const result = (id: string): Draft => ({
  ...base,
  kind: "result",
  label: "result",
  names: [id],
  question: "x",
  result: "completed",
  reason: "y",
});
const go = (id: string) => [q(id, "m"), outcome("go", "ok", [id], "m")];
const first = q("q1", "mandate", "expired");
const second = q("q2", "limits");
const cases: Record<string, Draft[]> = {
  "two permissions followed by two actions": [
    ...go("q1"),
    ...go("q2"),
    action("a1"),
    action("a2"),
    result("a1"),
    result("a2"),
  ],
  "a decision stating only the first question": [
    first,
    second,
    outcome("stop", "expired", [], "mandate"),
  ],
  "a decision naming its question without restating it": [
    first,
    outcome("stop", "expired", ["q1"]),
  ],
  "a decision naming only the second question": [
    first,
    second,
    outcome("stop", "expired", ["q2"], "x"),
  ],
  "two identical questions in one evaluation": [
    first,
    first,
    outcome("stop", "expired", ["q1", "q1"]),
  ],
  "a repeated question name across evaluations": [
    first,
    outcome("stop", "expired", ["q1"]),
    first,
    outcome("stop", "expired", ["q1"]),
  ],
  "a result for an earlier action after a second permission": [
    ...go("q1"),
    action("a1"),
    ...go("q2"),
    action("a2"),
    result("a1"),
    result("a2"),
  ],
};
const suffix = (entries: CoreRecordEntry[], through: number) =>
  checkCoreRecord({ entries, integrity: { ok: true, prunedThroughSeq: through } });

it.each(Object.entries(cases))("every cut preserves a clean record with %s", (name, drafts) => {
  const entries = drafts.map((entry, i) => ({ ...entry, position: i + 1 }));
  expect(checkCoreRecord({ entries, integrity: { ok: true } }).findings).toEqual([]);
  for (let cut = 1; cut <= entries.length; cut++)
    expect(suffix(entries.slice(cut), cut).findings, name + " after " + cut).toEqual([]);
});

it("still finds a question reused after a kept outcome in the same evaluation sequence", () => {
  const entries = [
    first,
    outcome("stop", "expired", ["q1"]),
    outcome("stop", "expired", ["q1"]),
  ].map((entry, i) => ({ ...entry, position: i + 2 }));
  expect(suffix(entries, 1).findings).toContainEqual(
    expect.objectContaining({ problem: "question-used" }),
  );
});

it("removes whole segments inside a gate run without introducing findings", async () => {
  for (let size = 2; size <= 14; size++) {
    const f = await controlsFixture();
    const ledger = new MemoryLedger({ segmentMaxEntries: size });
    const runtime = await f.make({ ledger, recordPolicy: { period: "P30D" } });
    await runtime.receive(await f.signed(1));
    f.advance(5 * 86_400_000);
    await runtime.receive(await f.signed(2));
    f.advance(26 * 86_400_000);
    const before = verifyCoreRecord(ledger.entries(), ledger.head()).findings;
    const { entries: full } = readReferenceRecord(ledger.entries(), ledger.head());
    expect((await runtime.removeExpiredRecord()).entries).toBeGreaterThan(0);
    const report = verifyCoreRecord(ledger.entries(), ledger.head());
    const through = (ledger.entries()[0]?.seq ?? 0) - 1;
    for (const finding of findingsApartFromCutRuns(report, full, through))
      expect(before, "segment size " + size).toContainEqual(finding);
  }
});

const root = new URL("../", import.meta.url).pathname;
it("introduces no findings at sampled cuts of clean scenario records", async () => {
  for (const id of ["named-approver", "change-not-carried-out"]) {
    const { profile, scenario } = loadCase(root, id);
    const paths = await runScenario(profile, scenario, { compare: false, collectRecords: true });
    let cuts = 0;
    for (const path of paths)
      for (const [agent, record] of path.records ?? [])
        cuts += checkCleanCuts([path.path, agent].join("/"), record);
    expect(cuts, id).toBeGreaterThan(0);
  }
});
