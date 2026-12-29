// AUTHORED-BY GPT-5.6 Codex
// AUTHORED-BY Codex GPT-6
/** Pure assertions shared by the Node 24 driver and Vitest. Missing evidence always fails. */
export const CAPABILITIES = ["secureContext", "cryptoSubtle", "locks", "serviceWorker"] as const;
export const FRAME_PROBES = [
  "androidBridge",
  "CapacitorCookiesAndroidInterface",
  "CapacitorHttpAndroidInterface",
  "capacitorPlugin",
  "webMessage",
] as const;
export const IOS_FRAME_PROBES = ["webkitBridge", "prompt"] as const;
export const IOS_OBSERVATION_MS = 2000;
export const SECURE_STORE_PROBES = FRAME_PROBES.flatMap((channel) =>
  ["get", "set"].map((method) => `${channel}.${method}`),
);
export const GATED_NOT_AUTOMATABLE_REASONS = [
  "PIN setup failed",
  "fingerprint enrollment failed",
  "UI dump unreadable before gated read",
] as const;

export type GatedUnwrapVerdict = {
  status: "passed" | "failed" | "not automatable";
  reason?: string;
  gatedReadStarted?: boolean;
  promptObserved?: boolean;
  authenticationAttempted?: boolean;
  authenticationSent?: boolean;
  authenticationConfirmed?: boolean;
  evidence?: unknown;
};

/** report.json's secureStore member; skips remain visible even when the overall job passes. */
export interface SecureStoreReport {
  ungated: unknown;
  disk?: { files: { path: string; bytes: number }[]; plaintextAbsent: true };
  cleanup?: unknown;
  setup?: { pin: string; fingerprint: string };
  status?: unknown;
  gated: { fingerprint: GatedUnwrapVerdict; credential: GatedUnwrapVerdict };
}

const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

/** Select only this app process's socket; never attach to Chrome or a stale WebView. */
export function parseDevtoolsSockets(unix: string, pid: string): string[] {
  if (!/^[1-9]\d*$/.test(pid)) throw new Error("Expected one positive app PID");
  const expected = `webview_devtools_remote_${pid}`;
  return [
    ...new Set(
      unix.split(/\r?\n/).flatMap((line) => {
        const path = line.trim().split(/\s+/).at(-1);
        return path === `@${expected}` ? [expected] : [];
      }),
    ),
  ];
}

