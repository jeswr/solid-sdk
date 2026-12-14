// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// Opt-in real export. No fixture page or production signing identity participates.
import assert from "node:assert/strict";
import { execFile, fork } from "node:child_process";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { assertCspHashes } from "../../suite/scripts/csp-hashes.mjs";
import { resolveRoute } from "../../suite/scripts/route-resolver.mjs";
import { checkBundle } from "../src/www.ts";
import { BUNDLED_ORIGINS, checkBundledCsp, checkPlatformFeatures } from "./bundled-checks.ts";
import { snapshotShell } from "./ios-bundled.mjs";
import { exportAttachments, readAttachments } from "./ios-e2e.mjs";
import { previewPath, realSuiteScript } from "./ios-real-probes.mjs";
import { checkPdfHandoff } from "./pdf-handoff.mjs";
import { CLIENT_ID, checkShare, ORIGIN, PRIVATE_BODY } from "./real-suite-checks.ts";

const execute = promisify(execFile);
const mobileRoot = fileURLToPath(new URL("../", import.meta.url));
const attachment = "ios-real.json";
const test = "-only-testing:AppUITests/FixtureTests/testRealSuite";
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const json = async (path) => JSON.parse(await readFile(path, "utf8"));
const phases = ["offline", "online", "share", "empty"];

/** Require an existing native export. Never patch client identity or migration data after build. */
export async function validateExport(directory) {
  checkBundle(pathToFileURL(`${directory}/`));
  const info = await json(join(directory, "build-info.json"));
  assert.equal(info.appBaseUrl, BUNDLED_ORIGINS.ios);
  assert.equal(info.publicSuiteUrl, ORIGIN);
  assert.equal(info.clientIdUrl, CLIENT_ID);
  assert.deepEqual(info.predecessorOrigins, []);
  const manifest = await json(join(directory, "route-manifest.json"));
  assert.equal(manifest.version, 1);
  for (const route of ["/", "/signin/", "/home/", "/drive/my/", "/drive/p/sample/", "/share/"]) {
    const result = resolveRoute(manifest, route);
    assert.equal(result.status, 200);
    assert.equal(
      result.path,
      route === "/" ? "index.html" : `${route.slice(1).replace("sample/", "__/")}index.html`,
    );
    const html = await readFile(join(directory, result.path), "utf8");
    assertCspHashes(html);
    assert.deepEqual(
      checkBundledCsp(
        /<meta http-equiv="Content-Security-Policy" content="([^"]*)"/i.exec(html)?.[1],
      ),
      [],
    );
  }
}

/** All diagnostics are fixed labels. Never copy WebView responses or raw attachments to the report. */
export function checkIOSRealSuite(evidence, seed, server) {
  const failures = [];
  for (const name of phases) {
    const stage = evidence?.[name];
    if (
      stage?.page !== name ||
      stage.done !== true ||
      stage.failed ||
      stage.origin !== BUNDLED_ORIGINS.ios ||
      stage.updateScreen !== false ||
      checkPlatformFeatures(stage.platform).length
    )
      failures.push(`Missing bundled origin or incomplete launch: ${name}`);
    if (stage?.policy !== true || !Array.isArray(stage.violations) || stage.violations.length !== 0)
      failures.push(`Missing policy or runtime CSP violation: ${name}`);
  }
  const { offline, online, share, empty, browser } = evidence ?? {};
  if (
    offline?.entry !== "/drive/my" ||
    offline.form !== true ||
    offline.reachable !== false ||
    online?.entry !== "/drive/my" ||
    online.form !== true ||
    online.reachable !== true
  )
    failures.push("Missing offline Drive entry, sign-in card or loopback control");
  if (
    browser?.passwordSubmitted !== true ||
    browser.consentSubmitted !== true ||
    online?.signedIn !== true ||
    server?.schemeCallback !== true ||
    !Number.isInteger(server.clientDocumentReads) ||
    server.clientDocumentReads < 1
  )
    failures.push("Incomplete ASWebAuthenticationSession login");
  if (
    ![401, 403].includes(seed.anonymousStatus) ||
    server?.privateRead !== true ||
    online?.body !== PRIVATE_BODY
  )
    failures.push("Missing private Drive read");
  if (
    online?.path !== previewPath(seed.resource) ||
    online.sameDocument !== true ||
    !/^\/drive\/(my|f\/[A-Za-z0-9_-]+)$/.test(online.folder) ||
    online.restoredBody !== PRIVATE_BODY
  )
    failures.push("Drive link or history restoration failed");
  if (![401, 403].includes(seed.pdf.anonymousStatus) || server?.pdfRead !== true)
    failures.push("Missing private PDF read");
  failures.push(...checkPdfHandoff("ios", seed.pdf, online?.pdf));
  const observed = share?.observed;
  if (
    !Array.isArray(observed?.items) ||
    observed.sessionReady !== true ||
    checkShare(observed, "_.._probe.html\napplication/octet-stream · 524292 bytes").length ||
    share.sourcesRefused !== 3 ||
    share.chunks !== true
  )
    failures.push("Missing native source refusals, staged file or bounded reads");
  if (
    share?.discarded !== true ||
    share.pending !== 0 ||
    share.staleRefused !== true ||
    empty?.drive !== true ||
    empty.pending !== 0
  )
    failures.push("Staged share was not consumed exactly once");
  return failures;
}

