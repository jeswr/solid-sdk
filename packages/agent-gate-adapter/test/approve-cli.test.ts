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
  chownSync,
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
  answerBinding,
  answerDigest,
  approvalsDirectory,
  listRequests,
  loadGateKey,
  REQUEST_TYP,
  requestHash,
  verifyRequest,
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
  issuance: `urn:uuid:00000000-0000-4000-9000-${String(n).padStart(12, "0")}`,
  issuedAt: "2026-01-01T00:00:00.000Z",
  occurrence: n,
});

/** Whether this platform gives the approvals folder an open-handle path. */
const handleIo = (() => {
  const root = mkdtempSync(join(tmpdir(), "gate-adapter-probe-"));
  try {
    const probe = approvalsDirectory(root);
    probe.close();
    return probe.pinned;
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
})();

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
  const opened = (value: string) => {
    const handle = approvalsDirectory(value);
    try {
      return same(handle.path);
    } finally {
      handle.close();
    }
  };
  expect(opened(approvals)).toBe(true);
  chmodSync(approvals, 0o2770);
  expect(opened(approvals)).toBe(true);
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

test("the folder handle lives until it is closed", () => {
  const { approvals } = folder();
  const handle = approvalsDirectory(approvals);
  expect(existsSync(handle.path)).toBe(true);
  handle.close();
  handle.close();
  // A pinned path is the open handle itself, so closing it ends the path too.
  expect(existsSync(handle.path)).toBe(!handle.pinned);
});

test("without an open-handle path the canonical path must name the folder that was checked", () => {
  const { root, approvals } = folder();
  const fallback = approvalsDirectory(approvals, { platform: "darwin" });
  expect(fallback).toMatchObject({ pinned: false });
  expect(statSync(fallback.path).ino).toBe(statSync(approvals).ino);
  fallback.close();
  // The folder is swapped between the check and resolving its canonical path.
  const elsewhere = join(root, "elsewhere");
  mkdirSync(elsewhere, { mode: 0o700 });
  expect(() =>
    approvalsDirectory(approvals, { platform: "darwin", realpath: () => elsewhere }),
  ).toThrow(/private or group-only/);
});

test.runIf(handleIo)(
  "a validated folder keeps naming the same directory when it or a parent is swapped",
  async () => {
    const { root } = folder();
    const parent = join(root, "parent");
    mkdirSync(join(parent, "approvals"), { recursive: true, mode: 0o700 });
    const handle = approvalsDirectory(join(parent, "approvals"));
    try {
      // Another account swaps the parent for a symlink to a directory it controls.
      renameSync(parent, join(root, "moved"));
      mkdirSync(join(root, "elsewhere", "approvals"), { recursive: true, mode: 0o700 });
      symlinkSync(join(root, "elsewhere"), parent);
      await publish(handle.path, request(1));
      expect(readdirSync(join(root, "moved", "approvals"))).toEqual([`${digest(1)}.request.json`]);
      expect(readdirSync(join(root, "elsewhere", "approvals"))).toEqual([]);
      const listed = await listRequests(handle.path, gate);
      expect(listed.requests.map(({ request }) => request.id)).toEqual([digest(1)]);
    } finally {
      handle.close();
    }
  },
);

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
  expect(listed.requests.map(({ request }) => request.id)).toEqual([digest(1), digest(2)]);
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
  const hash = requestHash(readFileSync(join(approvals, `${digest(1)}.request.json`), "utf8"));
  expect(out.mock.calls).toEqual([
    [
      JSON.stringify({
        ...request(1, "Line\\u001b[2J\\u202ehidden"),
        requestHash: hash,
      }).replaceAll("\\\\u", "\\u"),
    ],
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
  // The answer's id names the hash of the exact signed request it answers.
  expect(answerBinding(approved)).toBe(
    requestHash(readFileSync(join(approvals, `${digest(1)}.request.json`), "utf8")),
  );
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

test("approve with --request-hash signs only the request that was listed", async () => {
  const { root, approvals, gateKey } = folder();
  const { path } = await principalKey(root);
  await publish(approvals, request(1, "Send the old terms?"));
  const listed = requestHash(readFileSync(join(approvals, `${digest(1)}.request.json`), "utf8"));
  // The gate re-signs the request for a new hold before the principal approves.
  writeFileSync(
    join(approvals, `${digest(1)}.request.json`),
    await signed({ ...request(1, "Send the revised terms?"), occurrence: 9 }),
  );
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  const run = (...args: string[]) =>
    approvalCli(["--approvals", approvals, "--gate-key", gateKey, "--key", path, ...args]);
  await expect(run("--request-hash", listed, "approve", digest(1))).rejects.toThrow(
    /changed since it was listed/,
  );
  expect(existsSync(join(approvals, `${digest(1)}.answer.jws`))).toBe(false);
  const current = requestHash(readFileSync(join(approvals, `${digest(1)}.request.json`), "utf8"));
  await run("--request-hash", current, "approve", digest(1));
  const answer = readFileSync(join(approvals, `${digest(1)}.answer.jws`), "utf8");
  expect(answerBinding(answer)).toBe(current);
});

test("a gate-key JWS of another type is never a request", async () => {
  const { approvals } = folder();
  const jws = await signCompact(gate, "awp-owner-approval+jws", request(1));
  await expect(verifyRequest(jws, digest(1), gate)).rejects.toThrow(/not signed by the gate/);
  writeFileSync(join(approvals, `${digest(1)}.request.json`), jws);
  expect((await listRequests(approvals, gate)).requests).toEqual([]);
  await expect(verifyRequest(await signed(request(1)), digest(1), gate)).resolves.toMatchObject({
    id: digest(1),
  });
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
  // Anyone who could replace the pinned key could sign requests that verify.
  for (const mode of [0o664, 0o646]) {
    chmodSync(gateKey, mode);
    await expect(loadGateKey(gateKey)).rejects.toThrow(/owned by this account/);
  }
  chmodSync(gateKey, 0o644);
  // A key file owned by another account: chown needs root, so an unprivileged run (CI) uses a
  // system file that another account owns instead.
  let foreign = gateKey;
  if (process.getuid?.() === 0) chownSync(gateKey, 4242, 4242);
  else foreign = "/etc/passwd";
  expect(statSync(foreign).uid).not.toBe(process.getuid?.());
  await expect(loadGateKey(foreign)).rejects.toThrow(/owned by this account/);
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
