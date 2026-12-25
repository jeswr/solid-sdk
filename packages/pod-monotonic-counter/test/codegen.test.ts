// AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-counter)
import { execFile } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { expect, it } from "vitest";

const cwd = fileURLToPath(new URL("..", import.meta.url));

it("reads the shapes of the Concord release it is pinned to", async () => {
  await promisify(execFile)("pnpm", ["run", "concord", "check"], { cwd });
});

it("regenerates every committed artifact byte-for-byte through the package codegen script", async () => {
  const output = mkdtempSync(join(tmpdir(), "pod-monotonic-counter-codegen-"));
  try {
    await promisify(execFile)("pnpm", ["run", "codegen", "--out", output], {
      cwd,
      timeout: 90_000,
    });
    const committed = new URL("../src/generated/", import.meta.url);
    const files = readdirSync(committed).sort();
    expect(files).toContain("codegen.lock.json");
    expect(readdirSync(output).sort()).toEqual(files);
    for (const name of files) {
      expect(readFileSync(join(output, name)), `${name} drifted; run pnpm run codegen`).toEqual(
        readFileSync(new URL(name, committed)),
      );
    }
  } finally {
    rmSync(output, { recursive: true, force: true });
  }
}, 120_000);

it("publishes the generated shapes as counter.shacl.ttl", () => {
  expect(
    readFileSync(join(cwd, "counter.shacl.ttl"), "utf8"),
    "copy src/generated/shapes.ttl to counter.shacl.ttl",
  ).toEqual(readFileSync(join(cwd, "src/generated/shapes.ttl"), "utf8"));
});
