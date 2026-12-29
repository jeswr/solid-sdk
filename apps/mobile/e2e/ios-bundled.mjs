// AUTHORED-BY Claude Opus 5.5
/**
 * MOB-P3c / MOB-07b on iOS: the smallest bundled-mode check. A fixture export (one probe page, a
 * dotted parameter route, the real build-time CSP from apps/suite/scripts/csp-hashes.mjs and a
 * real route manifest) is synced with SUITE_MODE=bundled, so the Debug app serves it through
 * SuiteSchemeHandler at capacitor://localhost with no fixture server running. The page runs the
 * shared probes of bundled-checks.ts against hostile files staged on the host (the simulator's app
 * process reads host paths; the PNG control proves it) and publishes its result to the e2e-result
 * textarea, which the AppUITests read through accessibility only.
 */
import { execFile } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { addCsp, assertCspHashes } from "../../suite/scripts/csp-hashes.mjs";
import {
  checkBundledCsp,
  checkHostileProbes,
  checkPlatformFeatures,
  hostileFiles,
  NOT_FOUND_PATHS,
  nativeFileUrl,
  OBSERVATION_MS,
  probeExpression,
} from "./bundled-checks.ts";
import {
  command,
  exportAttachments,
  readAttachments,
  readDebugAttachments,
  xcodebuildDiagnostics,
} from "./ios-e2e.mjs";

const execute = promisify(execFile);
const mobile = fileURLToPath(new URL("../", import.meta.url));
const root = fileURLToPath(new URL("../../../", import.meta.url));
const defaultArtifacts = fileURLToPath(new URL("artifacts/", import.meta.url));
export const BUNDLED_ATTACHMENT = "e2e-bundled.json";
export const DOTTED_ROUTE = "/tasks/l/work.2026/";
export const BUNDLED_TEST = "-only-testing:AppUITests/FixtureTests/testBundledOrigin";

