// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Claude Opus 5.5 (Brief 60-80a)
/** biome-ignore-all lint/style/useNodejsImportProtocol: agent layer requires bare specifiers. */
import { DEFAULT_LIMITS } from "@jeswr/agent-reference/core/limits";
import {
  checkPinnedRecord,
  type PublicKeyRecord,
  verifyCompact,
} from "@jeswr/agent-reference/mechanisms/jws";
import { randomUUID } from "crypto";
import {
  closeSync,
  constants,
  existsSync,
  fstatSync,
  lstatSync,
  openSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmdirSync,
  statSync,
} from "fs";
import { join, resolve } from "path";
import { missing, object, readLocal, readOptional, removeOptional, writeLocal } from "./files.js";

export const requestIdPattern = /^sha-256:[0-9a-f]{64}$/;
/** The `typ` of a gate-signed approval request. */
export const REQUEST_TYP = "awp-gate-approval-request+jws";
const requestSuffix = ".request.json";
const answerSuffix = ".answer.jws";
const unsafeFolder = "Use a private or group-only approvals directory";

/**
 * Validate the approvals folder once and return a path that keeps naming that same folder.
 * On Linux the folder is opened (never through a symlink) and later I/O goes through the open
 * handle (`/proc/self/fd/N`), so replacing the folder or any parent with a symlink cannot
 * redirect it. Elsewhere the canonical path is returned and re-resolved on each operation.
 */
