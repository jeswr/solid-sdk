// AUTHORED-BY GPT-5.6 Codex
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
import { execFile } from "node:child_process";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { checkFixture, checkIOSNavigation, checkRejectedShare } from "./checks.ts";
import { fixturePorts, startFixtureServer } from "./fixture-server.mjs";

const execute = promisify(execFile);
const project = fileURLToPath(new URL("../ios/App/", import.meta.url));
const defaultArtifacts = fileURLToPath(new URL("artifacts/", import.meta.url));
export const attachmentNames = ["e2e-result.json", "e2e-navigation.json"];

/** All native commands are bounded, use argument arrays, and keep failure output for CI. */
export async function command(binary, args, timeout = 60000) {
  return execute(binary, args, {
    cwd: project,
    timeout,
    killSignal: "SIGKILL",
    maxBuffer: 64 * 1024 * 1024,
  });
}

const field = (value) => value?._value;
function visit(value, callback) {
  if (!value || typeof value !== "object") return;
  callback(value);
  for (const child of Object.values(value)) visit(child, callback);
}

/** Xcode 16+ has bulk export; older tools need test-summary refs and payload object export. */
export async function exportAttachments(bundle, output, run = command, names = attachmentNames) {
  try {
    await run("xcrun", [
      "xcresulttool",
      "export",
      "attachments",
      "--path",
      bundle,
      "--output-path",
      output,
    ]);
    return "attachments";
  } catch {
    // Do not mix a partial bulk export with the legacy export or accept duplicate/stale evidence.
    await rm(output, { recursive: true, force: true });
    await mkdir(output, { recursive: true });
  }
  async function get(id) {
    const suffix = ["--path", bundle, "--format", "json", ...(id ? ["--id", id] : [])];
    for (const prefix of [["get", "object", "--legacy"], ["get", "--legacy"], ["get"]]) {
      try {
        return JSON.parse((await run("xcrun", ["xcresulttool", ...prefix, ...suffix])).stdout);
      } catch {
        /* Try the preceding generation's CLI spelling. */
      }
    }
    throw new Error("xcresulttool could not read the legacy result objects");
  }
  const queue = [undefined];
  const seen = new Set();
  let count = 0;
  while (queue.length) {
    if (seen.size > 100) throw new Error("Unexpectedly large legacy test result graph");
    const object = await get(queue.shift());
    const payloads = [];
    visit(object, (node) => {
      // Actions -> test plan run summaries -> individual test activity summaries.
      for (const key of ["testsRef", "summaryRef"]) {
        const id = field(node[key]?.id);
        if (typeof id === "string" && !seen.has(id)) {
          seen.add(id);
          queue.push(id);
        }
      }
      const name = field(node.name);
      const id = field(node.payloadRef?.id);
      if ((names.includes(name) || name === "e2e-debug.txt") && typeof id === "string")
        payloads.push({ name, id });
    });
    for (const { name, id } of payloads) {
      const path = join(output, `${count++}-${name}`);
      const suffix = ["--path", bundle, "--id", id, "--type", "file", "--output-path", path];
      let exported = false;
      for (const prefix of [["export", "object", "--legacy"], ["export", "--legacy"], ["export"]]) {
        try {
          await run("xcrun", ["xcresulttool", ...prefix, ...suffix]);
          exported = true;
          break;
        } catch {
          /* Old xcresulttool has no object subcommand or --legacy flag. */
        }
      }
      if (!exported) throw new Error(`Could not export ${name}`);
    }
  }
  return "legacy";
}

/**
 * Xcode exports a named attachment as `<name>`, `<name>_<n>_<uuid>.<ext>`, or (Xcode 26) with the
 * extension first dropped from `<name>`, so `e2e-result.json` may appear as `e2e-result_0_<uuid>.json`.
 */
export function attachmentFor(label, names = attachmentNames) {
  if (typeof label !== "string") return undefined;
  // Only Xcode's own `_<ordinal>_<uuid>[.<ext>]` suffix; e2e-result_debug.json is not evidence.
  const suffix =
    /^(?:_\d+_[0-9A-Fa-f]{8}(?:-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12}(?:\.[A-Za-z0-9]+)?)?$/;
  return names.find((candidate) =>
    [candidate, candidate.replace(/\.json$/, "")].some(
      (base) => label.startsWith(base) && suffix.test(label.slice(base.length)),
    ),
  );
}

