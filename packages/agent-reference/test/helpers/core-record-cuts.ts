// AUTHORED-BY Codex GPT-6.2 Sol
import { expect } from "vitest";
import { checkCoreRecord, readReferenceRecord } from "../../src/engine/core-record.js";
import type { AgentRecord } from "../../src/engine/run.js";
import { required } from "./runtime-controls.js";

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
    expect(report.findings, [key, through].join("/")).toEqual([]);
  }
  return count;
}
