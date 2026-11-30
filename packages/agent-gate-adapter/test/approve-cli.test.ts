// AUTHORED-BY Claude Opus 5.5 (Brief 60-80a)
/** biome-ignore-all lint/style/useNodejsImportProtocol: agent layer requires bare specifiers. */

import {
  generateSigningKey,
  peekHeader,
  type SigningKey,
  signCompact,
} from "@jeswr/agent-reference/mechanisms/jws";
import { spawnSync } from "child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { fileURLToPath } from "url";
import { afterEach, beforeAll, expect, test, vi } from "vitest";
import {
  type ApprovalRequest,
  answerDigest,
  approvalsDirectory,
  listRequests,
  loadGateKey,
  REQUEST_TYP,
  writeRequest,
} from "../src/approvals.js";
import { approvalCli } from "../src/approve.js";

// Synthetic, fictional identities and digests only.
const digest = (n: number) => `sha-256:${n.toString(16).padStart(64, "0")}`;
const roots: string[] = [];
let gate: SigningKey;
let impostor: SigningKey;
beforeAll(async () => {
  gate = (await generateSigningKey("EdDSA")).key;
  impostor = (await generateSigningKey("EdDSA")).key;
});
afterEach(() => {
  vi.restoreAllMocks();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function folder() {
  const root = mkdtempSync(join(tmpdir(), "gate-adapter-approve-"));
  roots.push(root);
  const approvals = join(root, "approvals");
  mkdirSync(approvals, { mode: 0o700 });
  const gateKey = join(root, "gate.public.json");
  const { kid, alg, publicJwk } = gate;
  writeFileSync(gateKey, JSON.stringify({ kid, alg, publicJwk }));
  return { root, approvals, gateKey };
}

const request = (n: number, text = "May I send it?"): ApprovalRequest => ({
  id: digest(n),
  actor: "https://gate.example/#actor",
  issuer: "https://gate.example/#principal",
  conversation: `urn:uuid:00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
  text,
});

const signed = (value: unknown, key = gate) => signCompact(key, REQUEST_TYP, value);
async function publish(directory: string, value: ApprovalRequest, key = gate) {
  writeRequest(directory, value.id, await signed(value, key));
}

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
  const same = (path: string) => statSync(path).ino === statSync(approvals).ino;
  expect(same(approvalsDirectory(approvals))).toBe(true);
  chmodSync(approvals, 0o2770);
  expect(same(approvalsDirectory(approvals))).toBe(true);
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

test("a validated folder keeps naming the same directory when it or a parent is swapped", async () => {
  const { root } = folder();
  const parent = join(root, "parent");
  mkdirSync(join(parent, "approvals"), { recursive: true, mode: 0o700 });
  const handle = approvalsDirectory(join(parent, "approvals"));
  // Another account swaps the parent for a symlink to a directory it controls.
  renameSync(parent, join(root, "moved"));
  mkdirSync(join(root, "elsewhere", "approvals"), { recursive: true, mode: 0o700 });
  symlinkSync(join(root, "elsewhere"), parent);
  await publish(handle, request(1));
  expect(readdirSync(join(root, "moved", "approvals"))).toEqual([`${digest(1)}.request.json`]);
  expect(readdirSync(join(root, "elsewhere", "approvals"))).toEqual([]);
  expect((await listRequests(handle, gate)).requests.map(({ id }) => id)).toEqual([digest(1)]);
});

test("listing shows only gate-signed requests and reports every other entry", async () => {
  const { root, approvals } = folder();
  const outside = join(root, "outside.json");
  writeFileSync(outside, await signed(request(5)));
  await publish(approvals, request(1));
  await publish(approvals, request(2, "Line\u001b[2J\u202ehidden"));
  symlinkSync(outside, join(approvals, `${digest(5)}.request.json`));
  writeFileSync(join(approvals, `${digest(6)}.request.json`), "{not json");
  writeFileSync(join(approvals, `${digest(7)}.request.json`), await signed(request(8)));
  writeFileSync(join(approvals, `${digest(9)}.request.json`), "x".repeat(129 * 1024));
  // A replaced prompt with the genuine digest and fields, unsigned or signed by anyone else.
  writeFileSync(
    join(approvals, `${digest(10)}.request.json`),
    JSON.stringify(request(10, "Approve a harmless thing")),
  );
  await publish(approvals, request(11, "Approve a harmless thing"), impostor);
  writeFileSync(
    join(approvals, `${digest(12)}.request.json`),
    await signed({ ...request(12), payment: "not an object" }),
  );
  mkdirSync(join(approvals, `${digest(13)}.request.json`));
  writeFileSync(join(approvals, "stray\u001b[2J.request.json"), "{}");
  writeFileSync(join(approvals, `${digest(1)}.answer.jws`), "unrelated");
  const listed = await listRequests(approvals, gate);
  expect(listed.requests.map(({ id }) => id)).toEqual([digest(1), digest(2)]);
  expect(listed.skipped).toEqual([
    ...[5, 6, 7, 9, 10, 11, 12, 13].map((n) => ({
      entry: `${digest(n)}.request.json`,
      reason: "unreadable, unsigned or malformed request",
    })),
    { entry: "stray\\u001b[2J.request.json", reason: "unexpected request name" },
  ]);
});

test("the approve command lists escaped requests and reports skipped entries", async () => {
  const { root, approvals, gateKey } = folder();
  await publish(approvals, request(1, "Line\u001b[2J\u202ehidden"));
  symlinkSync(join(root, "missing"), join(approvals, `${digest(2)}.request.json`));
  const out = vi.spyOn(console, "log").mockImplementation(() => undefined);
  const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
  await approvalCli(["--approvals", approvals, "--gate-key", gateKey, "list"]);
  expect(out.mock.calls).toEqual([
    [JSON.stringify(request(1, "Line\\u001b[2J\\u202ehidden")).replaceAll("\\\\u", "\\u")],
  ]);
  const printed = String(out.mock.calls[0]?.[0]);
  expect(printed.includes(String.fromCharCode(0x1b))).toBe(false);
  expect(printed.includes(String.fromCharCode(0x202e))).toBe(false);
  expect(err.mock.calls).toEqual([
    [`Skipped ${digest(2)}.request.json: unreadable, unsigned or malformed request`],
  ]);
});

test("approve and deny sign an answer bound to the exact verified request, once", async () => {
  const { root, approvals, gateKey } = folder();
  const { key, path } = await principalKey(root);
  await publish(approvals, request(1));
  await publish(approvals, {
    ...request(2),
    payment: { termsDigest: digest(20), orderDigest: digest(21) },
  });
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  const run = (...args: string[]) =>
    approvalCli(["--approvals", approvals, "--gate-key", gateKey, "--key", path, ...args]);
  await run("approve", digest(1));
  const approved = readFileSync(join(approvals, `${digest(1)}.answer.jws`), "utf8");
  expect(answerDigest(approved)).toBe(digest(1));
  expect(peekHeader(approved).kid).toBe(key.kid);
  const answer = payload(approved);
  expect(answer).toMatchObject({
    type: "OwnerApproval",
    actionDigest: digest(1),
    actor: request(1).actor,
    issuer: request(1).issuer,
    conversation: request(1).conversation,
    decision: "approve",
  });
  expect(answer.payment).toBeUndefined();
  expect(Date.parse(answer.validUntil) - Date.parse(answer.issuedAt)).toBe(5 * 60_000);
  await run("deny", digest(2));
  const denied = payload(readFileSync(join(approvals, `${digest(2)}.answer.jws`), "utf8"));
  expect(denied).toMatchObject({
    actionDigest: digest(2),
    decision: "deny",
    payment: { termsDigest: digest(20), orderDigest: digest(21) },
  });
  // An answered request cannot be answered again or overwritten.
  await expect(run("deny", digest(1))).rejects.toThrow(/EEXIST/);
  expect(readFileSync(join(approvals, `${digest(1)}.answer.jws`), "utf8")).toBe(approved);
});

test("a replaced or unsigned request is never displayed or answered", async () => {
  const { root, approvals, gateKey } = folder();
  const { path } = await principalKey(root);
  const out = vi.spyOn(console, "log").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  // The genuine digest, actor, conversation and payment fields with replaced text.
  writeFileSync(
    join(approvals, `${digest(1)}.request.json`),
    JSON.stringify(request(1, "Approve a harmless thing")),
  );
  await publish(approvals, request(2, "Approve a harmless thing"), impostor);
  const genuine = await signed(request(3));
  const [header, , signature] = genuine.split(".");
  const swapped = Buffer.from(JSON.stringify(request(3, "Approve a harmless thing"))).toString(
    "base64url",
  );
  writeFileSync(join(approvals, `${digest(3)}.request.json`), `${header}.${swapped}.${signature}`);
  const run = (...args: string[]) =>
    approvalCli(["--approvals", approvals, "--gate-key", gateKey, ...args]);
  await run("list");
  expect(out.mock.calls).toEqual([]);
  for (const n of [1, 2, 3]) {
    await expect(run("--key", path, "approve", digest(n))).rejects.toThrow(
      /not signed by the gate/,
    );
    expect(existsSync(join(approvals, `${digest(n)}.answer.jws`))).toBe(false);
  }
});

test("the pinned gate key must be a valid public key record", async () => {
  const { root, approvals, gateKey } = folder();
  await publish(approvals, request(1));
  const run = (key: string) => approvalCli(["--approvals", approvals, "--gate-key", key, "list"]);
  await expect(approvalCli(["--approvals", approvals, "list"])).rejects.toThrow(
    /Missing --gate-key/,
  );
  const bad = join(root, "bad.json");
  const record = JSON.parse(readFileSync(gateKey, "utf8"));
  writeFileSync(bad, JSON.stringify({ ...record, kid: impostor.kid }));
  await expect(run(bad)).rejects.toThrow(/Invalid gate key/);
  const { privateJwk } = await generateSigningKey("EdDSA");
  writeFileSync(bad, JSON.stringify({ ...record, publicJwk: privateJwk }));
  await expect(run(bad)).rejects.toThrow(/Invalid gate key/);
  writeFileSync(bad, "{not json");
  await expect(run(bad)).rejects.toThrow(/Unreadable gate key/);
  symlinkSync(gateKey, join(root, "linked.json"));
  await expect(run(join(root, "linked.json"))).rejects.toThrow(/Unreadable gate key/);
  expect((await loadGateKey(gateKey)).kid).toBe(gate.kid);
});

test("the approve command refuses bad input before signing", async () => {
  const { root, approvals, gateKey } = folder();
  const { path } = await principalKey(root);
  await publish(approvals, request(1));
  const run = (...args: string[]) =>
    approvalCli(["--approvals", approvals, "--gate-key", gateKey, ...args]);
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
  writeFileSync(join(approvals, `${digest(4)}.request.json`), await signed(request(5)));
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
  expect(help.stdout).toContain("answerable-approve --approvals DIR --gate-key FILE list");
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
