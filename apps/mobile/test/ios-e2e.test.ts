// AUTHORED-BY GPT-5.6 Codex
// AUTHORED-BY Codex GPT-6
// biome-ignore-all lint/style/useNamingConvention: xcresulttool's legacy schema uses _value and _values.
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { CAPABILITIES } from "../e2e/checks.ts";
import {
  attachmentFor,
  exportAttachments,
  isLaunchTimeout,
  readAttachments,
  readDebugAttachments,
  runIOS,
  xcodebuildDiagnostics,
} from "../e2e/ios-e2e.mjs";

let directory: string;
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "ios-e2e-"));
});
afterEach(async () => {
  await rm(directory, { recursive: true, force: true });
});
const output = (stdout = "") => ({ stdout, stderr: "" });
const ref = (value: string) => ({ _value: value });

describe("xcresult attachment export", () => {
  test("uses bulk export and maps generated filenames through the manifest", async () => {
    const run = vi.fn(async () => output());
    expect(await exportAttachments("App.xcresult", directory, run)).toBe("attachments");
    expect(run).toHaveBeenCalledWith("xcrun", [
      "xcresulttool",
      "export",
      "attachments",
      "--path",
      "App.xcresult",
      "--output-path",
      directory,
    ]);
    await writeFile(
      join(directory, "manifest.json"),
      JSON.stringify([
        {
          attachments: [
            {
              suggestedHumanReadableName:
                "e2e-result.json_1_6F1C9A2B-1D3E-4F50-8A6B-7C8D9E0F1A2B.json",
              exportedFileName: "result-uuid.json",
            },
            {
              suggestedHumanReadableName: "e2e-navigation.json",
              exportedFileName: "navigation-uuid.json",
            },
          ],
        },
      ]),
    );
    await writeFile(join(directory, "result-uuid.json"), '{"done":true}');
    await writeFile(join(directory, "navigation-uuid.json"), '{"after":{}}');
    expect(await readAttachments(directory)).toEqual({
      "e2e-result.json": { done: true },
      "e2e-navigation.json": { after: {} },
    });
  });
  test.each([
    "modern-legacy",
    "old-legacy",
    "old",
  ])("walks refs and exports payloads using the %s CLI", async (form) => {
    const run = vi.fn(async (_binary: string, args: string[]) => {
      if (args.includes("attachments")) throw new Error("unknown command");
      if (form !== "modern-legacy" && args.includes("object"))
        throw new Error("unknown subcommand");
      if (form === "old" && args.includes("--legacy")) throw new Error("unknown option");
      if (args.includes("get")) {
        const id = args[args.indexOf("--id") + 1];
        return output(
          JSON.stringify(
            !args.includes("--id")
              ? { actions: { _values: [{ actionResult: { testsRef: { id: ref("tests") } } }] } }
              : id === "tests"
                ? { summaries: { _values: [{ summaryRef: { id: ref("summary") } }] } }
                : {
                    activities: {
                      _values: [
                        {
                          attachments: {
                            _values: [
                              { name: ref("e2e-result.json"), payloadRef: { id: ref("result") } },
                              {
                                name: ref("e2e-navigation.json"),
                                payloadRef: { id: ref("navigation") },
                              },
                              {
                                name: ref("e2e-debug.txt"),
                                payloadRef: { id: ref("debug") },
                              },
                            ],
                          },
                        },
                      ],
                    },
                  },
          ),
        );
      }
      const path = args[args.indexOf("--output-path") + 1];
      if (!path) throw new Error("missing path");
      await writeFile(path, args[args.indexOf("--id") + 1] === "debug" ? "hierarchy dump" : "{}");
      return output();
    });
    expect(await exportAttachments("bundle", directory, run)).toBe("legacy");
    expect(await readAttachments(directory)).toEqual({
      "e2e-result.json": {},
      "e2e-navigation.json": {},
    });
    expect(await readDebugAttachments(directory)).toEqual(["hierarchy dump"]);
    expect(run.mock.calls.some(([, args]) => args.includes("summary"))).toBe(true);
  });
  test("maps Xcode 26 attachment names with the extension dropped before the ordinal", async () => {
    expect(attachmentFor("e2e-result_0_6F1C9A2B-1D3E-4F50-8A6B-7C8D9E0F1A2B.json")).toBe(
      "e2e-result.json",
    );
    expect(attachmentFor("e2e-navigation_0_6F1C9A2B-1D3E-4F50-8A6B-7C8D9E0F1A2B.json")).toBe(
      "e2e-navigation.json",
    );
    expect(attachmentFor("e2e-result.json")).toBe("e2e-result.json");
    expect(attachmentFor("e2e-result")).toBe("e2e-result.json");
    // A longer name that merely shares the stem, a debug attachment, or a non-string is not evidence.
    expect(
      attachmentFor("e2e-results_0_6F1C9A2B-1D3E-4F50-8A6B-7C8D9E0F1A2B.json"),
    ).toBeUndefined();
    expect(
      attachmentFor("e2e-result_debug_0_6F1C9A2B-1D3E-4F50-8A6B-7C8D9E0F1A2B.json"),
    ).toBeUndefined();
    expect(attachmentFor("e2e-result.backup.json")).toBeUndefined();
    expect(attachmentFor("e2e-result_0_NOTAUUID.json")).toBeUndefined();
    expect(attachmentFor("e2e-debug_0_X.txt")).toBeUndefined();
    expect(attachmentFor(undefined)).toBeUndefined();
    await writeFile(
      join(directory, "manifest.json"),
      JSON.stringify([
        {
          attachments: [
            {
              suggestedHumanReadableName: "e2e-result_0_6F1C9A2B-1D3E-4F50-8A6B-7C8D9E0F1A2B.json",
              exportedFileName: "A.json",
            },
            {
              suggestedHumanReadableName:
                "e2e-navigation_0_7F1C9A2B-1D3E-4F50-8A6B-7C8D9E0F1A2B.json",
              exportedFileName: "B.json",
            },
          ],
        },
      ]),
    );
    await writeFile(join(directory, "A.json"), '{"done":true}');
    await writeFile(join(directory, "B.json"), "{}");
    expect(await readAttachments(directory)).toEqual({
      "e2e-result.json": { done: true },
      "e2e-navigation.json": {},
    });
  });
  test("names the manifest labels and files it saw when evidence is missing", async () => {
    await writeFile(
      join(directory, "manifest.json"),
      JSON.stringify([
        { attachments: [{ suggestedHumanReadableName: "Other", exportedFileName: "C.png" }] },
      ]),
    );
    await writeFile(join(directory, "C.png"), "");
    await expect(readAttachments(directory)).rejects.toThrow(
      "got 0 (manifest names: Other; files: C.png, manifest.json)",
    );
  });
  test("rejects missing, malformed, duplicate and out-of-directory attachment evidence", async () => {
    await expect(readAttachments(directory)).rejects.toThrow("exactly one");
    await writeFile(join(directory, "e2e-result.json"), "bad JSON");
    await expect(readAttachments(directory)).rejects.toThrow();
    await writeFile(join(directory, "e2e-result.json"), "{}");
    await writeFile(join(directory, "1-e2e-result.json"), "{}");
    await expect(readAttachments(directory)).rejects.toThrow("got 2");
    await writeFile(
      join(directory, "manifest.json"),
      JSON.stringify([
        { suggestedHumanReadableName: "e2e-result.json", exportedFileName: "../outside.json" },
      ]),
    );
    await expect(readAttachments(directory)).rejects.toThrow("missing file");
  });
});

