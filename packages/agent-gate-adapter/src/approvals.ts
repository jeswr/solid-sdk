// AUTHORED-BY Codex GPT-6.2 Sol
/** biome-ignore-all lint/style/useNodejsImportProtocol: agent layer requires bare specifiers. */
import type { PaymentApprovalBinding } from "@jeswr/agent-reference/settlement/types";
import { lstatSync, readdirSync, rmSync } from "fs";
import { join, resolve } from "path";
import { readOptional, writeLocal } from "./files.js";

export const requestIdPattern = /^sha-256:[0-9a-f]{64}$/;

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
  readonly payment?: Readonly<PaymentApprovalBinding>;
}

function path(directory: string, id: string, suffix: string) {
  if (!requestIdPattern.test(id)) throw new Error("Invalid approval request id");
  return join(directory, `${id}.${suffix}`);
}

export function approvalRequest(directory: string, id: string): ApprovalRequest | undefined {
  const raw = readOptional(path(directory, id, "request.json"));
  if (raw === undefined) return undefined;
  const request = JSON.parse(raw) as ApprovalRequest;
  if (
    request.id !== id ||
    typeof request.actor !== "string" ||
    typeof request.issuer !== "string" ||
    typeof request.conversation !== "string" ||
    typeof request.text !== "string"
  )
    throw new Error("Malformed approval request");
  return request;
}

export function availableRequest(directory: string, id: string): ApprovalRequest | undefined {
  const marker = path(directory, id, "withheld");
  try {
    if (!lstatSync(marker, { throwIfNoEntry: false })) return approvalRequest(directory, id);
  } catch {
    // A request the principal cannot read and validate is unavailable.
  }
}

export function setRequestWithheld(directory: string, id: string, withheld: boolean) {
  // Keep the original request and any queued answer for legacy revalidation.
  const marker = path(directory, id, "withheld");
  const marked = lstatSync(marker, { throwIfNoEntry: false }) !== undefined;
  if (marked === withheld) return;
  if (!withheld) rmSync(marker, { force: true });
  else if (lstatSync(path(directory, id, "request.json"), { throwIfNoEntry: false }))
    writeLocal(marker, "", 0o640);
}

export function listRequests(directory: string): ApprovalRequest[] {
  const suffix = ".request.json";
  return readdirSync(directory)
    .filter((entry) => entry.endsWith(suffix))
    .map((entry) => entry.slice(0, -suffix.length))
    .filter((id) => requestIdPattern.test(id))
    .flatMap((id) => availableRequest(directory, id) ?? []);
}

export function writeRequest(directory: string, request: ApprovalRequest, replace = false) {
  writeLocal(path(directory, request.id, "request.json"), JSON.stringify(request), 0o640, replace);
}

export function readAnswer(directory: string, id: string) {
  return readOptional(path(directory, id, "answer.jws"), 16 * 1024);
}

export function removeAnswer(directory: string, id: string) {
  rmSync(path(directory, id, "answer.jws"), { force: true });
}

export function removeRequest(directory: string, id: string) {
  rmSync(path(directory, id, "request.json"), { force: true });
}

export function writeAnswer(directory: string, id: string, jws: string) {
  writeLocal(path(directory, id, "answer.jws"), jws, 0o640, false);
}
