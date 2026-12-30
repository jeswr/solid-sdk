// AUTHORED-BY Claude Opus 5.6
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { load } from "js-yaml";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  manifestsLockedAnew,
  plan,
  plannedFiles,
  share,
  touchedPackages,
} from "../scripts/check-plan.mjs";
import { suiteTests } from "../scripts/suite-tests.mjs";

const repository = new URL("..", import.meta.url).pathname;
const read = (path) => readFileSync(join(repository, path), "utf8");

describe("the Suite's tests that a change reaches", () => {
  let root;
  const select = (...files) => suiteTests(files, root).tests;
  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), "suite-tests-"));
    const files = {
      "packages/shapes/package.json": JSON.stringify({
        name: "@jeswr/shapes",
        exports: { ".": { types: "./dist/index.d.ts", import: "./dist/index.js" } },
      }),
      "packages/shapes/src/index.ts":
        'export { circle } from "./circle.js";\nexport * from "./square.js";\nexport { type Line, line as stroke } from "./line.js";',
      "packages/shapes/src/circle.ts": "export const circle = 1;",
      "packages/shapes/src/square.ts": "export const square = 1;",
      "packages/shapes/src/line.ts": "export type Line = 1; export const line = 1;",
      "apps/suite/src/apps/trips/round.ts": 'import { circle } from "@jeswr/shapes";',
      "apps/suite/src/apps/trips/angular.ts":
        'import {\n  square,\n} from "@jeswr/shapes";\nimport type { Line } from "../../lib/types";',
      "apps/suite/src/lib/types.ts": "export type Line = 1;",
      "apps/suite/src/lib/demo-pod/pod.ts": 'import "@/apps/trips/round";',
      "apps/suite/src/apps/trips/styles.css": "",
      "apps/suite/test/round.test.ts": 'import "../src/apps/trips/round";',
      "apps/suite/test/angular.test.ts": 'const it = await import("@/apps/trips/angular");',
      "apps/suite/test/stroke.test.tsx": 'import { stroke } from "@jeswr/shapes";',
      "apps/suite/test/all.test.ts": 'import * as shapes from "@jeswr/shapes";',
      "apps/suite/test/near.test.ts": 'import { circle } from "@jeswr/shapes";',
      "apps/suite/test/pod.test.ts": 'import "@/lib/demo-pod/pod";',
      "apps/suite/test/source.test.ts": 'readFileSync("../src/apps/trips/styles.css")',
      "apps/suite/test/mocked.test.ts": 'vi.mock("@/apps/trips/round", () => ({}));',
    };
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), text);
    }
  });
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it("follows a name through an index to the file that defines it", () => {
    expect(select("packages/shapes/src/circle.ts")).toEqual([
      "test/all.test.ts",
      "test/mocked.test.ts",
      "test/near.test.ts",
      "test/round.test.ts",
    ]);
    expect(select("packages/shapes/src/line.ts")).toEqual([
      "test/all.test.ts",
      "test/stroke.test.tsx",
    ]);
  });

  it("follows `export *`, later imports and imports over several lines", () => {
    expect(select("packages/shapes/src/square.ts")).toContain("test/angular.test.ts");
  });

  it("counts a file read as text, and a test's own change", () => {
    expect(select("apps/suite/src/apps/trips/styles.css")).toEqual(["test/source.test.ts"]);
    expect(select("apps/suite/test/pod.test.ts")).toEqual(["test/pod.test.ts"]);
  });

  it("leaves types to the type check, and the apps' tests out of the demo pod's", () => {
    expect(select("apps/suite/src/lib/types.ts")).toEqual([]);
    expect(select("apps/suite/src/apps/trips/round.ts")).not.toContain("test/pod.test.ts");
    expect(select("apps/suite/src/lib/demo-pod/pod.ts")).toEqual(["test/pod.test.ts"]);
  });

  it("runs everything for the files that every test runs with", () => {
    for (const file of ["pnpm-lock.yaml", "apps/suite/vitest.config.ts"])
      expect(suiteTests([file], root)).toMatchObject({ all: true });
    expect(select("pnpm-lock.yaml")).toHaveLength(8);
  });

  it("puts the nearest tests first", () => {
    const { steps } = suiteTests(["packages/shapes/src/circle.ts"], root);
    expect(steps.get("test/near.test.ts")).toBeLessThan(steps.get("test/round.test.ts"));
  });
});

