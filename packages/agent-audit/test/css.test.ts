// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5

import { issueApproval, issueMandate, mandateToTurtle } from "@jeswr/agent-mandate";
import { digestOf } from "@jeswr/agent-model";
import { createNodeGuardedFetch } from "@jeswr/guarded-fetch/node";
import {
  buildBitstringStatusListCredential,
  createStatusBitstring,
  issue,
  setStatusBit,
} from "@jeswr/solid-vc";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { type ChildProcess, fork } from "child_process";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { once } from "events";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { mkdtemp, readFile, rm, writeFile } from "fs/promises";
import { DataFactory, Writer } from "n3";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { createServer } from "net";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { tmpdir } from "os";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { dirname, join } from "path";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { fileURLToPath } from "url";
import { afterAll, beforeAll, expect, it } from "vitest";
import { runAuditCli } from "../src/cli.js";
import { FileLedger } from "../src/file-ledger.js";
import { MemoryLedger } from "../src/ledger.js";
import { loadTrace } from "../src/reader.js";
import type { AuditFetch } from "../src/transport.js";
import { AuditWriter, PodMirror } from "../src/writer.js";
import { AT, fixture, required } from "./fixture.js";

let child: ChildProcess;
let directory: string;
let root: string;
const localIo = createNodeGuardedFetch({ allowLoopback: true, maxRedirects: 0 });
beforeAll(async () => {
  const reservation = createServer();
  reservation.listen(0, "127.0.0.1");
  await once(reservation, "listening");
  const port = (reservation.address() as { port: number }).port;
  await new Promise<void>((resolve) => reservation.close(() => resolve()));
  root = `http://localhost:${port}/`;
  directory = await mkdtemp(join(tmpdir(), "audit-css-"));
  const css = dirname(fileURLToPath(import.meta.resolve("@solid/community-server/package.json")));
  const config = JSON.parse(await readFile(join(css, "config/file-root.json"), "utf8"));
  config.import = config.import.map((s: string) =>
    s
      .replace("storage/backend/file.json", "storage/backend/memory.json")
      .replace("util/resource-locker/file.json", "util/resource-locker/memory.json")
      // Test-only, loopback-only: `Authorization: WebID <iri>` stands in for a signed-in account,
      // so one pod can tell the owner, an auditor and anonymous requests apart.
      .replace("ldp/authentication/dpop-bearer.json", "ldp/authentication/debug-auth-header.json"),
  );
  const configPath = join(directory, "memory.json");
  await writeFile(configPath, JSON.stringify(config));
  child = fork(
    fileURLToPath(new URL("./css-process.mjs", import.meta.url)),
    [configPath, String(port)],
    {
      stdio: ["ignore", "pipe", "pipe", "ipc"],
      execArgv: [],
      env: { ...process.env, NODE_ENV: "production" },
    },
  );
  let output = "";
  child.stderr?.on("data", (b) => {
    output += String(b);
  });
  child.stdout?.on("data", (b) => {
    output += String(b);
  });
  await new Promise<void>((resolve, reject) => {
    child.once("message", () => resolve());
    child.once("exit", (code) => reject(new Error(`CSS exited ${code}: ${output}`)));
    child.once("error", reject);
  });
}, 60000);
afterAll(async () => {
  if (child && child.exitCode === null) {
    const exited = once(child, "exit");
    child.kill("SIGTERM");
    await exited;
  }
  if (directory) await rm(directory, { recursive: true, force: true });
});