export function approvalsDirectory(value: string | undefined) {
  if (!value) throw new Error("Missing --approvals");
  const directory = resolve(value);
  let fd: number;
  try {
    fd = openSync(directory, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
  } catch (error) {
    if (missing(error)) throw error;
    throw new Error(unsafeFolder);
  }
  let keep = false;
  try {
    const stat = fstatSync(fd);
    if (!stat.isDirectory() || (stat.mode & 0o007) !== 0) throw new Error(unsafeFolder);
    const handle = `/proc/self/fd/${fd}`;
    if (process.platform === "linux" && existsSync(handle)) {
      const pinned = statSync(handle);
      if (pinned.ino === stat.ino && pinned.dev === stat.dev) {
        keep = true;
        return handle;
      }
    }
    if (!lstatSync(directory).isDirectory()) throw new Error(unsafeFolder);
    return realpathSync(directory);
  } finally {
    if (!keep) closeSync(fd);
  }
}

export interface ApprovalRequest {
  readonly id: string;
  readonly actor: string;
  readonly issuer: string;
  readonly conversation: string;
  readonly text: string;
  readonly payment?: {
    readonly termsDigest: string;
    readonly orderDigest: string;
    readonly taskBudget?: {
      readonly task: string;
      readonly maxSteps: number;
      readonly maxActions: number;
      readonly actionWindowMs: number;
    };
  };
}

/** An approvals folder entry that was not read. Its name is escaped for display. */
export interface SkippedEntry {
  readonly entry: string;
  readonly reason: string;
}

/** Escape control and format characters so a file name or field cannot rewrite the terminal. */
export const printable = (text: string) =>
  text.replace(
    /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu,
    (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );

function path(directory: string, id: string, suffix: string) {
  if (!requestIdPattern.test(id)) throw new Error("Invalid approval request id");
  return join(directory, `${id}${suffix}`);
}

const budget = (value: unknown) =>
  object(value) &&
  typeof value.task === "string" &&
  typeof value.maxSteps === "number" &&
  typeof value.maxActions === "number" &&
  typeof value.actionWindowMs === "number";

/** Shape-check a request payload for the given id. */
export function checkRequest(request: unknown, id: string): ApprovalRequest {
  const payment = object(request) ? request.payment : undefined;
  if (
    !object(request) ||
    request.id !== id ||
    typeof request.actor !== "string" ||
    typeof request.issuer !== "string" ||
    typeof request.conversation !== "string" ||
    typeof request.text !== "string" ||
    (payment !== undefined &&
      (!object(payment) ||
        typeof payment.termsDigest !== "string" ||
        typeof payment.orderDigest !== "string" ||
        (payment.taskBudget !== undefined && !budget(payment.taskBudget))))
  )
    throw new Error("Malformed approval request");
  return request as unknown as ApprovalRequest;
}

/** The unverified payload of a compact JWS, or undefined. */
export function compactPayload(jws: string): Record<string, unknown> | undefined {
  const parts = jws.trim().split(".");
  if (parts.length !== 3 || !parts[1]) return undefined;
  try {
    const payload: unknown = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    return object(payload) ? payload : undefined;
  } catch {
    return undefined;
  }
}

/** Load the gate's public key record that the principal pinned at provisioning. */
export async function loadGateKey(file: string): Promise<PublicKeyRecord> {
  let record: unknown;
  try {
    record = JSON.parse(readLocal(file, 16 * 1024));
  } catch {
    throw new Error("Unreadable gate key");
  }
  if (
    !object(record) ||
    typeof record.kid !== "string" ||
    (record.alg !== "EdDSA" && record.alg !== "ES256") ||
    !object(record.publicJwk) ||
    !(await checkPinnedRecord(record as unknown as PublicKeyRecord))
  )
    throw new Error("Invalid gate key");
  return { kid: record.kid, alg: record.alg, publicJwk: record.publicJwk } as PublicKeyRecord;
}

/** Verify a request signed by the gate key and return its payload. Throws when it fails. */
export async function verifyRequest(
  jws: string,
  id: string,
  gateKey: PublicKeyRecord,
): Promise<ApprovalRequest> {
  const verified = await verifyCompact(jws.trim(), {
    resolve: (kid) => (kid === gateKey.kid ? gateKey : undefined),
    typ: REQUEST_TYP,
    allowedAlgs: [gateKey.alg],
    limits: DEFAULT_LIMITS,
  });
  if (verified.outcome !== "valid") throw new Error("Approval request is not signed by the gate");
  return checkRequest(verified.payload, id);
}

/** Read one request entry's raw bytes without following a symlink. */
export function readRequest(
  directory: string,
  id: string,
): { state: "absent" } | { state: "present"; raw: string } | { state: "invalid" } {
  try {
    const raw = readOptional(path(directory, id, requestSuffix));
    return raw === undefined ? { state: "absent" } : { state: "present", raw };
  } catch {
    return { state: "invalid" };
  }
}

/** Read and verify one request. Throws when the entry is unsafe, unsigned or malformed. */
export async function approvalRequest(
  directory: string,
  id: string,
  gateKey: PublicKeyRecord,
): Promise<ApprovalRequest | undefined> {
  const raw = readOptional(path(directory, id, requestSuffix));
  return raw === undefined ? undefined : verifyRequest(raw, id, gateKey);
}

/** List verified requests. Unsafe, unsigned, malformed or misnamed entries are reported. */
export async function listRequests(
  directory: string,
  gateKey: PublicKeyRecord,
): Promise<{ requests: ApprovalRequest[]; skipped: SkippedEntry[] }> {
  const requests: ApprovalRequest[] = [];
  const skipped: SkippedEntry[] = [];
  for (const entry of readdirSync(directory).sort()) {
    if (!entry.endsWith(requestSuffix)) continue;
    const id = entry.slice(0, -requestSuffix.length);
    if (!requestIdPattern.test(id)) {
      skipped.push({ entry: printable(entry), reason: "unexpected request name" });
      continue;
    }
    try {
      const request = await approvalRequest(directory, id, gateKey);
      if (request) requests.push(request);
    } catch {
      skipped.push({ entry, reason: "unreadable, unsigned or malformed request" });
    }
  }
  return { requests, skipped };
}

export function writeRequest(directory: string, id: string, jws: string) {
  writeLocal(path(directory, id, requestSuffix), jws, 0o640, false);
}

/** Remove a folder entry, a symlink itself or an empty directory. A missing entry is fine. */
export function removeEntry(file: string) {
  try {
    removeOptional(file);
  } catch (error) {
    try {
      rmdirSync(file);
    } catch {
      throw error;
    }
  }
}

export type ClaimedAnswer =
  | { state: "none" }
  | { state: "claimed"; claim: string; jws: string }
  | { state: "unreadable"; claim?: string };

/**
 * Atomically move an answer entry out of its public name before reading it, so the answer that
 * is submitted is exactly the one that is later removed, and a principal's newer answer is
 * never deleted by mistake. The claimed entry is read without following a symlink.
 */
export function claimAnswer(directory: string, id: string): ClaimedAnswer {
  const claim = join(directory, `.${id}.${randomUUID()}.claimed`);
  try {
    renameSync(path(directory, id, answerSuffix), claim);
  } catch (error) {
    return missing(error) ? { state: "none" } : { state: "unreadable" };
  }
  try {
    return { state: "claimed", claim, jws: readLocal(claim, 16 * 1024) };
  } catch {
    return { state: "unreadable", claim };
  }
}

/** The action digest an answer names, read from its unverified payload. The engine verifies it. */
export function answerDigest(jws: string): string | undefined {
  const digest = compactPayload(jws)?.actionDigest;
  return typeof digest === "string" ? digest : undefined;
}

export function requestPath(directory: string, id: string) {
  return path(directory, id, requestSuffix);
}

export function writeAnswer(directory: string, id: string, jws: string) {
  writeLocal(path(directory, id, answerSuffix), jws, 0o640, false);
}
