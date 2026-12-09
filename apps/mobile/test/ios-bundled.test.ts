// AUTHORED-BY Claude Opus 5.5
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { resolveRoute } from "../../suite/scripts/route-resolver.mjs";
import { HOSTILE_FILE_NAMES, NOT_FOUND_PATHS } from "../e2e/bundled-checks.ts";
import {
  BUNDLED_ATTACHMENT,
  BUNDLED_TEST,
  bundledFixtureFiles,
  bundledProbeConfig,
  checkBundledResult,
  DOTTED_ROUTE,
  probeScript,
  runIOSBundled,
} from "../e2e/ios-bundled.mjs";
import { checkBundle } from "../src/www.ts";

const stage = "/private/var/folders/xy/stage";
const config = bundledProbeConfig(stage);

describe("iOS bundled fixture export", () => {
  test("probes host-staged files through capacitor://localhost device-file URLs", () => {
    expect(Object.keys(config.files)).toEqual([...HOSTILE_FILE_NAMES]);
    expect(config.files["hostile.html"]).toBe(
      `capacitor://localhost/_capacitor_file_${stage}/hostile.html`,
    );
    expect(config).toMatchObject({
      navigate: true,
      html: [DOTTED_ROUTE],
      notFound: NOT_FOUND_PATHS,
    });
  });
  test("is a bundle prepare-www accepts, with the real CSP on every page", async () => {
    const files = bundledFixtureFiles(config);
    const directory = await mkdtemp(join(tmpdir(), "ios-bundled-"));
    try {
      for (const [path, body] of Object.entries(files)) {
        await mkdir(join(directory, path, ".."), { recursive: true });
        await writeFile(join(directory, path), body);
      }
      expect(() => checkBundle(new URL(`file://${directory}/`))).not.toThrow();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
    for (const path of ["index.html", "404.html", "tasks/l/__/index.html"])
      expect(files[path]).toMatch(/http-equiv="Content-Security-Policy"[^>]*frame-src 'none'/);
    expect(files["index.html"]).toContain('aria-label="e2e-result"');
    // The probe loads from the one path source script-src admits.
    expect(files["index.html"]).toContain('<script src="/_next/static/mob07b/probe.js">');
    expect(JSON.parse(files["build-info.json"] ?? "").predecessorOrigins).toEqual([]);
  });
  test("its manifest serves the probe, the root page and the dotted route, and 404s the rest", () => {
    const manifest = JSON.parse(bundledFixtureFiles(config)["route-manifest.json"] ?? "");
    expect(resolveRoute(manifest, "/")).toEqual({ path: "index.html", status: 200 });
    expect(resolveRoute(manifest, "/_next/static/mob07b/probe.js")).toEqual({
      path: "_next/static/mob07b/probe.js",
      status: 200,
    });
    expect(resolveRoute(manifest, DOTTED_ROUTE)).toEqual({
      path: "tasks/l/__/index.html",
      status: 200,
    });
    for (const path of NOT_FOUND_PATHS) expect(resolveRoute(manifest, path).status).toBe(404);
  });
  test("the page script publishes pending, then the probe result, with page first", () => {
    const script = probeScript(config);
    expect(() => new Function(script)).not.toThrow();
    expect(script).toContain('publish({ page: "bundled", done: false })');
    expect(script).toContain('publish({ page: "bundled", done: true, ...result })');
  });
});

describe("iOS bundled verdicts", () => {
  const passing = {
    page: "bundled",
    done: true,
    href: "capacitor://localhost/",
    platform: { secureContext: true, webCrypto: true, webLocks: true, indexedDb: true },
    csp: /content="([^"]*)"/.exec(bundledFixtureFiles(config)["index.html"] ?? "")?.[1],
    control: { image: "load", fetch: 200 },
    fetches: { "hostile.html": 403, "hostile.svg": 403, "hostile.js": 403, "hostile.css": 403 },
    frames: {
      html: { href: null, title: null, hostile: false },
      svg: { href: null, title: null, hostile: false },
    },
    code: { script: "error", module: "error", worker: "threw", stylesheet: "error", css: "error" },
    applied: { style: "", css: "" },
    ran: [],
    routes: {
      notFound: NOT_FOUND_PATHS.map((path) => ({ path, status: 404 })),
      html: [{ path: DOTTED_ROUTE, status: 200, type: "text/html" }],
    },
    navigation: { html: true, svg: true, settled: true },
    violations: [],
  };
  test("pass only with every refusal and both controls", () => {
    expect(checkBundledResult(passing, config)).toEqual([]);
    expect(checkBundledResult({ ...passing, done: false }, config)).toEqual([
      "Bundled probe did not finish",
    ]);
    expect(checkBundledResult({ ...passing, error: "TypeError" }, config)[0]).toMatch(/threw/);
    expect(checkBundledResult(null, config)).toEqual(["Missing bundled probe result"]);
    expect(
      checkBundledResult(
        { ...passing, platform: { ...passing.platform, webLocks: false } },
        config,
      ),
    ).toEqual(["Bundled origin lacks webLocks"]);
    expect(checkBundledResult({ ...passing, ran: ["module"] }, config).join()).toMatch(/module/);
    expect(
      checkBundledResult({ ...passing, control: { image: "error", fetch: null } }, config).join(),
    ).toMatch(/vacuous/);
  });
});