it("mirrors batches and rotating writer appends through CSS head updates without PUT ETags", async () => {
  const record = {
    type: "ingest",
    id: "urn:event:css",
    agent: new URL("profile/agent#me", root).href,
    owner: new URL("profile/card#me", root).href,
  } as const;
  const commits: { status: number; etag: string | null; headers: Headers }[] = [];
  const io: AuditFetch = async (input, init) => {
    const response = await localIo(input, init);
    if (String(input).endsWith("chain.ttl") && init?.method === "PUT")
      commits.push({
        status: response.status,
        etag: response.headers.get("etag"),
        headers: new Headers(init.headers),
      });
    expect(init?.credentials).toBe("omit");
    expect(new Headers(init?.headers).has("authorization")).toBe(false);
    return response;
  };
  const batchRoot = new URL("batch/", root).href;
  const batch = new MemoryLedger();
  for (let i = 0; i < 3; i++) batch.append(record, AT);
  await new PodMirror(io, batchRoot).sync(batch.entries());
  expect((await loadTrace(io, batchRoot)).entries).toEqual(batch.entries());

  const writerRoot = new URL("writer/", root).href;
  const ledger = new FileLedger(join(directory, "events.jsonl"), {
    segmentMaxEntries: 2,
    maxSegments: 1,
  });
  const writer = new AuditWriter(ledger, new PodMirror(io, writerRoot));
  for (let i = 0; i < 5; i++) await writer.append(record, AT);
  const trace = await loadTrace(io, writerRoot);
  expect(trace.chain.ok).toBe(true);
  expect(trace.entries.map((entry) => entry.record.type)).toEqual([
    "ingest",
    "ingest",
    "ingest",
    "ingest",
    "ledger-checkpoint",
    "ingest",
  ]);
  expect(trace.entries.slice(-ledger.entries().length)).toEqual(ledger.entries());
  expect(commits).toHaveLength(9);
  expect(commits.every((commit) => commit.etag === null)).toBe(true);
  expect(commits.filter((commit) => commit.status === 201)).toHaveLength(2);
  const updates = commits.filter((commit) => commit.status === 205);
  expect(updates).toHaveLength(7);
  expect(updates.every((commit) => commit.headers.has("if-match"))).toBe(true);
}, 60000);

it("audits a real in-memory CSS pod anonymously: intact, forged, out-of-scope, revoked and missing PROV", async () => {
  const f = await fixture(root);
  async function upload() {
    for (const [url, resource] of f.pod.resources) {
      const result = await localIo(url, {
        method: "PUT",
        headers: { "Content-Type": resource.contentType },
        body: resource.body,
      });
      expect(result.ok, `PUT fixture resource (${result.status})`).toBe(true);
    }
  }
  async function cli(expected: number, breach?: string) {
    const lines: string[] = [];
    const requests: RequestInit[] = [];
    const code = await runAuditCli([f.proposal], (line) => lines.push(line), {
      fetch: async (input, init) => {
        requests.push(init as RequestInit);
        return localIo(input, init);
      },
    });
    expect(code, lines.join("\n")).toBe(expected);
    if (breach) expect(lines).toContain(`BREACH ${breach}`);
    expect(
      requests.every(
        (init) => init.credentials === "omit" && !new Headers(init.headers).has("authorization"),
      ),
    ).toBe(true);
  }
  await upload();
  await cli(0);
  f.pod.put(
    f.approvalId,
    required(f.pod.resources.get(f.approvalId)).body.replace(
      f.approval.termsDigest,
      digestOf("forged terms"),
    ),
    "application/trig",
  );
  await upload();
  await cli(1, "forged-approval");
  f.pod.put(
    f.approvalId,
    await issueApproval(f.approval, f.p256, new Date(AT)),
    "application/trig",
  );
  const scoped = { ...f.mandate, withApproval: { ...f.mandate.withApproval, permissions: [] } };
  f.pod.put(
    f.mandateId,
    await mandateToTurtle(
      await issueMandate(scoped, f.ed, { statusListCredential: f.statusId, statusListIndex: "1" }),
    ),
    "application/trig",
  );
  await upload();
  await cli(1, "out-of-scope");
  f.pod.put(f.mandateId, await mandateToTurtle(f.vc), "application/trig");
  const bits = createStatusBitstring();
  setStatusBit(bits, 1, true);
  const status = await issue({
    credential: await buildBitstringStatusListCredential({
      id: f.statusId,
      issuer: f.owner,
      statusPurpose: "revocation",
      bits,
      validFrom: AT,
      validUntil: "2026-11-26T12:00:00.000Z",
    }),
    key: f.ed,
    options: { created: new Date(AT) },
  });
  f.pod.put(f.statusId, JSON.stringify(status), "application/ld+json");
  await upload();
  await cli(1, "revoked-at-time");
  expect((await localIo(new URL("agent/audit/3.ttl", root), { method: "DELETE" })).ok).toBe(true);
  await cli(1, "missing-prov");
}, 60000);

const ACL = "http://www.w3.org/ns/auth/acl#";
/**
 * An ACL in the shape the suite's "Share with an auditor" dialog writes on each shared container
 * (WacSharingAdapter over the verified owner-only policy): the owner's own rule, and the
 * auditor's Read on the container and its members, nothing more.
 */
