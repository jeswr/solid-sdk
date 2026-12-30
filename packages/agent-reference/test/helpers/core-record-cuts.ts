// AUTHORED-BY Codex GPT-6.2 Sol
import { expect } from "vitest";
import {
  type CoreRecordEntry,
  checkCoreRecord,
  type RecordReport,
  readReferenceRecord,
} from "../../src/engine/core-record.js";
import type { AgentRecord } from "../../src/engine/run.js";
import { required } from "./runtime-controls.js";

/**
 * The findings of a record after the removal of its first entries, apart from those that a cut
 * through a run explains: rule 11 of the check needs every question that the decision names, so a
 * run that lost some of its questions gives the findings about its two subjects.
 */
export function findingsApartFromCutRuns(
  { findings }: RecordReport,
  full: readonly CoreRecordEntry[],
  through: number,
) {
  const runs = new Map(full.map(({ position, run }) => [position, run && JSON.stringify(run)]));
  const cut = new Set([...runs].flatMap(([at, run]) => (run && at <= through ? [run] : [])));
  return findings.filter(({ problem, seq }) => {
    const run = seq === undefined ? undefined : runs.get(seq);
    const twoSubjects = problem === "question-elsewhere" || problem === "run-shared";
    return !(twoSubjects && run && cut.has(run));
  });
}

/** Check a fixed number of cuts per record, including boundaries inside gate runs. */
export function checkCleanCuts(key: string, { entries, head }: AgentRecord): number {
  const full = readReferenceRecord(entries, head);
  if (checkCoreRecord(full).findings.length) return 0;
  const count = Math.min(12, full.entries.length);
  for (let i = 0; i < count; i++) {
    const at = Math.floor((i * full.entries.length) / count);
    const through = required(full.entries[at]).position;
    const rest = readReferenceRecord(entries.slice(through - required(entries[0]).seq + 1), head);
    const report = checkCoreRecord({
      entries: rest.entries,
      integrity: { ok: true, prunedThroughSeq: through },
    });
    const others = findingsApartFromCutRuns(report, full.entries, through);
    expect(others, [key, through].join("/")).toEqual([]);
  }
  return count;
}
