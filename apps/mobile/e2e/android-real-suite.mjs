// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6
import assert from "node:assert/strict";
import { execFile, fork } from "node:child_process";
import { createHash, randomBytes, randomInt, randomUUID, X509Certificate } from "node:crypto";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import {
  checkBundledCsp,
  checkChunkTraversal,
  checkClientNavigation,
  checkHostileProbes,
  checkNoViolations,
  checkOfflineStart,
  checkPlatformFeatures,
  checkRefusedShares,
  checkStagedShare,
  cspViolationSource,
  hostileFiles,
  NOT_FOUND_PATHS,
  nativeFileUrl,
  OBSERVATION_MS,
  probeExpression,
  SHARE_OUTCOME_TAG,
  shareOutcomes,
} from "./bundled-checks.ts";
import { parseDevtoolsSockets, quoteAndroidShell } from "./checks.ts";
import { androidViewerReceipt, checkPdfHandoff, PDF_NAME } from "./pdf-handoff.mjs";
import {
  CLIENT_ID,
  checkPrivateRead,
  checkShare,
  checkShareSlices,
  DEEP_LINK_PREFIX,
  deepLinkPath,
  ORIGIN,
  PRIVATE_BODY,
  pushTapIntent,
  redactLogcat,
  refusedStreamIntent,
  reportStatus,
  SHARE_SENDER,
  SHARE_SENDER_AUTHORITY,
  senderIntent,
  sendIntent,
  serverExitLabel,
  viewIntent,
} from "./real-suite-checks.ts";

const execute = promisify(execFile);
const root = fileURLToPath(new URL("../../../", import.meta.url));
const mobile = join(root, "apps/mobile");
const artifacts = join(mobile, "e2e/artifacts");
const APP = "org.jeswr.suite";
const CHROME = "com.android.chrome";
const MAIN = `${APP}/.MainActivity`;
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/**
 * MOB-P3c: records CSP violations from the first script of every later document, so startup, the
 * deep link and client navigation are checked under the bundle's final policy. Directive and
 * blocked origin only, never a URL path or query.
 */
const CSP_RECORDER = `(() => {
  if (window.__mob07bCsp) return;
  // Path trail across documents and client navigations (paths only, never a query or fragment),
  // printed when a route expectation fails.
  const trail = (path) => {
    try {
      const list = JSON.parse(sessionStorage.getItem("__mob07bTrail") || "[]");
      list.push(String(path).split(/[?#]/)[0]);
      sessionStorage.setItem("__mob07bTrail", JSON.stringify(list.slice(-20)));
    } catch {}
  };
  trail(location.pathname);
  for (const name of ["pushState", "replaceState"]) {
    const original = history[name].bind(history);
    history[name] = (state, title, url) => {
      const result = original(state, title, url);
      trail(location.pathname);
      return result;
    };
  }
  const seen = [];
  Object.defineProperty(window, "__mob07bCsp", { value: seen });
  const detail = [];
  const inserted = [];
  Object.defineProperty(window, "__mob07bCspDetail", { value: { detail, inserted } });
  document.addEventListener("securitypolicyviolation", (event) => {
    // A URL's origin or an allowlisted keyword; any other text becomes "other" (sst-8586).
    const source = (${cspViolationSource.toString()})(event.blockedURI);
    seen.push(event.effectiveDirective + " " + source);
    // Where it happened, for diagnostics only: paths (no query) and a line number.
    let file = "";
    try { file = new URL(event.sourceFile).pathname; } catch {}
    detail.push({ directive: event.effectiveDirective, source, page: location.pathname, file, line: event.lineNumber });
  }, true);
  // Inline scripts inserted after parsing, by their first 16 characters and length only.
  try {
    new MutationObserver((records) => {
      for (const record of records)
        for (const node of record.addedNodes)
          if (node.nodeName === "SCRIPT" && !node.src)
            inserted.push({ page: location.pathname, head: String(node.textContent).slice(0, 16), length: String(node.textContent).length });
    }).observe(document, { childList: true, subtree: true });
    document.addEventListener("DOMContentLoaded", () => inserted.push({ page: location.pathname, head: "--parsed--", length: 0 }));
  } catch {}
})();`;
/** The trusted top frame's share inbox, through the real Capacitor bridge. */
const INTAKE = `(window.Capacitor?.Plugins?.SuiteShareIntake ?? window.Capacitor?.registerPlugin?.("SuiteShareIntake"))`;
const PENDING = `(async () => (await ${INTAKE}.getPending()).batches)()`;
// The latest fixed poll label. Labels are source literals, so they are safe to print in CI logs.
let lastWait = "";
// Set when the pod server child exits without being asked to (sst-agvy). A fixed label.
let serverExit = "";

/** Every non-empty `failures` array in the report, keyed by its path (e.g. hostileFiles.native). */
function checkFailures(value, path = "", out = {}) {
  if (!value || typeof value !== "object") return out;
  if (Array.isArray(value.failures) && value.failures.length)
    out[path || "report"] = value.failures.map(String);
  for (const [key, child] of Object.entries(value))
    if (
      key !== "failures" &&
      key !== "steps" &&
      child &&
      typeof child === "object" &&
      !Array.isArray(child)
    )
      checkFailures(child, path ? `${path}.${key}` : key, out);
  return out;
}
async function poll(label, probe, timeout = 30000) {
  lastWait = label;
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    // A crashed pod server cannot answer: report it now, not as a timeout of this poll.
    if (serverExit) throw new Error(serverExit);
    try {
      const value = await probe();
      if (value) return value;
    } catch {
      // Never retain CDP exceptions, browser URLs or subprocess errors: they can hold secrets.
    }
    await delay(300);
  }
  throw new Error(`Timed out: ${label}`);
}

/** Origin and path only: queries and fragments can carry OAuth state, codes or challenges. */
function redactUrl(value) {
  try {
    const url = new URL(value);
    return ["data:", "blob:"].includes(url.protocol) ? url.protocol : url.origin + url.pathname;
  } catch {
    return "invalid-url";
  }
}
const redactText = (value) =>
  String(value ?? "")
    .replace(/[?#][^\s"'<>)]*/gu, "")
    .slice(0, 160);

/**
 * Request-only CDP, plus opt-in diagnostics captured only before sign-in completes: request
 * method/origin/path/status, Chromium error enums, and exception/console text with URL queries
 * stripped. No headers, bodies or credentials are ever retained.
 */
class Devtools {
  pending = new Map();
  nextId = 0;
  static async connect(url) {
    const client = new Devtools();
    client.socket = new WebSocket(url);
    client.socket.addEventListener("message", ({ data }) => {
      let message;
      try {
        message = JSON.parse(data);
      } catch {
        client.fail();
        return;
      }
      // Opt-in failure capture: Chromium error codes and CORS enums only, never URLs or bodies.
      if (message.method === "Network.loadingFailed" && (client.failures || client.requests)) {
        const { requestId, errorText, blockedReason, corsErrorStatus } = message.params ?? {};
        const failure = [errorText, blockedReason, corsErrorStatus?.corsError]
          .filter(Boolean)
          .join(" ");
        client.failures?.push(failure);
        const line = client.requests?.get(requestId);
        if (line) client.requests.set(requestId, `${line} -> failed ${failure}`);
        return;
      }
      if (message.method === "Network.requestWillBeSent" && client.requests) {
        const { requestId, request } = message.params ?? {};
        client.requests.set(requestId, `${request?.method} ${redactUrl(request?.url)}`);
        return;
      }
      if (message.method === "Network.responseReceived" && client.requests) {
        const { requestId, response } = message.params ?? {};
        const line = client.requests.get(requestId);
        if (line) client.requests.set(requestId, `${line} -> ${response?.status}`);
        return;
      }
      if (message.method === "Runtime.exceptionThrown" && client.exceptions) {
        const details = message.params?.exceptionDetails;
        client.exceptions.push(
          `exception ${redactText(details?.exception?.description ?? details?.text)}`,
        );
        return;
      }
      if (message.method === "Runtime.consoleAPICalled" && client.exceptions) {
        const { type, args } = message.params ?? {};
        if (type === "error" || type === "warning")
          client.exceptions.push(
            `${type} ${redactText((args ?? []).map((a) => a.value ?? a.description ?? a.type).join(" "))}`,
          );
        return;
      }
      const pending = client.pending.get(message.id);
      if (!pending) return;
      client.pending.delete(message.id);
      clearTimeout(pending.timer);
      if (message.error) pending.reject(new Error("CDP command failed"));
      else pending.resolve(message.result);
    });
    client.socket.addEventListener("error", () => client.fail());
    client.socket.addEventListener("close", () => client.fail());
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        client.close();
        reject(new Error("CDP connection timeout"));
      }, 10000);
      client.socket.addEventListener(
        "open",
        () => {
          clearTimeout(timer);
          resolve();
        },
        { once: true },
      );
      client.socket.addEventListener(
        "error",
        () => {
          clearTimeout(timer);
          reject(new Error("CDP connection failed"));
        },
        { once: true },
      );
    });
    return client;
  }
  fail() {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(new Error("CDP disconnected"));
    }
    this.pending.clear();
  }
  close() {
    this.fail();
    this.socket.close();
  }
  command(method, params = {}, timeout = 12000) {
    return new Promise((resolve, reject) => {
      const id = ++this.nextId;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error("CDP command timeout"));
      }, timeout);
      this.pending.set(id, { resolve, reject, timer });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }
  /** The CDP command timeout (`timeout` + 2 s) bounds the wait; Runtime.evaluate's own timeout limits only synchronous execution. */
  async evaluate(expression, timeout = 10000) {
    const response = await this.command(
      "Runtime.evaluate",
      {
        expression,
        awaitPromise: true,
        returnByValue: true,
        timeout,
        userGesture: true,
      },
      timeout + 2000,
    );
    if (response.exceptionDetails) throw new Error("Page evaluation failed");
    return response.result.value;
  }
}

