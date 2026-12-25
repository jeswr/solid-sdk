// AUTHORED-BY Claude Opus 5.6
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { checkSecurityCritical } from "../scripts/check-security-critical.mjs";

const guard = fileURLToPath(new URL("../scripts/check-security-critical.mjs", import.meta.url));
const dirs = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function workspace(files) {
  const root = mkdtempSync(join(tmpdir(), "security-flag-"));
  dirs.push(root);
  for (const [path, content] of Object.entries(files)) {
    const destination = join(root, path);
    mkdirSync(dirname(destination), { recursive: true });
    writeFileSync(destination, typeof content === "string" ? content : JSON.stringify(content));
  }
  return root;
}

const one = (slug, flag, name = `@jeswr/${slug}`) =>
  workspace({
    [`packages/${slug}/package.json`]:
      flag === undefined ? { name } : { name, securityCritical: flag },
  });
const run = (root) => spawnSync(process.execPath, [guard, "--root", root], { encoding: "utf8" });

describe("security flag guard", () => {
  it("passes packages that state the flag, and counts the critical ones", () => {
    const root = workspace({
      "packages/solid-recipe/package.json": {
        name: "@jeswr/solid-recipe",
        securityCritical: false,
      },
      "packages/solid-dpop/package.json": { name: "@jeswr/solid-dpop", securityCritical: true },
      // Not a package, and not this guard's concern.
      "packages/leftover/node_modules/x/index.js": "",
      "packages/README.md": "",
      "apps/example/package.json": { name: "@jeswr/app-example" },
    });
    expect(checkSecurityCritical(root)).toEqual({ packages: 2, critical: 1, problems: [] });
    const result = run(root);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("2 packages, 1 security-critical");
  });

  it.each([undefined, "true", "false", 1, null])("fails a manifest whose flag is %j", (flag) => {
    const root = one("solid-recipe", flag);
    expect(checkSecurityCritical(root).problems).toEqual([
      'packages/solid-recipe: package.json must set "securityCritical" to true or false',
    ]);
    const result = run(root);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("packages/solid-recipe");
  });

  it.each([
    "auth-solid",
    "mcp-oauth",
    "agent-authz-verifier",
    "reactive-authentication",
    "solid-webauthn-reauth",
    "agent-credentials",
    "solid-dpop",
    "solid-openid-client",
    "refresh-token",
    "federation-trust",
    "guarded-fetch",
    "solid-pod-guard",
    "solid-dav-bridge",
  ])("requires true for %s", (slug) => {
    expect(checkSecurityCritical(one(slug, false)).problems).toEqual([
      expect.stringContaining(`packages/${slug}: "securityCritical" must be true`),
    ]);
    expect(checkSecurityCritical(one(slug, true)).problems).toEqual([]);
  });

  it("reads the published name as well as the directory", () => {
    const root = one("plain", false, "@jeswr/pod-auth");
    expect(checkSecurityCritical(root).problems).toHaveLength(1);
  });

  it.each([
    "solid-author",
    "trusty",
    "tokenizer-kit",
    "bridgework",
  ])("matches whole words only, so %s may be false", (slug) => {
    expect(checkSecurityCritical(one(slug, false)).problems).toEqual([]);
  });

  it("fails when the package's suite.json disagrees with its manifest", () => {
    const root = workspace({
      "packages/a/package.json": { name: "@jeswr/a", securityCritical: false },
      "packages/a/suite.json": { securityCritical: true },
      "packages/b/package.json": { name: "@jeswr/b", securityCritical: true },
      "packages/b/suite.json": { securityCritical: true },
      "packages/c/package.json": { name: "@jeswr/c", securityCritical: false },
      "packages/c/suite.json": { packages: [] },
    });
    expect(checkSecurityCritical(root).problems).toEqual([
      'packages/a: suite.json and package.json disagree on "securityCritical"',
    ]);
  });

  it.each(["{ not json", "null"])("fails an unreadable manifest: %s", (content) => {
    const root = workspace({ "packages/broken/package.json": content });
    expect(checkSecurityCritical(root).problems).toEqual([
      "packages/broken: package.json is not readable JSON",
    ]);
  });

  it("fails clearly when the workspace has no packages directory", () => {
    const result = run(workspace({ "README.md": "" }));
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("Security flag guard failed");
  });

  it("passes this repository", () => {
    const root = fileURLToPath(new URL("../", import.meta.url));
    expect(checkSecurityCritical(root).problems).toEqual([]);
  });
});
