// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Claude Opus 5.5 (Brief 60-80a)
/** biome-ignore-all lint/style/useNodejsImportProtocol: agent layer requires bare specifiers. */
import { DEFAULT_LIMITS } from "@jeswr/agent-reference/core/limits";
import {
  checkPinnedRecord,
  type PublicKeyRecord,
  verifyCompact,
} from "@jeswr/agent-reference/mechanisms/jws";
import type {
  PaymentApprovalBinding,
  PaymentTaskBudget,
} from "@jeswr/agent-reference/settlement/types";
import { createHash, randomUUID } from "crypto";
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

/** The validated approvals folder. `close` releases its handle; call it once I/O is done. */
export interface ApprovalsFolder {
  /** The path every later operation uses. */
  readonly path: string;
  /** True when `path` is the open handle itself, so no rename or symlink can redirect it. */
  readonly pinned: boolean;
  close(): void;
}

/**
 * Validate the approvals folder once and return a path that keeps naming that same folder.
 * On Linux the folder is opened (never through a symlink) and later I/O goes through the open
 * handle (`/proc/self/fd/N`), so replacing the folder or any parent with a symlink cannot
 * redirect it. Elsewhere, or when `/proc` is unavailable, the canonical path is returned only
 * when it names the very folder that was opened and checked (same device and inode); it is
 * re-resolved on each later operation (`pinned` is false). `io` exists for tests.
 */
export function approvalsDirectory(
  value: string | undefined,
  io: { platform?: string; realpath?: (path: string) => string } = {},
): ApprovalsFolder {
  if (!value) throw new Error("Missing --approvals");
  const directory = resolve(value);
  let fd: number;
  try {
    fd = openSync(directory, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
  } catch (error) {
    if (missing(error)) throw error;
    throw new Error(unsafeFolder);
  }
  let open = true;
  const close = () => {
    if (open) closeSync(fd);
    open = false;
  };
  try {
    const stat = fstatSync(fd);
    if (!stat.isDirectory() || (stat.mode & 0o007) !== 0) throw new Error(unsafeFolder);
    const handle = `/proc/self/fd/${fd}`;
    if ((io.platform ?? process.platform) === "linux" && existsSync(handle)) {
      const pinned = statSync(handle);
      if (pinned.ino === stat.ino && pinned.dev === stat.dev)
        return { path: handle, pinned: true, close };
    }
    if (!lstatSync(directory).isDirectory()) throw new Error(unsafeFolder);
    const canonical = (io.realpath ?? realpathSync)(directory);
    const named = statSync(canonical);
    if (!named.isDirectory() || named.ino !== stat.ino || named.dev !== stat.dev)
      throw new Error(unsafeFolder);
    close();
    return { path: canonical, pinned: false, close };
  } catch (error) {
    close();
    throw error;
  }
}

/**
 * A gate-signed approval request. `issuance` and `issuedAt` are new for every signing, and
 * `occurrence` is the record position of the hold it presents, so a request signed for one
 * hold can never stand for another hold of the same action.
 */
export interface ApprovalRequest {
  readonly id: string;
  readonly actor: string;
  readonly issuer: string;
  readonly conversation: string;
  readonly text: string;
  readonly issuance: string;
  readonly issuedAt: string;
  readonly occurrence: number;
  readonly payment?: Readonly<
    Omit<PaymentApprovalBinding, "taskBudget"> & { taskBudget?: Readonly<PaymentTaskBudget> }
  >;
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
    typeof request.issuance !== "string" ||
    !issuancePattern.test(request.issuance) ||
    typeof request.issuedAt !== "string" ||
    !Number.isFinite(Date.parse(request.issuedAt)) ||
    !Number.isSafeInteger(request.occurrence) ||
    (request.occurrence as number) < 1 ||
    (payment !== undefined &&
      (!object(payment) ||
        typeof payment.termsDigest !== "string" ||
        typeof payment.orderDigest !== "string" ||
        (payment.taskBudget !== undefined && !budget(payment.taskBudget))))
  )
    throw new Error("Malformed approval request");
  return request as unknown as ApprovalRequest;
}

const issuancePattern = /^urn:uuid:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const segment = /^[A-Za-z0-9_-]+$/;

/**
 * The one canonical spelling of a compact JWS: surrounding whitespace removed, three
 * non-empty base64url segments, each the canonical encoding of its bytes. Anything else is
 * undefined, so equivalent encodings of one signed answer can never be counted as two.
 */
export function canonicalCompact(raw: string): string | undefined {
  const jws = raw.trim();
  const parts = jws.split(".");
  if (
    parts.length !== 3 ||
    !parts.every(
      (part) => segment.test(part) && Buffer.from(part, "base64url").toString("base64url") === part,
    )
  )
    return undefined;
  return jws;
}

/** The hash that names one exact signed request (its canonical compact form). */
export const requestHash = (jws: string) =>
  createHash("sha256")
    .update(canonicalCompact(jws) ?? jws)
    .digest("hex");

