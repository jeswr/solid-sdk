// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// Fixed run constants live here, not in real-suite-server.mjs, so the driver (and its
// --collect-logcat mode) can import them without loading the Community Solid Server (sst-xk0w).
// An IP-literal host, not localhost: bundled builds refuse every localhost origin other than the
// app's own https://localhost (SuiteWebViewClient.isOtherLocalOrigin), so CSS cannot share the name.
export const ORIGIN = "https://127.0.0.1:8443";
export const CLIENT_ID = `${ORIGIN}/.well-known/solid-client-id-mobile.jsonld`;
export const PRIVATE_BODY = 'MOB-07 private resource\nExact bytes: quotes " and unicode café.\n';

/**
 * Whether a client identifier document read came from CSS itself (sst-vum9). CSS 7.2 dereferences
 * client identifiers with cross-fetch, whose Node ponyfill is node-fetch 2 and sends its fixed
 * user agent; a browser, WebView or the harness's own undici fetch sends another one.
 */
export function isCssClientDocumentRead(userAgent: unknown): boolean {
  return typeof userAgent === "string" && userAgent.startsWith("node-fetch/");
}

/** Evidence contains public observations only, never protocol messages or credentials. */
export interface LoginEvidence {
  customTab: boolean;
  passwordSubmitted: boolean;
  consentSubmitted: boolean;
  schemeCallback: boolean;
  signedInAccount: boolean;
}

export function checkPrivateRead(
  login: LoginEvidence,
  anonymousStatus: number,
  body: unknown,
  expected: string,
): string[] {
  const keys: (keyof LoginEvidence)[] = [
    "customTab",
    "passwordSubmitted",
    "consentSubmitted",
    "schemeCallback",
    "signedInAccount",
  ];
  const failures = keys
    .filter((key) => login[key] !== true)
    .map((key) => `Missing native login evidence: ${key}`);
  if (![401, 403].includes(anonymousStatus)) failures.push("Resource was not private");
  if (typeof body !== "string" || body !== expected)
    failures.push("Authenticated preview body did not match exactly");
  return failures;
}

export function sendIntent(text: string): string[] {
  return [
    "am",
    "start",
    "-W",
    "-a",
    "android.intent.action.SEND",
    "-t",
    "text/plain",
    "--es",
    "android.intent.extra.TEXT",
    text,
    "-n",
    "org.jeswr.suite/.ShareReceiverActivity",
  ];
}

/** The test-only sender app (e2e/share-sender). adb cannot hand another app a readable file. */
export const SHARE_SENDER = "org.jeswr.suite.e2e.sharesender";
export const SHARE_SENDER_AUTHORITY = `${SHARE_SENDER}.files`;

/**
 * Asks the sender app to share one PDF with the suite from its own provider. `am start` cannot
 * do this itself: a read grant it attaches comes from the shell, which holds no grantable access
 * to a MediaStore row, so the suite's read is refused.
 */
export interface SenderOptions {
  /** MIME type the sender's provider reports (default application/pdf). */
  mime?: string;
  /** Display name the provider reports; MOB-07b sends a traversal-bearing one. */
  display?: string;
  /** false: share without FLAG_GRANT_READ_URI_PERMISSION or ClipData, so the suite cannot read it. */
  grant?: boolean;
  /** EXTRA_TEXT on the same share: a sentinel that must vanish with a refused share. */
  text?: string;
}

export function senderIntent(
  name: string,
  bytes: Uint8Array,
  options: SenderOptions = {},
): string[] {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}\.(?:pdf|html|svg)$/.test(name) || name.includes(".."))
    throw new Error("Expected a plain PDF, HTML or SVG file name");
  if (bytes.length === 0 || bytes.length > 64 * 1024) throw new Error("Expected 1 to 65536 bytes");
  if (
    options.mime !== undefined &&
    !/^[a-z0-9][a-z0-9.+-]*\/[a-z0-9][a-z0-9.+-]*$/.test(options.mime)
  )
    throw new Error("Expected a plain MIME type");
  if (
    options.display !== undefined &&
    (options.display.length === 0 || options.display.length > 255 || options.display.includes("\0"))
  )
    throw new Error("Expected a display name of 1 to 255 characters");
  const extras = [
    ...(options.mime === undefined ? [] : ["--es", "mime", options.mime]),
    ...(options.display === undefined ? [] : ["--es", "display", options.display]),
    ...(options.grant === false ? ["--es", "grant", "false"] : []),
    ...(options.text === undefined ? [] : ["--es", "text", options.text]),
  ];
  return [
    "am",
    "start",
    "-n",
    `${SHARE_SENDER}/.SendActivity`,
    "--es",
    "name",
    name,
    "--es",
    "base64",
    Buffer.from(bytes).toString("base64"),
    ...extras,
  ];
}