/** Bulk exports use generated filenames; manifest.json maps attachment names to those files. */
export async function readAttachments(directory, names = attachmentNames) {
  const files = new Map();
  async function walk(path) {
    for (const entry of await readdir(path, { withFileTypes: true })) {
      const full = join(path, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.isFile()) files.set(full, await readFile(full, "utf8"));
    }
  }
  await walk(directory);
  const candidates = new Map(names.map((name) => [name, new Set()]));
  const labels = [];
  for (const [path, contents] of files) {
    if (path.endsWith("manifest.json")) {
      visit(JSON.parse(contents), (node) => {
        const label = node.suggestedHumanReadableName;
        if (typeof label === "string") labels.push(label);
        const name = attachmentFor(label, names);
        if (!name) return;
        // Resolve only inside the fresh export directory; no manifest may read arbitrary files.
        const exported = resolve(directory, String(node.exportedFileName));
        if (!files.has(exported)) throw new Error("Attachment manifest references a missing file");
        candidates.get(name).add(exported);
      });
    }
    for (const name of names) {
      if (path.endsWith(`/${name}`) || path.endsWith(`-${name}`)) candidates.get(name).add(path);
    }
  }
  return Object.fromEntries(
    names.map((name) => {
      const paths = [...candidates.get(name)];
      if (paths.length !== 1) {
        // The CI log is the only diagnostic channel, so say what the export did contain.
        const seen = [...files.keys()].map((path) => relative(directory, path)).sort();
        throw new Error(
          `Expected exactly one ${name} attachment; got ${paths.length}` +
            ` (manifest names: ${labels.slice(0, 20).join(", ") || "none"};` +
            ` files: ${seen.slice(0, 20).join(", ") || "none"})`,
        );
      }
      return [name, JSON.parse(files.get(paths[0]))];
    }),
  );
}

const DIAGNOSTIC =
  /error:|\*\* (BUILD|TEST)|Test Case .* failed|XCTAssert|Failing tests|Testing failed|timed out/i;

/**
 * XCUITest's own launch or activation timeout (`Failed to launch <app>: Timed out attempting to
 * launch app.`), seen when a freshly booted simulator is still busy. Only that message counts.
 */
export function isLaunchTimeout(error) {
  const text = `${error?.stdout ?? ""}\n${error?.stderr ?? ""}\n${error ?? ""}`;
  return /Failed to (?:launch|activate) org\.jeswr\.suite: Timed out attempting to launch app/.test(
    text,
  );
}

/** The CI log cannot rely on downloaded artifacts, so failures print the decisive xcodebuild lines. */
export function xcodebuildDiagnostics(log, tail = 80) {
  const lines = log.split("\n");
  const decisive = [...new Set(lines.filter((line) => DIAGNOSTIC.test(line)))].slice(-60);
  return [
    "--- decisive xcodebuild lines ---",
    ...decisive,
    `--- last ${tail} lines ---`,
    ...lines.slice(-tail),
  ].join("\n");
}