const page = (body) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>MOB-P3c bundled fixture</title></head><body>${body}</body></html>\n`;

/** The probe config for host-staged files in `stageDir` (an absolute, symlink-free path). */
export function bundledProbeConfig(stageDir) {
  return {
    files: Object.fromEntries(
      hostileFiles().map((file) => [file.name, nativeFileUrl("ios", `${stageDir}/${file.name}`)]),
    ),
    notFound: NOT_FOUND_PATHS,
    html: [DOTTED_ROUTE],
    observeMs: OBSERVATION_MS,
    navigate: true,
  };
}

/** The page script: publishes `{page, done, ...}` JSON, first pending, then the probe result. */
export function probeScript(config) {
  return `(() => {
  const out = document.querySelector("textarea");
  const publish = (value) => { out.value = JSON.stringify(value); out.textContent = out.value; };
  publish({ page: "bundled", done: false });
  ${probeExpression(config)}
    .then((result) => publish({ page: "bundled", done: true, ...result }))
    .catch((error) => publish({ page: "bundled", done: true, error: String(error).slice(0, 200) }));
})();
`;
}

/** Every file of the fixture export, by bundle path. HTML carries the real native CSP. */
export function bundledFixtureFiles(config) {
  const index = page(
    '<main><h1>Bundled origin probes</h1><textarea aria-label="e2e-result" readonly></textarea></main>' +
      '<script src="/_next/static/mob07b/probe.js"></script>',
  );
  /** @type {Record<string, string>} */
  const files = {
    "index.html": addCsp(index),
    "404.html": addCsp(page("<main><h1>Not found</h1></main>")),
    "tasks/l/__/index.html": addCsp(page("<main><h1>Dotted route</h1></main>")),
    "_next/static/mob07b/probe.js": probeScript(config),
    // Empty predecessors: the native migration touches no Keychain item in an unsigned build.
    "build-info.json": `${JSON.stringify({
      target: "native",
      clientIdUrl: "https://example.org/.well-known/solid-client-id-mobile.jsonld",
      predecessorOrigins: [],
    })}\n`,
  };
  const html = ["index.html"];
  files["route-manifest.json"] = `${JSON.stringify({
    version: 1,
    routes: [
      { pattern: "/", segments: [], directory: "", files: html },
      {
        pattern: "/tasks/l/[label]",
        segments: [
          { type: "static", value: "tasks" },
          { type: "static", value: "l" },
          { type: "param", name: "label" },
        ],
        directory: "tasks/l/__",
        files: html,
      },
    ],
    assets: ["_next/static/mob07b/probe.js"],
  })}\n`;
  for (const [path, body] of Object.entries(files))
    if (path.endsWith(".html")) assertCspHashes(body);
  return files;
}

/** Host-side verdicts for the attachment the UI test exported. */
export function checkBundledResult(result, config) {
  if (!result || typeof result !== "object") return ["Missing bundled probe result"];
  if (result.page !== "bundled" || result.done !== true) return ["Bundled probe did not finish"];
  if (result.error) return [`Bundled probe threw: ${result.error}`];
  return [
    ...checkPlatformFeatures(result.platform),
    ...checkBundledCsp(result.csp),
    ...checkHostileProbes(result, config),
  ];
}

/**
 * Copies the iOS shell files a sync rewrites (Info.plist, capacitor.config.json, public/) and
 * returns a function that puts them back exactly, removing any that did not exist before.
 * @param {string} appDir
 * @param {string} store
 * @param {string[]} [names]
 */
export async function snapshotShell(
  appDir,
  store,
  names = ["Info.plist", "capacitor.config.json", "public"],
) {
  const present = new Map();
  for (const name of names) {
    const exists = await stat(join(appDir, name)).then(
      () => true,
      (error) => {
        if (error.code === "ENOENT") return false;
        throw error;
      },
    );
    present.set(name, exists);
    if (exists) await cp(join(appDir, name), join(store, name), { recursive: true });
  }
  return async () => {
    for (const name of names) {
      await rm(join(appDir, name), { recursive: true, force: true });
      if (present.get(name)) await cp(join(store, name), join(appDir, name), { recursive: true });
    }
  };
}

/**
 * @param {{
 *   destination?: string,
 *   artifacts?: string,
 *   run?: typeof command,
 *   appDir?: string,
 *   sync?: (env: NodeJS.ProcessEnv) => Promise<unknown>,
 * }} [options]
 */
export async function runIOSBundled({
  destination = process.env.TEST_DESTINATION,
  artifacts = defaultArtifacts,
  run = command,
  appDir = join(mobile, "ios/App/App"),
  sync = (env) =>
    execute("pnpm", ["--filter", "@jeswr/app-mobile", "run", "sync:ios"], {
      cwd: root,
      env,
      timeout: 300000,
      maxBuffer: 32 * 1024 * 1024,
    }),
} = {}) {
  /** @type {Record<string, any>} */
  const report = {
    startedAt: new Date().toISOString(),
    status: "running",
    destination,
    origin: "capacitor://localhost",
    scope:
      "Fixture export served by SuiteSchemeHandler; the real suite export, sign-in and offline start on iOS are not covered",
  };
  const bundle = join(artifacts, "AppUITests-bundled.xcresult");
  const attachments = join(artifacts, "ios-bundled-attachments");
  const work = await mkdtemp(join(tmpdir(), "mob-p3c-"));
  const restore = await snapshotShell(appDir, join(work, "snapshot"));
  await mkdir(artifacts, { recursive: true });
  try {
    if (!/^platform=iOS Simulator,id=[A-Fa-f0-9-]{36}$/.test(destination ?? ""))
      throw new Error("Set TEST_DESTINATION to platform=iOS Simulator,id=<simulator UDID>");
    await rm(bundle, { recursive: true, force: true });
    await rm(attachments, { recursive: true, force: true });
    // macOS's temporary directory is behind a symlink; device-file URLs need the real path.
    await mkdir(join(work, "stage"));
    const stage = await realpath(join(work, "stage"));
    for (const file of hostileFiles()) await writeFile(join(stage, file.name), file.body);
    const config = bundledProbeConfig(stage);
    const exportDir = join(work, "export");
    for (const [path, body] of Object.entries(bundledFixtureFiles(config))) {
      await mkdir(dirname(join(exportDir, path)), { recursive: true });
      await writeFile(join(exportDir, path), body);
    }
    const env = {
      ...process.env,
      SUITE_MODE: "bundled",
      MOBILE_DEBUG: "1",
      SUITE_EXPORT_DIR: `${exportDir}/`,
    };
    delete env.SUITE_URL;
    await sync(env);
    let testError;
    try {
      const output = await run(
        "xcodebuild",
        [
          "test",
          "-project",
          "App.xcodeproj",
          "-scheme",
          "App",
          "-configuration",
          "Debug",
          "-sdk",
          "iphonesimulator",
          "-destination",
          destination,
          "-parallel-testing-enabled",
          "NO",
          BUNDLED_TEST,
          "-resultBundlePath",
          bundle,
          "CODE_SIGNING_ALLOWED=NO",
        ],
        25 * 60 * 1000,
      );
      await writeFile(
        join(artifacts, "xcodebuild-ios-bundled.log"),
        `${output.stdout}\n${output.stderr}`,
      );
    } catch (error) {
      testError = error;
      report.xcodebuildError = String(error);
      await writeFile(
        join(artifacts, "xcodebuild-ios-bundled.log"),
        `${error.stdout ?? ""}\n${error.stderr ?? ""}\n${error}`,
      );
    }
    let evidence;
    try {
      report.exportFormat = await exportAttachments(bundle, attachments, run, [BUNDLED_ATTACHMENT]);
      report.debug = await readDebugAttachments(attachments);
      evidence = await readAttachments(attachments, [BUNDLED_ATTACHMENT]);
    } catch (error) {
      report.debug = await readDebugAttachments(attachments);
      if (testError) throw new Error(`${testError}\nEvidence unavailable: ${error.message}`);
      throw error;
    }
    const result = evidence[BUNDLED_ATTACHMENT];
    report.result = {
      platform: result?.platform,
      control: result?.control,
      fetches: result?.fetches,
      code: result?.code,
      routes: result?.routes,
      navigation: result?.navigation,
      violations: result?.violations,
    };
    report.failures = checkBundledResult(result, config);
    if (testError) throw testError;
    if (report.failures.length) throw new Error(report.failures.join("\n"));
    report.status = "passed";
  } catch (error) {
    report.status = "failed";
    report.error = error.stack ?? String(error);
  } finally {
    // Bundled sync rewrites Info.plist (no app-bound domains), capacitor.config.json and public/;
    // put the shell back as it was so a local run does not leave it in bundled mode.
    await restore();
    await rm(work, { recursive: true, force: true });
    report.finishedAt = new Date().toISOString();
    await writeFile(
      join(artifacts, "report-ios-bundled.json"),
      `${JSON.stringify(report, null, 2)}\n`,
    );
  }
  return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const report = await runIOSBundled({
    destination: process.argv[2] ?? process.env.TEST_DESTINATION,
  });
  console.log(
    `iOS bundled e2e ${report.status}: ${join(defaultArtifacts, "report-ios-bundled.json")}`,
  );
  if (report.status !== "passed") {
    console.error(report.error);
    for (const text of report.debug ?? []) console.error(`--- e2e-debug attachment ---\n${text}`);
    try {
      console.error(
        xcodebuildDiagnostics(
          await readFile(join(defaultArtifacts, "xcodebuild-ios-bundled.log"), "utf8"),
        ),
      );
    } catch {
      console.error("No xcodebuild log was written");
    }
    process.exitCode = 1;
  }
}