export function checkFixture(
  value: unknown,
  suiteOrigin: string,
  foreignOrigin: string,
  platform: "android" | "ios" = "android",
): string[] {
  const result = record(value);
  const failures: string[] = [];
  if (result.done !== true || result.page !== "index") failures.push("Fixture did not finish");
  if (result.origin !== suiteOrigin) failures.push("Top frame left the suite origin");
  const capabilities = record(result.capabilities);
  for (const key of CAPABILITIES) {
    if (capabilities[key] !== true) failures.push(`Missing capability: ${key}`);
  }
  if (result.topBridge !== true) failures.push("Top-frame SuiteShareIntake.getPending failed");
  // iOS addListener returns a JS handle without acknowledging native registration.
  if (platform === "android" && result.listenerReady !== true)
    failures.push("Share listener was not registered");
  if (!Array.isArray(result.errors) || result.errors.length)
    failures.push("Fixture reported errors");
  const hostile = record(result.hostile);
  if (hostile.origin !== foreignOrigin || foreignOrigin === suiteOrigin) {
    failures.push("Missing cross-origin hostile frame evidence");
  }
  const attempts = record(hostile.attempts);
  if (platform === "ios") {
    if (result.platform !== "ios") failures.push("Missing iOS platform evidence");
    const ios = record(result.ios);
    const controls = record(ios.top);
    const responses = ios.responses;
    if (!Array.isArray(responses)) failures.push("Missing iOS native response history");
    for (const key of IOS_FRAME_PROBES) {
      const control = record(controls[key]);
      const attempt = record(attempts[key]);
      const controlWorks =
        key === "webkitBridge"
          ? control.status === "resolved" && Array.isArray(record(control.data).batches)
          : control.status === "response" &&
            typeof control.value === "string" &&
            ["true", "false"].includes(control.value);
      // Silence is meaningful only if the identical native operation works in the main frame.
      if (result.topBridge !== true || !controlWorks) {
        failures.push(`iOS iframe isolation is vacuous: ${key} top-frame control failed`);
      }
      const callbackValid =
        key !== "webkitBridge" ||
        (typeof attempt.callbackId === "string" &&
          attempt.callbackId.startsWith("mob07-hostile-") &&
          attempt.callbackId !== control.callbackId &&
          typeof control.callbackId === "string" &&
          !responsesAsRecords(responses).some((reply) => reply.callbackId === attempt.callbackId));
      if (
        attempt.status !== "no-response" ||
        (key === "prompt" && attempt.value !== null) ||
        typeof attempt.observedMs !== "number" ||
        !Number.isFinite(attempt.observedMs) ||
        attempt.observedMs < IOS_OBSERVATION_MS ||
        !callbackValid
      ) {
        failures.push(`Hostile frame native effect accessible or unproven: ${key}`);
      }
    }
    return failures;
  }
  const noTransport = FRAME_PROBES.filter((probe) => probe !== "capacitorPlugin").every(
    (probe) => record(attempts[probe]).status === "unavailable",
  );
  for (const key of FRAME_PROBES) {
    const attempt = record(attempts[key]);
    const status = attempt.status;
    // A generated plugin wrapper can exist in an isolated document but has no transport. A
    // timeout or known missing-plugin rejection is evidence only with ALL native surfaces absent.
    const knownRejection =
      status === "rejected" &&
      attempt.code === "UNIMPLEMENTED" &&
      typeof attempt.message === "string" &&
      /^"SuiteShareIntake(?:" plugin|\.getPending\(\)") is not implemented on (?:web|android)$/.test(
        attempt.message,
      );
    if (
      status !== "unavailable" &&
      !(key === "capacitorPlugin" && noTransport && (status === "no-response" || knownRejection))
    ) {
      failures.push(`Hostile frame native surface accessible or unproven: ${key}`);
    }
  }
  return failures;
}

const responsesAsRecords = (value: unknown) => (Array.isArray(value) ? value.map(record) : []);

const versioned = (value: unknown) => {
  const row = record(value);
  return Number.isSafeInteger(row.version) && Number(row.version) >= 0;
};
const advanced = (before: unknown, after: unknown) =>
  versioned(before) &&
  versioned(after) &&
  Number(record(after).version) > Number(record(before).version);
const sameRead = (value: unknown, expected: unknown, committed: unknown) =>
  versioned(value) &&
  record(value).value === expected &&
  record(value).version === record(committed).version;

export function checkSecureStoreStatus(value: unknown): string[] {
  const status = record(value);
  return status.available === true &&
    typeof status.userPresence === "boolean" &&
    typeof status.hardwareBacked === "boolean"
    ? []
    : ["SuiteSecureStore.status failed"];
}