async function collectLogcat(serial, secrets = []) {
  await mkdir(artifacts, { recursive: true });
  try {
    const { stdout } = await execute(
      "adb",
      [...(serial ? ["-s", serial] : []), "logcat", "-d", "-v", "threadtime"],
      { timeout: 30000, maxBuffer: 32 * 1024 * 1024 },
    );
    const redacted = redactLogcat(stdout, secrets);
    await writeFile(join(artifacts, "logcat-real-suite.txt"), redacted);
    // Mirror the app/WebView tail into the job log; the artifact store may be unreachable.
    const tail = redacted
      .split("\n")
      .filter((line) =>
        /Capacitor|chromium|Console|AndroidRuntime|DatabaseUtils|SuiteShareSender|org\.jeswr\.suite/.test(
          line,
        ),
      )
      .filter((line) => !line.includes("[redacted sensitive log line]"))
      .slice(-80);
    for (const line of tail) console.log(`MOB-07 logcat: ${line}`);
  } catch {
    await writeFile(join(artifacts, "logcat-real-suite.txt"), "Logcat collection unavailable\n");
  }
}

async function trustedRun(tlsDir) {
  const report = {
    startedAt: new Date().toISOString(),
    status: "running",
    steps: [],
    limitations: [
      "Android emulator only",
      "No long-lived refresh, iOS, physical-device or share-save proof",
    ],
  };
  let server;
  let stoppingServer = false;
  let serial;
  let emulatorVerified = false;
  let app;
  let browser;
  let senderInstalled = false;
  let seed;
  const forwards = [];
  let reversed = false;
  let airplane = false;
  let hostileStaged = false;
  const share = { senderStarted: null };
  const login = {
    customTab: false,
    passwordSubmitted: false,
    consentSubmitted: false,
    schemeCallback: false,
    signedInAccount: false,
  };
  report.login = login;
  let serverEvidence = {};
  async function adb(args, timeout = 30000) {
    const { stdout, stderr } = await execute("adb", [...(serial ? ["-s", serial] : []), ...args], {
      timeout,
      maxBuffer: 16 * 1024 * 1024,
    });
    if (/^(?:Error:|Failure\s*\[|Exception occurred)/m.test(`${stdout}\n${stderr}`))
      throw new Error("adb operation failed");
    return stdout.trim();
  }
  const shell = (...args) => adb(["shell", args.map(quoteAndroidShell).join(" ")]);
  async function scenario(name, run) {
    const entry = { name, status: "running" };
    report.steps.push(entry);
    console.log(`MOB-07: ${name}`);
    // A failure recorded by an earlier scenario must not be reported again by this one (sst-32ta).
    await app
      ?.evaluate("delete document.documentElement.dataset.signInFailure, true")
      .catch(() => {});
    try {
      entry.evidence = await run();
      entry.status = "passed";
    } catch {
      entry.status = "failed";
      // Only fixed labels enter diagnostics. Subprocess/CDP errors can contain passwords/codes.
      entry.error = serverExit
        ? `${serverExit} during: ${name}`
        : `Scenario failed or timed out: ${name}`;
      entry.lastWait = lastWait;
      if (serverExit) console.log(`MOB-07: ${serverExit}`);
      entry.pages = await pageDiagnostics();
      // CI artifacts are not always reachable, so print the same fixed-label summary.
      // Verdict failures are fixed labels plus CSP directive/origin pairs: safe to print.
      const verdicts = checkFailures(report);
      console.log(
        `MOB-07 diagnostics: ${JSON.stringify({ lastWait, verdicts, login, share, serverEvidence, pdfViewer: report.pdfViewer, pages: entry.pages })}`,
      );
      throw new Error(entry.error);
    }
  }
  /** Paths, headings and button labels only: no query, fragment, input value or page text. */
  async function pageDiagnostics() {
    const pages = {};
    for (const [name, client] of [
      ["app", app],
      ["browser", browser],
    ]) {
      if (!client) continue;
      try {
        pages[name] = await client.evaluate(`({
          path: location.pathname,
          headings: [...document.querySelectorAll('h1,h2')].map(h => h.textContent.trim().slice(0, 80)).slice(0, 6),
          buttons: [...document.querySelectorAll('button')].filter(b => b.getClientRects().length).map(b => b.textContent.trim().slice(0, 40) + (b.matches(':disabled') ? ' (disabled)' : '') + (b.getAttribute('aria-busy') === 'true' ? ' (busy)' : '')).slice(0, 12),
          alerts: [...document.querySelectorAll('[role="alert"],.error')].map(a => a.textContent.trim().slice(0, 160)).slice(0, 4),
          signInFailure: document.documentElement.dataset.signInFailure?.slice(0, 400),
        })`);
        if (typeof pages[name]?.signInFailure === "string")
          pages[name].signInFailure = redactText(pages[name].signInFailure);
      } catch {
        pages[name] = "unavailable";
      }
    }
    if (app?.requests) {
      pages.requests = [...app.requests.values()].slice(-30);
      pages.exceptions = (app.exceptions ?? []).slice(-8);
    }
    if (app && seed) {
      // Status codes or error names only: tells TLS/CORS/network failure apart from a bad profile.
      const probe = (url) =>
        app
          .evaluate(`fetch(${JSON.stringify(url)}, { credentials: 'omit' })
            .then(r => r.status + ' ' + (r.headers.get('content-type') ?? ''))
            .catch(e => 'error ' + e.name + ': ' + String(e.message).slice(0, 80))`)
          .catch(() => "unavailable");
      app.failures = [];
      await app.command("Network.enable").catch(() => {});
      pages.probes = {
        webId: await probe(seed.account.webId),
        openid: await probe(`${ORIGIN}/.well-known/openid-configuration`),
        clientId: await probe(CLIENT_ID),
      };
      await delay(500);
      pages.probes.networkFailures = app.failures.slice(0, 6);
      app.failures = undefined;
    }
    return pages;
  }
  async function connect(port, socket, select) {
    if (!forwards.includes(port)) {
      await adb(["forward", "--no-rebind", `tcp:${port}`, `localabstract:${socket}`]);
      forwards.push(port);
    }
    const page = await poll("DevTools page", async () => {
      const response = await fetch(`http://127.0.0.1:${port}/json/list`, {
        signal: AbortSignal.timeout(3000),
      });
      return (await response.json()).find(select);
    });
    const endpoint = new URL(page.webSocketDebuggerUrl);
    assert(endpoint.protocol === "ws:" && ["127.0.0.1", "localhost"].includes(endpoint.hostname));
    assert.equal(endpoint.port, String(port));
    return Devtools.connect(endpoint.href);
  }
  // The greeting requires a ready PodSession.
  const accountVisible = () =>
    app.evaluate(`location.pathname.replace(/\\/$/, '') === '/home' &&
      /^Good (morning|afternoon|evening), Mobile$/.test(document.querySelector('.hm-header h1')?.textContent ?? '')`);
  async function navigate(path) {
    // Mark the current document so a navigation to the path it already shows cannot be mistaken
    // for the new document before the old one unloads (the CSP recorder only exists in the new one).
    const token = Math.random().toString(36).slice(2);
    await app.evaluate(`window.__mob07bLeaving = ${JSON.stringify(token)}`).catch(() => {});
    await app.command("Page.navigate", { url: `https://localhost${path}` });
    await poll("suite route", () =>
      app.evaluate(
        `window.__mob07bLeaving !== ${JSON.stringify(token)} && location.pathname === ${JSON.stringify(path)} && document.readyState === 'complete'`,
      ),
    );
  }
  async function clickText(client, text) {
    await poll(`enabled button ${text}`, () =>
      client.evaluate(`(() => {
      const b = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === ${JSON.stringify(text)} && !b.matches(':disabled') && b.getClientRects().length);
      if (!b) return false; b.click(); return true;
    })()`),
    );
  }
  const shareObservation = () =>
    app.evaluate(`({ path: location.pathname,
    heading: document.querySelector('h1')?.textContent ?? null,
    sessionReady: !!document.querySelector('[aria-label="Shared items"]') && !document.querySelector('a[href^="/signin"]'),
    items: [...document.querySelectorAll('[aria-label="Shared items"] > li')].map(li => li.querySelector('pre')?.textContent ?? [...li.querySelectorAll('p')].slice(0,2).map(p => p.textContent).join('\\n'))
  })`);
  async function assertShare(expected) {
    return poll("exact share in signed-in screen", async () => {
      const observation = await shareObservation();
      return checkShare(observation, expected).length === 0 && observation;
    });
  }
  async function seedScenario() {
    // Isolate CSS's own logging. Only allowlisted IPC fields reach the report.
    server = fork(fileURLToPath(import.meta.url), ["--server", tlsDir], {
      stdio: ["ignore", "ignore", "ignore", "ipc"],
    });
    seed = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("CSS seed timeout")), 120000);
      server.on("message", (message) => {
        if (message.kind === "progress") {
          report.steps.at(-1).phase = message.phase;
          console.log(`MOB-07 CSS: ${message.phase}`);
        }
        if (message.kind === "ready") {
          clearTimeout(timer);
          resolve(message.seed);
        }
        if (message.kind === "evidence") {
          // Android samples the server at login. The later capacitor:// read counters
          // belong to the iOS run and would misleadingly report false here.
          const { clientDocumentReads, schemeCallback } = message.evidence;
          serverEvidence = { clientDocumentReads, schemeCallback };
        }
        if (message.kind === "failed") {
          clearTimeout(timer);
          reject(new Error("CSS seed failed"));
        }
      });
      // Stays registered after "ready": a later crash is surfaced by poll() and scenario().
      server.once("exit", (code, signal) => {
        clearTimeout(timer);
        if (!stoppingServer) serverExit = serverExitLabel(code, signal);
        reject(new Error("CSS exited"));
      });
    });
    assert([401, 403].includes(seed.anonymousStatus));
    assert([401, 403].includes(seed.pdf.anonymousStatus));
    return {
      cssVersion: "7.2.0",
      origin: ORIGIN,
      clientId: CLIENT_ID,
      anonymousStatus: seed.anonymousStatus,
      pdfAnonymousStatus: seed.pdf.anonymousStatus,
      seedBodyVerified: true,
    };
  }
  async function buildScenario() {
    const snapshots = new Map();
    const files = [
      "ios/App/App/Info.plist",
      "android/capacitor.settings.gradle",
      "android/app/capacitor.build.gradle",
      "android/app/src/debug/res/xml/network_security_config.xml",
      "android/app/src/main/assets/capacitor.config.json",
      "android/app/src/debug/res/raw/mob07_ca.crt",
    ];
    const certPath = join(mobile, "android/app/src/debug/res/raw/mob07_ca.crt");
    for (const file of files)
      snapshots.set(file, await readFile(join(mobile, file)).catch(() => null));
    const env = {
      ...process.env,
      SUITE_MODE: "bundled",
      MOBILE_DEBUG: "1",
      NEXT_PUBLIC_APP_BASE_URL: "https://localhost",
      NEXT_PUBLIC_PUBLIC_SUITE_URL: ORIGIN,
      NEXT_PUBLIC_CLIENT_ID_URL: CLIENT_ID,
      NEXT_PUBLIC_DEV_FIXTURES: "0",
      NEXT_PUBLIC_SUITE_DEMO: "0",
      // Test build only: the app records a redacted error name for a generic sign-in failure.
      NEXT_PUBLIC_SIGN_IN_DIAGNOSTICS: "1",
    };
    delete env.SUITE_URL;
    try {
      await execute("pnpm", ["--filter", "@jeswr/app-suite", "build:native"], {
        cwd: root,
        env,
        timeout: 900000,
        maxBuffer: 32 * 1024 * 1024,
      });
      const info = JSON.parse(await readFile(join(root, "apps/suite/www/build-info.json"), "utf8"));
      assert.equal(info.target, "native");
      assert.equal(info.clientIdUrl, CLIENT_ID);
      // For a later browser run over the same export; the copy here is deleted below.
      if (process.env.REAL_SUITE_EXPORT_COPY)
        await cp(join(root, "apps/suite/www"), process.env.REAL_SUITE_EXPORT_COPY, {
          recursive: true,
        });
      await execute("pnpm", ["--filter", "@jeswr/app-mobile", "sync:android"], {
        cwd: root,
        env,
        timeout: 120000,
      });
      // Trust this run's certificate only in this debug APK. Restore the overlay after compilation.
      await mkdir(join(mobile, "android/app/src/debug/res/raw"), { recursive: true });
      await cp(join(tlsDir, "localhost.crt"), certPath);
      const network = "android/app/src/debug/res/xml/network_security_config.xml";
      await writeFile(
        join(mobile, network),
        snapshots
          .get(network)
          .toString()
          .replace(
            "</network-security-config>",
            '<!-- AUTHORED-BY Codex GPT-6: ephemeral MOB-07 trust anchor -->\n<debug-overrides><trust-anchors><certificates src="@raw/mob07_ca" /></trust-anchors></debug-overrides>\n</network-security-config>',
          ),
      );
      const config = JSON.parse(
        await readFile(join(mobile, "android/app/src/main/assets/capacitor.config.json"), "utf8"),
      );
      assert(!config.server.url && config.android.webContentsDebuggingEnabled);
      await execute("./gradlew", ["--no-daemon", "--stacktrace", "assembleDebug"], {
        cwd: join(mobile, "android"),
        env,
        timeout: 900000,
        maxBuffer: 32 * 1024 * 1024,
      });
      await cp(
        join(mobile, "android/app/build/outputs/apk/debug/app-debug.apk"),
        join(tlsDir, "real-suite-debug.apk"),
      );
      // The test-only sender is its own Gradle project, so the suite's APK never contains it.
      await execute(
        "./gradlew",
        ["--no-daemon", "--stacktrace", "-p", "../e2e/share-sender", "assembleDebug"],
        { cwd: join(mobile, "android"), env, timeout: 600000, maxBuffer: 32 * 1024 * 1024 },
      );
      await cp(
        join(mobile, "e2e/share-sender/build/outputs/apk/debug/share-sender-debug.apk"),
        join(tlsDir, "share-sender-debug.apk"),
      );
      return {
        target: info.target,
        bundledOrigin: "https://localhost",
        clientId: info.clientIdUrl,
        separateDebugApk: true,
      };
    } finally {
      // The export was built with sign-in diagnostics on; never leave it for a later build or
      // `cap sync` to pick up (sst-32ta). Both copies are generated and gitignored.
      for (const generated of [
        join(root, "apps/suite/www"),
        join(mobile, "www-bundled"),
        join(mobile, "android/app/src/main/assets/public"),
      ])
        await rm(generated, { recursive: true, force: true });
      for (const [file, bytes] of snapshots) {
        if (bytes === null) await rm(join(mobile, file), { force: true });
        else await writeFile(join(mobile, file), bytes);
      }
    }
  }
  async function emulatorScenario() {
    const devices = (await adb(["devices"]))
      .split(/\r?\n/)
      .flatMap((line) => /^(\S+)\s+device$/.exec(line)?.[1] ?? []);
    serial = process.env.ANDROID_SERIAL;
    assert(serial ? devices.includes(serial) : devices.length === 1, "Select one emulator");
    serial ??= devices[0];
    assert.equal(await shell("getprop", "ro.kernel.qemu"), "1");
    assert.equal(await shell("getprop", "sys.boot_completed"), "1");
    emulatorVerified = true;
    await adb(["root"]);
    await adb(["wait-for-device"]);
    assert.equal(
      await shell("id", "-u"),
      "0",
      "Disposable google_apis emulator must permit adb root",
    );
    assert((await shell("pm", "path", CHROME)).includes("package:"), "Chrome is required");
    await shell("am", "force-stop", CHROME);
    assert.equal(await shell("pm", "clear", CHROME), "Success");
    const cert = new X509Certificate(await readFile(join(tlsDir, "localhost.crt")));
    const spki = createHash("sha256")
      .update(cert.publicKey.export({ format: "der", type: "spki" }))
      .digest("base64");
    const flags = `chrome --disable-fre --no-first-run --remote-debugging-port=0 --ignore-certificate-errors-spki-list=${spki}`;
    await shell(
      "sh",
      "-c",
      `printf '%s' ${quoteAndroidShell(flags)} > /data/local/tmp/chrome-command-line`,
    );
    // The app WebView reads its own flag file for debuggable apps; pin the same certificate there,
    // in addition to the debug APK's network security config trust anchor.
    await shell(
      "sh",
      "-c",
      `printf '%s' ${quoteAndroidShell(`webview --ignore-certificate-errors-spki-list=${spki}`)} > /data/local/tmp/webview-command-line`,
    );
    await shell("am", "set-debug-app", "--persistent", CHROME);
    await shell("cmd", "role", "add-role-holder", "android.app.role.BROWSER", CHROME);
    // A killed earlier run can leave its reverse behind; this emulator is disposable.
    if ((await adb(["reverse", "--list"])).includes("tcp:8443"))
      await adb(["reverse", "--remove", "tcp:8443"]);
    await adb(["reverse", "--no-rebind", "tcp:8443", "tcp:8443"]);
    reversed = true;
    await adb(["install", "-r", join(tlsDir, "real-suite-debug.apk")], 120000);
    await adb(["install", "-r", join(tlsDir, "share-sender-debug.apk")], 120000);
    senderInstalled = true;
    assert.equal(await shell("pm", "clear", APP), "Success");
    await shell("am", "start", "-W", "-n", MAIN);
    const socket = await poll("app WebView socket", async () => {
      const pid = await shell("pidof", APP);
      return parseDevtoolsSockets(await shell("cat", "/proc/net/unix"), pid)[0];
    });
    app = await connect(
      9223,
      socket,
      (page) => page.type === "page" && page.url.startsWith("https://localhost/"),
    );
    await app.command("Page.enable");
    await app.command("Page.addScriptToEvaluateOnNewDocument", { source: CSP_RECORDER });
    await navigate("/signin");
    return { serial, bundledPage: true, freshAppData: true, chromeCertificatePinned: true };
  }
  /** MOB-P3c: the four startup features and the build-time CSP, on the cold-loaded sign-in page. */
  async function bundledOriginScenario() {
    const observed = await poll("sign-in page under the bundled policy", () =>
      app.evaluate(`!!document.querySelector('form[aria-label="Sign in with your account ID"]') && ({
        platform: {
          secureContext: globalThis.isSecureContext === true,
          webCrypto: typeof globalThis.crypto?.subtle === 'object' && globalThis.crypto.subtle !== null,
          webLocks: typeof navigator.locks?.request === 'function',
          indexedDb: typeof globalThis.indexedDB?.open === 'function',
        },
        csp: document.querySelector('meta[http-equiv="Content-Security-Policy" i]')?.getAttribute('content') ?? null,
        updateScreen: !!document.querySelector('.native-update'),
        violations: window.__mob07bCsp ?? null,
      })`),
    );
    const failures = [
      ...checkPlatformFeatures(observed.platform),
      ...checkBundledCsp(observed.csp),
      ...(observed.updateScreen ? ["Startup check showed the update screen"] : []),
      ...checkNoViolations(observed.violations, "startup"),
    ];
    report.bundledOrigin = { failures };
    assert.deepEqual(failures, []);
    return { platform: observed.platform, cspMeta: true, violations: 0 };
  }
  /** Fresh document token for client-navigation checks; a reload loses it. */
  const markDocument = () =>
    app.evaluate(
      `(() => { window.__mob07bNav = Math.random().toString(36).slice(2); return { id: window.__mob07bNav, path: location.pathname }; })()`,
    );
  /** MOB-P3c: client navigation away from the cold deep link and back, under the final policy. */
  async function clientNavigationScenario() {
    const before = await markDocument();
    assert(before.path.startsWith("/drive/p/"), "The deep-linked preview must be open");
    await poll("preview back link", () =>
      app.evaluate(
        `(() => { const a = document.querySelector('a.drv-back'); if (!a) return false; a.click(); return true; })()`,
      ),
    );
    const folder = await poll(
      "client navigation to the folder",
      () =>
        app.evaluate(`(() => {
          const path = location.pathname;
          const rendered = /^\\/drive\\/(?:f\\/|my)/.test(path) && document.readyState === 'complete'
            && !document.querySelector('[data-drive-preview]') && !!document.querySelector('main');
          return rendered && { id: window.__mob07bNav ?? null, path, rendered };
        })()`),
      60000,
    );
    await app.evaluate("(history.back(), true)");
    const back = await poll(
      "history back to the deep-linked preview",
      () =>
        app.evaluate(`(() => {
          const text = document.querySelector('.drv-preview-text')?.textContent;
          return location.pathname.startsWith('/drive/p/') && text != null
            && { id: window.__mob07bNav ?? null, path: location.pathname, rendered: true };
        })()`),
      60000,
    );
    const violations = await app.evaluate("window.__mob07bCsp ?? null");
    const detail = await app.evaluate("JSON.stringify(window.__mob07bCspDetail ?? null)");
    const failures = [
      ...checkClientNavigation(
        {
          documentBefore: before.id,
          documentAfter: folder.id,
          pathBefore: before.path,
          pathAfter: folder.path,
          rendered: folder.rendered,
        },
        "Back link",
      ),
      ...checkClientNavigation(
        {
          documentBefore: before.id,
          documentAfter: back.id,
          pathBefore: folder.path,
          pathAfter: back.path,
          rendered: back.rendered,
        },
        "History back",
      ),
      ...checkNoViolations(violations, "the deep link and client navigation"),
    ];
    report.clientNavigation = { failures };
    if (Array.isArray(violations) && violations.length)
      report.clientNavigationCsp = { failures: [`csp detail ${String(detail).slice(0, 3000)}`] };
    assert.deepEqual(failures, []);
    return {
      coldDeepLink: "/drive/p/<ref>",
      clientNavigations: 2,
      sameDocument: true,
      violations: 0,
    };
  }
  /** Run the sender app and wait for its one fixed outcome line. */
  async function sendFromSender(name, bytes, options) {
    await shell("logcat", "-c");
    await shell(...senderIntent(name, bytes, options));
    const outcome = await poll("sender app outcome", async () => {
      const log = await shell("logcat", "-d", "-s", "SuiteShareSender:I");
      if (log.includes("share failed")) return "failed";
      return log.includes("share started") && "started";
    });
    assert.equal(outcome, "started", "The sender app must start the share");
  }
  /** Lines of `find` run as the app, relative to its data directory. */
  const appFiles = async (...args) =>
    (await shell("run-as", APP, "find", ...args))
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
  /**
   * Stage the hostile files in the app's cache with run-as, plus hostile HTML in the cache folder
   * the app's own FileProvider exposes (reached through `_capacitor_content_`). Returns the app's
   * data directory and the probe URLs.
   */
  async function stageHostileFiles() {
    const home = await shell("run-as", APP, "pwd");
    assert(/^\/data\/(?:user\/\d+|data)\/org\.jeswr\.suite$/.test(home), "App data directory");
    hostileStaged = true;
    await shell("run-as", APP, "mkdir", "-p", "cache/mob07b", "cache/pdf-preview");
    const write = async (path, body) => {
      const encoded = Buffer.from(body).toString("base64");
      await shell("run-as", APP, "sh", "-c", `echo ${encoded} | base64 -d > ${path}`);
      const size = await shell("run-as", APP, "wc", "-c", path);
      assert.equal(Number.parseInt(size, 10), body.length, "Staged file must be exact");
    };
    const files = {};
    for (const file of hostileFiles()) {
      await write(`cache/mob07b/${file.name}`, file.body);
      files[file.name] = nativeFileUrl("android", `${home}/cache/mob07b/${file.name}`);
    }
    const html = hostileFiles().find((file) => file.name === "hostile.html").body;
    await write("cache/pdf-preview/mob07b-hostile.html", html);
    const content = `https://localhost/_capacitor_content_/${APP}.fileprovider/pdf_preview/mob07b-hostile.html`;
    return { home, files, content, html };
  }
  const probeConfig = (files, extra = {}) => ({
    files,
    notFound: NOT_FOUND_PATHS,
    html: ["/tasks/l/work.2026/"],
    observeMs: OBSERVATION_MS,
    navigate: true,
    ...extra,
  });
  /** Fixed labels and booleans only: no paths, batch ids or page text. */
  const probeSummary = (result, failures) => ({
    failures,
    control: result?.control,
    fetches: result?.fetches,
    code: result?.code,
    navigation: result?.navigation,
    violations: result?.violations,
  });
  /**
   * MOB-07b, before sign-in (it needs no session): hostile files in the app's own storage must not
   * load as a frame or navigation, nor run as a script, module, worker or stylesheet, through
   * `_capacitor_file_` or `_capacitor_content_`. The first pass runs under the page's CSP. The
   * second sets CDP Page.setBypassCSP so every request reaches SuiteWebViewClient, and must record
   * no CSP violation: its refusals come from the native sub-frame 403 and MIME filter alone.
   */
  async function hostileFilesScenario() {
    const { files, content } = await stageHostileFiles();
    const probe = probeConfig(files, { content });
    // The probe waits about two seconds per check; a successful navigation destroys the page and
    // the evaluation fails, which fails the scenario.
    const withCsp = await app.evaluate(probeExpression(probe), 120000);
    await app.command("Page.setBypassCSP", { enabled: true });
    let native;
    try {
      await navigate("/welcome");
      native = await app.evaluate(probeExpression(probe), 120000);
    } finally {
      await app.command("Page.setBypassCSP", { enabled: false });
    }
    await navigate("/signin");
    const cspFailures = checkHostileProbes(withCsp, probe);
    const nativeFailures = [
      ...checkHostileProbes(native, probe),
      ...checkNoViolations(native?.violations, "the CSP-bypass pass"),
    ];
    report.hostileFiles = {
      csp: probeSummary(withCsp, cspFailures),
      native: probeSummary(native, nativeFailures),
    };
    assert.deepEqual([...cspFailures, ...nativeFailures], []);
    return { stagedFiles: Object.keys(files).length, contentUri: true, passes: ["csp", "native"] };
  }
  /**
   * MOB-07b, signed in: a real share of hostile HTML whose display name carries a traversal is
   * staged under a neutral name, stays inert through `_capacitor_file_`, and its inbox rejects
   * readChunk traversal.
   */
  async function hostileShareScenario() {
    const { home, files, html } = await stageHostileFiles();
    const tag = randomBytes(6).toString("hex");
    const evil = `mob07b-evil-${tag}.html`;
    const displayName = `../../../files/${evil}`;
    await sendFromSender(`mob07b-${tag}.html`, html, { mime: "text/html", display: displayName });
    const batch = await poll("hostile share in the inbox", async () => {
      const batches = await app.evaluate(PENDING);
      return Array.isArray(batches) &&
        batches.length === 1 &&
        batches[0].items?.[0]?.kind === "file"
        ? batches[0]
        : false;
    });
    const inbox = (await appFiles("cache/share", "-type", "f")).map((path) =>
      path.replace(/^cache\/share\//, ""),
    );
    const stray = await appFiles(".", "-name", `*evil-${tag}*`);
    const staged = checkStagedShare({ displayName, nativeName: batch.items[0].name, inbox, stray });
    const probe = probeConfig(files, {
      staged: nativeFileUrl("android", `${home}/cache/share/${batch.id}/item-0`),
    });
    const result = await app.evaluate(probeExpression(probe), 120000);
    const chunks = await app.evaluate(`(async () => {
      const intake = ${INTAKE};
      const read = (options) => intake.readChunk({ offset: 0, length: 16, ...options })
        .then(() => "resolved", error => error?.code === "NOT_FOUND" ? "rejected" : "unexpected");
      const id = ${JSON.stringify(batch.id)};
      const slice = offset => intake.readChunk({ batchId: id, index: 0, offset, length: 16 });
      return {
        head: await slice(0),
        tail: await slice(${html.length - 4}),
        attempts: [
          await read({ batchId: "../../shared_prefs", index: 0 }),
          await read({ batchId: "..", index: 0 }),
          await read({ batchId: id + "/../" + id, index: 0 }),
          await read({ batchId: id, index: -1 }),
          await read({ batchId: id, index: 1 }),
          await read({ batchId: id, index: 0, offset: -1 }),
        ],
      };
    })()`);
    const failures = [
      ...staged,
      ...checkHostileProbes(result, probe),
      ...checkShareSlices(html, chunks),
      ...checkChunkTraversal({
        control: chunks.head ? "resolved" : "missing",
        attempts: chunks.attempts,
      }),
    ];
    report.hostileShare = probeSummary(result, failures);
    await poll("hostile share on the share screen", async () => {
      const observed = await shareObservation();
      return observed.items.length === 1 && observed.items[0].includes(`evil-${tag}`);
    });
    await clickText(app, "Discard batch");
    await poll("hostile batch discarded", async () => (await app.evaluate(PENDING))?.length === 0);
    await shell(
      "run-as",
      APP,
      "rm",
      "-rf",
      "cache/mob07b",
      "cache/pdf-preview/mob07b-hostile.html",
    );
    assert.deepEqual(failures, []);
    return { stagedShare: true, traversalNameSanitised: true, chunkTraversalRejected: true };
  }
  /**
   * MOB-07b: shares naming another app's content:// without a grant, a file:// path, the suite's
   * own provider or another user's provider are refused whole, their text included.
   */
  async function refusedSharesScenario() {
    // Both app-owned sources must exist. A missing item could hide accidental acceptance.
    const { home, content, html } = await stageHostileFiles();
    const tag = randomBytes(6).toString("hex");
    const sentinels = [1, 2, 3, 4].map((n) => `MOB-07b refused ${n} ${tag}`);
    await sendFromSender(`mob07b-${tag}.html`, html, {
      mime: "text/html",
      grant: false,
      text: sentinels[0],
    });
    await shell(...refusedStreamIntent(`file://${home}/cache/mob07b/hostile.html`, sentinels[1]));
    await shell(
      ...refusedStreamIntent(
        content.replace("https://localhost/_capacitor_content_/", "content://"),
        sentinels[2],
      ),
    );
    await shell(
      ...refusedStreamIntent(
        `content://0@${SHARE_SENDER_AUTHORITY}/mob07b-${tag}.html`,
        sentinels[3],
      ),
    );
    // The debug receiver logs one fixed outcome line per handled share (sendFromSender cleared the
    // log first). Waiting for all four makes the check deterministic: no refused request is still
    // in flight when the inbox is read, and a stored one fails here by count (sst-tp82 L6).
    const outcomes = await poll("an outcome for every refused share", async () => {
      const counted = shareOutcomes(await shell("logcat", "-d", "-s", `${SHARE_OUTCOME_TAG}:I`));
      return counted.refused + counted.stored >= sentinels.length && counted;
    });
    assert.deepEqual(outcomes, { refused: sentinels.length, stored: 0 });
    const control = `MOB-07b control ${tag}`;
    await shell(...sendIntent(control));
    await poll("control share in the inbox", async () => {
      const batches = await app.evaluate(PENDING);
      return (
        Array.isArray(batches) && batches.some((b) => b.items?.some((i) => i.text === control))
      );
    });
    const failures = checkRefusedShares(await app.evaluate(PENDING), control, sentinels);
    report.refusedShares = { failures };
    await assertShare(control);
    await clickText(app, "Discard batch");
    await poll("control batch discarded", async () => (await app.evaluate(PENDING))?.length === 0);
    assert.deepEqual(failures, []);
    return {
      refused: ["ungranted provider", "file://", "own provider", "other user"],
      control: true,
    };
  }
  // AUTHORED-BY Claude Opus 5.5
  const drivePreviewPath = () => `/drive/p/${Buffer.from(seed.resource).toString("base64url")}`;
  /**
   * sst-gths: a warm VIEW intent (implicit, through MainActivity's org.jeswr.suite.link filter)
   * opens its path in the running WebView. Hostile links whose host still matches the filter are
   * sent first and must open nothing; the control link follows through the same main-thread
   * onNewIntent queue (`am start -W` returns once each is delivered), so once the control lands,
   * the path trail since the reset may hold only the starting folder and the control. A link to another host must not
   * resolve to the app at all.
   */
  async function warmDeepLinkScenario() {
    const path = drivePreviewPath();
    await navigate("/drive/my/");
    await app.evaluate(
      `(sessionStorage.removeItem("__mob07bTrail"), window.__mob07bWarm = true, true)`,
    );
    const hostile = [
      "org.jeswr.suite.link://open//127.0.0.1:8443/",
      "org.jeswr.suite.link://user@open/signin",
      "org.jeswr.suite.link://open/drive/%2e%2e/signin",
      "org.jeswr.suite.link://open/signin#x",
    ];
    for (const link of hostile) {
      assert.equal(deepLinkPath(link), null);
      await shell(...viewIntent(link));
    }
    await assert.rejects(shell(...viewIntent(`org.jeswr.suite.link://evil.example${path}`)));
    const link = `${DEEP_LINK_PREFIX}${path}`;
    assert.equal(deepLinkPath(link), path);
    await shell(...viewIntent(link));
    const observed = await poll(
      "deep-linked Drive preview",
      () =>
        app.evaluate(`(() => {
          const text = document.querySelector('.drv-preview-text')?.textContent;
          return location.origin === 'https://localhost' && location.pathname.replace(/\\/$/, '') === ${JSON.stringify(path)}
            && text != null && { text, sameDocument: window.__mob07bWarm === true, trail: sessionStorage.getItem("__mob07bTrail") };
        })()`),
      60000,
    );
    const trail = JSON.parse(observed.trail ?? "[]").map((entry) => entry.replace(/\/$/, ""));
    const failures = [
      ...(observed.text === PRIVATE_BODY ? [] : ["Deep-linked preview body did not match"]),
      // The folder page may record its own path again; any other path came from a refused link.
      ...(trail.at(-1) === path && trail.every((entry) => entry === path || entry === "/drive/my")
        ? []
        : ["A refused deep link changed the page"]),
      ...(observed.sameDocument === true ? [] : ["A warm deep link reloaded the app"]),
    ];
    report.warmDeepLink = { failures };
    assert.deepEqual(failures, []);
    return { refused: hostile.length + 1, opened: "/drive/p/<ref>", sameOrigin: true };
  }
  /**
   * sst-gths: notification taps. The driver sends the intent SuitePushService and
   * PushRenewalReminder put in their PendingIntents and reads the native launch slot through the
   * real SuitePush bridge. This build has no push relay, so the suite's own PushLaunch never
   * consumes the slot; consumePushDestination and the router are covered by the suite's tests.
   */
  async function pushTapScenario() {
    const consume = `(async () => {
      const push = window.Capacitor?.Plugins?.SuitePush ?? window.Capacitor?.registerPlugin?.("SuitePush");
      const launch = (await push.consumeLaunchRoute()).launchRoute;
      return launch == null ? null : { route: launch.route ?? null, registrationId: launch.registrationId ?? null };
    })()`;
    const notifications = { route: "/notifications", registrationId: null };
    const before = await markDocument();
    assert.equal(await app.evaluate(consume), null, "The launch slot starts empty");
    const results = {};
    // An unknown registration falls back to /notifications; the renewal reminder opens it too.
    for (const [name, tap] of [
      ["unregistered", { registration: "e2e_unregistered", topic: 3 }],
      ["renewal", { renewal: true }],
    ]) {
      await shell(...pushTapIntent(tap));
      results[name] = await poll(
        `${name} push tap launch`,
        async () => (await app.evaluate(consume)) ?? false,
      );
    }
    // A forged registration id or topic records nothing: capture ran before `am start -W` returned.
    for (const tap of [
      { registration: "../notifications", topic: 3 },
      { registration: "e2e_unregistered", topic: 99 },
    ]) {
      await shell(...pushTapIntent(tap));
      results[`forged ${tap.topic}`] = await app.evaluate(consume);
    }
    const after = await app.evaluate(`window.__mob07bNav ?? null`);
    const failures = [
      ...(JSON.stringify(results.unregistered) === JSON.stringify(notifications)
        ? []
        : ["Unregistered tap did not fall back to /notifications"]),
      ...(JSON.stringify(results.renewal) === JSON.stringify(notifications)
        ? []
        : ["Renewal tap did not open /notifications"]),
      ...(results["forged 3"] === null && results["forged 99"] === null
        ? []
        : ["A forged push tap recorded a launch route"]),
      ...(after === before.id ? [] : ["A push tap reloaded the WebView"]),
    ];
    report.pushTap = { failures };
    assert.deepEqual(failures, []);
    return { taps: 4, fallback: "/notifications", sameDocument: true };
  }
  /**
   * sst-gths: a cold VIEW intent starts MainActivity at the deep-linked path (MainActivity.load).
   * Last, because it replaces the app process; the WebView socket is reconnected on a fresh port.
   */
  async function coldDeepLinkScenario() {
    const path = drivePreviewPath();
    app?.close();
    app = undefined;
    await shell("am", "force-stop", APP);
    await shell(...viewIntent(`${DEEP_LINK_PREFIX}${path}`));
    const socket = await poll("deep-linked app WebView socket", async () => {
      const pid = await shell("pidof", APP);
      return parseDevtoolsSockets(await shell("cat", "/proc/net/unix"), pid)[0];
    });
    app = await connect(
      9226,
      socket,
      (page) => page.type === "page" && page.url.startsWith("https://localhost/"),
    );
    const observed = await poll(
      "cold deep-linked route",
      () =>
        app.evaluate(`(() => location.origin === 'https://localhost' && location.pathname === ${JSON.stringify(path)}
          && document.readyState === 'complete' && !!document.querySelector('main')
          && { body: document.querySelector('.drv-preview-text')?.textContent ?? null })()`),
      60000,
    );
    // The account restored from the secure store should also read the body; recorded, not required.
    return {
      opened: "/drive/p/<ref>",
      sameOrigin: true,
      bodyMatches: observed.body === PRIVATE_BODY,
    };
  }
  /** No network, and no route to the pod server either: only the adb reverse led there. */
  async function networkOff() {
    if (reversed) {
      await adb(["reverse", "--remove", "tcp:8443"]);
      reversed = false;
    }
    airplane = true;
    await shell("cmd", "connectivity", "airplane-mode", "enable");
    return poll("airplane mode on", async () =>
      (await shell("settings", "get", "global", "airplane_mode_on")) === "1" ? "1" : false,
    );
  }
  async function networkOn() {
    await shell("cmd", "connectivity", "airplane-mode", "disable");
    await poll(
      "airplane mode off",
      async () => (await shell("settings", "get", "global", "airplane_mode_on")) === "0",
    );
    airplane = false;
    await adb(["reverse", "--no-rebind", "tcp:8443", "tcp:8443"]);
    reversed = true;
  }
  // AUTHORED-BY Claude Opus 5.6
  /** Started again without a network, the signed-in app still shows a file it opened before. */
  async function offlineCopyScenario() {
    const path = drivePreviewPath();
    await networkOff();
    app?.close();
    app = undefined;
    await shell("am", "force-stop", APP);
    await shell(...viewIntent(`${DEEP_LINK_PREFIX}${path}`));
    const socket = await poll("offline signed-in app WebView socket", async () => {
      const pid = await shell("pidof", APP);
      return parseDevtoolsSockets(await shell("cat", "/proc/net/unix"), pid)[0];
    });
    app = await connect(
      9227,
      socket,
      (page) => page.type === "page" && page.url.startsWith("https://localhost/"),
    );
    const body = await poll(
      "the saved copy of the private file",
      () => app.evaluate("document.querySelector('.drv-preview-text')?.textContent ?? null"),
      60000,
    );
    const onLine = await app.evaluate("navigator.onLine");
    await networkOn();
    assert.deepEqual({ onLine, exact: body === PRIVATE_BODY }, { onLine: false, exact: true });
    return { offline: true, exactBody: true };
  }
  /** MOB-P3c: a cold start with networking disabled reaches the sign-in card from the bundle. */
  async function offlineStartScenario() {
    const airplaneMode = await networkOff();
    app?.close();
    app = undefined;
    await shell("am", "force-stop", APP);
    assert.equal(await shell("pm", "clear", APP), "Success");
    await shell("am", "start", "-W", "-n", MAIN);
    const socket = await poll("offline app WebView socket", async () => {
      const pid = await shell("pidof", APP);
      return parseDevtoolsSockets(await shell("cat", "/proc/net/unix"), pid)[0];
    });
    app = await connect(
      9225,
      socket,
      (page) => page.type === "page" && page.url.startsWith("https://localhost/"),
    );
    await app.command("Page.enable");
    await app.command("Page.addScriptToEvaluateOnNewDocument", { source: CSP_RECORDER });
    await app.command("Page.navigate", { url: "https://localhost/" });
    report.offlineTrail = { failures: [] };
    const trailProbe = setInterval(() => {
      app
        ?.evaluate(`sessionStorage.getItem("__mob07bTrail")`)
        .then((value) => {
          if (typeof value === "string") report.offlineTrail.failures = [`trail ${value}`];
        })
        .catch(() => {});
    }, 2000);
    const signIn = await poll(
      // From `/` with no account the app opens sign-in by itself. The static card precedes
      // hydration; wait for the offline notice hydration adds.
      "offline sign-in card and offline notice",
      () =>
        app.evaluate(`(() => {
          const form = document.querySelector('form[aria-label="Sign in with your account ID"]');
          const offlineNotice = [...document.querySelectorAll('[role="status"]')].some((p) => p.textContent.trim() === "You're offline. Connect to sign in.");
          return /^\\/signin\\/?$/.test(location.pathname) && !!form && offlineNotice && {
            form: !!form,
            offlineNotice,
            path: location.pathname,
            online: navigator.onLine,
            updateScreen: !!document.querySelector('.native-update'),
            violations: window.__mob07bCsp ?? null,
          };
        })()`),
      60000,
    ).finally(() => clearInterval(trailProbe));
    report.offlineTrail = undefined;
    // Real network-down evidence from the page itself: an outside origin and the pod server
    // (whose only route, the adb reverse, is gone) must both be unreachable.
    const fetchOutcome = (url) =>
      app.evaluate(
        `fetch(${JSON.stringify(url)}, { mode: 'no-cors', cache: 'no-store', credentials: 'omit' })
          .then(() => 'reached', () => 'failed')`,
        20000,
      );
    const externalFetch = await fetchOutcome("https://example.com/");
    const podFetch = await fetchOutcome(`${ORIGIN}/`);
    const reverseList = await adb(["reverse", "--list"]);
    const failures = [
      ...checkOfflineStart({
        airplaneMode,
        reverseRemoved: !reverseList.includes("tcp:8443"),
        onLine: signIn.online,
        externalFetch,
        podFetch,
        startPath: signIn.path,
        webIdForm: signIn.form === true,
        updateScreen: signIn.updateScreen,
        offlineNotice: signIn.offlineNotice === true,
      }),
      ...checkNoViolations(signIn.violations, "the offline cold start"),
    ];
    report.offlineStart = { failures, navigatorOnLine: signIn.online, externalFetch, podFetch };
    // Back online for sign-in: airplane mode off, the pod server's reverse restored.
    await networkOn();
    await navigate("/signin");
    assert.deepEqual(failures, []);
    return { offline: true, freshAppData: true, signInCard: true, navigatorOnLine: false };
  }
  async function loginScenario() {
    await poll("WebID input", () =>
      app.evaluate(`(() => {
      const input = document.querySelector('form[aria-label="Sign in with your account ID"] input');
      // :disabled also covers a disabled ancestor fieldset (the shell disables it while loading).
      if (!input || input.matches(':disabled')) return false;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(seed.account.webId)});
      input.dispatchEvent(new Event('input', { bubbles: true })); return true;
    })()`),
    );
    // Opt-in, pre-credential capture: which discovery step a stalled sign-in reached.
    app.requests = new Map();
    app.exceptions = [];
    await app.command("Network.enable").catch(() => {});
    await app.command("Runtime.enable").catch(() => {});
    await clickText(app, "Continue");
    await poll(
      "real Custom Tab",
      async () => {
        const activities = await shell("dumpsys", "activity", "activities");
        return (
          activities.includes("com.android.chrome") && activities.includes("CustomTabActivity")
        );
      },
      60000,
    );
    browser = await connect(
      9224,
      "chrome_devtools_remote",
      (page) => page.type === "page" && page.url.startsWith(`${ORIGIN}/`),
    );
    login.customTab = true;
    // Stop capture before any credential or token can reach the app WebView.
    app.requests = undefined;
    app.exceptions = undefined;
    await poll("CSS password form", () =>
      browser.evaluate(
        `!!document.querySelector('#email') && !!document.querySelector('#password')`,
      ),
    );
    // Credentials enter only the system browser's actual CSS form, never the app WebView.
    await browser.evaluate(`(() => {
      for (const [id, value] of ${JSON.stringify([
        ["email", seed.account.email],
        ["password", seed.account.password],
      ])}) {
        const input = document.getElementById(id); input.value = value;
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
      } return true;
    })()`);
    await clickText(browser, "Log in");
    login.passwordSubmitted = true;
    await clickText(browser, "Authorize");
    login.consentSubmitted = true;
    await poll(
      "scheme callback and signed-in account",
      async () => {
        server.send({ kind: "evidence" });
        return serverEvidence.schemeCallback && (await accountVisible());
      },
      90000,
    );
    login.schemeCallback = true;
    login.signedInAccount = true;
    assert(serverEvidence.clientDocumentReads > 0, "CSS must dereference the client document");
    return { ...login, clientDocumentDereferenced: true };
  }
  async function privateReadScenario() {
    const response = await fetch(seed.resource, { signal: AbortSignal.timeout(15000) });
    await response.arrayBuffer();
    assert([401, 403].includes(response.status));
    // Drive's production preview uses the current PodSession.fetch via client.read().
    await navigate(`/drive/p/${Buffer.from(seed.resource).toString("base64url")}`);
    const body = await poll(
      "authenticated Drive preview body",
      () => app.evaluate("document.querySelector('.drv-preview-text')?.textContent ?? null"),
      60000,
    );
    assert.deepEqual(checkPrivateRead(login, response.status, body, PRIVATE_BODY), []);
    return {
      anonymousStatus: response.status,
      exactBody: true,
      bodyBytes: Buffer.byteLength(body),
      observation: "Drive .drv-preview-text via PodSession.fetch",
    };
  }
  async function pdfScenario() {
    // A new document with the CSP recorder installed before the first script. The viewer
    // is a different UID and receives no URI or bytes from adb.
    const path = `/drive/p/${Buffer.from(seed.pdf.resource).toString("base64url")}`;
    await navigate(path);
    const preview = `(() => {
      const panel = document.querySelector("[data-drive-preview] .drv-state");
      return panel?.querySelector("h2")?.textContent === ${JSON.stringify(PDF_NAME)}
        && [...panel.querySelectorAll("button")].some(b => b.textContent.trim() === "Open PDF"
          && !b.matches(":disabled") && b.getClientRects().length);
    })()`;
    await poll("Drive PDF preview", () => app.evaluate(preview), 60000);
    const before = await markDocument();
    lastWait = "isolate external PDF viewer";
    report.pdfViewer = {};
    const receipt = await androidViewerReceipt(
      shell,
      () => clickText(app, "Open PDF"),
      poll,
      report.pdfViewer,
    );
    await poll("Drive after external PDF viewer", () => app.evaluate(preview));
    const observed = await app.evaluate(`({
      openPdf: ${preview}, frames: document.querySelectorAll("iframe,frame").length,
      sameDocument: location.pathname === ${JSON.stringify(path)} &&
        window.__mob07bNav === ${JSON.stringify(before.id)},
      csp: document.querySelector('meta[http-equiv="Content-Security-Policy" i]')?.content,
      violations: window.__mob07bCsp
    })`);
    const failures = [
      ...checkBundledCsp(observed.csp),
      ...checkPdfHandoff("android", seed.pdf, { ...receipt, ...observed }),
    ];
    report.pdf = {
      failures,
      violations: Array.isArray(observed.violations) ? observed.violations.length : null,
      frameViolations: Array.isArray(observed.violations)
        ? observed.violations.filter((item) => /^frame-src\b/.test(item)).length
        : null,
      frames: observed.frames,
    };
    assert.deepEqual(failures, []);
    return {
      viewer: "ACTION_VIEW",
      readOnly: true,
      decodedPages: 1,
      bytes: seed.pdf.size,
      sha256Matched: true,
      violations: observed.violations,
      frames: observed.frames,
    };
  }
  async function textShareScenario() {
    const text = `MOB-07 text ${randomUUID()} 'quoted' & $literal;`;
    await shell(...sendIntent(text));
    const observed = await assertShare(text);
    await clickText(app, "Discard batch");
    await poll("text batch discarded", () =>
      app.evaluate(`!document.querySelector('[aria-label="Shared items"]')`),
    );
    return observed;
  }
  async function fileShareScenario() {
    // Not a UUID: the logcat redaction drops every line that holds one.
    const name = `mob07-${randomBytes(6).toString("hex")}.pdf`;
    // A random length, so the byte count on the share screen can only come from this file.
    const bytes = Buffer.from(
      `%PDF-1.4\nMOB-07 incoming file ${"x".repeat(randomInt(1, 400))}\n%%EOF\n`,
    );
    await shell("logcat", "-c");
    lastWait = "file share from the sender app";
    // The sender writes the file into its own storage, shares it through its own provider and
    // finishes. The suite can read it only with the grant on the sender's intent.
    await shell(...senderIntent(name, bytes));
    // The sender logs one fixed line for either outcome; its exceptions never reach `am`.
    share.senderStarted = await poll("sender app outcome", async () => {
      const log = await shell("logcat", "-d", "-s", "SuiteShareSender:I");
      if (log.includes("share failed")) return "failed";
      return log.includes("share started") && "started";
    });
    assert.equal(share.senderStarted, "started", "The sender app must start the share");
    const observed = await assertShare(`${name}\napplication/pdf · ${bytes.length} bytes`);
    await clickText(app, "Discard batch");
    await poll("file batch discarded", () =>
      app.evaluate(`!document.querySelector('[aria-label="Shared items"]')`),
    );
    return { ...observed, sender: SHARE_SENDER, bytes: bytes.length };
  }
  try {
    await scenario("Seed private CSS pod and local mobile Client ID Document", seedScenario);
    if (process.argv.includes("--seed-only")) {
      report.status = "seed-only";
      return;
    }
    await scenario("Build separate real-suite bundled debug APK", buildScenario);
    await scenario("Install and launch on disposable emulator", emulatorScenario);
    await scenario(
      "Bundled origin: secure-context features and build-time CSP",
      bundledOriginScenario,
    );
    // These need no session, so they run before sign-in: a sign-in failure cannot hide them.
    await scenario("Hostile local files stay inert at the bundled origin", hostileFilesScenario);
    await scenario("Offline cold start reaches the sign-in card", offlineStartScenario);
    await scenario("Native sign-in through Custom Tab and scheme callback", loginScenario);
    await scenario("Anonymous denial and exact authenticated Drive read", privateReadScenario);
    await scenario(
      "Client navigation from the Drive deep link under the CSP",
      clientNavigationScenario,
    );
    await scenario("Drive Open PDF reaches a read-only external viewer", pdfScenario);
    await scenario("ACTION_SEND text reaches signed-in share screen", textShareScenario);
    await scenario("ACTION_SEND readable file reaches signed-in share screen", fileShareScenario);
    await scenario("Hostile staged share stays inert in the inbox", hostileShareScenario);
    await scenario("Hostile share sources are refused whole", refusedSharesScenario);
    await scenario("Warm VIEW deep link opens only its validated path", warmDeepLinkScenario);
    await scenario("Notification tap intents reach the native launch slot", pushTapScenario);
    await scenario("Cold VIEW deep link starts at its path", coldDeepLinkScenario);
    await scenario("Offline cold start shows a file read before", offlineCopyScenario);
    report.status = reportStatus(report.steps);
  } catch {
    report.status = "failed";
    process.exitCode = 1;
  } finally {
    report.cleanup = { status: report.pdfViewer?.restored === false ? "failed" : "passed" };
    if (emulatorVerified) {
      if (report.status === "failed")
        await collectLogcat(serial, [seed?.account.email ?? "", seed?.account.password ?? ""]);
      for (const client of [app, browser]) client?.close();
      const cleanups = [
        () => shell("am", "force-stop", APP),
        () => shell("am", "force-stop", CHROME),
        () => shell("am", "clear-debug-app"),
        () => shell("rm", "-f", "/data/local/tmp/chrome-command-line"),
        () => shell("rm", "-f", "/data/local/tmp/webview-command-line"),
        ...forwards.map((port) => () => adb(["forward", "--remove", `tcp:${port}`])),
        ...(reversed ? [() => adb(["reverse", "--remove", "tcp:8443"])] : []),
        ...(senderInstalled ? [() => adb(["uninstall", SHARE_SENDER])] : []),
        ...(hostileStaged
          ? [
              () =>
                shell(
                  "run-as",
                  APP,
                  "rm",
                  "-rf",
                  "cache/mob07b",
                  "cache/pdf-preview/mob07b-hostile.html",
                ),
            ]
          : []),
        ...(airplane ? [() => shell("cmd", "connectivity", "airplane-mode", "disable")] : []),
      ];
      for (const cleanup of cleanups) {
        try {
          await cleanup();
        } catch {
          report.cleanup.status = "failed";
          report.status = "failed";
          process.exitCode = 1;
        }
      }
    }
    if (server && server.exitCode === null) {
      stoppingServer = true;
      server.kill("SIGTERM");
      await Promise.race([new Promise((resolve) => server.once("exit", resolve)), delay(10000)]);
      if (server.exitCode === null) server.kill("SIGKILL");
    }
    report.finishedAt = new Date().toISOString();
    await mkdir(artifacts, { recursive: true });
    await writeFile(
      join(artifacts, "report-real-suite.json"),
      `${JSON.stringify(report, null, 2)}\n`,
    );
    console.log(`MOB-07: ${report.status}`);
  }
}

