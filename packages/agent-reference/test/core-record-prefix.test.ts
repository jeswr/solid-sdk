// AUTHORED-BY Codex GPT-6.2 Sol
import { expect, it } from "vitest";
import { type CoreRecordEntry, checkCoreRecord } from "../src/engine/core-record.js";

const common = {
  subject: { id: "A", digest: "sha-256:a" },
  time: "2026-11-13T09:00:00.000Z",
  question: "q?",
  reason: "r",
  rule: "u",
  configuration: "c",
};
const entries = [
  { ...common, kind: "action", label: "action", position: 1, result: "taken", id: "x" },
  { ...common, kind: "result", label: "result", position: 2, result: "completed", names: ["x"] },
] as const satisfies readonly CoreRecordEntry[];
const check = (rows: CoreRecordEntry[], prunedThroughSeq?: number) =>
  checkCoreRecord({ entries: rows, integrity: { ok: true, prunedThroughSeq } });

it.each([1, 8])("rejects a kept point of 7 before positions %i and 1", (first) => {
  const rows = [
    { ...entries[0], position: first },
    { ...entries[1], position: 1 },
  ];
  const honest = check(rows);
  expect(honest.findings).toHaveLength(3);
  const claimed = check(rows, 7);
  expect(claimed.findings).toEqual([
    expect.objectContaining({ problem: "not-intact" }),
    ...honest.findings,
  ]);
  expect(claimed.unjudged).toEqual([]);
});

it.each([0, 1.5, "7", null])("rejects a malformed kept point %s", (through) => {
  expect(check([{ ...entries[0], position: 8 }], through as number).findings).toContainEqual(
    expect.objectContaining({ problem: "not-intact" }),
  );
});

it("allows an empty suffix and gaps in the positions of a foreign record", () => {
  expect(check([], 7).findings).toEqual([]);
  for (const position of [8, 900]) {
    const report = check([{ ...entries[0], position }], 7);
    expect(report.findings).toEqual([]);
    expect(report.unjudged).toHaveLength(1);
  }
});