describe("the plan of a pull request", () => {
  it("runs a small change's own tests, with coverage, on few machines", () => {
    const { unit, covered, packages, left } = plan(
      ["apps/suite/src/apps/recipes/lib/kitchen.ts"],
      repository,
    );
    expect(unit.length).toBeLessThan(6);
    expect(packages).toEqual([]);
    expect(covered).toEqual(["apps/suite/src/apps/recipes/lib/kitchen.ts"]);
    expect(left.filter((what) => what.includes("unit"))).toEqual([]);
  });

  it("stays within its machines whatever changes, and says what it leaves out", () => {
    const { unit, covered, packages, browser, suite, left } = plan(
      ["pnpm-lock.yaml", "packages/fetch-rdf/src/index.ts", "apps/suite/src/shell/env.ts"],
      repository,
    );
    expect(suite).toBe(true);
    expect(unit).toHaveLength(6);
    expect(unit.every(({ tests }) => tests.length > 0)).toBe(true);
    expect(packages.length).toBeLessThanOrEqual(6);
    expect(browser.length).toBeLessThanOrEqual(4);
    expect(covered).toEqual([]);
    expect(left.map((what) => what.replace(/^\d+ /, "").slice(0, 28))).toEqual([
      "of the Suite's unit test fil",
      "the full coverage that some ",
      "of the Suite's browser spec ",
      "every browser spec file at p",
      "the Suite's other sizes and ",
      "packages and apps that use t",
    ]);
    for (const { specs } of browser)
      for (const spec of specs.split(" "))
        expect(existsSync(join(repository, "apps/suite", spec)), spec).toBe(true);
  });

  it("starts nothing for documents, and the parts whose own files changed", () => {
    expect(plan(["README.md", "packages/fetch-rdf/README.md"], repository)).toMatchObject({
      unit: [],
      packages: [],
      browser: [],
      suite: false,
      parts: "",
    });
    expect(plan(["apps/notification-relay/src/index.ts"], repository).parts).toBe("^(relay-)");
    expect(plan(["packages/agent-reference/src/index.ts"], repository).parts).toContain(
      "agent-reference-",
    );
  });

  it("runs the specs of many apps, and says what is left, when the shell changes", () => {
    const { browser, counts, left } = plan(["apps/suite/src/shell/env.ts"], repository);
    expect(counts.specs).toBe(36);
    const apps = new Set(
      browser.flatMap(({ specs }) => specs.split(" ").map((spec) => spec.split(/[/.-]/)[1])),
    );
    expect(apps.size).toBeGreaterThan(15);
    expect(left.join()).toContain("browser spec files that it reaches");
  });

  it("runs a sample of everything for a root file that all of it is built with", () => {
    for (const file of ["turbo.json", "pnpm-lock.yaml", ".github/workflows/checks.yml"]) {
      const { unit, packages, suite, left } = plan([file], repository);
      expect(unit, file).toHaveLength(6);
      expect(suite, file).toBe(true);
      expect(packages, file).toHaveLength(6);
      expect(left.join(), file).toContain("packages and apps that use the change through others");
    }
  });

  describe("a lock file", () => {
    const entry = (name, version) =>
      `      ${name}:\n        specifier: '*'\n        version: ${version}\n`;
    const lock = (projects, { shared = "n3@2.1.1: {}", setting = "true" } = {}) =>
      `lockfileVersion: '9.0'\n\nsettings:\n  peers: ${setting}\n\nimporters:\n\n${Object.entries(
        projects,
      )
        .map(([folder, entries]) =>
          entries.length > 0
            ? `  ${folder}:\n    dependencies:\n${entries.join("")}`
            : `  ${folder}: {}\n`,
        )
        .join("\n")}\npackages:\n\n  ${shared}\n`;
    const n3 = entry("n3", "2.1.1");
    const link = entry("'@jeswr/a'", "link:../../packages/a");
    const before = {
      ".": [n3],
      "apps/suite": [n3, entry("debug", "4.4.3")],
      "packages/a": [],
      "packages/b": [entry("debug", "4.3.0")],
    };
    const from = lock(before);
    const given = (projects) => manifestsLockedAnew(from, lock({ ...before, ...projects }));

    it("stands for the projects that it gives something", () => {
      expect(given({ "tools/new": [n3, link] })).toEqual(["tools/new/package.json"]);
      expect(given({ "packages/a": [n3] })).toEqual(["packages/a/package.json"]);
      expect(given({ "packages/b": [link, ...before["packages/b"]] })).toEqual([
        "packages/b/package.json",
      ]);
    });

    it("reaches everything when a dependency changes or goes, or is new to the workspace", () => {
      expect(given({ "apps/suite": [n3, entry("debug", "4.3.0")] })).toBeUndefined();
      expect(given({ "apps/suite": [n3] })).toBeUndefined();
      expect(given({ "tools/new": [entry("n3", "2.0.3")] })).toBeUndefined();
      expect(given({ ".": [n3, link] })).toBeUndefined();
      expect(given({})).toBeUndefined();
      const { "packages/b": _, ...fewer } = before;
      expect(manifestsLockedAnew(from, lock(fewer))).toBeUndefined();
    });

    it("reaches everything when another version would be the one that all packages find", () => {
      // The first project decides: 4.4.3 from apps/suite, until apps/new comes before it.
      const old = entry("debug", "4.3.0");
      expect(given({ "tools/new": [old] })).toEqual(["tools/new/package.json"]);
      expect(
        manifestsLockedAnew(from, lock({ ".": [n3], "apps/new": [old], ...before })),
      ).toBeUndefined();
    });

    it("reaches everything when something shared differs, or it can't be read", () => {
      const added = { ...before, "tools/new": [n3] };
      expect(manifestsLockedAnew(from, lock(added, { shared: "n3@2.1.2: {}" }))).toBeUndefined();
      expect(manifestsLockedAnew(from, lock(added, { setting: "false" }))).toBeUndefined();
      expect(manifestsLockedAnew(from, "not a lock file")).toBeUndefined();
      expect(manifestsLockedAnew(from, lock({ ...before, "'.'": [n3] }))).toBeUndefined();
      expect(
        manifestsLockedAnew(from, lock(added).replace("version: 2.1.1", "- 2.1.1")),
      ).toBeUndefined();
      const files = ["pnpm-lock.yaml"];
      expect(plannedFiles(files, () => [undefined, from])).toEqual(files);
      expect(plannedFiles(files, () => [from, undefined])).toEqual(files);
    });

    it("plans the real one by what it gives", () => {
      const now = read("pnpm-lock.yaml");
      const planned = (change) => {
        const files = plannedFiles(["pnpm-lock.yaml"], () => [now, change(now)]);
        return { files, ...plan(files, repository) };
      };
      // A tool that nothing uses gets a project of the workspace.
      const tool = "\n  tools/concord-models:\n    dependencies:\n";
      expect(now).toContain(tool);
      const own = planned((text) =>
        text.replace(tool, `${tool}${entry("'@jeswr/new'", "link:../../packages/new")}`),
      );
      expect(own.files).toEqual(["tools/concord-models/package.json"]);
      expect(own.packages.map(({ filter }) => filter).join()).toContain("@jeswr/concord-models");
      expect(own.unit.length).toBeLessThan(6);
      // One that the Suite uses still runs the Suite.
      const shared = "\n  packages/fetch-rdf:\n    dependencies:\n";
      expect(now).toContain(shared);
      const used = planned((text) =>
        text.replace(shared, `${shared}${entry("'@jeswr/new'", "link:../new")}`),
      );
      expect(used.files).toEqual(["packages/fetch-rdf/package.json"]);
      expect(used.suite).toBe(true);
      // Any other change to it runs a sample of everything.
      const other = planned((text) =>
        text.replace(/^packages:\n/m, "packages:\n\n  new@1.0.0: {}\n"),
      );
      expect(other.files).toEqual(["pnpm-lock.yaml"]);
      expect(other.unit).toHaveLength(6);
    });
  });

  it("looks at the coverage of a new file that no test reaches", () => {
    const { unit, covered } = plan(
      ["apps/suite/src/apps/insights/lib/not-tested-yet.ts"],
      repository,
    );
    expect(covered).toHaveLength(1);
    expect(unit).toHaveLength(1);
    expect(existsSync(join(repository, "apps/suite", unit[0].tests))).toBe(true);
  });

  it("runs the Suite's tests that read another project's files", () => {
    for (const file of [
      "apps/issues/next.config.ts",
      "apps/mobile/test/vectors/routes.json",
      "scripts/vercel-apps.json",
    ])
      expect(plan([file], repository), file).toMatchObject({
        suite: true,
        browser: expect.anything(),
      });
    expect(plan(["packages/agent-registry/src/index.ts"], repository).counts.specs).toBeGreaterThan(
      10,
    );
  });

  it("counts a package's manifest as a change to all it holds, and an edited spec on a phone", () => {
    expect(plan(["packages/fetch-rdf/package.json"], repository).counts.tests).toBeGreaterThan(300);
    const { browser } = plan(
      ["apps/suite/src/apps/tasks/tasks-app.tsx", "apps/suite/e2e/tasks/tasks-reminders.spec.ts"],
      repository,
    );
    expect(browser.find(({ name }) => name === "phone").specs).toContain("tasks-reminders");
  });

  it("tests a changed package and those that use it directly", () => {
    const packages = [
      { name: "a", folder: "packages/a", needs: [] },
      { name: "b", folder: "packages/b", needs: ["a"] },
      { name: "c", folder: "packages/c", needs: ["b"] },
    ];
    const { changed, users } = touchedPackages(["packages/a/src/x.ts"], packages);
    expect([[...changed], [...users]]).toEqual([["a"], ["b"]]);
  });

  it("shares the work evenly and loses none of it", () => {
    const groups = share([90, 80, 30, 20, 10], (size) => size, 3, 100);
    expect(groups.map((group) => group.reduce((a, b) => a + b, 0)).sort()).toEqual([60, 80, 90]);
  });
});

describe("the workflows", () => {
  const checks = load(read(".github/workflows/checks.yml"));
  const nightly = load(read(".github/workflows/gate.yml"));

  it("waits in `gate` for every other job", () => {
    const { gate, ...others } = checks.jobs;
    expect([...gate.needs].sort()).toEqual(Object.keys(others).sort());
  });

  it("runs on pull requests only, with everything else by night", () => {
    expect(Object.keys(checks.on)).toEqual(["pull_request"]);
    expect(Object.keys(nightly.on).sort()).toEqual([
      "schedule",
      "workflow_call",
      "workflow_dispatch",
    ]);
  });
});
