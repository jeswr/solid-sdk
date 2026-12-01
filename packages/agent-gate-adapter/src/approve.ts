// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Claude Opus 5.5 (Brief 60-80a)
/** biome-ignore-all lint/style/useNodejsImportProtocol: agent layer requires bare specifiers. */

import { loadSigningKey, type SigningKey } from "@jeswr/agent-reference/mechanisms/jws";
import { signApproval } from "@jeswr/agent-reference/mechanisms/mandate";
import { parseArgs } from "util";
import {
  answerId,
  approvalRequest,
  approvalsDirectory,
  listRequests,
  loadGateKey,
  printable,
  requestWithheld,
  type VerifiedRequest,
  writeAnswer,
} from "./approvals.js";
import { readLocal } from "./files.js";

const answerLifetimeMs = 5 * 60_000;
const usage = `answerable-approve --approvals DIR --gate-key FILE list
answerable-approve --approvals DIR --gate-key FILE --key FILE [--request-hash HASH] approve|deny REQUEST_ID`;

export async function loadPrincipalKey(keyPath: string): Promise<SigningKey> {
  const { jwk, alg } = JSON.parse(readLocal(keyPath, 16 * 1024, true));
  return loadSigningKey(jwk, alg);
}

function requireAvailable(directory: string, id: string) {
  if (requestWithheld(directory, id))
    throw new Error("This approval request is unavailable or has been withheld.");
}

/**
 * Sign an answer to one verified request. The answer's id names the hash of that exact signed
 * request, so the gate submits it only while that issuance is the one it presents.
 */
export async function answerRequest(
  directory: string,
  verified: VerifiedRequest,
  key: SigningKey,
  decision: "approve" | "deny",
  now = new Date(),
  id = answerId(verified.requestHash),
) {
  const { request } = verified;
  const jws = await signApproval(key, {
    type: "OwnerApproval",
    id,
    issuer: request.issuer,
    actor: request.actor,
    actionDigest: request.id,
    conversation: request.conversation,
    decision,
    issuedAt: now.toISOString(),
    validUntil: new Date(now.getTime() + answerLifetimeMs).toISOString(),
    ...(request.payment ? { payment: request.payment } : {}),
  });
  requireAvailable(directory, request.id);
  writeAnswer(directory, request.id, jws);
}

export async function approvalCli(args: string[]) {
  process.umask(0o027);
  const {
    positionals: [command, id, ...rest],
    values,
  } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      approvals: { type: "string" },
      "gate-key": { type: "string" },
      key: { type: "string" },
      "request-hash": { type: "string" },
      help: { type: "boolean" },
    },
  });
  if (values.help) {
    console.log(usage);
    return;
  }
  const folder = approvalsDirectory(values.approvals);
  try {
    await run(folder.path);
  } finally {
    folder.close();
  }

  async function run(directory: string) {
    if (!values["gate-key"]) throw new Error("Missing --gate-key");
    // Requests are shown and answered only after the gate's signature over all of their fields
    // verifies against the gate key the principal pinned at provisioning.
    const gateKey = await loadGateKey(values["gate-key"]);
    if (command === "list" && !id) {
      if (values["request-hash"]) throw new Error(usage);
      const { requests, skipped } = await listRequests(directory, gateKey);
      for (const { request, requestHash } of requests)
        console.log(printable(JSON.stringify({ ...request, requestHash })));
      for (const { entry, reason } of skipped) console.error(`Skipped ${entry}: ${reason}`);
      return;
    }
    if (rest.length || (command !== "approve" && command !== "deny") || !id) throw new Error(usage);
    requireAvailable(directory, id);
    const verified = await approvalRequest(directory, id, gateKey);
    if (!verified) throw new Error("No such approval request");
    // With --request-hash the answer is signed only for the exact request that was listed.
    const expected = values["request-hash"];
    if (expected !== undefined && expected !== verified.requestHash)
      throw new Error("The request changed since it was listed; list it again");
    if (!values.key) throw new Error("Missing --key");
    const key = await loadPrincipalKey(values.key);
    requireAvailable(directory, id);
    await answerRequest(directory, verified, key, command);
    // Another process can withhold the request between the last check and the queue write.
    // The adapter never submits an answer while the request is withheld, so report it honestly.
    if (requestWithheld(directory, id))
      throw new Error(
        "The request was withheld while the answer was being queued. The answer is kept, and it applies only if the adapter restores this exact request.",
      );
    console.log(
      "Signed answer queued. The adapter submits it only while it presents this request.",
    );
  }
}