describe("iOS bundled host driver", () => {
  const destination = "platform=iOS Simulator,id=11111111-1111-1111-1111-111111111111";
  let artifacts: string;
  // A stand-in shell: other test files read the checked-in one concurrently.
  let appDir: string;
  const plistBefore = "<plist>checked in</plist>";
  const configBefore = '{"appId":"org.jeswr.suite","server":{"url":"https://suite.example"}}';
  const pageBefore = "<p>offline</p>";
  beforeEach(async () => {
    artifacts = await mkdtemp(join(tmpdir(), "ios-bundled-artifacts-"));
    appDir = join(artifacts, "App");
    await mkdir(join(appDir, "public"), { recursive: true });
    await writeFile(join(appDir, "Info.plist"), plistBefore);
    await writeFile(join(appDir, "capacitor.config.json"), configBefore);
    await writeFile(join(appDir, "public/index.html"), pageBefore);
  });
  /** The shell exactly as it was before the bundled sync. */
  async function expectShellRestored() {
    expect(await readFile(join(appDir, "Info.plist"), "utf8")).toBe(plistBefore);
    expect(await readFile(join(appDir, "capacitor.config.json"), "utf8")).toBe(configBefore);
    expect(await readdir(join(appDir, "public"))).toEqual(["index.html"]);
    expect(await readFile(join(appDir, "public/index.html"), "utf8")).toBe(pageBefore);
  }
  afterEach(async () => {
    await rm(artifacts, { recursive: true, force: true });
  });
  async function scenario(evidence: (config: unknown) => unknown, xcodeFails = false) {
    let seenConfig: unknown;
    const sync = vi.fn(async (env: Record<string, string | undefined>) => {
      expect(env.SUITE_MODE).toBe("bundled");
      expect(env.SUITE_URL).toBeUndefined();
      const exportDir = env.SUITE_EXPORT_DIR ?? "";
      const probe = await readFile(join(exportDir, "_next/static/mob07b/probe.js"), "utf8");
      const stageDir = /_capacitor_file_([^"]+)\/control\.png/.exec(probe)?.[1];
      // Each staged file exists on the host where the probe points.
      for (const name of HOSTILE_FILE_NAMES)
        expect((await readFile(join(stageDir ?? "", name))).length).toBeGreaterThan(0);
      seenConfig = bundledProbeConfig(stageDir);
      // Simulate the bundled sync's rewrites; the driver must restore the shell.
      await writeFile(join(appDir, "Info.plist"), "changed");
      await writeFile(join(appDir, "capacitor.config.json"), "{}");
      await writeFile(join(appDir, "public/index.html"), "bundled");
      await writeFile(join(appDir, "public/probe.js"), "bundled");
    });
    const run = vi.fn(async (binary: string, args: string[]) => {
      if (binary === "xcodebuild") {
        expect(args).toContain(BUNDLED_TEST);
        if (xcodeFails) throw new Error("XCTest failed");
        return { stdout: "ok", stderr: "" };
      }
      const path = args[args.indexOf("--output-path") + 1] ?? "";
      await mkdir(path, { recursive: true });
      await writeFile(join(path, BUNDLED_ATTACHMENT), JSON.stringify(evidence(seenConfig)));
      return { stdout: "", stderr: "" };
    });
    const report = await runIOSBundled({ destination, artifacts, run, sync, appDir });
    await expectShellRestored();
    expect(
      JSON.parse(await readFile(join(artifacts, "report-ios-bundled.json"), "utf8")).status,
    ).toBe(report.status);
    return report;
  }
  const good = (seen: unknown) => ({
    page: "bundled",
    done: true,
    platform: { secureContext: true, webCrypto: true, webLocks: true, indexedDb: true },
    csp: /content="([^"]*)"/.exec(bundledFixtureFiles(seen)["index.html"] ?? "")?.[1],
    control: { image: "load", fetch: 200 },
    fetches: { "hostile.html": 403, "hostile.svg": 403, "hostile.js": 403, "hostile.css": 403 },
    frames: {
      html: { href: null, title: null, hostile: false },
      svg: { href: null, title: null, hostile: false },
    },
    code: { script: "error", module: "error", worker: "threw", stylesheet: "error", css: "error" },
    applied: { style: "", css: "" },
    ran: [],
    routes: {
      notFound: NOT_FOUND_PATHS.map((path) => ({ path, status: 404 })),
      html: [{ path: DOTTED_ROUTE, status: 200, type: "text/html" }],
    },
    navigation: { html: true, svg: true, settled: true },
    violations: [],
  });
  test("passes on complete evidence and restores the shell", async () => {
    expect((await scenario(good)).status).toBe("passed");
  });
  test("fails on hostile evidence", async () => {
    const report = await scenario((seen) => ({ ...good(seen), ran: ["html"] }));
    expect(report.status).toBe("failed");
    expect(report.error).toMatch(/Hostile content ran: html/);
  });
  test("fails when XCTest fails, even with passing evidence", async () => {
    expect((await scenario(good, true)).status).toBe("failed");
  });
  test("refuses a missing destination before syncing", async () => {
    const sync = vi.fn();
    const report = await runIOSBundled({ destination: "", artifacts, sync, appDir, run: vi.fn() });
    expect(report.status).toBe("failed");
    expect(sync).not.toHaveBeenCalled();
  });
});
