// AUTHORED-BY Claude Fable 5
// Regression tests for the two guard-bypass classes roborev flagged in the ported
// check-packages.mjs: optionalDependencies were not scanned, and npm: aliases were
// checked under the manifest key instead of the target package name.
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const guard = join(repoRoot, "guardrails", "scripts", "check-packages.mjs");

let dirs = [];
afterEach(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
  dirs = [];
});

function scan(manifest) {
  const dir = mkdtempSync(join(tmpdir(), "guard-test-"));
  dirs.push(dir);
  const fixture = join(dir, "package.json");
  writeFileSync(fixture, JSON.stringify(manifest));
  // --mode policy is offline (deny/allow lists only) — deterministic in tests.
  return spawnSync(process.execPath, [guard, "--mode", "policy", "--scan", fixture], {
    encoding: "utf8",
  });
}

describe("check-packages guard (policy mode, offline)", () => {
  it("passes a clean manifest (registry + workspace + github deps)", () => {
    const res = scan({
      dependencies: { vitest: "^4.0.0", "@jeswr/solid-dpop": "workspace:*" },
      devDependencies: { "@jeswr/fetch-rdf": "github:jeswr/fetch-rdf#abc1234" },
    });
    expect(res.status).toBe(0);
  });

  it("catches a denylisted package hidden in optionalDependencies", () => {
    const res = scan({ optionalDependencies: { request: "^2.88.0" } });
    expect(res.status).toBe(1);
    expect(res.stdout + res.stderr).toMatch(/request/);
  });

  it("catches a denylisted package hidden behind an npm: alias", () => {
    const res = scan({ dependencies: { "totally-safe-alias": "npm:request@^2.88.0" } });
    expect(res.status).toBe(1);
    expect(res.stdout + res.stderr).toMatch(/request/);
  });

  it("resolves scoped npm: aliases to the scoped target name", () => {
    // moment is denylisted; a scoped alias of an allowed package must still pass
    const bad = scan({ dependencies: { m: "npm:moment@^2.29.0" } });
    expect(bad.status).toBe(1);
    const ok = scan({ dependencies: { b: "npm:@biomejs/biome@^2.0.0" } });
    expect(ok.status).toBe(0);
  });
});

// AUTHORED-BY Claude Opus 5.6
// `pnpm run check:packages moment@2.30.1` used to pass: the version was taken as part of
// the name, which then matched nothing on the denylist.
describe("explicit package arguments (policy mode, offline)", () => {
  const check = (...args) =>
    spawnSync(process.execPath, [guard, "--mode", "policy", ...args], { encoding: "utf8" });

  it.each([
    "moment",
    "moment@2.30.1",
    "moment@latest",
    "moment@^2 || ^3",
    "moment@",
    "npm:moment@2",
    "safe-alias@npm:moment@2.30.1",
    "@safe/alias@npm:moment",
  ])("denies %s", (argument) => {
    const res = check(argument);
    expect(res.status).toBe(1);
    expect(res.stderr).toContain("moment: on DENYLIST");
  });

  it.each([
    ["@biomejs/biome", "@biomejs/biome"],
    ["@biomejs/biome@^2.5.1", "@biomejs/biome"],
    ["lint@npm:@biomejs/biome@2", "@biomejs/biome"],
    ["vitest@4", "vitest"],
  ])("clears %s as %s", (argument, name) => {
    const res = check(argument);
    expect(res.status).toBe(0);
    expect(res.stdout).toMatch(new RegExp(`^ok\\(policy\\) +${name}$`, "m"));
  });

  it("does not let a scoped package stand in for a denied unscoped one, or the reverse", () => {
    expect(check("@types/moment@1").status).toBe(0);
    expect(check("@types/node", "moment@2").status).toBe(1);
  });

  it("reads PyPI requirement forms", () => {
    const dir = mkdtempSync(join(tmpdir(), "guard-test-"));
    dirs.push(dir);
    const policy = join(dir, "policy.json");
    writeFileSync(policy, JSON.stringify({ pypi: { deny: ["badpkg"] } }));
    for (const argument of ["badpkg==1.0", "badpkg[extra]>=2", "badpkg ~= 1", "badpkg"]) {
      const res = check("--ecosystem", "pypi", "--policy", policy, argument);
      expect(res.status, argument).toBe(1);
    }
    expect(check("--ecosystem", "pypi", "--policy", policy, "goodpkg==1").status).toBe(0);
  });
});
