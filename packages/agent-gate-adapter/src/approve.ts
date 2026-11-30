// AUTHORED-BY Codex GPT-6.2 Sol
/** biome-ignore-all lint/style/useNodejsImportProtocol: agent layer requires bare specifiers. */

import { loadSigningKey, type SigningKey } from "@jeswr/agent-reference/mechanisms/jws";
import { signApproval } from "@jeswr/agent-reference/mechanisms/mandate";
import { randomUUID } from "crypto";
import { parseArgs } from "util";
import {
  type ApprovalRequest,
  approvalsDirectory,
  availableRequest,
  listRequests,
  writeAnswer,
} from "./approvals.js";
import { readLocal } from "./files.js";

const answerLifetimeMs = 5 * 60_000;
const usage = `answerable-approve --approvals DIR list
answerable-approve --approvals DIR --key FILE approve|deny REQUEST_ID`;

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
      key: { type: "string" },
      help: { type: "boolean" },
    },
  });
  if (values.help) {
    console.log(usage);
    return;
  }
  const directory = approvalsDirectory(values.approvals);
  if (command === "list" && !id) {
    for (const request of listRequests(directory))
      console.log(
        JSON.stringify(request).replace(
          /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu,
          (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`,
        ),
      );
    return;
  }
  if (rest.length || (command !== "approve" && command !== "deny") || !id) throw new Error(usage);
  const request = availableRequest(directory, id);
  if (!request) throw new Error("This approval request is unavailable or has been withheld.");
  if (!values.key) throw new Error("Missing --key");
  await answerRequest(directory, request, await loadPrincipalKey(values.key), command);
  console.log("Signed answer queued.");
}