function containerAcl(container: string, owner: string, readers: Record<string, string[]>) {
  const { blankNode, namedNode, quad } = DataFactory;
  const writer = new Writer({ prefixes: { acl: ACL } });
  const rule = (agent: string, modes: string[], agentClass = false) => {
    const node = blankNode();
    writer.addQuad(
      quad(
        node,
        namedNode("http://www.w3.org/1999/02/22-rdf-syntax-ns#type"),
        namedNode(`${ACL}Authorization`),
      ),
    );
    writer.addQuad(
      quad(node, namedNode(`${ACL}${agentClass ? "agentClass" : "agent"}`), namedNode(agent)),
    );
    writer.addQuad(quad(node, namedNode(`${ACL}accessTo`), namedNode(container)));
    writer.addQuad(quad(node, namedNode(`${ACL}default`), namedNode(container)));
    for (const mode of modes)
      writer.addQuad(quad(node, namedNode(`${ACL}mode`), namedNode(ACL + mode)));
  };
  rule(owner, ["Read", "Write", "Control"]);
  for (const [agent, modes] of Object.entries(readers))
    rule(agent, modes, agent === "http://xmlns.com/foaf/0.1/Agent");
  return new Promise<string>((resolve, reject) =>
    writer.end((error, body) => (error ? reject(error) : resolve(body))),
  );
}

it("an auditor's own account passes the audit once the owner shares the four containers, and fails before", async () => {
  const storage = new URL("shared-audit/", root).href;
  const f = await fixture(storage);
  const auditor = new URL("auditor/profile/card#me", root).href;
  const stranger = new URL("stranger/profile/card#me", root).href;
  const as =
    (webId?: string): AuditFetch =>
    (input, init) => {
      const headers = new Headers(init?.headers);
      if (webId) headers.set("authorization", `WebID ${webId}`);
      return localIo(input, { ...init, headers });
    };
  const owner = as(f.owner);
  async function put(url: string, body: string, contentType = "text/turtle", io = owner) {
    const result = await io(url, { method: "PUT", headers: { "Content-Type": contentType }, body });
    expect(result.ok, `PUT ${url} (${result.status})`).toBe(true);
  }
  // The owner's pod: owner-only below the storage root, the WebID profile public as usual.
  await put(`${storage}.acl`, await containerAcl(storage, f.owner, {}), "text/turtle", as());
  await put(
    `${storage}profile/.acl`,
    await containerAcl(`${storage}profile/`, f.owner, {
      "http://xmlns.com/foaf/0.1/Agent": ["Read"],
    }),
  );
  for (const [url, resource] of f.pod.resources)
    await put(url, resource.body, resource.contentType);
  async function cli(io: AuditFetch) {
    const lines: string[] = [];
    const code = await runAuditCli([f.proposal], (line) => lines.push(line), { fetch: io });
    return { code, lines };
  }
  // Before the share nobody but the owner can read the trace.
  for (const io of [as(auditor), as()]) {
    const before = await cli(io);
    expect(before.code, before.lines.join("\n")).toBe(1);
    expect(before.lines).toContain("BREACH unwalkable");
  }
  expect((await cli(owner)).code).toBe(0);
  const containers = ["audit", "mandates", "proposals", "approvals"].map(
    (name) => `${storage}agent/${name}/`,
  );
  for (const container of containers)
    await put(`${container}.acl`, await containerAcl(container, f.owner, { [auditor]: ["Read"] }));
  // Read is all the auditor got: writing to a shared container is still refused.
  const write = await as(auditor)(`${storage}agent/audit/99.ttl`, {
    method: "PUT",
    headers: { "Content-Type": "text/turtle" },
    body: "",
  });
  expect(write.status).toBe(403);
  // The auditor needs no agent or owner credential, only their own account: the library itself
  // presents nothing, and the auditor's transport adds their own sign-in to every request.
  const requests: RequestInit[] = [];
  const shared = await cli(async (input, init) => {
    requests.push(init as RequestInit);
    return as(auditor)(input, init);
  });
  expect(shared.code, shared.lines.join("\n")).toBe(0);
  expect(shared.lines).toContain("PASS");
  expect(requests.length).toBeGreaterThan(0);
  expect(
    requests.every(
      (init) => init.credentials === "omit" && !new Headers(init.headers).has("authorization"),
    ),
  ).toBe(true);
  // The grant names the auditor alone: anonymous readers and other accounts still fail.
  for (const io of [as(), as(stranger)]) expect((await cli(io)).code).toBe(1);
  // One container left unshared (here, approvals) is enough for the walk to fail.
  await put(`${containers[3]}.acl`, await containerAcl(containers[3] as string, f.owner, {}));
  expect((await cli(as(auditor))).code).toBe(1);
}, 60000);
