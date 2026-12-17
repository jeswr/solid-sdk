// AUTHORED-BY Codex GPT-6
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { quoteAndroidShell } from "../e2e/checks.ts";
import {
  CLIENT_ID,
  checkPrivateRead,
  checkShare,
  checkShareSlices,
  DEEP_LINK_PREFIX,
  deepLinkPath,
  isCssClientDocumentRead,
  type LoginEvidence,
  ORIGIN,
  pushTapIntent,
  REAL_SUITE_STEPS,
  redactLogcat,
  reportStatus,
  SHARE_SENDER,
  SHARE_SENDER_AUTHORITY,
  senderIntent,
  sendIntent,
  serverExitLabel,
  viewIntent,
} from "../e2e/real-suite-checks.ts";

const login: LoginEvidence = {
  customTab: true,
  passwordSubmitted: true,
  consentSubmitted: true,
  schemeCallback: true,
  signedInAccount: true,
};
const body = 'Private\n"exact" café\n';

describe("real-suite authentication evidence", () => {
  test.each([401, 403])("requires anonymous denial (%i) and exact body", (status) => {
    expect(checkPrivateRead(login, status, body, body)).toEqual([]);
  });
  test.each([200, 302, 404, 500])("rejects vacuous privacy proof (%i)", (status) => {
    expect(checkPrivateRead(login, status, body, body)).toContain("Resource was not private");
  });
  test.each([
    undefined,
    null,
    "",
    body.trim(),
    `${body}extra`,
  ])("rejects a missing/different preview", (observed) => {
    expect(checkPrivateRead(login, 401, observed, body)).not.toEqual([]);
  });
  test.each(Object.keys(login) as (keyof LoginEvidence)[])("cannot omit %s", (key) => {
    expect(checkPrivateRead({ ...login, [key]: false }, 401, body, body)).toContain(
      `Missing native login evidence: ${key}`,
    );
  });
  test("missing evidence fields also fail closed", () => {
    expect(checkPrivateRead({} as LoginEvidence, 401, body, body)).toHaveLength(5);
  });
  test("partial, running, deferred and timed-out reports never pass", () => {
    expect(REAL_SUITE_STEPS).toBe(17);
    const passed = Array.from({ length: REAL_SUITE_STEPS }, () => ({ status: "passed" }));
    expect(reportStatus(passed)).toBe("passed");
    expect(reportStatus([])).toBe("failed");
    expect(reportStatus(passed.slice(1))).toBe("failed");
    for (const status of ["running", "failed", "deferred", "timeout"])
      expect(reportStatus([...passed.slice(1), { status }])).toBe("failed");
  });
});

