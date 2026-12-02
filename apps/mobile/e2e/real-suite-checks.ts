// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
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

/** Scenario count of a complete real-suite run (MOB-07 seven, plus the MOB-P3c/MOB-07b five). */
export const REAL_SUITE_STEPS = 12;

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

/** Android activity diagnostics may contain callback URLs. Drop whole sensitive lines. */
export function redactLogcat(input: string, secrets: readonly string[] = []): string {
  return input
    .split(/\r?\n/)
    .map((line) =>
      /(?:https?:\/\/|org\.jeswr\.suite:\/|authorization|dpop|token|password|secret|cookie|code=|state=|@example\.com|[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}|eyJ[a-zA-Z0-9_-]*\.)/i.test(
        line,
      ) || secrets.some((secret) => secret.length > 0 && line.includes(secret))
        ? "[redacted sensitive log line]"
        : line,
    )
    .join("\n");
}

export function reportStatus(steps: readonly { status: string }[]): "passed" | "failed" {
  return steps.length === REAL_SUITE_STEPS && steps.every((step) => step.status === "passed")
    ? "passed"
    : "failed";
}