const suite = "http://localhost:4173";
const foreign = "http://localhost:4174";
const fixtureEvidence = () => ({
  page: "index",
  done: true,
  platform: "ios",
  origin: suite,
  topBridge: true,
  listenerSubscriptionRequested: true,
  errors: [],
  capabilities: Object.fromEntries(CAPABILITIES.map((key) => [key, true])),
  shares: { pending: [], events: [] },
  ios: {
    top: {
      webkitBridge: { status: "resolved", callbackId: "top", data: { batches: [] } },
      prompt: { status: "response", value: "false" },
    },
    responses: [],
  },
  hostile: {
    origin: foreign,
    attempts: {
      webkitBridge: { status: "no-response", callbackId: "mob07-hostile-unique", observedMs: 2000 },
      prompt: { status: "no-response", observedMs: 2000, value: null },
    },
  },
});
const navigationEvidence = () => {
  const before = {
    page: "navigation",
    origin: suite,
    href: `${suite}/navigation.html?manual=1`,
    documentId: "unique",
    done: false,
    navigation: { attempted: false },
  };
  const after = {
    ...before,
    done: true,
    navigation: { attempted: true, refused: true, target: `${foreign}/foreign.html` },
  };
  return { before, after, reactivated: { ...after } };
};

describe("iOS host driver verdict and cleanup", () => {
  const destination = "platform=iOS Simulator,id=11111111-1111-1111-1111-111111111111";
  async function scenario({
    xcodeFails = false,
    launchTimeouts = 0,
    vacuous = false,
    missing = false,
    cleanupFails = false,
    debug = false,
    now,
    attemptMs = [25 * 60 * 1000, 25 * 60 * 1000],
  }: {
    xcodeFails?: boolean;
    launchTimeouts?: number;
    vacuous?: boolean;
    missing?: boolean;
    cleanupFails?: boolean;
    debug?: boolean;
    now?: () => number;
    attemptMs?: number[];
  } = {}) {
    let launches = 0;
    let builds = 0;
    const log = vi.fn();
    const close = vi.fn(async () => {
      if (cleanupFails) throw new Error("close failed");
      return [];
    });
    const startServer = vi.fn(async () => ({ suiteOrigin: suite, foreignOrigin: foreign, close }));
    const run = vi.fn(async (binary: string, args: string[], timeout?: number) => {
      if (binary === "xcodebuild") {
        expect(timeout).toBe(attemptMs[builds++]);
        expect(args).toContain(
          "-only-testing:AppUITests/FixtureTests/testFixtureAndForeignNavigation",
        );
        expect(args).toContain("Debug");
        if (launches++ < launchTimeouts)
          throw Object.assign(new Error("Command failed: xcodebuild test"), {
            stdout:
              "FixtureTests.swift:125: error: -[AppUITests.FixtureTests testFixtureAndForeignNavigation] : Failed to launch org.jeswr.suite: Timed out attempting to launch app.",
            stderr: "",
          });
        if (xcodeFails) throw new Error("XCTest failed");
        return output("XCTest passed");
      }
      const path = args[args.indexOf("--output-path") + 1];
      if (!path) throw new Error("missing path");
      await mkdir(path, { recursive: true });
      if (debug) {
        await writeFile(
          join(path, "e2e-debug.txt"),
          "step=after foreign navigation, page=navigation, done=true, hasWebView=false\nhierarchy dump",
        );
      }
      if (!missing) {
        const evidence = fixtureEvidence();
        if (vacuous) evidence.ios.top.webkitBridge.status = "no-response";
        await writeFile(join(path, "e2e-result.json"), JSON.stringify(evidence));
        await writeFile(join(path, "e2e-navigation.json"), JSON.stringify(navigationEvidence()));
      }
      return output();
    });
    const report = await runIOS({ destination, artifacts: directory, run, startServer, now, log });
    expect(close).toHaveBeenCalledOnce();
    expect(JSON.parse(await readFile(join(directory, "report-ios.json"), "utf8"))).toEqual(report);
    return { report, run, log };
  }
  test("passes only complete fixture and navigation evidence", async () => {
    const { report } = await scenario();
    expect(report.status).toBe("passed");
    expect(report.realSuite.status).toBe("deferred");
    expect(report.shareIn.status).toBe("deferred");
    expect(report.shareListener).toEqual({
      status: "deferred",
      reason: expect.stringContaining("real shareReceived event"),
    });
  });
  test("a successful XCTest exit cannot mask vacuous iframe evidence", async () => {
    const { report } = await scenario({ vacuous: true });
    expect(report.status).toBe("failed");
    expect(report).toHaveProperty("error", expect.stringContaining("vacuous"));
  });
  test("exports diagnostics after XCTest failure and keeps the nonzero verdict", async () => {
    const { report, run } = await scenario({ xcodeFails: true });
    expect(run.mock.calls).toHaveLength(2);
    expect(report.status).toBe("failed");
    expect(report).toHaveProperty("error", expect.stringContaining("XCTest failed"));
  });
  // AUTHORED-BY Claude Opus 5.5
  test("retries once, on a fresh result bundle, only after an app launch timeout (sst-3090)", async () => {
    const once = await scenario({ launchTimeouts: 1 });
    expect(once.report.status).toBe("passed");
    expect(once.report).toHaveProperty("launchRetry", {
      reason: "app launch timed out",
      attempt: 1,
    });
    expect(once.report).not.toHaveProperty("xcodebuildError");
    const builds = once.run.mock.calls.filter(([binary]) => binary === "xcodebuild");
    expect(builds).toHaveLength(2);
    expect(once.log).toHaveBeenCalledWith(expect.stringMatching(/^::warning::.*rerunning once/));
    const twice = await scenario({ launchTimeouts: 2 });
    expect(twice.report.status).toBe("failed");
    expect(twice.run.mock.calls.filter(([binary]) => binary === "xcodebuild")).toHaveLength(2);
    expect(twice.report).toHaveProperty("xcodebuildError", expect.stringContaining("xcodebuild"));
    // An ordinary test failure is a verdict and never reruns.
    const failed = await scenario({ xcodeFails: true });
    expect(failed.run.mock.calls.filter(([binary]) => binary === "xcodebuild")).toHaveLength(1);
    expect(failed.report).not.toHaveProperty("launchRetry");
  });
  test("a rerun gets only what is left of the 30-minute budget, and none under 5 minutes", async () => {
    const minute = 60 * 1000;
    const clock = (times: number[]) => {
      let i = 0;
      return () => times[Math.min(i++, times.length - 1)] ?? 0;
    };
    // Start, first attempt (25 min left capped), after a 20-minute first attempt: 10 left.
    const short = await scenario({
      launchTimeouts: 1,
      now: clock([0, 0, 20 * minute, 20 * minute]),
      attemptMs: [25 * minute, 10 * minute],
    });
    expect(short.report.status).toBe("passed");
    expect(short.report).toHaveProperty("launchRetry");
    // A 26-minute first attempt leaves 4 minutes: no rerun, a warning, and the failure stands.
    const late = await scenario({
      launchTimeouts: 1,
      now: clock([0, 0, 26 * minute]),
      attemptMs: [25 * minute],
    });
    expect(late.report.status).toBe("failed");
    expect(late.report).not.toHaveProperty("launchRetry");
    expect(late.run.mock.calls.filter(([binary]) => binary === "xcodebuild")).toHaveLength(1);
    expect(late.log).toHaveBeenCalledWith(
      expect.stringMatching(/^::warning::.*too little to rerun/),
    );
  });
  test("recognises only XCUITest's own launch timeout", () => {
    expect(
      isLaunchTimeout({
        stdout: "error: Failed to activate org.jeswr.suite: Timed out attempting to launch app.",
      }),
    ).toBe(true);
    expect(
      isLaunchTimeout(
        new Error("Failed to launch org.jeswr.suite: Timed out attempting to launch app."),
      ),
    ).toBe(true);
    for (const other of [
      new Error("XCTest failed"),
      { stdout: "Failed to launch com.other.app: Timed out attempting to launch app." },
      { stdout: "Timed out waiting for the fixture result" },
      undefined,
    ])
      expect(isLaunchTimeout(other)).toBe(false);
  });
  test("reports the XCTest failure, not only the missing evidence it caused", async () => {
    const { report } = await scenario({ xcodeFails: true, missing: true, debug: true });
    expect(report.status).toBe("failed");
    expect(report).toHaveProperty("error", expect.stringContaining("XCTest failed"));
    expect(report).toHaveProperty("error", expect.stringContaining("Evidence unavailable"));
    expect(report).toHaveProperty("debug", [
      expect.stringContaining(
        "step=after foreign navigation, page=navigation, done=true, hasWebView=false",
      ),
    ]);
  });
  test("retains UI diagnostics even when evidence export succeeds after an XCTest failure", async () => {
    const { report } = await scenario({ xcodeFails: true, debug: true });
    expect(report.status).toBe("failed");
    expect(report).toHaveProperty("debug", [expect.stringContaining("hierarchy dump")]);
  });
  test("collects e2e-debug attachments from the manifest or by name, inside the export only", async () => {
    await mkdir(join(directory, "x"), { recursive: true });
    await writeFile(join(directory, "x", "A1.txt"), "hierarchy dump");
    await writeFile(join(directory, "x", "e2e-debug_2.txt"), "second dump");
    await writeFile(
      join(directory, "x", "manifest.json"),
      JSON.stringify([
        {
          attachments: [
            { suggestedHumanReadableName: "e2e-debug.txt", exportedFileName: "x/A1.txt" },
          ],
        },
        {
          attachments: [
            { suggestedHumanReadableName: "e2e-debug.txt", exportedFileName: "../../etc/passwd" },
          ],
        },
      ]),
    );
    const texts = await readDebugAttachments(directory);
    expect(texts.sort()).toEqual(["hierarchy dump", "second dump"]);
    expect(await readDebugAttachments(join(directory, "absent"))).toEqual([]);
  });
  test("prints the decisive xcodebuild lines and the log tail", () => {
    const log = [
      "noise",
      "App.swift:3: error: cannot find type",
      "more noise",
      "** TEST FAILED **",
    ].join("\n");
    const out = xcodebuildDiagnostics(log, 2);
    expect(out).toContain("App.swift:3: error: cannot find type");
    expect(out).toContain("** TEST FAILED **");
    expect(out.split("--- last 2 lines ---")[1]).not.toContain("noise\nApp.swift");
  });
  test("missing attachments and cleanup errors are failures", async () => {
    expect((await scenario({ missing: true })).report.status).toBe("failed");
    const { report } = await scenario({ cleanupFails: true });
    expect(report.status).toBe("failed");
    expect(report).toHaveProperty("cleanupError", expect.stringContaining("close failed"));
  });
  test("rejects a physical or unspecified destination before starting servers or commands", async () => {
    const startServer = vi.fn();
    const run = vi.fn();
    const report = await runIOS({
      destination: "platform=iOS,id=physical",
      artifacts: directory,
      startServer,
      run,
    });
    expect(report.status).toBe("failed");
    expect(startServer).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
  });
});
