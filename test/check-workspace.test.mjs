// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { globSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { runCommand } from "./helpers/run-command.mjs";

function check(script, files) {
  const root = mkdtempSync(join(tmpdir(), "workspace-check-"));
  try {
    for (const [path, content] of Object.entries(files)) {
      const file = join(root, path);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, typeof content === "string" ? content : JSON.stringify(content));
    }
    const entry = fileURLToPath(new URL(`../scripts/check-${script}.mjs`, import.meta.url));
    return runCommand(process.execPath, [entry, "--root", root]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

describe("lockfile transports", () => {
  const sha = "a".repeat(40);
  it.each([
    "version: git+ssh://git@github.com/jeswr/example.git",
    "'example@git+https://git@github.com:jeswr/example.git':",
    "resolution: {type: git, repo: git@github.com:jeswr/example.git}",
    "repo: 'git@github.com:123/example.git'",
  ])("reports the location without echoing a rewritten pin (%s)", (line) => {
    const result = check("lockfile-transport", {
      "pnpm-lock.yaml": `packages:\n  ${line} # private-marker\n`,
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("pnpm-lock.yaml:2:");
    expect(result.stderr).not.toContain("private-marker");
  });

  it("reports every affected line across both lock formats", () => {
    const result = check("lockfile-transport", {
      "pnpm-lock.yaml": "repo: git@github.com:a/b\nrepo: git@github.com:a/c",
      "package-lock.json": { resolved: `git+https://git@github.com:jeswr/example.git#${sha}` },
    });
    expect(result.status).toBe(1);
    for (const line of ["pnpm-lock.yaml:1:", "pnpm-lock.yaml:2:", "package-lock.json:1:"])
      expect(result.stderr).toContain(line);
  });

  it("keeps HTTPS, GitHub shorthand and codeload pins", () => {
    const result = check("lockfile-transport", {
      "pnpm-lock.yaml": `specifier: github:jeswr/example#${sha}
version: git+https://github.com/jeswr/example.git#${sha}
repo: https://github.com/jeswr/example.git
tarball: https://codeload.github.com/jeswr/example/tar.gz/${sha}`,
      "package-lock.json": { resolved: `git+https://git@github.com:443/jeswr/example.git#${sha}` },
    });
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("2 lockfile(s) scanned");
  });
});

describe("suite inventory", () => {
  const suite = {
    packages: ["@jeswr/solid-offline", "solid-agent-notify", "@jeswr/storage-conformance"],
    applications: [
      { slug: "suite", name: "@jeswr/app-suite", kind: "application" },
      { slug: "app-store", name: "@jeswr/app-store", kind: "application" },
    ],
  };
  function scan(inventory, extra = {}) {
    return check("app-workspace", {
      "suite.json": inventory,
      "packages/solid-offline/package.json": { name: "@jeswr/solid-offline" },
      "packages/solid-agent-notify/package.json": { name: "solid-agent-notify" },
      "apps/suite/package.json": { name: "@jeswr/app-suite", private: true },
      "apps/app-store/package.json": { name: "@jeswr/app-store", private: true },
      "apps/app-store/web/package.json": { name: "@jeswr/solid-app-store-web", private: true },
      "tools/storage-conformance/package.json": { name: "@jeswr/storage-conformance" },
      "tools/guide-examples/package.json": { name: "@jeswr/guide-examples" },
      ...extra,
    });
  }

  it("counts root apps once and resolves legacy names and inventoried tools", () => {
    expect(scan(suite).status).toBe(0);
  });

  it("rejects missing and stale entries in both directions, even at equal counts", () => {
    const result = scan(
      {
        packages: ["solid-offline", "solid-agent-notify", "@jeswr/storage-conformance"],
        applications: [
          { slug: "gone", name: "@jeswr/app-gone", kind: "application" },
          suite.applications[1],
        ],
      },
      { "packages/suite-ui/package.json": { name: "@jeswr/suite-ui" } },
    );
    expect(result.status).toBe(1);
    for (const detail of [
      "suite.json",
      "solid-offline",
      "packages/solid-offline",
      "packages/suite-ui",
      "apps/suite",
      "gone",
    ])
      expect(result.stderr).toContain(detail);
  });

  it("checks the path behind each package, tool and application name", () => {
    const result = scan(
      {
        ...suite,
        applications: suite.applications.map((app, index) => ({
          ...app,
          name: suite.applications[1 - index].name,
        })),
      },
      {
        "packages/solid-offline/package.json": { name: "@jeswr/storage-conformance" },
        "tools/storage-conformance/package.json": { name: "@jeswr/solid-offline" },
      },
    );
    expect(result.status).toBe(1);
    for (const path of [
      "packages/solid-offline",
      "tools/storage-conformance",
      "apps/suite",
      "apps/app-store",
    ])
      expect(result.stderr).toContain(path);
  });

  it("rejects duplicate entries, misplaced web apps and incorrect application kinds", () => {
    const result = scan({
      packages: [...suite.packages, suite.packages[0], "@jeswr/solid-app-store-web"],
      applications: [...suite.applications, { ...suite.applications[0], kind: "library" }],
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/duplicate.*solid-offline/);
    expect(result.stderr).toMatch(/duplicate.*suite/);
    expect(result.stderr).toContain("kind");
    expect(result.stderr).toContain("@jeswr/solid-app-store-web");
  });

  it("keeps the charter counts in step with manifests, excluding tools and nested web apps", () => {
    const cwd = fileURLToPath(new URL("../", import.meta.url));
    const count = (dir) => globSync(`${dir}/*/package.json`, { cwd }).length;
    expect(readFileSync(join(cwd, "AGENTS.md"), "utf8")).toContain(
      `${count("packages")} workspace packages and ${count("apps")} applications`,
    );
  });
});
