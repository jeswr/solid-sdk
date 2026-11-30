// AUTHORED-BY Claude Opus 5.5 (Brief 60-80a)
/** biome-ignore-all lint/style/useNodejsImportProtocol: agent layer requires bare specifiers. */

import { generateSigningKey, peekHeader } from "@jeswr/agent-reference/mechanisms/jws";
import { spawnSync } from "child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { fileURLToPath } from "url";
import { afterEach, expect, test, vi } from "vitest";
import {
  type ApprovalRequest,
  answerDigest,
  approvalsDirectory,
  listRequests,
  writeRequest,
} from "../src/approvals.js";
import { approvalCli } from "../src/approve.js";

// Synthetic, fictional identities and digests only.
const digest = (n: number) => `sha-256:${n.toString(16).padStart(64, "0")}`;
const roots: string[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function folder() {
  const root = mkdtempSync(join(tmpdir(), "gate-adapter-approve-"));
  roots.push(root);
  const approvals = join(root, "approvals");
  mkdirSync(approvals, { mode: 0o700 });
  return { root, approvals };
}

const request = (n: number, text = "May I send it?"): ApprovalRequest => ({
  id: digest(n),
  actor: "https://gate.example/#actor",
  issuer: "https://gate.example/#principal",
  conversation: `urn:uuid:00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
  text,
});

async function principalKey(root: string, mode = 0o600, name = "principal.json") {
  const { key, privateJwk } = await generateSigningKey("EdDSA");
  const path = join(root, name);
  writeFileSync(path, JSON.stringify({ jwk: privateJwk, alg: "EdDSA" }), { mode });
  chmodSync(path, mode);
  return { key, path };
}

const payload = (jws: string) =>
  JSON.parse(Buffer.from(jws.split(".")[1] ?? "", "base64url").toString("utf8"));

test("the approvals folder must be a real directory closed to other users", () => {
  const { root, approvals } = folder();
  expect(() => approvalsDirectory(undefined)).toThrow(/Missing --approvals/);
  expect(approvalsDirectory(approvals)).toBe(approvals);
  chmodSync(approvals, 0o2770);
  expect(approvalsDirectory(approvals)).toBe(approvals);
  for (const mode of [0o755, 0o701, 0o772, 0o704]) {
    chmodSync(approvals, mode);
    expect(() => approvalsDirectory(approvals)).toThrow(/private or group-only/);
  }
  chmodSync(approvals, 0o700);
  const link = join(root, "linked");
  symlinkSync(approvals, link);
  expect(() => approvalsDirectory(link)).toThrow(/private or group-only/);
  const file = join(root, "file");
  writeFileSync(file, "");
  chmodSync(file, 0o600);
  expect(() => approvalsDirectory(file)).toThrow(/private or group-only/);
  expect(() => approvalsDirectory(join(root, "absent"))).toThrow(/ENOENT/);
});

test("listing skips and reports symlinked, malformed, oversized and misnamed request entries", () => {
  const { root, approvals } = folder();
  const outside = join(root, "outside.json");
  writeFileSync(outside, JSON.stringify(request(5)));
  writeRequest(approvals, request(1));
  writeRequest(approvals, request(2, "Line\u001b[2J\u202ehidden"));
  symlinkSync(outside, join(approvals, `${digest(5)}.request.json`));
  writeFileSync(join(approvals, `${digest(6)}.request.json`), "{not json");
  writeFileSync(join(approvals, `${digest(7)}.request.json`), JSON.stringify(request(8)));
  writeFileSync(join(approvals, `${digest(9)}.request.json`), "x".repeat(129 * 1024));
  writeFileSync(join(approvals, `${digest(10)}.request.json`), "null");
  writeFileSync(
    join(approvals, `${digest(11)}.request.json`),
    JSON.stringify({ ...request(11), payment: "not an object" }),
  );
  mkdirSync(join(approvals, `${digest(12)}.request.json`));
  writeFileSync(join(approvals, "stray\u001b[2J.request.json"), "{}");
  writeFileSync(join(approvals, `${digest(1)}.answer.jws`), "unrelated");
  const listed = listRequests(approvals);
  expect(listed.requests.map(({ id }) => id)).toEqual([digest(1), digest(2)]);
  expect(listed.skipped).toEqual([
    ...[5, 6, 7, 9, 10, 11, 12].map((n) => ({
      entry: `${digest(n)}.request.json`,
      reason: "unreadable or malformed request",
    })),
    { entry: "stray\\u001b[2J.request.json", reason: "unexpected request name" },
  ]);
});

test("the approve command lists escaped requests and reports skipped entries", async () => {
  const { root, approvals } = folder();
  writeRequest(approvals, request(1, "Line\u001b[2J\u202ehidden"));
  symlinkSync(join(root, "missing"), join(approvals, `${digest(2)}.request.json`));
  const out = vi.spyOn(console, "log").mockImplementation(() => undefined);
  const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
  await approvalCli(["--approvals", approvals, "list"]);
  expect(out.mock.calls).toEqual([
    [JSON.stringify(request(1, "Line\\u001b[2J\\u202ehidden")).replaceAll("\\\\u", "\\u")],
  ]);
  const printed = String(out.mock.calls[0]?.[0]);
  expect(printed.includes(String.fromCharCode(0x1b))).toBe(false);
  expect(printed.includes(String.fromCharCode(0x202e))).toBe(false);
  expect(err.mock.calls).toEqual([
    [`Skipped ${digest(2)}.request.json: unreadable or malformed request`],
  ]);
});

test("approve and deny sign an answer bound to the exact request, once", async () => {
  const { root, approvals } = folder();
  const { key, path } = await principalKey(root);
  writeRequest(approvals, request(1));
  writeRequest(approvals, {
    ...request(2),
    payment: { termsDigest: digest(20), orderDigest: digest(21) },
  });
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  await approvalCli(["--approvals", approvals, "--key", path, "approve", digest(1)]);
  const approved = readFileSync(join(approvals, `${digest(1)}.answer.jws`), "utf8");
  expect(answerDigest(approved)).toBe(digest(1));
  expect(peekHeader(approved).kid).toBe(key.kid);
  const signed = payload(approved);
  expect(signed).toMatchObject({
    type: "OwnerApproval",
    actionDigest: digest(1),
    actor: request(1).actor,
    issuer: request(1).issuer,
    conversation: request(1).conversation,
    decision: "approve",
  });
  expect(signed.payment).toBeUndefined();
  expect(Date.parse(signed.validUntil) - Date.parse(signed.issuedAt)).toBe(5 * 60_000);
  await approvalCli(["--approvals", approvals, "--key", path, "deny", digest(2)]);
  const denied = payload(readFileSync(join(approvals, `${digest(2)}.answer.jws`), "utf8"));
  expect(denied).toMatchObject({
    actionDigest: digest(2),
    decision: "deny",
    payment: { termsDigest: digest(20), orderDigest: digest(21) },
  });
  // An answered request cannot be answered again or overwritten.
  await expect(
    approvalCli(["--approvals", approvals, "--key", path, "deny", digest(1)]),
  ).rejects.toThrow(/EEXIST/);
  expect(readFileSync(join(approvals, `${digest(1)}.answer.jws`), "utf8")).toBe(approved);
});

test("the approve command refuses bad input before signing", async () => {
  const { root, approvals } = folder();
  const { path } = await principalKey(root);
  writeRequest(approvals, request(1));
  const run = (...args: string[]) => approvalCli(["--approvals", approvals, ...args]);
  await expect(run("approve", digest(1))).rejects.toThrow(/Missing --key/);
  await expect(run("--key", path, "approve", digest(3))).rejects.toThrow(
    /No such approval request/,
  );
  await expect(run("--key", path, "approve", "../escape")).rejects.toThrow(
    /Invalid approval request id/,
  );
  await expect(run("--key", path, "release", digest(1))).rejects.toThrow(/answerable-approve/);
  await expect(run("--key", path, "approve")).rejects.toThrow(/answerable-approve/);
  await expect(run("--key", path, "approve", digest(1), "extra")).rejects.toThrow(
    /answerable-approve/,
  );
  await expect(run("list", digest(1))).rejects.toThrow(/answerable-approve/);
  const shared = await principalKey(root, 0o644, "shared.json");
  await expect(run("--key", shared.path, "approve", digest(1))).rejects.toThrow(
    /Unsafe local file/,
  );
  writeFileSync(join(approvals, `${digest(4)}.request.json`), JSON.stringify(request(5)));
  await expect(run("--key", path, "approve", digest(4))).rejects.toThrow(
    /Malformed approval request/,
  );
  expect(existsSync(join(approvals, `${digest(1)}.answer.jws`))).toBe(false);
  expect(existsSync(join(approvals, `${digest(4)}.answer.jws`))).toBe(false);
  chmodSync(approvals, 0o755);
  await expect(run("list")).rejects.toThrow(/private or group-only/);
});

test("the approve binary prints usage and reports errors with a failing exit code", () => {
  const bin = fileURLToPath(new URL("../bin/approve.mjs", import.meta.url));
  const help = spawnSync(process.execPath, [bin, "--help"], { encoding: "utf8" });
  expect(help.status).toBe(0);
  expect(help.stdout).toContain("answerable-approve --approvals DIR list");
  const { root } = folder();
  const failed = spawnSync(process.execPath, [bin, "--approvals", join(root, "absent"), "list"], {
    encoding: "utf8",
  });
  expect(failed.status).toBe(1);
  expect(failed.stderr).toMatch(/ENOENT/);
  const missing = spawnSync(process.execPath, [bin, "list"], { encoding: "utf8" });
  expect(missing.status).toBe(1);
  expect(missing.stderr.trim()).toBe("Missing --approvals");
});