/**
 * A share `am` sends straight to the receiver with an EXTRA_STREAM the suite must refuse
 * (file://, its own provider, a user-qualified authority), plus a text sentinel that must vanish
 * with it: the receiver refuses the whole batch, never just the stream.
 */
export function refusedStreamIntent(stream: string, sentinel: string): string[] {
  if (!/^(?:file:\/\/\/|content:\/\/)[A-Za-z0-9@._/-]+$/.test(stream))
    throw new Error("Expected a plain file:// or content:// URI");
  return [
    "am",
    "start",
    "-W",
    "-a",
    "android.intent.action.SEND",
    "-t",
    "text/html",
    "--eu",
    "android.intent.extra.STREAM",
    stream,
    "--es",
    "android.intent.extra.TEXT",
    sentinel,
    "-n",
    "org.jeswr.suite/.ShareReceiverActivity",
  ];
}

/** Two successful reads of the staged HTML must respect length, offset and EOF. */
export function checkShareSlices(
  source: Uint8Array,
  result: { head?: { data?: string; eof?: boolean }; tail?: { data?: string; eof?: boolean } },
): string[] {
  const bytes = Buffer.from(source);
  return bytes.length > 16 &&
    result?.head?.data === bytes.subarray(0, 16).toString("base64") &&
    result.head.eof === false &&
    result.tail?.data === bytes.subarray(-4).toString("base64") &&
    result.tail.eof === true
    ? []
    : ["The native share reader returned the wrong slice or EOF"];
}

/** MOB-07 seven, MOB-P3c/MOB-07b six and the external PDF viewer. */
export const REAL_SUITE_STEPS = 17;

export interface ShareObservation {
  path: string;
  heading: string | null;
  sessionReady: boolean;
  items: string[];
}

export function checkShare(observed: ShareObservation, expected: string): string[] {
  const failures: string[] = [];
  if (!/^\/share\/?$/.test(observed.path) || observed.heading !== "Save to Suite")
    failures.push("Share screen was not reached");
  if (!observed.sessionReady) failures.push("Signed-in share session was not ready");
  if (observed.items.length !== 1 || observed.items[0] !== expected)
    failures.push("Shared item did not match exactly");
  return failures;
}

