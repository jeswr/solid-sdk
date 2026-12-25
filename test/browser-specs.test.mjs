// AUTHORED-BY Claude Opus 5.6
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { browserSpecs } from "../scripts/browser-specs.mjs";

let root;
const write = (path, text = "") => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
};
const select = (...files) => browserSpecs(files, root);

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "browser-specs-"));
  const suite = "apps/suite";
  for (const area of ["docs", "trips", "calendar"])
    write(`${suite}/src/app/(suite)/${area}/page.tsx`);
  write(`${suite}/src/apps/trips/model.ts`, 'import { trip } from "@jeswr/solid-trips";');
  write(`${suite}/src/apps/calendar/model.ts`, 'import("@jeswr/solid-scheduling/shape")');
  write(`${suite}/src/lib/store.ts`, 'import { read } from "@jeswr/storage";');
  write(`${suite}/e2e/trips.spec.ts`, 'await page.goto("/trips");');
  write(`${suite}/e2e/docs/edit.spec.ts`, 'await page.goto("/docs/new");');
  write(`${suite}/e2e/docs/helpers.ts`);
  write(`${suite}/e2e/session.ts`);
  // Named for neither area it opens.
  write(`${suite}/e2e/story.spec.ts`, 'for (const path of ["/trips?a=1", "/calendar"]) {}');
  write(`${suite}/e2e/welcome/welcome.spec.ts`, 'await page.goto("/welcome");');
  write(`${suite}/e2e/live/docs.spec.ts`, 'await page.goto("/docs");');
  const manifest = (name, dependencies = {}) =>
    write(
      `packages/${name}/package.json`,
      JSON.stringify({ name: `@jeswr/${name}`, dependencies }),
    );
  manifest("solid-trips", { "@jeswr/places": "workspace:*" });
  manifest("places");
  manifest("solid-scheduling");
  manifest("storage");
  manifest("unused");
  manifest("registry");
  // Calendar borrows from Docs, the shell from Trips, and the demo pod from everyone.
  write(`${suite}/src/apps/docs/image.tsx`);
  write(`${suite}/src/apps/calendar/note.tsx`, 'import { Image } from "@/apps/docs/image";');
  write(`${suite}/src/apps/trips/share/form.ts`);
  write(`${suite}/src/apps/trips/share/index.ts`, 'export { form } from "./form";');
  write(`${suite}/src/shell/share.ts`, 'export * from "../apps/trips/share";');
  write(`${suite}/src/lib/demo-pod/seed.ts`, 'import "@/apps/trips/model";');
  // Reads another package, and unit test fixtures.
  write(
    `${suite}/e2e/accounts.spec.ts`,
    'import { a } from "../../../packages/registry/src/a";\nimport "../test/people";',
  );
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe("browser specs for a change", () => {
  it("finds an app's specs by their path and by the pages they open", () => {
    const trips = { all: false, specs: ["e2e/story.spec.ts", "e2e/trips.spec.ts"] };
    expect(select("apps/suite/src/apps/trips/list.tsx")).toEqual(trips);
    expect(select("apps/suite/src/app/(suite)/trips/page.tsx")).toEqual(trips);
    expect(select("apps/suite/src/app/(suite)/docs/page.tsx").specs).toEqual([
      "e2e/docs/edit.spec.ts",
    ]);
    expect(select("apps/suite/src/app/(welcome)/welcome/page.tsx").specs).toEqual([
      "e2e/welcome/welcome.spec.ts",
    ]);
    expect(select("apps/suite/src/welcome/tour.tsx").specs).toEqual([
      "e2e/welcome/welcome.spec.ts",
    ]);
  });

  it("runs a changed spec, and the specs beside a changed helper", () => {
    expect(select("apps/suite/e2e/trips.spec.ts")).toEqual({
      all: false,
      specs: ["e2e/trips.spec.ts"],
    });
    expect(select("apps/suite/e2e/docs/helpers.ts").specs).toEqual(["e2e/docs/edit.spec.ts"]);
    expect(select("apps/suite/e2e/session.ts").all).toBe(true);
    expect(select("apps/suite/e2e/deleted.spec.ts")).toEqual({ all: false, specs: [] });
  });

  it("follows a package to the apps that use it, directly or through another", () => {
    const trips = select("apps/suite/src/apps/trips/list.tsx");
    expect(select("packages/solid-trips/src/index.ts")).toEqual(trips);
    expect(select("packages/places/src/index.ts")).toEqual(trips);
    expect(select("packages/solid-scheduling/src/shape.ts")).toEqual({
      all: false,
      specs: ["e2e/story.spec.ts"],
    });
    expect(select("packages/unused/src/index.ts")).toEqual({ all: false, specs: [] });
  });

  it("follows a file to the other apps, and the shell, that import it", () => {
    expect(select("apps/suite/src/apps/docs/image.tsx")).toEqual({
      all: false,
      specs: ["e2e/docs/edit.spec.ts", "e2e/story.spec.ts"],
    });
    expect(select("apps/suite/src/apps/trips/share/index.ts").all).toBe(true);
    // Its index only passes it on.
    expect(select("apps/suite/src/apps/trips/share/form.ts").all).toBe(true);
    // The demo pod imports it too, but takes from every app.
    expect(select("apps/suite/src/apps/trips/model.ts").all).toBe(false);
  });

  it("runs the specs that read a changed package or test fixture themselves", () => {
    const accounts = { all: false, specs: ["e2e/accounts.spec.ts"] };
    expect(select("packages/registry/src/b.ts")).toEqual(accounts);
    expect(select("apps/suite/test/people.ts")).toEqual(accounts);
  });

  it("runs everything for code that every app uses", () => {
    for (const file of [
      "apps/suite/src/shell/suite-shell.tsx",
      "apps/suite/src/lib/store.ts",
      "apps/suite/src/apps/planned/index.ts",
      "apps/suite/next.config.ts",
      "apps/suite/playwright.config.ts",
      "packages/storage/src/index.ts",
      "pnpm-lock.yaml",
      "scripts/browser-specs.mjs",
    ])
      expect(select(file).all, file).toBe(true);
  });

  it("ignores what neither the pages nor these specs read", () => {
    expect(
      select(
        "apps/suite/test/trips.test.ts",
        "apps/suite/README.md",
        "apps/suite/e2e/live/docs.spec.ts",
        "apps/suite/playwright.live.config.ts",
        "packages/storage/test/read.test.ts",
        "packages/solid-trips/README.md",
        "apps/mobile/src/index.ts",
      ),
    ).toEqual({ all: false, specs: [] });
  });

  it("knows every area of the real Suite that has specs", () => {
    for (const area of ["docs", "sheets", "drive", "tasks", "trips", "health", "settings"])
      expect(
        browserSpecs([`apps/suite/src/app/(suite)/${area}/page.tsx`]).specs.length,
        area,
      ).toBeGreaterThan(0);
  });
});