// Do not publish arbitrary strings from an attachment, even on the failure path.
function runtimeCsp(data) {
  const summary = (value) =>
    Array.isArray(value)
      ? value
          .slice(0, 12)
          .map((v) =>
            typeof v === "string" &&
            /^(?:[a-z]+-src(?:-elem|-attr)?|base-uri|form-action|frame-ancestors)$/.test(v)
              ? v
              : "other",
          )
      : null;
  return {
    ...Object.fromEntries(phases.map((name) => [name, summary(data?.[name]?.violations)])),
    pdf: summary(data?.online?.pdf?.violations),
  };
}

/** One isolated child for CSS. A failed start, lost IPC or unexpected exit cannot become a pass. */
export async function launchCSS(work, signalFailure, spawn = fork) {
  const child = spawn(new URL("./real-suite-server.mjs", import.meta.url), [work], {
    env: { ...process.env, NODE_EXTRA_CA_CERTS: join(work, "root.crt") },
    stdio: ["ignore", "ignore", "ignore", "ipc"],
  });
  let stopping = false;
  const exit = new Promise((resolve) => {
    const unavailable = () => {
      if (!stopping) signalFailure();
      resolve();
    };
    child.once("exit", unavailable);
    child.once("error", unavailable);
  });
  const receive = (kind, timeout) =>
    new Promise((resolve, reject) => {
      function finish(value) {
        clearTimeout(timer);
        child.off("message", onMessage);
        if (value) resolve(value);
        else reject(new Error("CSS child unavailable"));
      }
      const onMessage = (message) => {
        if (message.kind === kind) finish(message);
        if (message.kind === "failed") finish();
      };
      const timer = setTimeout(() => finish(), timeout);
      child.on("message", onMessage);
      exit.then(() => finish());
    });
  const close = async () => {
    stopping = true;
    if (child.exitCode !== null || child.signalCode !== null) return;
    child.kill("SIGTERM");
    const timer = setTimeout(() => child.kill("SIGKILL"), 5000);
    await exit;
    clearTimeout(timer);
  };
  try {
    const { seed } = await receive("ready", 120000);
    return {
      seed,
      close,
      async evidence() {
        const response = receive("evidence", 10000);
        child.send({ kind: "evidence" });
        return (await response).evidence;
      },
    };
  } catch (error) {
    await close();
    throw error;
  }
}

export async function makeCertificate(work, run) {
  // A config file works with the system LibreSSL as well as OpenSSL 3.
  const config = join(work, "openssl.cnf");
  await writeFile(
    config,
    `[req]
prompt=no
distinguished_name=dn
[dn]
CN=localhost
[ca]
basicConstraints=critical,CA:TRUE
keyUsage=critical,keyCertSign,cRLSign
[tls]
basicConstraints=critical,CA:FALSE
keyUsage=critical,digitalSignature,keyEncipherment
extendedKeyUsage=serverAuth
subjectAltName=IP:127.0.0.1,DNS:localhost
`,
  );
  const cert = join(work, "root.crt");
  const key = join(work, "root.key");
  const csr = join(work, "localhost.csr");
  await run("openssl", [
    "req",
    "-x509",
    "-newkey",
    "rsa:2048",
    "-nodes",
    "-sha256",
    "-days",
    "2",
    "-config",
    config,
    "-extensions",
    "ca",
    "-subj",
    "/CN=Suite simulator test root",
    "-keyout",
    key,
    "-out",
    cert,
  ]);
  await run("openssl", [
    "req",
    "-new",
    "-newkey",
    "rsa:2048",
    "-nodes",
    "-sha256",
    "-config",
    config,
    "-keyout",
    join(work, "localhost.key"),
    "-out",
    csr,
  ]);
  await run("openssl", [
    "x509",
    "-req",
    "-in",
    csr,
    "-CA",
    cert,
    "-CAkey",
    key,
    "-set_serial",
    "1",
    "-days",
    "2",
    "-sha256",
    "-extfile",
    config,
    "-extensions",
    "tls",
    "-out",
    join(work, "localhost.crt"),
  ]);
  return cert;
}