// URLs in Android, WebView and Capacitor output. Queries and fragments can carry OAuth codes,
// state or challenges, and userinfo can carry credentials: those parts are cut, the rest kept.
const LOG_URL =
  /\b(?:https?|wss?|org\.jeswr\.suite(?:\.link)?|content|file|intent|capacitor):\/\/?[^\s"'<>]*/gi;
const LOG_UUID = /[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}/gi;
const SENSITIVE_LINE =
  /(?:authorization|dpop|token|password|secret|cookie|code=|state=|@example\.com|eyJ[a-zA-Z0-9_-]*\.)/i;

function redactLogUrl(url: string): string {
  const cut = url.search(/[?#]/);
  const base = (cut < 0 ? url : url.slice(0, cut)).replace(/^([a-z.]+:\/\/?)[^/@]*@/i, "$1");
  return cut < 0 ? base : `${base}[query redacted]`;
}

/**
 * Android activity diagnostics may contain callback URLs (sst-hrfd). URLs keep their scheme, host
 * and path but lose userinfo, query and fragment; UUIDs (the disposable account name) are masked.
 * A line that still names a credential, or holds one of this run's secrets, is dropped whole.
 */
export function redactLogcat(input: string, secrets: readonly string[] = []): string {
  return input
    .split(/\r?\n/)
    .map((line) => {
      if (secrets.some((secret) => secret.length > 0 && line.includes(secret)))
        return "[redacted sensitive log line]";
      const stripped = line.replace(LOG_URL, redactLogUrl).replace(LOG_UUID, "[uuid]");
      return SENSITIVE_LINE.test(stripped) ? "[redacted sensitive log line]" : stripped;
    })
    .join("\n");
}

/** The fixed label for a pod server child that exits unasked (sst-agvy): exit code or signal only. */
export function serverExitLabel(code: number | null, signal: string | null): string {
  const how =
    typeof signal === "string" && /^SIG[A-Z0-9]+$/.test(signal)
      ? signal
      : Number.isInteger(code)
        ? `code ${code}`
        : "unknown status";
  return `Pod server exited unexpectedly (${how})`;
}

export function reportStatus(steps: readonly { status: string }[]): "passed" | "failed" {
  return steps.length === REAL_SUITE_STEPS && steps.every((step) => step.status === "passed")
    ? "passed"
    : "failed";
}

// AUTHORED-BY Claude Opus 5.5
/** DeepLink.SCHEME and DeepLink.HOST in the Android shell (sst-gths). */
export const DEEP_LINK_PREFIX = "org.jeswr.suite.link://open";

const PCHAR = "(?:[A-Za-z0-9\\-._~!$&'()*+,;=:@]|%[0-9A-Fa-f]{2})";
const DEEP_LINK = new RegExp(
  `^org\\.jeswr\\.suite\\.link://open((?:/${PCHAR}*)*)(?:\\?((?:${PCHAR}|[/?])*))?$`,
);

/**
 * Mirror of DeepLink.path: the path (and query) a deep link opens at the app origin, or null.
 * Both run test/vectors/deep-links.json, so the driver's expectations match the shell.
 */
export function deepLinkPath(link: string): string | null {
  if (!link || link.length > 2048 || /[^\x21-\x7e]|\\/.test(link)) return null;
  // The scheme is case-insensitive; the "open" authority is compared exactly, as in Java.
  const match = DEEP_LINK.exec(link.replace(/^[^:]*/, (scheme) => scheme.toLowerCase()));
  if (!match) return null;
  const path = match[1] || "/";
  if (path.startsWith("//") || /%2f|%5c|%00|%2e/i.test(path)) return null;
  // A first segment decoding to a leading "_" (_capacitor_file_, _capacitor_content_, _next…).
  if (/^\/(?:_|%5f)/i.test(path)) return null;
  if (path.split("/").some((segment) => segment === "." || segment === "..")) return null;
  return match[2] === undefined ? path : `${path}?${match[2]}`;
}

/** An implicit VIEW intent for a deep link, resolved through MainActivity's intent filter. */
export function viewIntent(link: string): string[] {
  if (!/^org\.jeswr\.suite\.link:[\x21-\x7e]*$/.test(link))
    throw new Error("Expected a printable org.jeswr.suite.link URI");
  return [
    "am",
    "start",
    "-W",
    "-a",
    "android.intent.action.VIEW",
    "-c",
    "android.intent.category.BROWSABLE",
    "-d",
    link,
    "org.jeswr.suite",
  ];
}

/**
 * The intent a notification tap sends (SuitePushService.post, PushRenewalReminder): explicit
 * MainActivity, CLEAR_TOP | SINGLE_TOP, a suite-push: data URI and the routing extras.
 */
export function pushTapIntent(
  tap: { registration: string; topic: number } | { renewal: true },
): string[] {
  const extras =
    "renewal" in tap
      ? ["--ez", "suitePushRenewal", "true"]
      : [
          "--es",
          "suitePushRegistration",
          tap.registration,
          "--ei",
          "suitePushTopic",
          String(tap.topic),
        ];
  return [
    "am",
    "start",
    "-W",
    "-n",
    "org.jeswr.suite/.MainActivity",
    "-f",
    "0x24000000",
    "-d",
    "renewal" in tap ? "suite-push:renewal" : "suite-push:suite-generic",
    ...extras,
  ];
}
