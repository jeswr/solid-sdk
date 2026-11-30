// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Claude Opus 5.5 (Brief 60-80a)
/** biome-ignore-all lint/style/useNodejsImportProtocol: agent layer requires bare specifiers. */
import { lstatSync, readdirSync } from "fs";
import { join, resolve } from "path";
import { object, readOptional, removeOptional, writeLocal } from "./files.js";

export const requestIdPattern = /^sha-256:[0-9a-f]{64}$/;
const requestSuffix = ".request.json";
const answerSuffix = ".answer.jws";

export function approvalsDirectory(value: string | undefined) {
  if (!value) throw new Error("Missing --approvals");
  const directory = resolve(value);
  const stat = lstatSync(directory);
  if (!stat.isDirectory() || (stat.mode & 0o007) !== 0)
    throw new Error("Use a private or group-only approvals directory");
  return directory;
}

export interface ApprovalRequest {
  readonly id: string;
  readonly actor: string;
  readonly issuer: string;
  readonly conversation: string;
  readonly text: string;
  readonly payment?: { readonly termsDigest: string; readonly orderDigest: string };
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

/** Parse and shape-check a request document for the given id. */
export function parseRequest(raw: string, id: string): ApprovalRequest {
  let request: unknown;
  try {
    request = JSON.parse(raw);
  } catch {
    throw new Error("Malformed approval request");
  }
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
        typeof payment.orderDigest !== "string"))
  )
    throw new Error("Malformed approval request");
  return request as unknown as ApprovalRequest;
}

/** Read one request. Never follows a symlink; throws when the entry is unsafe or malformed. */
export function approvalRequest(directory: string, id: string): ApprovalRequest | undefined {
  const raw = readOptional(path(directory, id, requestSuffix));
  return raw === undefined ? undefined : parseRequest(raw, id);
}

/** Classify a request entry without throwing: absent, readable, or unsafe/malformed. */
export function inspectRequest(
  directory: string,
  id: string,
): { state: "absent" } | { state: "valid"; request: ApprovalRequest } | { state: "invalid" } {
  try {
    const request = approvalRequest(directory, id);
    return request ? { state: "valid", request } : { state: "absent" };
  } catch {
    return { state: "invalid" };
  }
}

/** List readable requests. Unsafe, symlinked or malformed request entries are skipped and reported. */
export function listRequests(directory: string): {
  requests: ApprovalRequest[];
  skipped: SkippedEntry[];
} {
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
      const request = approvalRequest(directory, id);
      if (request) requests.push(request);
    } catch {
      skipped.push({ entry, reason: "unreadable or malformed request" });
    }
  }
  return { requests, skipped };
}

export function writeRequest(directory: string, request: ApprovalRequest) {
  writeLocal(path(directory, request.id, requestSuffix), JSON.stringify(request), 0o640, false);
}

/** Read an answer. Never follows a symlink; throws when the entry is unsafe. */
export function readAnswer(directory: string, id: string) {
  return readOptional(path(directory, id, answerSuffix), 16 * 1024);
}

function answerPayload(jws: string): Record<string, unknown> | undefined {
  const parts = jws.trim().split(".");
  if (parts.length !== 3 || !parts[1]) return undefined;
  try {
    const payload: unknown = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    return object(payload) ? payload : undefined;
  } catch {
    return undefined;
  }
}

/** The action digest an answer names, read from its unverified payload. The engine verifies it. */
export function answerDigest(jws: string): string | undefined {
  const digest = answerPayload(jws)?.actionDigest;
  return typeof digest === "string" ? digest : undefined;
}

/** Whether an answer declines. Read only after the engine has verified and consumed it. */
export function answerDeclines(jws: string): boolean {
  return answerPayload(jws)?.decision === "deny";
}

export function removeAnswer(directory: string, id: string) {
  removeOptional(path(directory, id, answerSuffix));
}

export function removeRequest(directory: string, id: string) {
  removeOptional(path(directory, id, requestSuffix));
}

export function writeAnswer(directory: string, id: string, jws: string) {
  writeLocal(path(directory, id, answerSuffix), jws, 0o640, false);
}