describe("real Android share intents and DOM observations", () => {
  test("requires the exact bounded prefix and short EOF read from native intake", () => {
    const source = Buffer.from("0123456789abcdefghijklmnopqrstuv");
    const head = { data: Buffer.from("0123456789abcdef").toString("base64"), eof: false };
    const tail = { data: Buffer.from("stuv").toString("base64"), eof: true };
    expect(checkShareSlices(source, { head, tail })).toEqual([]);
    for (const change of [
      { head: { ...head, eof: true } },
      { head: { ...head, data: source.toString("base64") } },
      { tail: { ...tail, data: head.data } },
      { tail: { ...tail, eof: false } },
      { tail: {} },
    ])
      expect(checkShareSlices(source, { head, tail, ...change })).toHaveLength(1);
  });
  test("preserves text as a single shell argument", () => {
    const text = "quotes ' \" & $literal; `command`";
    const args = sendIntent(text);
    expect(args[args.indexOf("android.intent.extra.TEXT") + 1]).toBe(text);
    // A POSIX shell (the device runs `adb shell` through one) splits the quoted command line back
    // into exactly these arguments, with no expansion (sst-xwv4).
    // A normal file also works on hosts where Node's child-process pipes require a socket.
    const dir = mkdtempSync(join(tmpdir(), "mobile-shell-"));
    try {
      const output = join(dir, "argv");
      execFileSync(
        "sh",
        ["-c", `printf '%s\\0' ${args.map(quoteAndroidShell).join(" ")} > "$1"`, "sh", output],
        { stdio: "inherit" },
      );
      expect(readFileSync(output, "utf8").split("\0").slice(0, -1)).toEqual(args);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    expect(args).toContain("android.intent.action.SEND");
    expect(args).not.toContain("--eu");
  });
  test("asks the sender app to share a named PDF and never names a URI itself", () => {
    const bytes = Buffer.from("%PDF-1.4\nfile\n");
    const args = senderIntent("mob07-a1.pdf", bytes);
    expect(args.slice(0, 4)).toEqual(["am", "start", "-n", `${SHARE_SENDER}/.SendActivity`]);
    expect(args.slice(args.indexOf("name") - 1, args.indexOf("name") + 2)).toEqual([
      "--es",
      "name",
      "mob07-a1.pdf",
    ]);
    expect(Buffer.from(args.at(-1) as string, "base64").equals(bytes)).toBe(true);
    // The grant must come from the sender's own startActivity, not from the shell.
    expect(args).not.toContain("--grant-read-uri-permission");
    expect(args.join(" ")).not.toContain("content://");
    expect(args.join(" ")).not.toContain("org.jeswr.suite/.ShareReceiverActivity");
  });
  test.each([
    "../escape.pdf",
    "a/b.pdf",
    "name.txt",
    ".hidden.pdf",
    "a..b.pdf",
    "spaced name.pdf",
    "quote'.pdf",
    "",
  ])("rejects the file name %j", (name) => {
    expect(() => senderIntent(name, Buffer.from("x"))).toThrow();
  });
  test("rejects an empty or oversized file", () => {
    expect(() => senderIntent("a.pdf", new Uint8Array(0))).toThrow();
    expect(() => senderIntent("a.pdf", new Uint8Array(64 * 1024 + 1))).toThrow();
    expect(() => senderIntent("a.pdf", new Uint8Array(64 * 1024))).not.toThrow();
  });
  test("requires one exact item on the signed-in share route", () => {
    const observed = {
      path: "/share/",
      heading: "Save to Suite",
      sessionReady: true,
      items: [body],
    };
    expect(checkShare(observed, body)).toEqual([]);
    for (const change of [
      { path: "/signin" },
      { heading: "Other screen" },
      { sessionReady: false },
      { items: [] },
      { items: [body, body] },
      { items: [body.trim()] },
    ])
      expect(checkShare({ ...observed, ...change }, body)).not.toEqual([]);
  });
});

describe("logcat redaction (sst-hrfd)", () => {
  test("drops lines that still name credentials or hold this run's secrets", () => {
    const privateLines = [
      "Authorization: DPoP credential",
      "refresh_token credential",
      "password=credential",
      "eyJheader.payload.signature",
      "disposable-password",
      "private@example.com",
      "bare code=abc outside a URL",
    ];
    const redacted = redactLogcat(["AndroidRuntime: stack frame", ...privateLines].join("\n"), [
      "disposable-password",
      "private@example.com",
    ]);
    expect(redacted.split("\n")[0]).toBe("AndroidRuntime: stack frame");
    expect(redacted.split("\n").slice(1)).toEqual(
      privateLines.map(() => "[redacted sensitive log line]"),
    );
  });
  test("keeps URL lines but strips queries, fragments and userinfo", () => {
    const input = [
      "ActivityTaskManager: START dat=org.jeswr.suite:/oauth/callback?code=sensitive&state=state flg=0x1",
      "chromium: loading https://127.0.0.1:8443/.oidc/auth?state=sensitive#frag done",
      "Capacitor: navigating to https://localhost/drive/f/#private-fragment",
      "WebView: https://user:pass@127.0.0.1:8443/x",
      "Capacitor: plain https://localhost/drive/my",
    ];
    expect(redactLogcat(input.join("\n")).split("\n")).toEqual([
      "ActivityTaskManager: START dat=org.jeswr.suite:/oauth/callback[query redacted] flg=0x1",
      "chromium: loading https://127.0.0.1:8443/.oidc/auth[query redacted] done",
      "Capacitor: navigating to https://localhost/drive/f/[query redacted]",
      "WebView: https://127.0.0.1:8443/x",
      "Capacitor: plain https://localhost/drive/my",
    ]);
  });
  test("masks UUIDs instead of dropping their lines", () => {
    const line =
      "Capacitor/Console: read https://127.0.0.1:8443/mob07-0f1e2d3c-4b5a-6978-8a9b-0c1d2e3f4a5b/mob07-private.txt";
    expect(redactLogcat(line)).toBe(
      "Capacitor/Console: read https://127.0.0.1:8443/mob07-[uuid]/mob07-private.txt",
    );
    expect(redactLogcat("pid 12 task 4B5A6978-0F1E-2D3C-8A9B-0C1D2E3F4A5B")).toBe(
      "pid 12 task [uuid]",
    );
  });
  test("a secret is matched before UUID masking hides it", () => {
    const email = "mob07-0f1e2d3c-4b5a-6978-8a9b-0c1d2e3f4a5b@example.com";
    expect(redactLogcat(`login ${email}`, [email])).toBe("[redacted sensitive log line]");
  });
});

describe("real-suite server evidence and lifecycle", () => {
  test("only CSS's node-fetch user agent counts as a client document read (sst-vum9)", () => {
    expect(isCssClientDocumentRead("node-fetch/1.0 (+https://github.com/bitinn/node-fetch)")).toBe(
      true,
    );
    for (const agent of [
      undefined,
      "",
      "node",
      "undici",
      "Mozilla/5.0 (Linux; Android 15; wv) AppleWebKit/537.36 Chrome/131 Mobile Safari/537.36",
      ["node-fetch/1.0"],
    ])
      expect(isCssClientDocumentRead(agent)).toBe(false);
  });
  test("an unexpected server exit gets a fixed label with code or signal only (sst-agvy)", () => {
    expect(serverExitLabel(1, null)).toBe("Pod server exited unexpectedly (code 1)");
    expect(serverExitLabel(null, "SIGSEGV")).toBe("Pod server exited unexpectedly (SIGSEGV)");
    expect(serverExitLabel(null, "not a signal\nsecret")).toBe(
      "Pod server exited unexpectedly (unknown status)",
    );
  });
  test("the constants match the client document path the suite serves", () => {
    expect(CLIENT_ID).toBe(`${ORIGIN}/.well-known/solid-client-id-mobile.jsonld`);
  });
  test("the driver loads CSS only in --server mode (sst-xk0w)", () => {
    const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
    const driver = read("../e2e/android-real-suite.mjs");
    // No static import of the server module: --collect-logcat must survive a CSS load failure.
    expect(driver).not.toMatch(/^import[^;]*real-suite-server\.mjs/m);
    expect(driver).toMatch(/await import\("\.\/real-suite-server\.mjs"\)/);
    // The checks module the driver imports statically loads no server code.
    const checks = read("../e2e/real-suite-checks.ts");
    expect(checks).not.toMatch(/^import\b/m);
    expect(checks).not.toMatch(/createRequire|require\(|import\(/);
  });
  test("the driver clears sign-in diagnostics between scenarios and removes the export (sst-32ta)", () => {
    const driver = readFileSync(new URL("../e2e/android-real-suite.mjs", import.meta.url), "utf8");
    const scenario = driver.slice(driver.indexOf("async function scenario("));
    expect(scenario.slice(0, scenario.indexOf("try {"))).toContain(
      "delete document.documentElement.dataset.signInFailure",
    );
    const build = driver.slice(driver.indexOf("async function buildScenario("));
    const cleanup = build.slice(
      build.indexOf("} finally {"),
      build.indexOf("async function emulatorScenario"),
    );
    for (const path of [
      '"apps/suite/www"',
      '"www-bundled"',
      '"android/app/src/main/assets/public"',
    ])
      expect(cleanup).toContain(path);
  });
  test("the driver surfaces a server exit in poll and scenario diagnostics (sst-agvy)", () => {
    const driver = readFileSync(new URL("../e2e/android-real-suite.mjs", import.meta.url), "utf8");
    expect(driver).toMatch(/if \(serverExit\) throw new Error\(serverExit\)/);
    expect(driver).toMatch(/if \(!stoppingServer\) serverExit = serverExitLabel\(code, signal\)/);
  });
});

describe("test-only share sender project", () => {
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
  const sender = "../e2e/share-sender";
  const manifest = read(`${sender}/src/main/AndroidManifest.xml`);
  test("uses the Android Gradle plugin version of the shipped project", () => {
    const shipped = /com\.android\.tools\.build:gradle:([\d.]+)/.exec(
      read("../android/build.gradle"),
    );
    const test = /id 'com\.android\.application' version '([\d.]+)'/.exec(
      read(`${sender}/build.gradle`),
    );
    expect(shipped?.[1]).toBeTruthy();
    expect(test?.[1]).toBe(shipped?.[1]);
  });
  test("has the package and authority the driver names", () => {
    expect(read(`${sender}/build.gradle`)).toContain(`applicationId "${SHARE_SENDER}"`);
    expect(manifest).toContain(`android:authorities="${SHARE_SENDER_AUTHORITY}"`);
    expect(
      read(`${sender}/src/main/java/org/jeswr/suite/e2e/sharesender/SharedFiles.java`),
    ).toContain(`AUTHORITY = "${SHARE_SENDER_AUTHORITY}"`);
  });
  test("keeps its provider private, so only the intent's grant lets the suite read", () => {
    const provider = /<provider[^>]*>/.exec(manifest)?.[0] ?? "";
    expect(provider).toContain('android:exported="false"');
    expect(provider).toContain('android:grantUriPermissions="true"');
    expect(manifest).not.toContain("uses-permission");
  });
  test("is not part of the shipped Android project", () => {
    for (const file of ["../android/settings.gradle", "../android/app/build.gradle"])
      expect(read(file)).not.toContain("share-sender");
    expect(read("../android/app/src/main/AndroidManifest.xml")).not.toContain("sharesender");
  });
});

// AUTHORED-BY Claude Opus 5.5
describe("deep links and push taps (sst-gths)", () => {
  const vectors = JSON.parse(
    readFileSync(new URL("./vectors/deep-links.json", import.meta.url), "utf8"),
  ) as { appUrl: string; cases: [string, string | null][] };

  test("mirrors DeepLink.path on the shared vectors", () => {
    expect(vectors.cases.length).toBeGreaterThan(20);
    for (const [link, expected] of vectors.cases)
      expect([link, deepLinkPath(link)]).toEqual([link, expected]);
    const long = `${DEEP_LINK_PREFIX}/`.padEnd(2048, "a");
    expect(deepLinkPath(long)).toBe(long.slice(DEEP_LINK_PREFIX.length));
    expect(deepLinkPath(`${long}a`)).toBeNull();
  });

  test("the manifest filter and DeepLink agree on the scheme and host", () => {
    const manifest = readFileSync(
      new URL("../android/app/src/main/AndroidManifest.xml", import.meta.url),
      "utf8",
    );
    const java = readFileSync(
      new URL("../android/app/src/main/java/org/jeswr/suite/DeepLink.java", import.meta.url),
      "utf8",
    );
    expect(manifest).toContain(
      '<data android:scheme="org.jeswr.suite.link" android:host="open" />',
    );
    expect(manifest).not.toContain("android:autoVerify");
    expect(java).toContain('SCHEME = "org.jeswr.suite.link"');
    expect(java).toContain('HOST = "open"');
    expect(DEEP_LINK_PREFIX).toBe("org.jeswr.suite.link://open");
  });

  test("builds an implicit VIEW intent that the device shell quotes as one argument", () => {
    const link = `${DEEP_LINK_PREFIX}/chat/r/a?x=1&y=$(id)`;
    const args = viewIntent(link);
    expect(args.slice(0, 9)).toEqual([
      "am",
      "start",
      "-W",
      "-a",
      "android.intent.action.VIEW",
      "-c",
      "android.intent.category.BROWSABLE",
      "-d",
      link,
    ]);
    expect(args.at(-1)).toBe("org.jeswr.suite");
    expect(args).not.toContain("-n");
    expect(quoteAndroidShell(link)).toBe(`'${link}'`);
    // Hostile links are still sent (the shell must refuse them), but only printable ones.
    expect(viewIntent("org.jeswr.suite.link://evil.example/")).toContain(
      "org.jeswr.suite.link://evil.example/",
    );
    for (const bad of ["https://localhost/", "org.jeswr.suite.link://open/a b", "x"])
      expect(() => viewIntent(bad)).toThrow();
  });

  test("builds the notification tap intent the push service sends", () => {
    expect(pushTapIntent({ registration: "reg_1", topic: 3 })).toEqual([
      "am",
      "start",
      "-W",
      "-n",
      "org.jeswr.suite/.MainActivity",
      "-f",
      "0x24000000",
      "-d",
      "suite-push:suite-generic",
      "--es",
      "suitePushRegistration",
      "reg_1",
      "--ei",
      "suitePushTopic",
      "3",
    ]);
    expect(pushTapIntent({ renewal: true }).slice(-4)).toEqual([
      "suite-push:renewal",
      "--ez",
      "suitePushRenewal",
      "true",
    ]);
    const service = readFileSync(
      new URL(
        "../android/app/src/main/java/org/jeswr/suite/SuitePushService.java",
        import.meta.url,
      ),
      "utf8",
    );
    // 0x24000000 = FLAG_ACTIVITY_CLEAR_TOP | FLAG_ACTIVITY_SINGLE_TOP, the service's own flags.
    expect(0x04000000 | 0x20000000).toBe(0x24000000);
    expect(service).toContain("Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP");
    expect(service).toContain(
      'putExtra("suitePushRegistration", registration).putExtra("suitePushTopic", topic)',
    );
  });
});
