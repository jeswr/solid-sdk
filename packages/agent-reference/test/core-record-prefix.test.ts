// AUTHORED-BY Codex GPT-6.2 Sol
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { spawnSync } from "child_process";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { closeSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from "fs";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { tmpdir } from "os";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { join } from "path";
import { expect, it } from "vitest";

it("checks the claimed kept point of a foreign record against its first entry", () => {
  const directory = mkdtempSync(join(tmpdir(), "core-record-"));
  const file = join(directory, "record.json");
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
  ];
  const check = (prunedThroughSeq?: number) => {
    writeFileSync(file, JSON.stringify({ entries, integrity: { ok: true, prunedThroughSeq } }));
    const output = join(directory, "report.json");
    const fd = openSync(output, "w");
    try {
      const run = spawnSync(process.execPath, ["scripts/check-core.mjs", `--record=${file}`], {
        encoding: "utf8",
        stdio: ["ignore", fd, "pipe"],
      });
      expect(run.status, run.stderr).toBe(0);
    } finally {
      closeSync(fd);
    }
    return JSON.parse(readFileSync(output, "utf8"));
  };
  try {
    const honest = check();
    expect(honest.findings).toHaveLength(3);
    const claimed = check(7);
    expect(claimed.findings).toEqual([
      expect.objectContaining({ problem: "not-intact" }),
      ...honest.findings,
    ]);
    expect(claimed.unjudged).toEqual([]);
  } finally {
    rmSync(directory, { recursive: true });
  }
});