/** The supplied device is a template only. Never add trust anchors to a developer's simulator. */
async function newSimulator(template, run) {
  const { devices } = JSON.parse(
    (await run("xcrun", ["simctl", "list", "devices", "available", "-j"])).stdout,
  );
  for (const [runtime, devicesForRuntime] of Object.entries(devices)) {
    const device = devicesForRuntime.find(
      (device) => device.udid === template && device.isAvailable,
    );
    if (
      !device?.deviceTypeIdentifier?.startsWith("com.apple.CoreSimulator.SimDeviceType.iPhone-") ||
      !runtime.startsWith("com.apple.CoreSimulator.SimRuntime.iOS-")
    )
      continue;
    const created = (
      await run("xcrun", [
        "simctl",
        "create",
        "Solid Suite E2E",
        device.deviceTypeIdentifier,
        runtime,
      ])
    ).stdout.trim();
    assert(uuid.test(created) && created.toLowerCase() !== template.toLowerCase());
    return created;
  }
  throw new Error("Expected an available iPhone simulator");
}

const shellFiles = [
  "www-bundled",
  "ios/App/App/Info.plist",
  "ios/App/App/public",
  "ios/App/App/config.xml",
  "ios/App/App/capacitor.config.json",
  "ios/App/CapApp-SPM/Package.swift",
  "ios/App/App.xcodeproj/project.xcworkspace/xcshareddata/swiftpm/Package.resolved",
  "ios/capacitor-cordova-ios-plugins",
];