async function main() {
  if (process.argv.includes("--collect-logcat")) {
    // Preserve the driver's diagnostics, redacted with this run's exact disposable secrets.
    if (await readFile(join(artifacts, "logcat-real-suite.txt")).catch(() => null)) return;
    return collectLogcat(process.env.ANDROID_SERIAL);
  }
  if (process.argv[2] === "--server") {
    const { serveChild } = await import("./real-suite-server.mjs");
    return serveChild(process.argv[3]);
  }
  if (process.argv[2] === "--trusted") return trustedRun(process.argv[3]);
  const tlsDir = await mkdtemp(join(tmpdir(), "mob07-"));
  try {
    await execute(
      "openssl",
      [
        "req",
        "-x509",
        "-newkey",
        "rsa:2048",
        "-nodes",
        "-days",
        "2",
        "-subj",
        "/CN=localhost",
        "-addext",
        "subjectAltName=DNS:localhost,IP:127.0.0.1",
        "-keyout",
        join(tlsDir, "localhost.key"),
        "-out",
        join(tlsDir, "localhost.crt"),
      ],
      { timeout: 30000 },
    );
    const child = fork(
      fileURLToPath(import.meta.url),
      ["--trusted", tlsDir, ...process.argv.slice(2)],
      {
        env: { ...process.env, NODE_EXTRA_CA_CERTS: join(tlsDir, "localhost.crt") },
        stdio: "inherit",
      },
    );
    process.exitCode = await new Promise((resolve) => {
      child.once("error", () => resolve(1));
      child.once("exit", (code) => resolve(code ?? 1));
    });
  } finally {
    await rm(tlsDir, { recursive: true, force: true });
  }
}

await main().catch(() => {
  console.error("MOB-07 harness setup failed (sensitive diagnostics suppressed)");
  process.exitCode = 1;
});