export function checkSecureStoreFixture(value: unknown): string[] {
  const fixture = record(value);
  const result = record(fixture.secureStore);
  const marker = result.marker;
  const failures = checkSecureStoreStatus(result.status);
  if (typeof marker !== "string" || !/^p4-e2e-plaintext-marker-[a-z0-9-]+$/.test(marker))
    failures.push("Missing secure-store plaintext marker");
  if (
    record(result.initial).value !== null ||
    !advanced(result.initial, result.created) ||
    !sameRead(result.read, marker, result.created)
  )
    failures.push("Secure-store set/get value or version mismatch");
  if (result.staleCode !== "stale")
    failures.push("Secure-store old version was not rejected as stale");
  if (
    !advanced(result.read, result.updated) ||
    !sameRead(result.updatedRead, `${marker}-updated`, result.updated)
  )
    failures.push("Secure-store current version update failed");
  if (record(result.removed).value !== null || !advanced(result.updated, result.removed))
    failures.push("Secure-store remove failed");
  const before = result.beforeClear;
  const after = result.afterClear;
  if (
    !Array.isArray(before) ||
    before.length !== 2 ||
    !before.every((row) => versioned(row) && record(row).value === marker) ||
    !Array.isArray(after) ||
    after.length !== 2 ||
    !after.every((row, i) => record(row).value === null && advanced(before[i], row))
  )
    failures.push("Secure-store clear did not remove both populated keys");
  if (!versioned(result.retainedSet) || !sameRead(result.retained, marker, result.retainedSet))
    failures.push("Missing retained secure-store item for disk inspection");
  const hostile = record(record(fixture.hostile).secureStore);
  const ids = new Set<unknown>();
  for (const key of SECURE_STORE_PROBES) {
    const probe = record(hostile[key]);
    if (
      probe.status !== "no-response" ||
      probe.transport !== false ||
      typeof probe.observedMs !== "number" ||
      !Number.isFinite(probe.observedMs) ||
      probe.observedMs < 2000 ||
      typeof probe.callbackId !== "string" ||
      !probe.callbackId.startsWith("p4-hostile-") ||
      ids.has(probe.callbackId)
    )
      failures.push(`Hostile secure-store call replied or isolation unproven: ${key}`);
    ids.add(probe.callbackId);
  }
  if (!Array.isArray(fixture.secureStoreResponses) || fixture.secureStoreResponses.length)
    failures.push("Hostile secure-store native reply reached the top frame or history missing");
  return failures;
}

/** Decode binary evidence before searching: text-only grep would miss DataOutput UTF-16LE. */
export function checkSecureStoreFiles(
  files: { path: string; base64: string }[],
  marker: string,
): string[] {
  const failures: string[] = [];
  if (
    !marker.startsWith("p4-e2e-plaintext-marker-") ||
    !files.some((file) => /^no_backup\/securestore\/[a-f0-9]{64}\.bin$/.test(file.path))
  )
    failures.push("Missing secure-store state file or marker");
  for (const file of files) {
    const compact = file.base64.replace(/\s/g, "");
    const bytes = Buffer.from(compact, "base64");
    if (!bytes.length || bytes.toString("base64") !== compact)
      failures.push(`Empty or invalid secure-store file: ${file.path}`);
    for (const encoding of ["utf8", "utf16le"] as const) {
      if (bytes.includes(Buffer.from(marker, encoding)))
        failures.push(`Plaintext marker found in secure-store file (${encoding}): ${file.path}`);
    }
  }
  return failures;
}

export function checkGatedUnwrap(value: unknown): string[] {
  const verdict = record(value);
  const evidence = record(verdict.evidence);
  const runner = record(evidence.runner);
  const setupFailure =
    evidence.source === "runner setup" &&
    checkSecureStoreStatus(evidence.status).length === 0 &&
    ((verdict.reason === "PIN setup failed" && runner.pinVerified === false) ||
      (verdict.reason === "fingerprint enrollment failed" &&
        evidence.path === "fingerprint" &&
        runner.pinVerified === true &&
        record(evidence.status).userPresence === true &&
        runner.fingerprintEnrolled === false));
  const uiFailure =
    verdict.reason === "UI dump unreadable before gated read" &&
    evidence.source === "uiautomator" &&
    typeof evidence.uiError === "string" &&
    evidence.uiError.trim().length > 0;
  if (
    verdict.status === "not automatable" &&
    GATED_NOT_AUTOMATABLE_REASONS.some((reason) => reason === verdict.reason) &&
    evidence.phase === "before-gated-read" &&
    (setupFailure || uiFailure) &&
    verdict.gatedReadStarted === false &&
    [
      verdict.authenticationAttempted,
      verdict.authenticationSent,
      verdict.authenticationConfirmed,
    ].every((flag) => flag === false) &&
    evidence.stage === undefined
  )
    return [];
  return verdict.status === "passed" &&
    verdict.promptObserved === true &&
    verdict.authenticationSent === true &&
    evidence.stage === "done" &&
    typeof evidence.value === "string" &&
    evidence.value.startsWith("p4-e2e-gated-") &&
    versioned(evidence.committed) &&
    sameRead(evidence.read, evidence.value, evidence.committed)
    ? []
    : ["Gated secure-store unwrap failed or evidence missing"];
}