/** @param {{mobile?:string, exportDir?:string, artifacts?:string, destination?:string, run?:Function, sync?:Function, startServer?:Function}} [options] */
export async function runIOSRealSuite({
  mobile = mobileRoot,
  exportDir = resolve(mobile, process.env.SUITE_EXPORT_DIR ?? "../suite/www"),
  artifacts = join(mobile, "e2e/artifacts"),
  destination = process.env.TEST_DESTINATION,
  startServer = launchCSS,
  run,
  sync,
} = {}) {
  const report = {
    startedAt: new Date().toISOString(),
    status: "failed",
    stage: "validate native loopback export",
    scope:
      "Ad-hoc signed iPhone simulator only. No physical share sheet, provisioning or predecessor migration.",
  };
  await mkdir(artifacts, { recursive: true });
  // CSS uses a Unix socket. macOS TMPDIR can exceed its path limit.
  const work = await realpath(await mkdtemp("/tmp/suite-ios-"));
  const abort = new AbortController();
  run ??= (binary, args, timeout = 60000, env = process.env) =>
    execute(binary, args, {
      cwd: join(mobile, "ios/App"),
      env,
      timeout,
      killSignal: "SIGKILL",
      maxBuffer: 64 * 1024 * 1024,
      ...(binary === "xcodebuild" ? { signal: abort.signal } : {}),
    });
  sync ??= (env) => execute("pnpm", ["run", "sync:ios"], { cwd: mobile, env, timeout: 300000 });
  let server, restore, udid;
  try {
    await validateExport(exportDir);
    report.stage = "check simulator destination";
    const template = destination?.split("platform=iOS Simulator,id=")[1];
    assert(uuid.test(template) && destination === `platform=iOS Simulator,id=${template}`);
    report.stage = "sync bundled iOS shell";
    restore = await snapshotShell(mobile, join(work, "snapshot"), shellFiles);
    const env = {
      ...process.env,
      SUITE_MODE: "bundled",
      MOBILE_DEBUG: "1",
      SUITE_EXPORT_DIR: pathToFileURL(`${exportDir}/`).href,
    };
    delete env.SUITE_URL;
    await sync(env);
    const app = join(mobile, "ios/App/App");
    await validateExport(join(app, "public"));
    const config = await json(join(app, "capacitor.config.json"));
    assert(
      !("url" in config.server) &&
        config.server.hostname === "localhost" &&
        config.server.iosScheme === "capacitor",
    );
    report.stage = "create disposable iPhone simulator";
    udid = await newSimulator(template, run);
    await run("xcrun", ["simctl", "boot", udid]);
    await run("xcrun", ["simctl", "bootstatus", udid, "-b"], 240000);
    report.stage = "trust temporary loopback certificate";
    const cert = await makeCertificate(work, run);
    await run("xcrun", ["simctl", "keychain", udid, "add-root-cert", cert]);
    report.stage = "start and seed loopback CSS";
    server = await startServer(work, () => abort.abort());
    const { seed } = server;
    assert(
      [401, 403].includes(seed.anonymousStatus) && [401, 403].includes(seed.pdf.anonymousStatus),
    );
    const input = join(work, "login.json");
    await writeFile(
      input,
      JSON.stringify({ email: seed.account.email, password: seed.account.password }),
      { mode: 0o600 },
    );
    // A non-routable, test-build-only resource. WKUserScript reads it before the first navigation.
    await writeFile(join(app, "public/ios-real-probe.js"), realSuiteScript(seed), { flag: "wx" });
    const bundle = join(work, "real.xcresult");
    const output = join(work, "attachments");
    report.stage = "real suite XCUITest";
    await run(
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
        `platform=iOS Simulator,id=${udid}`,
        "-parallel-testing-enabled",
        "NO",
        "-testLanguage",
        "en",
        "-testRegion",
        "US",
        test,
        "-resultBundlePath",
        bundle,
        "-derivedDataPath",
        join(work, "derived"),
        "SWIFT_ACTIVE_COMPILATION_CONDITIONS=$(inherited) DEBUG SUITE_REAL_E2E",
        "ENABLE_TESTABILITY=YES",
        "CODE_SIGNING_ALLOWED=YES",
        "CODE_SIGN_STYLE=Manual",
        "CODE_SIGN_IDENTITY=-",
        "DEVELOPMENT_TEAM=",
        "PROVISIONING_PROFILE_SPECIFIER=",
      ],
      25 * 60 * 1000,
      { ...process.env, TEST_RUNNER_SUITE_INPUT: input },
    );
    report.stage = "export real suite evidence";
    await exportAttachments(bundle, output, run, [attachment]);
    const data = (await readAttachments(output, [attachment]))[attachment];
    report.stage = "validate runtime evidence";
    report.violations = runtimeCsp(data);
    const observations = await server.evidence();
    const failures = checkIOSRealSuite(data, seed, observations);
    if (failures.length) {
      report.failures = failures;
    } else if (!abort.signal.aborted) {
      const { secureContext, webCrypto, webLocks, indexedDb } = data.online.platform;
      report.status = "passed";
      report.stage = "complete";
      report.evidence = {
        origin: data.online.origin,
        platform: { secureContext, webCrypto, webLocks, indexedDb },
        offline: "WKContentRuleList, cold Drive and sign-in, loopback blocked then reached",
        signIn: "ASWebAuthenticationSession and CSS callback",
        clientDocumentReads: observations.clientDocumentReads,
        anonymousStatus: seed.anonymousStatus,
        privateBodyMatched: true,
        driveHistoryRestored: true,
        stagedShareConsumedOnce: true,
        sourcesRefused: data.share.sourcesRefused,
        chunkCap: 524288,
        pdf: {
          viewer: data.online.pdf.viewer,
          anonymousStatus: seed.pdf.anonymousStatus,
          bytes: data.online.pdf.size,
          sha256Matched: true,
          frames: data.online.pdf.frames,
        },
      };
    }
  } catch {
    // Xcode and CSS exceptions, attachments and screenshots may contain disposable secrets.
    report.error = abort.signal.aborted
      ? "Loopback CSS exited unexpectedly"
      : `Failed during ${report.stage}`;
  } finally {
    const cleanup = [
      ["CSS", () => server?.close()],
      ["simulator", () => udid && run("xcrun", ["simctl", "delete", udid], 120000)],
      ["shell", () => restore?.()],
      ["temporary data", () => rm(work, { recursive: true, force: true })],
    ];
    for (const [label, clean] of cleanup) {
      try {
        await clean();
      } catch {
        report.status = "failed";
        report.cleanupFailures ??= [];
        report.cleanupFailures.push(label);
      }
    }
    report.finishedAt = new Date().toISOString();
    await writeFile(
      join(artifacts, "report-ios-real-suite.json"),
      `${JSON.stringify(report, null, 2)}\n`,
    );
  }
  return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const report = await runIOSRealSuite({
    destination: process.argv[2] ?? process.env.TEST_DESTINATION,
  });
  console.log(
    "iOS real suite",
    report.status,
    report.stage,
    "— e2e/artifacts/report-ios-real-suite.json",
  );
  if (report.status !== "passed") process.exitCode = 1;
}