/** Best-effort: e2e-debug attachments are printed on failure and never count as evidence. */
export async function readDebugAttachments(directory, limit = 20000) {
  const root = resolve(directory);
  const paths = new Set();
  async function walk(path) {
    let entries;
    try {
      entries = await readdir(path, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = join(path, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.name === "manifest.json") {
        visit(JSON.parse(await readFile(full, "utf8")), (node) => {
          const label = node.suggestedHumanReadableName;
          if (typeof label === "string" && label.startsWith("e2e-debug"))
            paths.add(resolve(root, String(node.exportedFileName)));
        });
      } else if (entry.name.includes("e2e-debug")) paths.add(full);
    }
  }
  await walk(root);
  const texts = [];
  for (const path of paths) {
    // As with evidence, a manifest may only point inside the fresh export directory.
    if (!path.startsWith(`${root}/`)) continue;
    try {
      texts.push((await readFile(path, "utf8")).slice(0, limit));
    } catch {}
  }
  return texts;
}

/**
 * The fixture's xcodebuild runs, rerun included, must end well inside the job's 45 minutes (setup
 * and simulator pre-boot take the rest), so a timeout reaches the diagnostics upload. One attempt
 * may take 25 minutes; a rerun gets only what is left, and none when less than 5 minutes are.
 */
export const XCODEBUILD_ATTEMPT_MS = 25 * 60 * 1000;
export const XCODEBUILD_BUDGET_MS = 30 * 60 * 1000;
export const XCODEBUILD_MIN_RERUN_MS = 5 * 60 * 1000;

export async function runIOS({
  destination = process.env.TEST_DESTINATION,
  artifacts = defaultArtifacts,
  run = command,
  startServer = startFixtureServer,
  now = Date.now,
  log = console.log,
} = {}) {
  const report = {
    startedAt: new Date().toISOString(),
    status: "running",
    destination,
    realSuite: { status: "deferred", blockedBy: "MOB-06", contract: "See e2e/README.md" },
    shareIn: {
      status: "deferred",
      reason: "XCUITest cannot reliably drive another app's share sheet",
    },
    shareListener: {
      status: "deferred",
      reason:
        "Native listener verification needs a real shareReceived event; deferred with share-sheet intake",
    },
  };
  const bundle = join(artifacts, "AppUITests.xcresult");
  const attachments = join(artifacts, "ios-attachments");
  let fixture;
  await mkdir(artifacts, { recursive: true });
  try {
    if (!/^platform=iOS Simulator,id=[A-Fa-f0-9-]{36}$/.test(destination ?? "")) {
      throw new Error("Set TEST_DESTINATION to platform=iOS Simulator,id=<simulator UDID>");
    }
    // xcodebuild requires a new result path. Remove only this driver's known prior outputs.
    await rm(bundle, { recursive: true, force: true });
    await rm(attachments, { recursive: true, force: true });
    const ports = fixturePorts(process.env.E2E_PORT, process.env.E2E_IFRAME_PORT);
    fixture = await startServer(ports);
    report.origins = { suite: fixture.suiteOrigin, foreign: fixture.foreignOrigin };
    const xcodebuildArgs = [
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
      "-only-testing:AppUITests/FixtureTests/testFixtureAndForeignNavigation",
      "-resultBundlePath",
      bundle,
      "CODE_SIGNING_ALLOWED=NO",
    ];
    let testError;
    // A simulator that cannot launch or reactivate the app in time (Safari's first launch on a
    // fresh simulator) is an infrastructure failure, not a verdict: run the test once more on a
    // new result bundle. Any other failure, including a test assertion, is final (sst-3090).
    const started = now();
    for (let attempt = 1; attempt <= 2; attempt++) {
      testError = undefined;
      delete report.xcodebuildError;
      const left = XCODEBUILD_BUDGET_MS - (now() - started);
      try {
        const output = await run(
          "xcodebuild",
          xcodebuildArgs,
          Math.min(XCODEBUILD_ATTEMPT_MS, left),
        );
        await writeFile(
          join(artifacts, "xcodebuild-ios.log"),
          `${output.stdout}\n${output.stderr}`,
        );
      } catch (error) {
        testError = error;
        report.xcodebuildError = String(error);
        await writeFile(
          join(artifacts, "xcodebuild-ios.log"),
          `${error.stdout ?? ""}\n${error.stderr ?? ""}\n${error}`,
        );
      }
      if (!testError || attempt === 2 || !isLaunchTimeout(testError)) break;
      const remaining = XCODEBUILD_BUDGET_MS - (now() - started);
      if (remaining < XCODEBUILD_MIN_RERUN_MS) {
        log(
          `::warning::iOS fixture app launch timed out; ${Math.round(remaining / 1000)} s left, too little to rerun`,
        );
        break;
      }
      report.launchRetry = { reason: "app launch timed out", attempt };
      // A rerun can hide an app that hangs on launch some of the time: say so in the job log.
      log(
        "::warning::iOS fixture app launch timed out (XCUITest); rerunning once on a fresh result bundle (sst-3090)",
      );
      await rm(bundle, { recursive: true, force: true });
      await rm(attachments, { recursive: true, force: true });
    }
    // Export even on a failed XCTest run so any available fixture evidence is preserved.
    let evidence;
    try {
      report.exportFormat = await exportAttachments(bundle, attachments, run);
      report.debug = await readDebugAttachments(attachments);
      evidence = await readAttachments(attachments);
    } catch (error) {
      report.debug = await readDebugAttachments(attachments);
      // Missing evidence usually follows a failed test run; report that cause, not just its symptom.
      if (testError) throw new Error(`${testError}\nEvidence unavailable: ${error.message}`);
      throw error;
    }
    report.fixture = evidence["e2e-result.json"];
    report.navigation = evidence["e2e-navigation.json"];
    report.failures = [
      ...checkFixture(report.fixture, fixture.suiteOrigin, fixture.foreignOrigin, "ios"),
      ...checkRejectedShare(report.fixture?.shares?.pending, report.fixture?.shares?.events),
      ...checkIOSNavigation(
        report.navigation,
        fixture.suiteOrigin,
        `${fixture.foreignOrigin}/foreign.html`,
      ),
    ];
    if (testError) throw testError;
    if (report.failures.length) throw new Error(report.failures.join("\n"));
    report.status = "passed";
  } catch (error) {
    report.status = "failed";
    report.error = error.stack ?? String(error);
  } finally {
    try {
      await fixture?.close();
    } catch (error) {
      report.cleanupError = String(error);
      report.status = "failed";
    }
    report.finishedAt = new Date().toISOString();
    await writeFile(join(artifacts, "report-ios.json"), `${JSON.stringify(report, null, 2)}\n`);
  }
  return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const report = await runIOS({ destination: process.argv[2] ?? process.env.TEST_DESTINATION });
  console.log(`iOS e2e ${report.status}: ${join(defaultArtifacts, "report-ios.json")}`);
  if (report.status !== "passed") {
    console.error(report.error ?? report.cleanupError);
    for (const text of report.debug ?? []) console.error(`--- e2e-debug attachment ---\n${text}`);
    try {
      console.error(
        xcodebuildDiagnostics(await readFile(join(defaultArtifacts, "xcodebuild-ios.log"), "utf8")),
      );
    } catch {
      console.error("No xcodebuild log was written");
    }
    process.exitCode = 1;
  }
}
