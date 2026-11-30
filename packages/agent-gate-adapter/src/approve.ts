// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Claude Opus 5.5 (Brief 60-80a)
/** biome-ignore-all lint/style/useNodejsImportProtocol: agent layer requires bare specifiers. */

import { loadSigningKey, type SigningKey } from "@jeswr/agent-reference/mechanisms/jws";
import { signApproval } from "@jeswr/agent-reference/mechanisms/mandate";
import { randomUUID } from "crypto";
import { parseArgs } from "util";
import {
  type ApprovalRequest,
  approvalRequest,
  approvalsDirectory,
  listRequests,
  loadGateKey,
  printable,
  writeAnswer,
} from "./approvals.js";
import { readLocal } from "./files.js";

const answerLifetimeMs = 5 * 60_000;
const usage = `answerable-approve --approvals DIR --gate-key FILE list
answerable-approve --approvals DIR --gate-key FILE --key FILE approve|deny REQUEST_ID`;

export async function loadPrincipalKey(keyPath: string): Promise<SigningKey> {
  const { jwk, alg } = JSON.parse(readLocal(keyPath, 16 * 1024, true));
  return loadSigningKey(jwk, alg);
}

export async function answerRequest(
  directory: string,
  request: ApprovalRequest,
  key: SigningKey,
  decision: "approve" | "deny",
  now = new Date(),
  id = `urn:uuid:${randomUUID()}`,
) {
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
      help: { type: "boolean" },
    },
  });
  if (values.help) {
    console.log(usage);
    return;
  }
  const directory = approvalsDirectory(values.approvals);
  if (!values["gate-key"]) throw new Error("Missing --gate-key");
  // Requests are shown and answered only after the gate's signature over all of their fields
  // verifies against the gate key the principal pinned at provisioning.
  const gateKey = await loadGateKey(values["gate-key"]);
  if (command === "list" && !id) {
    const { requests, skipped } = await listRequests(directory, gateKey);
    for (const request of requests) console.log(printable(JSON.stringify(request)));
    for (const { entry, reason } of skipped) console.error(`Skipped ${entry}: ${reason}`);
    return;
  }
  if (rest.length || (command !== "approve" && command !== "deny") || !id) throw new Error(usage);
  const request = await approvalRequest(directory, id, gateKey);
  if (!request) throw new Error("No such approval request");
  if (!values.key) throw new Error("Missing --key");
  await answerRequest(directory, request, await loadPrincipalKey(values.key), command);
  console.log("Signed answer queued.");
}
