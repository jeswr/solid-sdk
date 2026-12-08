// AUTHORED-BY Codex GPT-6
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { quoteAndroidShell } from "../e2e/checks.ts";
import {
  checkPrivateRead,
  checkShare,
  type LoginEvidence,
  REAL_SUITE_STEPS,
  redactLogcat,
  reportStatus,
  SHARE_SENDER,
  SHARE_SENDER_AUTHORITY,
  senderIntent,
  sendIntent,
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
    const passed = Array.from({ length: REAL_SUITE_STEPS }, () => ({ status: "passed" }));
    expect(reportStatus(passed)).toBe("passed");
    expect(reportStatus([])).toBe("failed");
    expect(reportStatus(passed.slice(1))).toBe("failed");
    for (const status of ["running", "failed", "deferred", "timeout"])
      expect(reportStatus([...passed.slice(1), { status }])).toBe("failed");
  });
});

describe("real Android share intents and DOM observations", () => {
  test("preserves text as a single shell argument", () => {
    const text = "quotes ' \" & $literal; `command`";
    const args = sendIntent(text);
    expect(args[args.indexOf("android.intent.extra.TEXT") + 1]).toBe(text);
    expect(args.map(quoteAndroidShell).join(" ")).toContain(quoteAndroidShell(text));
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

test("diagnostics drop credentials, protocol URLs, callback codes and token lines", () => {
  const privateLines = [
    "dat=org.jeswr.suite:/oauth/callback?code=sensitive&state=state",
    "loading https://localhost:8443/.oidc/auth?state=sensitive",
    "Authorization: DPoP credential",
    "refresh_token credential",
    "password=credential",
    "eyJheader.payload.signature",
    "disposable-password",
    "private@example.com",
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