const answerIdPattern =
  /^urn:awp:gate-answer:([0-9a-f]{64}):[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** A fresh answer id that binds the principal's signature to one exact signed request. */
export const answerId = (hash: string) => `urn:awp:gate-answer:${hash}:${randomUUID()}`;

/** The request hash an answer is bound to, read from its unverified payload. */
export function answerBinding(jws: string): string | undefined {
  const id = compactPayload(jws)?.id;
  return typeof id === "string" ? answerIdPattern.exec(id)?.[1] : undefined;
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

/**
 * Load the gate's public key record that the principal pinned at provisioning. The file must
 * be owned by this account and writable by no one else, or anyone who could replace it could
 * also sign requests that verify.
 */
export async function loadGateKey(file: string): Promise<PublicKeyRecord> {
  let text: string;
  try {
    text = readLocal(file, 16 * 1024, "owned");
  } catch (error) {
    if ((error as Error)?.message === "Unsafe local file")
      throw new Error(
        "The gate key must be a file owned by this account and writable by no one else",
      );
    throw new Error("Unreadable gate key");
  }
  let record: unknown;
  try {
    record = JSON.parse(text);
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
  const compact = canonicalCompact(jws);
  if (!compact) throw new Error("Approval request is not signed by the gate");
  const verified = await verifyCompact(compact, {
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

/** A verified request and the hash that names its exact signed bytes. */
export interface VerifiedRequest {
  readonly request: ApprovalRequest;
  readonly requestHash: string;
}

/** Read and verify one request. Throws when the entry is unsafe, unsigned or malformed. */
export async function approvalRequest(
  directory: string,
  id: string,
  gateKey: PublicKeyRecord,
): Promise<VerifiedRequest | undefined> {
  const raw = readOptional(path(directory, id, requestSuffix));
  if (raw === undefined) return undefined;
  return { request: await verifyRequest(raw, id, gateKey), requestHash: requestHash(raw) };
}

function withheldPath(directory: string, id: string) {
  return path(directory, id, ".withheld");
}

export function requestWithheld(directory: string, id: string): boolean {
  return lstatSync(withheldPath(directory, id), { throwIfNoEntry: false }) !== undefined;
}

export function setRequestWithheld(directory: string, id: string, withheld: boolean) {
  if (withheld === requestWithheld(directory, id)) return;
  const marker = withheldPath(directory, id);
  if (withheld) writeLocal(marker, "", 0o640, false);
  else removeEntry(marker);
}

/** List verified requests. Unsafe, unsigned, malformed or misnamed entries are reported. */
export async function listRequests(
  directory: string,
  gateKey: PublicKeyRecord,
): Promise<{ requests: VerifiedRequest[]; skipped: SkippedEntry[] }> {
  const requests: VerifiedRequest[] = [];
  const skipped: SkippedEntry[] = [];
  for (const entry of readdirSync(directory).sort()) {
    if (!entry.endsWith(requestSuffix)) continue;
    const id = entry.slice(0, -requestSuffix.length);
    if (!requestIdPattern.test(id)) {
      skipped.push({ entry: printable(entry), reason: "unexpected request name" });
      continue;
    }
    try {
      if (requestWithheld(directory, id)) continue;
      const request = await approvalRequest(directory, id, gateKey);
      if (request) requests.push(request);
    } catch {
      skipped.push({ entry, reason: "unreadable, unsigned or malformed request" });
    }
  }
  return { requests, skipped };
}

export function writeRequest(directory: string, id: string, jws: string, replace = false) {
  const file = path(directory, id, requestSuffix);
  if (replace && lstatSync(file, { throwIfNoEntry: false })?.isDirectory()) removeEntry(file);
  writeLocal(file, jws, 0o640, replace);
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

const claimPattern =
  /^\.(sha-256:[0-9a-f]{64})\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.claimed$/;

/** Read a claimed answer without following a symlink. */
export function readClaim(claim: string): ClaimedAnswer {
  try {
    return { state: "claimed", claim, jws: readLocal(claim, 16 * 1024) };
  } catch (error) {
    return missing(error) ? { state: "none" } : { state: "unreadable", claim };
  }
}

/**
 * Atomically move an answer entry out of its public name before reading it, so the answer that
 * is submitted is exactly the one that is later removed, and a principal's newer answer is
 * never deleted by mistake. The claimed entry is read without following a symlink. A claim
 * left behind by a stopped process is found again by `claims`.
 */
export function claimAnswer(directory: string, id: string): ClaimedAnswer {
  const claim = join(directory, `.${id}.${randomUUID()}.claimed`);
  try {
    renameSync(path(directory, id, answerSuffix), claim);
  } catch (error) {
    return missing(error) ? { state: "none" } : { state: "unreadable" };
  }
  const read = readClaim(claim);
  return read.state === "none" ? { state: "unreadable", claim } : read;
}

/** Claimed answers in the folder, oldest name order, with the digest each is filed under. */
export function claims(directory: string): { digest: string; claim: string }[] {
  return readdirSync(directory)
    .sort()
    .flatMap((entry) => {
      const digest = claimPattern.exec(entry)?.[1];
      return digest ? [{ digest, claim: join(directory, entry) }] : [];
    });
}

/** Digests with an answer entry filed under their public answer name. */
export function answeredDigests(directory: string): string[] {
  return readdirSync(directory).flatMap((entry) => {
    if (!entry.endsWith(answerSuffix)) return [];
    const digest = entry.slice(0, -answerSuffix.length);
    return requestIdPattern.test(digest) ? [digest] : [];
  });
}

export function answerPath(directory: string, id: string) {
  return path(directory, id, answerSuffix);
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