export function checkTextShare(value: unknown, text: string): string[] {
  if (!Array.isArray(value) || value.length !== 1)
    return ["Expected exactly one pending share batch"];
  const batch = record(value[0]);
  const items = batch.items;
  if (
    typeof batch.id !== "string" ||
    !batch.id ||
    !Array.isArray(items) ||
    items.length !== 1 ||
    record(items[0]).kind !== "text" ||
    record(items[0]).text !== text
  ) {
    return ["Share did not contain exactly the sent text"];
  }
  return [];
}

export function checkTextShareDelivery(
  pending: unknown,
  events: unknown,
  text: string,
  beforeDocument: unknown,
  afterDocument: unknown,
): string[] {
  const failures = checkTextShare(pending, text);
  if (
    typeof beforeDocument !== "string" ||
    !beforeDocument ||
    typeof afterDocument !== "string" ||
    !afterDocument
  ) {
    failures.push("Missing share document identity");
  }
  if (!Array.isArray(events)) {
    failures.push("Missing shareReceived evidence");
  } else if (beforeDocument === afterDocument || events.length > 0) {
    if (checkTextShare(events, text).length) {
      failures.push("Expected exactly one matching shareReceived event");
    } else if (record(events[0]).id !== record(Array.isArray(pending) ? pending[0] : null).id) {
      failures.push("shareReceived did not match the pending batch id");
    }
  }
  return failures;
}

export function checkRejectedShare(pending: unknown, events: unknown): string[] {
  return Array.isArray(pending) &&
    pending.length === 0 &&
    Array.isArray(events) &&
    events.length === 0
    ? []
    : ["Rejected file:// share reached the inbox or listener (or evidence is missing)"];
}

export function checkNavigation(value: unknown, suiteOrigin: string, target: string): string[] {
  const result = record(value);
  const navigation = record(result.navigation);
  return result.done === true &&
    result.page === "navigation" &&
    result.origin === suiteOrigin &&
    navigation.attempted === true &&
    navigation.refused === true &&
    navigation.target === target
    ? []
    : ["Foreign top-frame navigation was allowed or refusal was not proven"];
}

/** XCUITest reads the document before tapping, after refusal, and after foregrounding again. */
export function checkIOSNavigation(value: unknown, suiteOrigin: string, target: string): string[] {
  const evidence = record(value);
  const before = record(evidence.before);
  const failures: string[] = [];
  if (
    before.page !== "navigation" ||
    before.origin !== suiteOrigin ||
    before.done !== false ||
    record(before.navigation).attempted !== false ||
    typeof before.documentId !== "string" ||
    !before.documentId ||
    before.href !== `${suiteOrigin}/navigation.html?manual=1`
  ) {
    failures.push("Missing pre-navigation document identity");
  }
  for (const key of ["after", "reactivated"]) {
    const current = record(evidence[key]);
    failures.push(...checkNavigation(current, suiteOrigin, target));
    if (current.documentId !== before.documentId || current.href !== before.href) {
      failures.push(`Navigation document did not survive: ${key}`);
    }
  }
  return failures;
}

/** adb shell joins its arguments into shell source, even when execFile is used on the host. */
export function quoteAndroidShell(value: string): string {
  if (value.includes("\0")) throw new Error("NUL is not a shell argument");
  return `'${value.replaceAll("'", "'\\''")}'`;
}

/**
 * A new page may ask for its saved sign-in from its first script. A read of its own that comes back
 * `cancelled` is shown to the person as an ended session (sst-5rq8), so none may fail.
 */
export function checkEarlyReads(
  rounds: readonly {
    answered?: number;
    failures?: readonly string[];
    drawnAfter?: number | null;
  }[],
): string[] {
  if (rounds.length === 0) return ["No early-read rounds ran"];
  return rounds.flatMap(({ answered, failures, drawnAfter }, round) => [
    ...(answered ? [] : [`Round ${round}: no read was answered`]),
    ...(typeof drawnAfter === "number" ? [] : [`Round ${round}: the page was never drawn`]),
    ...(failures ?? ["no failure list"]).map(
      (failure) => `Round ${round}: read failed: ${failure}`,
    ),
  ]);
}
