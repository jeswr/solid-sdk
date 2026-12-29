// biome-ignore-all lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Claude Opus 5.5 (Brief 60-80b)

import { FileLedger as AuditFileLedger, MemoryLedger } from "@jeswr/agent-audit";
import { type LedgerEntry, seal } from "@jeswr/agent-audit/verify";
import { encodeEnvelope, encodeEventContent } from "@jeswr/agent-channels";
import { createDirectReader } from "@jeswr/agent-channels/direct";
import { parseMatrixMessage } from "@jeswr/agent-channels/matrix";
import { RecordingTokenProvider } from "@jeswr/agent-channels/testing";
import { CredentialStore, noTransport } from "@jeswr/agent-credentials";
import { digestBytes } from "@jeswr/agent-model";
import {
  AgentRuntime,
  CONFIG_ED25519,
  FileLedger,
  FileStateStore,
  PILOT_PROFILE,
  readAgent,
} from "@jeswr/agent-reference";
import { craftSigned } from "@jeswr/agent-reference/scenarios/common";
import { LEDGER_GENESIS, readLedgerSegment } from "@jeswr/agent-reference/store/ledger";
import { readRuntimeStateFile } from "@jeswr/agent-reference/store/state";
import { randomUUID } from "crypto";
import {
  mkdtemp,
  open,
  readdir,
  readFile,
  rm,
  stat,
  truncate,
  unlink,
  writeFile,
} from "fs/promises";
import { tmpdir } from "os";
import { dirname, join } from "path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { event } from "../../../packages/agent-channels/test/fixtures/matrix.js";
import {
  inspectGateDecisionMismatch,
  readGateStatus,
  repairTornGateSegment,
  resolveGateDecisionMismatch,
} from "../src/gate.js";
import * as daemon from "../src/index.js";
import { acquireLocalLease } from "../src/local.js";
import { createTestGate } from "../src/testing.js";

vi.mock("fs/promises", async (original) => {
  const fs = await original<typeof import("fs/promises")>();
  return { ...fs, open: vi.fn(fs.open), unlink: vi.fn(fs.unlink) };
});

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "brief-41-"));
});
afterEach(async () => {
  vi.mocked(open).mockReset();
  vi.mocked(unlink).mockReset();
  await rm(root, { recursive: true, force: true });
});

const now = () => new Date("2026-10-19T08:00:00Z");
const agentWebId = "https://agent.example/card#id";
const ownerWebId = "https://owner.example/card#id";
const approve = async () => true;
const options = () => ({
  directory: join(root, "gate"),
  ownerDir: join(root, "owner"),
  agentWebId,
  ownerWebId,
  now,
  defaultLifetimeDays: 365,
  confirm: approve,
});

it("refuses colocated custody before confirmation or filesystem writes", async () => {
  const o = options();
  const confirm = vi.fn(approve);
  await expect(
    daemon.initGate({ ...o, ownerDir: join(o.directory, "owner"), confirm }),
  ).rejects.toThrow(/outside/);
  expect(confirm).not.toHaveBeenCalled();
  expect(await readdir(root)).toEqual([]);
});

it("confirms before writing and uses private keys in separate directories", async () => {
  const o = options();
  await daemon.initGate({
    ...o,
    confirm: async () => {
      expect(await readdir(root)).toEqual([]);
      return false;
    },
  });
  expect(await readdir(root)).toEqual([]);
  await daemon.initGate(o);
  await expect(daemon.initGate(o)).rejects.toThrow(/already exists/);
  expect((await stat(o.directory)).mode & 0o777).toBe(0o700);
  expect(await readdir(join(o.directory, "keys"))).toEqual(["actor.private.jwk.json"]);
  for (const key of [
    join(o.directory, "keys", "actor.private.jwk.json"),
    join(o.ownerDir, "gate", "owner.private.jwk.json"),
  ]) {
    expect((await stat(key)).mode & 0o777).toBe(0o600);
  }
});

it("rejects a card whose declared key thumbprint differs from its JWK", async () => {
  const o = options();
  await daemon.initGate(o);
  const peerDir = join(root, "peer");
  await daemon.initGate({
    ...o,
    directory: peerDir,
    agentWebId: "https://peer.example/actor#id",
    ownerWebId: "https://peer.example/owner#id",
  });
  const card = JSON.parse(await readFile(join(peerDir, "card.json"), "utf8"));
  card.actorKey.kid = card.partyKey.kid;
  const confirm = vi.fn(approve);
  await expect(daemon.pinPeer({ ...o, card, confirm })).rejects.toThrow();
  expect(confirm).not.toHaveBeenCalled();
});

it("rejects a nested key subject that names the daemon's own actor", async () => {
  const o = options();
  const { peer, gate } = await createTestGate();
  await gate.close();
  await daemon.initGate(o);
  const card = { ...peer.card, actorKey: { ...peer.card.actorKey, subject: o.agentWebId } };
  const confirm = vi.fn(approve);
  await expect(daemon.pinPeer({ ...o, card, confirm })).rejects.toThrow(/subject/);
  expect(confirm).not.toHaveBeenCalled();
  expect((await readGateStatus(o.directory)).peers).toEqual([]);
});

it("requires a lifetime before confirmation and saves the earlier expiry for each pin", async () => {
  const o = options();
  const { peer, gate } = await createTestGate();
  await gate.close();
  await daemon.initGate(o);
  const confirm = vi.fn(async (_prompt: string) => true);
  await expect(
    daemon.pinPeer({ ...o, card: peer.card, confirm, defaultLifetimeDays: undefined }),
  ).rejects.toThrow(/defaultLifetimeDays/);
  expect(confirm).not.toHaveBeenCalled();
  const earlier = "2026-10-20T08:00:00Z";
  const card = { ...peer.card, actorKey: { ...peer.card.actorKey, validUntil: earlier } };
  expect(await daemon.pinPeer({ ...o, card, confirm, defaultLifetimeDays: 2 })).toBe(true);
  const { trust } = await readAgent(root, "gate");
  expect(trust.keys.find((k) => k.kid === peer.actorKey.kid)?.validUntil).toBe(earlier);
  expect(trust.keys.find((k) => k.kid === peer.ownerKey.kid)?.validUntil).toBe(
    "2026-10-21T08:00:00.000Z",
  );
  expect(confirm.mock.calls[0]?.[0]).toContain(earlier);
});

it("atomically replaces trust.ttl and preserves the previously opened pins", async () => {
  const o = options();
  const { peer, gate } = await createTestGate();
  await gate.close();
  await daemon.initGate(o);
  const path = join(o.directory, "trust.ttl");
  const previous = await open(path, "r");
  try {
    const before = await readFile(path, "utf8");
    expect(await daemon.pinPeer({ ...o, card: peer.card })).toBe(true);
    expect(await previous.readFile("utf8")).toBe(before);
    expect(await readFile(path, "utf8")).toContain(peer.actorKey.kid);
    expect((await stat(path)).mode & 0o777).toBe(0o600);
    expect((await readGateStatus(o.directory)).peers.map(({ thumbprint }) => thumbprint)).toContain(
      peer.actorKey.kid,
    );
  } finally {
    await previous.close();
  }
});

it.each(["legacy", "both"])("persists confirmed pins with %s trust files", async (format) => {
  const o = options();
  const { peer, gate } = await createTestGate();
  await gate.close();
  await daemon.initGate(o);
  const before = await readAgent(root, "gate");
  const json = join(o.directory, "trust.json");
  const turtle = join(o.directory, "trust.ttl");
  const oldJson = JSON.stringify(before.trust);
  await writeFile(json, oldJson);
  if (format === "legacy") await unlink(turtle);
  expect(await daemon.pinPeer({ ...o, card: peer.card })).toBe(true);
  const reopened = await readAgent(root, "gate");
  expect(reopened.trust.keys.map(({ kid }) => kid)).toContain(peer.actorKey.kid);
  if (format === "both") expect(await readFile(json, "utf8")).toBe(oldJson);
  else expect((await stat(json)).mode & 0o777).toBe(0o600);
});

it("closes the lease handle if the lock disappeared before release", async () => {
  const lock = join(root, "pin.lock");
  const fs = await vi.importActual<typeof import("fs/promises")>("fs/promises");
  const handle = await fs.open(lock, "wx", 0o600);
  vi.mocked(open).mockResolvedValueOnce(handle);
  try {
    const release = await acquireLocalLease(root, "pin.lock");
    await unlink(lock);
    await expect(release()).rejects.toMatchObject({ code: "ENOENT" });
    expect(handle.fd).toBe(-1);
  } finally {
    await handle.close();
  }
});

it("allows another pin after the new lease fails to sync", async () => {
  const o = options();
  const { peer, gate } = await createTestGate();
  await gate.close();
  await daemon.initGate(o);
  const fs = await vi.importActual<typeof import("fs/promises")>("fs/promises");
  const lock = join(o.directory, "pin.lock");
  vi.mocked(open).mockImplementation(async (path, flags, mode) => {
    const handle = await fs.open(path, flags, mode);
    if (path === lock && flags === "wx")
      handle.sync = async () => {
        throw new Error("pin lease sync failed");
      };
    return handle;
  });
  await expect(daemon.pinPeer({ ...o, card: peer.card })).rejects.toThrow("pin lease sync failed");
  vi.mocked(open).mockReset();
  await expect(stat(lock)).rejects.toMatchObject({ code: "ENOENT" });
  await expect(daemon.pinPeer({ ...o, card: peer.card })).resolves.toBe(true);
});

it("keeps both pins when two operators confirm concurrently", async () => {
  const o = options();
  await daemon.initGate(o);
  const peers = await Promise.all(
    ["first", "second"].map(async (name) => {
      const directory = join(root, name);
      await daemon.initGate({
        ...o,
        directory,
        agentWebId: `https://${name}.example/actor#id`,
        ownerWebId: `https://${name}.example/owner#id`,
      });
      return JSON.parse(await readFile(join(directory, "card.json"), "utf8"));
    }),
  );
  let confirmations = 0;
  let release!: () => void;
  const bothConfirmed = new Promise<void>((resolve) => {
    release = resolve;
  });
  const confirm = async () => {
    if (++confirmations === peers.length) release();
    await bothConfirmed;
    return true;
  };
  expect(await Promise.all(peers.map((card) => daemon.pinPeer({ ...o, card, confirm })))).toEqual([
    true,
    true,
  ]);
  expect(
    (await readGateStatus(o.directory)).peers.map(({ thumbprint }) => thumbprint).sort(),
  ).toEqual(peers.flatMap(({ actorKey, partyKey }) => [actorKey.kid, partyKey.kid]).sort());
});

it.each([
  { outcome: "checking" },
  { outcome: "refused", reason: "bad-signature" },
])("holds an uncommitted $outcome verdict across Matrix bridge hints", async (verdict) => {
  const o = options();
  await daemon.initGate(o);
  const gate = await daemon.openGate(o);
  try {
    const native = event("$signed", {
      msgtype: "m.text",
      body: "Fixture",
      ...encodeEventContent("a.b.c"),
    });
    const item = { id: native.event_id, raw: JSON.stringify(native) };
    const first = parseMatrixMessage(item);
    const retry = parseMatrixMessage({
      ...item,
      native: JSON.stringify({ bridge: "signal", event: native }),
    });
    expect(first.jsonLdBlocks).toHaveLength(1);
    expect(retry.jsonLdBlocks).toEqual(first.jsonLdBlocks);
    expect(retry.rawSha256).toBe(first.rawSha256);
    const stored = JSON.stringify({
      ...verdict,
      time: now().toISOString(),
    });
    const path = join(o.directory, `verdict-${first.rawSha256}.json`);
    await writeFile(path, stored, { mode: 0o600 });
    expect(
      await gate.check({ binding: "matrix", account: "fixture", message: retry }),
    ).toMatchObject({
      outcome: "refused",
      reason: "result-uncertain",
    });
    expect(await readFile(path, "utf8")).toBe(stored);
  } finally {
    await gate.close();
  }
});

it("records an indeterminate check for a malformed verdict in the gate ledger", async () => {
  const o = options();
  await daemon.initGate(o);
  const gate = await daemon.openGate(o);
  const message = parseMatrixMessage({ id: "$one", raw: JSON.stringify(event()) });
  try {
    await writeFile(join(o.directory, `verdict-${message.rawSha256}.json`), "{", { mode: 0o600 });
    expect(
      await gate.check({
        binding: "matrix",
        account: "fixture",
        message: { ...message, jsonLdBlocks: [encodeEnvelope("a.b.c")] },
      }),
    ).toMatchObject({ outcome: "refused", reason: "indeterminate" });
    const records = readLedgerSegment(join(o.directory, "ledger.jsonl")).map(
      (entry) => entry.record,
    );
    expect(records).toContainEqual(
      expect.objectContaining({
        type: "binding-rejection",
        binding: "matrix",
        reason: "indeterminate",
        digest: `sha-256:${message.rawSha256}`,
      }),
    );
    expect(records.at(-1)).toMatchObject({
      type: "suite-gate-decision",
      outcome: "refuse",
      reason: "indeterminate",
      messageDigest: `sha-256:${message.rawSha256}`,
    });
  } finally {
    await gate.close();
  }
});

it("keeps interrupted digests and refuses to open an altered ledger", async () => {
  const o = options();
  await daemon.initGate(o);
  const gate = await daemon.openGate(o);
  const rawSha256 = "a".repeat(64);
  const path = join(o.directory, `verdict-${rawSha256}.json`);
  try {
    await writeFile(path, JSON.stringify({ outcome: "checking", time: now().toISOString() }), {
      mode: 0o600,
    });
    const base = {
      channel: "direct",
      textBody: "",
      signals: {},
      rawSha256,
      rawByteLength: 0,
      rawMediaType: "application/json",
      warnings: [],
    };
    expect(
      await gate.check({
        binding: "direct",
        account: "fixture",
        message: {
          ...base,
          jsonLdBlocks: [
            '{"@context":{"agent":"https://jeswr.org/ns/agent#"},"@type":"agent:SignedMessage","agent:wireFormat":"jws-compact","agent:compactJws":"a.b.c"}',
          ],
        },
      }),
    ).toMatchObject({ outcome: "refused", reason: "result-uncertain" });
    expect(
      await gate.check({
        binding: "direct",
        account: "fixture",
        message: { ...base, rawSha256: "b".repeat(64) },
      }),
    ).toMatchObject({ outcome: "unstructured" });
    expect((await gate.status()).uncertainDigests).toEqual([`sha-256:${rawSha256}`]);
  } finally {
    await gate.close();
  }
  const ledger = join(o.directory, "ledger.jsonl");
  // The ledger is held as RDF: change a digest recorded in a sealed record in place.
  expect(JSON.stringify(readLedgerSegment(ledger).map((entry) => entry.record))).toContain(
    rawSha256,
  );
  const text = await readFile(ledger, "utf8");
  const altered = text.replace(rawSha256, "c".repeat(64));
  expect(altered).not.toBe(text);
  await writeFile(ledger, altered);
  await expect(daemon.openGate(o)).rejects.toThrow(/ledger/i);
});

async function signedInput(
  o: ReturnType<typeof options>,
  peer: Awaited<ReturnType<typeof createTestGate>>["peer"],
) {
  const { jws } = await craftSigned(peer, {
    profile: PILOT_PROFILE,
    configuration: CONFIG_ED25519,
    id: "urn:uuid:00000000-0000-4000-8000-000000000043",
    conversation: "urn:uuid:00000000-0000-4000-8000-100000000043",
    kind: "describe",
    from: { actor: peer.identity.actor },
    to: { actor: o.agentWebId },
    createdAt: now().toISOString(),
    expiresAt: "2026-10-19T09:00:00Z",
    body: {},
  });
  const direct = createDirectReader(
    { inboxes: new Map(), accepted: new Map() },
    new RecordingTokenProvider(),
  );
  return {
    jws,
    input: {
      binding: "direct",
      account: "fixture",
      message: direct.ingest.parse({ id: "message", raw: encodeEnvelope(jws) }),
    },
  };
}

it.each([
  "admitted",
  "unstructured",
  "refused",
])("syncs the verdict directory after publishing the commit before returning %s", async (outcome) => {
  const o = options();
  const { peer, gate: memory } = await createTestGate();
  await memory.close();
  await daemon.initGate(o);
  await daemon.pinPeer({ ...o, card: peer.card });
  const { input } = await signedInput(o, peer);
  if (outcome !== "admitted") {
    input.message = {
      ...input.message,
      jsonLdBlocks: outcome === "refused" ? ['{"@type":"agent:SignedMessage"}'] : [],
    };
  }
  const gate = await daemon.openGate(o);
  const fs = await vi.importActual<typeof import("fs/promises")>("fs/promises");
  const commit = `verdict-${input.message.rawSha256}.commit`;
  let committed = false;
  vi.mocked(open).mockImplementation(async (path, flags, mode) => {
    const handle = await fs.open(path, flags, mode);
    if (path === o.directory) {
      const sync = handle.sync.bind(handle);
      handle.sync = async () => {
        const files = await fs.readdir(o.directory);
        await sync();
        if (files.includes(commit)) committed = true;
      };
    }
    return handle;
  });
  try {
    expect(await gate.check(input)).toMatchObject({ outcome });
    expect(committed).toBe(true);
  } finally {
    await gate.close();
  }
});

it.each([
  { published: false, unlinkFails: false },
  { published: true, unlinkFails: false },
  { published: true, unlinkFails: true },
])("holds a verdict after sync failure (commit published: $published, unlink fails: $unlinkFails)", async ({
  published,
  unlinkFails,
}) => {
  const o = options();
  const { peer, gate: memory } = await createTestGate();
  await memory.close();
  await daemon.initGate(o);
  await daemon.pinPeer({ ...o, card: peer.card });
  const { input } = await signedInput(o, peer);
  const gate = await daemon.openGate(o);
  const fs = await vi.importActual<typeof import("fs/promises")>("fs/promises");
  const base = `verdict-${input.message.rawSha256}`;
  const commit = join(o.directory, `${base}.commit`);
  if (unlinkFails) {
    vi.mocked(unlink).mockImplementation(async (path) => {
      if (path === commit) throw new Error("commit cleanup failed");
      await fs.unlink(path);
    });
  }
  let failed = false;
  vi.mocked(open).mockImplementation(async (path, flags, mode) => {
    if (failed && flags === "wx" && typeof path === "string" && dirname(path) === o.directory)
      throw new Error("cannot create another verdict temporary file");
    const handle = await fs.open(path, flags, mode);
    if (path === o.directory) {
      const record = JSON.parse(await fs.readFile(join(o.directory, `${base}.json`), "utf8"));
      const files = await fs.readdir(o.directory);
      if (record.outcome === "admitted" && files.includes(`${base}.commit`) === published) {
        handle.sync = async () => {
          failed = true;
          throw new Error("directory fsync failed");
        };
      }
    }
    return handle;
  });
  try {
    expect(await gate.check(input)).toMatchObject({ outcome: "refused", reason: "indeterminate" });
    expect(failed).toBe(true);
    if (unlinkFails) {
      expect(unlink).toHaveBeenCalledWith(commit);
      expect((await stat(commit)).isFile()).toBe(true);
    }
    expect(await gate.check(input)).toMatchObject({
      outcome: "refused",
      reason: "result-uncertain",
    });
  } finally {
    await gate.close();
    vi.mocked(open).mockReset();
  }
  const reopened = await daemon.openGate(o);
  try {
    expect(await reopened.check(input)).toMatchObject({
      outcome: "refused",
      reason: "result-uncertain",
    });
  } finally {
    await reopened.close();
  }
});

it.each([
  true,
  false,
])("checks a Matrix carrier across bridge hints (hint first: %s)", async (hintFirst) => {
  const o = options();
  const { peer, gate: memory } = await createTestGate();
  await memory.close();
  await daemon.initGate(o);
  await daemon.pinPeer({ ...o, card: peer.card });
  const { jws } = await signedInput(o, peer);
  const native = event("$signed", {
    msgtype: "m.text",
    body: "Fixture",
    ...encodeEventContent(jws),
  });
  const item = { id: native.event_id, raw: JSON.stringify(native) };
  const hint = JSON.stringify({ bridge: "signal", event: native });
  const base = { binding: "matrix", account: "fixture" };
  const gate = await daemon.openGate(o);
  const first = await gate.check({
    ...base,
    message: parseMatrixMessage({ ...item, native: hintFirst ? hint : undefined }),
  });
  await gate.close();
  expect(first).toMatchObject({ outcome: "admitted" });
  const reopened = await daemon.openGate(o);
  try {
    expect(
      await reopened.check({
        ...base,
        message: parseMatrixMessage({ ...item, native: hintFirst ? undefined : hint }),
      }),
    ).toEqual(first);
  } finally {
    await reopened.close();
  }
});

// Syncs: 1 checking, 2 fence, 3 verdict, 4 commit, 5 confirmation, 6 fence removal.
// A failed sync 6 faults the gate instead; see the next test.
it.each([2, 3, 4, 5])("refuses retries when verdict directory sync %i fails", async (failure) => {
  const o = options();
  const { peer, gate: memory } = await createTestGate();
  await memory.close();
  await daemon.initGate(o);
  await daemon.pinPeer({ ...o, card: peer.card });
  const { input } = await signedInput(o, peer);
  const gate = await daemon.openGate(o);
  const fs = await vi.importActual<typeof import("fs/promises")>("fs/promises");
  let directorySyncs = 0;
  let outcomeDuringSync: string | undefined;
  const verdictPath = join(o.directory, `verdict-${input.message.rawSha256}.json`);
  const failSync = vi.fn(async () => {
    outcomeDuringSync = JSON.parse(await fs.readFile(verdictPath, "utf8")).outcome;
    throw new Error("directory fsync failed");
  });
  vi.mocked(open).mockImplementation(async (path, flags, mode) => {
    const handle = await fs.open(path, flags, mode);
    if (path === o.directory && ++directorySyncs === failure) handle.sync = failSync;
    return handle;
  });
  try {
    expect(await gate.check(input)).toMatchObject({ outcome: "refused", reason: "indeterminate" });
    expect(failSync).toHaveBeenCalledOnce();
    expect(outcomeDuringSync).toBe(failure === 2 ? "checking" : "admitted");
    expect(await gate.check(input)).toMatchObject({
      outcome: "refused",
      reason: "result-uncertain",
    });
  } finally {
    await gate.close();
  }
  const reopened = await daemon.openGate(o);
  try {
    expect(await reopened.check(input)).toMatchObject({
      outcome: "refused",
      reason: "result-uncertain",
    });
  } finally {
    await reopened.close();
  }
});

it.each([
  false,
  true,
])("holds an admission across restart when confirmation sync and commit cleanup fail (confirmation cleanup fails: %s)", async (confirmationCleanupFails) => {
  const o = options();
  const { peer, gate: memory } = await createTestGate();
  await memory.close();
  await daemon.initGate(o);
  await daemon.pinPeer({ ...o, card: peer.card });
  const { input } = await signedInput(o, peer);
  const gate = await daemon.openGate(o);
  const fs = await vi.importActual<typeof import("fs/promises")>("fs/promises");
  const base = join(o.directory, `verdict-${input.message.rawSha256}`);
  const failSync = vi.fn(async () => {
    throw new Error("confirmation directory sync failed");
  });
  vi.mocked(open).mockImplementation(async (path, flags, mode) => {
    const handle = await fs.open(path, flags, mode);
    if (path === o.directory && !failSync.mock.calls.length) {
      const files = await fs.readdir(o.directory);
      if (files.includes(`verdict-${input.message.rawSha256}.confirmed`)) handle.sync = failSync;
    }
    return handle;
  });
  vi.mocked(unlink).mockImplementation(async (path) => {
    if (path === `${base}.commit`) throw new Error("commit cleanup failed");
    if (confirmationCleanupFails && path === `${base}.confirmed`)
      throw new Error("confirmation cleanup failed");
    await fs.unlink(path);
  });
  try {
    await expect(gate.check(input)).resolves.toMatchObject({
      outcome: "refused",
      reason: "indeterminate",
    });
    expect(failSync).toHaveBeenCalledOnce();
    expect((await stat(`${base}.commit`)).isFile()).toBe(true);
    if (confirmationCleanupFails) expect((await stat(`${base}.confirmed`)).isFile()).toBe(true);
  } finally {
    await gate.close();
    vi.mocked(open).mockReset();
    vi.mocked(unlink).mockReset();
  }
  const reopened = await daemon.openGate(o);
  try {
    await expect(reopened.check(input)).resolves.toMatchObject({
      outcome: "refused",
      reason: "result-uncertain",
    });
  } finally {
    await reopened.close();
  }
});

it("faults on a fence removal that was not durable and recovers it as indeterminate, even if every proof survives", async () => {
  const o = options();
  const { peer, gate: memory } = await createTestGate();
  await memory.close();
  await daemon.initGate(o);
  await daemon.pinPeer({ ...o, card: peer.card });
  const { input } = await signedInput(o, peer);
  const gate = await daemon.openGate(o);
  const fs = await vi.importActual<typeof import("fs/promises")>("fs/promises");
  const name = `verdict-${input.message.rawSha256}`;
  const base = join(o.directory, name);
  const failSync = vi.fn(async () => {
    throw new Error("fence removal sync failed");
  });
  vi.mocked(open).mockImplementation(async (path, flags, mode) => {
    const handle = await fs.open(path, flags, mode);
    if (path === o.directory && !failSync.mock.calls.length) {
      const files = await fs.readdir(o.directory);
      if (files.includes(`${name}.confirmed`) && !files.includes(`${name}.prepared`))
        handle.sync = failSync;
    }
    return handle;
  });
  try {
    await expect(gate.check(input)).rejects.toThrow("Gate proof durability is unknown");
    expect(failSync).toHaveBeenCalledOnce();
    // The gate answers nothing more in this process.
    await expect(gate.check(input)).rejects.toThrow("Gate proof durability is unknown");
  } finally {
    await gate.close();
    vi.mocked(open).mockReset();
  }
  // A crash can persist the fence removal and keep both proofs; nothing authorized them.
  await expect(stat(`${base}.prepared`)).rejects.toThrow();
  expect((await stat(`${base}.confirmed`)).isFile()).toBe(true);
  const messageDigest = `sha-256:${input.message.rawSha256}`;
  const reopened = await daemon.openGate(o);
  try {
    expect(reopened.decisions(0)).toMatchObject([
      { outcome: "refuse", reason: "indeterminate", messageDigest },
    ]);
    expect(await reopened.check(input)).toMatchObject({
      outcome: "refused",
      reason: "result-uncertain",
    });
    expect(reopened.facts()).toEqual([]);
  } finally {
    await reopened.close();
  }
  // Recovery withdrew the proof on disk, so no ledger record is needed to keep it refused.
  await expect(stat(`${base}.confirmed`)).rejects.toThrow();
  expect((await readGateStatus(o.directory)).uncertainDigests).toContain(messageDigest);
});

it("recovers an admission as indeterminate when no ledger write succeeds after its proof", async () => {
  const o = options();
  const { peer, gate: memory } = await createTestGate();
  await memory.close();
  await daemon.initGate(o);
  await daemon.pinPeer({ ...o, card: peer.card });
  const { input } = await signedInput(o, peer);
  const gate = await daemon.openGate(o);
  const fs = await vi.importActual<typeof import("fs/promises")>("fs/promises");
  const name = `verdict-${input.message.rawSha256}`;
  const base = join(o.directory, name);
  const commit = AgentRuntime.prototype.commitBindingEvent;
  const failure = new Error("ledger unavailable");
  const writes = vi
    .spyOn(AgentRuntime.prototype, "commitBindingEvent")
    .mockImplementation(async function (this: AgentRuntime, record) {
      const files = await fs.readdir(o.directory);
      if (files.includes(`${name}.confirmed`) && !files.includes(`${name}.prepared`)) throw failure;
      return commit.call(this, record);
    });
  try {
    await expect(gate.check(input)).rejects.toThrow(failure);
    await expect(gate.check(input)).rejects.toThrow(failure);
  } finally {
    writes.mockRestore();
    await gate.close();
  }
  // Both proofs are durable and complete; only the missing authorization holds them.
  expect((await stat(`${base}.confirmed`)).isFile()).toBe(true);
  const messageDigest = `sha-256:${input.message.rawSha256}`;
  const reopened = await daemon.openGate(o);
  try {
    expect(reopened.decisions(0)).toMatchObject([
      { outcome: "refuse", reason: "indeterminate", messageDigest },
    ]);
    expect(await reopened.check(input)).toMatchObject({
      outcome: "refused",
      reason: "result-uncertain",
    });
    expect(reopened.facts()).toEqual([]);
  } finally {
    await reopened.close();
  }
  await expect(stat(`${base}.confirmed`)).rejects.toThrow();
});

it.each([
  "unstructured",
  "refused",
])("records an attempt before publishing a %s verdict proof", async (outcome) => {
  const o = options();
  const { peer, gate: memory } = await createTestGate();
  await memory.close();
  await daemon.initGate(o);
  const { input } = await signedInput(o, peer);
  input.message = {
    ...input.message,
    jsonLdBlocks: outcome === "refused" ? ['{"@type":"agent:SignedMessage"}'] : [],
  };
  const gate = await daemon.openGate(o);
  const commit = AgentRuntime.prototype.commitBindingEvent;
  const crash = new Error("interrupted after the result record");
  const interrupt = vi
    .spyOn(AgentRuntime.prototype, "commitBindingEvent")
    .mockImplementation(async function (this: AgentRuntime, record) {
      await commit.call(this, record);
      if (record.type === "suite-gate-result" && record.completion) throw crash;
    });
  try {
    await expect(gate.check(input)).rejects.toThrow(crash);
  } finally {
    interrupt.mockRestore();
    await gate.close();
  }
  const messageDigest = `sha-256:${input.message.rawSha256}`;
  const reopened = await daemon.openGate(o);
  try {
    expect(reopened.decisions(0)).toMatchObject([
      { outcome: "refuse", reason: "indeterminate", messageDigest },
    ]);
    expect(await reopened.check(input)).toMatchObject({
      outcome: "refused",
      reason: "result-uncertain",
    });
  } finally {
    await reopened.close();
  }
});

it("keeps the first decision fault when the check cannot record its refusal either", async () => {
  const o = options();
  const { peer, gate: memory } = await createTestGate();
  await memory.close();
  await daemon.initGate(o);
  await daemon.pinPeer({ ...o, card: peer.card });
  const { input } = await signedInput(o, peer);
  const gate = await daemon.openGate(o);
  const commit = AgentRuntime.prototype.commitBindingEvent;
  const first = new Error("result record failed");
  const interrupt = vi
    .spyOn(AgentRuntime.prototype, "commitBindingEvent")
    .mockImplementation(function (this: AgentRuntime, record) {
      if (record.type === "suite-gate-result") return Promise.reject(first);
      if (record.type === "binding-rejection")
        return Promise.reject(new Error("refusal record failed"));
      return commit.call(this, record);
    });
  try {
    await expect(gate.check(input)).rejects.toThrow(first);
    await expect(gate.check(input)).rejects.toThrow(first);
  } finally {
    interrupt.mockRestore();
    await gate.close();
  }
});

/** Leave an admission whose result names another transaction, interrupted before its decision. */
async function mismatchedAdmission(
  o: ReturnType<typeof options>,
  attempt: <T extends Record<string, unknown>>(record: T) => T = (record) => record,
  earlier?: <T extends Record<string, unknown>>(record: T) => T,
) {
  const { peer, gate: memory } = await createTestGate();
  await memory.close();
  await daemon.initGate(o);
  await daemon.pinPeer({ ...o, card: peer.card });
  const { input } = await signedInput(o, peer);
  const gate = await daemon.openGate(o);
  const commit = AgentRuntime.prototype.commitBindingEvent;
  const crash = new Error("interrupted before the decision record");
  const transaction = randomUUID();
  const interrupt = vi
    .spyOn(AgentRuntime.prototype, "commitBindingEvent")
    .mockImplementation(function (this: AgentRuntime, record) {
      if (record.type === "suite-gate-decision") return Promise.reject(crash);
      if (record.type === "suite-gate-attempt") return commit.call(this, attempt({ ...record }));
      if (record.type === "suite-gate-result" && earlier)
        return commit
          .call(this, earlier({ ...record, transaction: randomUUID() }))
          .then(() => commit.call(this, { ...record, transaction }));
      if (record.type === "suite-gate-result" || record.type === "suite-gate-authorized")
        return commit.call(this, { ...record, transaction });
      return commit.call(this, record);
    });
  try {
    await expect(gate.check(input)).rejects.toThrow(crash);
  } finally {
    interrupt.mockRestore();
    await gate.close();
  }
  return { input, peer, base: join(o.directory, `verdict-${input.message.rawSha256}`) };
}

function cliHost() {
  return daemon.createCliHost({
    gate: { stateDirectory: root, agentWebId, ownerWebId },
    daemon: vi.fn(async () => {
      throw new Error("CLI gate commands are local");
    }),
    local: daemon.createLocalState(root),
    ledger: new MemoryLedger(),
    launchCommand: ["/node", "run"],
    accounts: async () => [],
    openLoginUrl: vi.fn(),
    credentials: { store: new CredentialStore({ dir: root }), transport: noTransport, now },
  });
}

it("stops on a result from another transaction until the operator resolves it as refused", async () => {
  const o = options();
  const { input, peer, base } = await mismatchedAdmission(o);
  const messageDigest = `sha-256:${input.message.rawSha256}`;
  // The admission's own proof files are complete and even authorized under the result's
  // transaction; only the operator's resolution can withdraw them.
  await expect(stat(`${base}.prepared`)).rejects.toThrow();
  expect((await stat(`${base}.confirmed`)).isFile()).toBe(true);
  await expect(daemon.openGate(o)).rejects.toThrow(/does not match its attempt/);
  // Status reports the unresolved mismatch and its proof instead of an admission.
  const status = await readGateStatus(o.directory);
  expect(status.decisionMismatch).toMatchObject({
    attempt: { direction: "in", outcome: "refuse", reason: "indeterminate", messageDigest },
    results: [{ direction: "in", outcome: "admit", messageDigest, proof: "verdict" }],
  });
  expect(status.uncertainDigests).toContain(messageDigest);
  const host = cliHost();
  const print = vi.fn();
  const io = { print, signal: new AbortController().signal, confirm: vi.fn(async () => false) };
  expect(await daemon.runCli(["gate", "status"], host, io)).toBe(1);

  const ledgerPath = join(o.directory, "ledger.jsonl");
  const before = await readFile(ledgerPath, "utf8");
  print.mockClear();
  expect(await daemon.runCli(["gate", "resolve-mismatch"], host, io)).toBe(0);
  // Both records are shown before the operator is asked.
  const shown = JSON.parse(print.mock.calls[0]?.[0]);
  expect(shown).toEqual(status.decisionMismatch);
  expect(shown.results).toHaveLength(1);
  expect(shown.attempt.transaction).not.toBe(shown.results[0].transaction);
  expect(io.confirm).toHaveBeenCalledOnce();
  expect(print).toHaveBeenLastCalledWith("cancelled");
  expect(await readFile(ledgerPath, "utf8")).toBe(before);
  await expect(daemon.openGate(o)).rejects.toThrow(/does not match its attempt/);
  expect(await daemon.runCli(["gate", "resolve-mismatch"], host, { ...io, confirm: approve })).toBe(
    0,
  );
  expect(print).toHaveBeenLastCalledWith(
    `Gate decision recorded: in refuse indeterminate (${shown.attempt.transaction})`,
  );
  // Nothing is left to resolve.
  expect(await daemon.runCli(["gate", "resolve-mismatch"], host, { ...io, confirm: approve })).toBe(
    1,
  );
  expect(print).toHaveBeenLastCalledWith("No mismatched gate decision to resolve");
  expect(await daemon.runCli(["gate", "status"], host, io)).toBe(0);

  const reopened = await daemon.openGate(o);
  try {
    expect(reopened.decisions(0)).toMatchObject([
      { outcome: "refuse", reason: "indeterminate", messageDigest },
    ]);
    expect(await reopened.check(input)).toMatchObject({
      outcome: "refused",
      reason: "result-uncertain",
    });
  } finally {
    await reopened.close();
  }

  // The withdrawal is on disk. A gate that has pruned (here: never had) both records still
  // refuses the cached proof.
  await expect(stat(`${base}.confirmed`)).rejects.toThrow();
  const pruned = { ...options(), directory: join(root, "pruned"), ownerDir: join(root, "owner2") };
  await daemon.initGate(pruned);
  await daemon.pinPeer({ ...pruned, card: peer.card, defaultLifetimeDays: 365 });
  for (const file of await readdir(o.directory))
    if (file.startsWith(`verdict-${input.message.rawSha256}`))
      await writeFile(join(pruned.directory, file), await readFile(join(o.directory, file)), {
        mode: 0o600,
      });
  const fresh = await daemon.openGate(pruned);
  try {
    expect(fresh.decisions(0)).toEqual([]);
    expect(await fresh.check(input)).toMatchObject({
      outcome: "refused",
      reason: "result-uncertain",
    });
    expect(fresh.facts()).toEqual([]);
  } finally {
    await fresh.close();
  }
});

it("refuses to resolve or open a malformed attempt that records a positive outcome", async () => {
  const o = options();
  await mismatchedAdmission(o, (record) => ({ ...record, outcome: "admit" }));
  await expect(daemon.openGate(o)).rejects.toThrow("Malformed gate decision attempt");
  const ledgerPath = join(o.directory, "ledger.jsonl");
  const before = await readFile(ledgerPath, "utf8");
  const io = { print: vi.fn(), signal: new AbortController().signal, confirm: approve };
  expect(await daemon.runCli(["gate", "resolve-mismatch"], cliHost(), io)).toBe(1);
  expect(io.print).toHaveBeenLastCalledWith("awp command failed; no authority granted");
  const mismatch = await inspectGateDecisionMismatch(o.directory);
  if (!mismatch) throw new Error("Expected a mismatch");
  const expected = {
    attempt: mismatch.attempt.transaction,
    results: mismatch.results.map(({ transaction }) => transaction),
    rows: mismatch.rows,
  };
  await expect(resolveGateDecisionMismatch({ directory: o.directory, expected })).rejects.toThrow(
    "The attempt is not an indeterminate refusal or stop; restore from backup",
  );
  expect(await readFile(ledgerPath, "utf8")).toBe(before);
});

it("refuses to resolve an attempt and result that name different operations", async () => {
  const o = options();
  const other = `sha-256:${"0".repeat(64)}`;
  const { base } = await mismatchedAdmission(o, (record) => ({ ...record, messageDigest: other }));
  const ledgerPath = join(o.directory, "ledger.jsonl");
  const before = await readFile(ledgerPath, "utf8");
  const io = { print: vi.fn(), signal: new AbortController().signal, confirm: approve };
  expect(await daemon.runCli(["gate", "resolve-mismatch"], cliHost(), io)).toBe(1);
  expect(io.print).toHaveBeenLastCalledWith("awp command failed; no authority granted");
  const mismatch = await inspectGateDecisionMismatch(o.directory);
  if (!mismatch) throw new Error("Expected a mismatch");
  const expected = {
    attempt: mismatch.attempt.transaction,
    results: mismatch.results.map(({ transaction }) => transaction),
    rows: mismatch.rows,
  };
  await expect(resolveGateDecisionMismatch({ directory: o.directory, expected })).rejects.toThrow(
    "The attempt and result name different operations; restore from backup",
  );
  expect(await readFile(ledgerPath, "utf8")).toBe(before);
  expect((await stat(`${base}.confirmed`)).isFile()).toBe(true);
});

it("refuses to resolve when an earlier unfinished result names another operation", async () => {
  const o = options();
  const other = `sha-256:${"0".repeat(64)}`;
  const { base } = await mismatchedAdmission(o, undefined, (record) => ({
    ...record,
    messageDigest: other,
  }));
  // Every result whose proof would be withdrawn is shown, not only the last one.
  const mismatch = await inspectGateDecisionMismatch(o.directory);
  if (!mismatch) throw new Error("Expected a mismatch");
  expect(mismatch.results.map(({ messageDigest }) => messageDigest)).toEqual([
    other,
    mismatch.attempt.messageDigest,
  ]);
  const ledgerPath = join(o.directory, "ledger.jsonl");
  const before = await readFile(ledgerPath, "utf8");
  const expected = {
    attempt: mismatch.attempt.transaction,
    results: mismatch.results.map(({ transaction }) => transaction),
    rows: mismatch.rows,
  };
  await expect(resolveGateDecisionMismatch({ directory: o.directory, expected })).rejects.toThrow(
    "The attempt and result name different operations; restore from backup",
  );
  // Confirmation covers the whole set: the last result alone is not enough.
  await expect(
    resolveGateDecisionMismatch({
      directory: o.directory,
      expected: { ...expected, results: expected.results.slice(-1) },
    }),
  ).rejects.toThrow("Gate ledger changed since it was inspected");
  // It also binds the inspected rows: a replaced record with the same transactions is refused.
  expect(mismatch.rows).toHaveLength(3);
  await expect(
    resolveGateDecisionMismatch({
      directory: o.directory,
      expected: { ...expected, rows: [...expected.rows.slice(0, -1), `sha-256:${"1".repeat(64)}`] },
    }),
  ).rejects.toThrow("Gate ledger changed since it was inspected");
  expect(await readFile(ledgerPath, "utf8")).toBe(before);
  expect((await stat(`${base}.confirmed`)).isFile()).toBe(true);
});

it("reports a malformed attempt in status and exits 1", async () => {
  const o = options();
  const { peer, gate: memory } = await createTestGate();
  await memory.close();
  await daemon.initGate(o);
  await daemon.pinPeer({ ...o, card: peer.card });
  const { input } = await signedInput(o, peer);
  const gate = await daemon.openGate(o);
  const commit = AgentRuntime.prototype.commitBindingEvent;
  const crash = new Error("interrupted after the attempt");
  const interrupt = vi
    .spyOn(AgentRuntime.prototype, "commitBindingEvent")
    .mockImplementation(async function (this: AgentRuntime, record) {
      if (record.type !== "suite-gate-attempt") return commit.call(this, record);
      await commit.call(this, { ...record, outcome: "admit" });
      throw crash;
    });
  try {
    await expect(gate.check(input)).rejects.toThrow(crash);
  } finally {
    interrupt.mockRestore();
    await gate.close();
  }
  await expect(daemon.openGate(o)).rejects.toThrow("Malformed gate decision attempt");
  expect(await readGateStatus(o.directory)).toMatchObject({
    malformedAttempt: { direction: "in", outcome: "admit", reason: "indeterminate" },
  });
  const io = { print: vi.fn(), signal: new AbortController().signal, confirm: approve };
  expect(await daemon.runCli(["gate", "status"], cliHost(), io)).toBe(1);
});

it("reports a rolled-back gate ledger in status instead of throwing", async () => {
  const o = options();
  const { peer, gate: memory } = await createTestGate();
  await memory.close();
  await daemon.initGate(o);
  await daemon.pinPeer({ ...o, card: peer.card });
  const { input } = await signedInput(o, peer);
  const gate = await daemon.openGate(o);
  try {
    expect(await gate.check(input)).toMatchObject({ outcome: "admitted" });
  } finally {
    await gate.close();
  }
  // Remove the last complete record block: the saved head no longer matches.
  const ledgerPath = join(o.directory, "ledger.jsonl");
  const text = await readFile(ledgerPath, "utf8");
  const ends = [...text.matchAll(/awp#entryHash>[^\n]*\n/g)].map(
    (m) => (m.index ?? 0) + m[0].length,
  );
  await truncate(ledgerPath, Buffer.byteLength(text.slice(0, ends.at(-2))));
  const status = await readGateStatus(o.directory);
  expect(status.ledger).toMatchObject({
    ok: false,
    problem: "record does not match a trusted head",
  });
  const print = vi.fn();
  const io = { print, signal: new AbortController().signal, confirm: approve };
  expect(await daemon.runCli(["gate", "status"], cliHost(), io)).toBe(1);
  expect(JSON.parse(print.mock.calls[0]?.[0]).ledger.ok).toBe(false);
});

it("appends nothing after an authorization whose checkpoint failed once, and recovers it", async () => {
  const o = options();
  const { peer, gate: memory } = await createTestGate();
  await memory.close();
  await daemon.initGate(o);
  await daemon.pinPeer({ ...o, card: peer.card });
  const { input } = await signedInput(o, peer);
  const gate = await daemon.openGate(o);
  const commit = AgentRuntime.prototype.commitBindingEvent;
  const save = FileStateStore.prototype.save;
  const failure = new Error("state save failed");
  let failNext = false;
  const writes = vi
    .spyOn(AgentRuntime.prototype, "commitBindingEvent")
    .mockImplementation(function (this: AgentRuntime, record) {
      if (record.type === "suite-gate-authorized") failNext = true;
      return commit.call(this, record);
    });
  const saves = vi.spyOn(FileStateStore.prototype, "save").mockImplementation(function (
    this: FileStateStore,
    state,
  ) {
    if (failNext) {
      failNext = false;
      throw failure;
    }
    return save.call(this, state);
  });
  try {
    await expect(gate.check(input)).rejects.toThrow(failure);
    await expect(gate.check(input)).rejects.toThrow(failure);
  } finally {
    writes.mockRestore();
    saves.mockRestore();
    await gate.close();
  }
  const records = readLedgerSegment(join(o.directory, "ledger.jsonl")).map(({ record }) => record);
  const authorized = records.findIndex(({ type }) => type === "suite-gate-authorized");
  expect(authorized).toBeGreaterThan(-1);
  expect(records.slice(authorized + 1).filter(({ type }) => type === "binding-rejection")).toEqual(
    [],
  );
  const messageDigest = `sha-256:${input.message.rawSha256}`;
  const reopened = await daemon.openGate(o);
  try {
    expect(reopened.decisions(0)).toMatchObject([
      { outcome: "refuse", reason: "indeterminate", messageDigest },
    ]);
    expect(await reopened.check(input)).toMatchObject({
      outcome: "refused",
      reason: "result-uncertain",
    });
  } finally {
    await reopened.close();
  }
});

it("appends nothing after an authorization row whose sync failed once, and recovers it", async () => {
  const o = options();
  const { peer, gate: memory } = await createTestGate();
  await memory.close();
  await daemon.initGate(o);
  await daemon.pinPeer({ ...o, card: peer.card });
  const { input } = await signedInput(o, peer);
  const gate = await daemon.openGate(o);
  const append = FileLedger.prototype.append;
  const failure = new Error("ledger fsync failed");
  let failed = false;
  const appends = vi.spyOn(FileLedger.prototype, "append").mockImplementation(function (
    this: FileLedger,
    record,
    at,
    statement,
  ) {
    if (failed || record.type !== "suite-gate-authorized")
      return append.call(this, record, at, statement);
    failed = true;
    // The row reaches the file, but the fsync fails before the ledger advances its head.
    const head = this as unknown as Record<"last" | "currentCount" | "statement", unknown>;
    const before = { last: head.last, currentCount: head.currentCount, statement: head.statement };
    append.call(this, record, at, statement);
    Object.assign(head, before);
    throw failure;
  });
  try {
    await expect(gate.check(input)).rejects.toThrow(failure);
    await expect(gate.check(input)).rejects.toThrow(failure);
  } finally {
    appends.mockRestore();
    await gate.close();
  }
  const messageDigest = `sha-256:${input.message.rawSha256}`;
  const reopened = await daemon.openGate(o);
  try {
    expect(reopened.decisions(0)).toMatchObject([
      { outcome: "refuse", reason: "indeterminate", messageDigest },
    ]);
    expect(await reopened.check(input)).toMatchObject({
      outcome: "refused",
      reason: "result-uncertain",
    });
  } finally {
    await reopened.close();
  }
});

/** Byte offsets just after each record block's entry-hash line. */
function blockEnds(bytes: Buffer) {
  return [...bytes.toString("latin1").matchAll(/awp#entryHash>[^\n]*\n/g)].map(
    (match) => (match.index ?? 0) + match[0].length,
  );
}

/** Append a record, then cut it off part way, as a crash during the append would. */
async function tearAppend(path: string, record: { type: string; binding: string }, cut?: number) {
  const before = (await stat(path)).size;
  new FileLedger(path).append(record, now().toISOString());
  const after = (await stat(path)).size;
  await truncate(path, cut ?? before + Math.floor((after - before) / 2));
  return { before, after };
}

/** Leave a check interrupted before its authorization: the saved head precedes it. */
async function unauthorizedAdmission(o: ReturnType<typeof options>) {
  const { peer, gate: memory } = await createTestGate();
  await memory.close();
  await daemon.initGate(o);
  await daemon.pinPeer({ ...o, card: peer.card });
  const { input } = await signedInput(o, peer);
  const gate = await daemon.openGate(o);
  const commit = AgentRuntime.prototype.commitBindingEvent;
  const crash = new Error("crashed before the authorization append");
  const writes = vi
    .spyOn(AgentRuntime.prototype, "commitBindingEvent")
    .mockImplementation(async function (this: AgentRuntime, record) {
      if (record.type === "suite-gate-authorized") throw crash;
      return commit.call(this, record);
    });
  try {
    await expect(gate.check(input)).rejects.toThrow(crash);
  } finally {
    writes.mockRestore();
    await gate.close();
  }
  return { input, base: join(o.directory, `verdict-${input.message.rawSha256}`) };
}

async function expectIndeterminateRecovery(
  o: ReturnType<typeof options>,
  input: Awaited<ReturnType<typeof signedInput>>["input"],
) {
  const messageDigest = `sha-256:${input.message.rawSha256}`;
  const reopened = await daemon.openGate(o);
  try {
    expect(reopened.decisions(0)).toMatchObject([
      { outcome: "refuse", reason: "indeterminate", messageDigest },
    ]);
    expect(await reopened.check(input)).toMatchObject({
      outcome: "refused",
      reason: "result-uncertain",
    });
    expect(reopened.facts()).toEqual([]);
  } finally {
    await reopened.close();
  }
}

it("refuses to repair a torn segment whose row at the saved sequence has another hash", async () => {
  const o = options();
  const { peer, gate: memory } = await createTestGate();
  await memory.close();
  await daemon.initGate(o);
  await daemon.pinPeer({ ...o, card: peer.card });
  const { input } = await signedInput(o, peer);
  const gate = await daemon.openGate(o);
  try {
    expect(await gate.check(input)).toMatchObject({ outcome: "admitted" });
  } finally {
    await gate.close();
  }
  const ledgerPath = join(o.directory, "ledger.jsonl");
  const saved = readRuntimeStateFile(join(o.directory, "state.json")).ledgerAuditHead;
  if (!saved) throw new Error("Missing saved head");
  // Replace the checkpoint row with a parseable row at the same sequence, then tear an append.
  await truncate(ledgerPath, blockEnds(await readFile(ledgerPath)).at(-2));
  const forged = new FileLedger(ledgerPath).append(
    { type: "suite-gate-authorized", binding: "direct" },
    now().toISOString(),
  );
  expect(forged.seq).toBe(saved.seq);
  expect(forged.hash).not.toBe(saved.hash);
  await tearAppend(ledgerPath, { type: "suite-gate-authorized", binding: "direct" });
  const original = await readFile(ledgerPath);
  await expect(daemon.openGate(o)).rejects.toThrow("restore the gate directory from backup");
  expect(await readFile(ledgerPath)).toEqual(original);
  await expect(stat(join(o.directory, "torn-ledger.tmp"))).rejects.toThrow();
});

it("keeps exactly the checkpointed prefix when a forged complete suffix precedes a torn block", async () => {
  const o = options();
  const { input, base } = await unauthorizedAdmission(o);
  const ledgerPath = join(o.directory, "ledger.jsonl");
  const checkpointed = await readFile(ledgerPath);
  // A complete authorization for the staged result, never checkpointed, then a torn block.
  const result = readLedgerSegment(ledgerPath)
    .map(({ record }) => record)
    .findLast(({ type }) => type === "suite-gate-result");
  if (!result) throw new Error("Missing staged result");
  const forged = new FileLedger(ledgerPath).append(
    { ...result, type: "suite-gate-authorized", binding: "direct" },
    now().toISOString(),
  );
  await tearAppend(ledgerPath, { type: "suite-gate-decision", binding: "direct" });
  expect((await stat(`${base}.confirmed`)).isFile()).toBe(true);
  await expectIndeterminateRecovery(o, input);
  const after = await readFile(ledgerPath);
  expect(after.subarray(0, checkpointed.length)).toEqual(checkpointed);
  expect(readLedgerSegment(ledgerPath).map(({ hash }) => hash)).not.toContain(forged.hash);
  await expect(stat(`${base}.confirmed`)).rejects.toThrow();
});

it("recovers a torn append cut inside a multibyte character", async () => {
  const o = options();
  const { input, base } = await unauthorizedAdmission(o);
  const ledgerPath = join(o.directory, "ledger.jsonl");
  const before = (await stat(ledgerPath)).size;
  new FileLedger(ledgerPath).append(
    { type: "suite-gate-authorized", binding: "direct", note: "snow ☃ man" },
    now().toISOString(),
  );
  const snowman = (await readFile(ledgerPath)).indexOf(Buffer.from("☃"), before);
  expect(snowman).toBeGreaterThan(before);
  await truncate(ledgerPath, snowman + 1);
  expect(() => new FileLedger(ledgerPath)).toThrow(TypeError);
  await expectIndeterminateRecovery(o, input);
  await expect(stat(`${base}.confirmed`)).rejects.toThrow();
});

it("accepts an empty prefix when the saved head is genesis", async () => {
  const directory = await mkdtemp(join(root, "genesis-"));
  const path = join(directory, "ledger.jsonl");
  await writeFile(path, "", { mode: 0o600 });
  await tearAppend(path, { type: "suite-gate-authorized", binding: "direct" });
  expect(() => new FileLedger(path)).toThrow();
  await repairTornGateSegment(directory, LEDGER_GENESIS);
  expect(await readFile(path, "utf8")).toBe("");
  expect(new FileLedger(path).head()).toEqual(LEDGER_GENESIS);
});

it("never repairs committed rows when no checkpoint was saved", async () => {
  const directory = await mkdtemp(join(root, "no-checkpoint-"));
  const path = join(directory, "ledger.jsonl");
  new FileLedger(path).append({ type: "note", binding: "direct" }, now().toISOString());
  await tearAppend(path, { type: "note", binding: "direct" });
  const original = await readFile(path);
  await expect(repairTornGateSegment(directory, undefined)).rejects.toThrow(
    "Gate ledger has a damaged or torn record that cannot be repaired automatically",
  );
  expect(await readFile(path)).toEqual(original);
});

it("repairs a lone torn first block when no checkpoint was saved", async () => {
  const directory = await mkdtemp(join(root, "no-checkpoint-empty-"));
  const path = join(directory, "ledger.jsonl");
  await writeFile(path, "", { mode: 0o600 });
  await tearAppend(path, { type: "note", binding: "direct" });
  await repairTornGateSegment(directory, undefined);
  expect(new FileLedger(path).head()).toEqual(LEDGER_GENESIS);
});

it("repairs the current segment when the saved head is in an archived segment", async () => {
  const directory = await mkdtemp(join(root, "rotated-"));
  const path = join(directory, "ledger.jsonl");
  const ledger = new FileLedger(path, { segmentMaxEntries: 1 });
  const at = now().toISOString();
  ledger.append({ type: "note", binding: "direct" }, at);
  const saved = ledger.append({ type: "note", binding: "direct" }, at);
  ledger.append({ type: "note", binding: "direct" }, at);
  expect(ledger.segments().length).toBeGreaterThan(0);
  // The current segment holds only the uncommitted row; tear it.
  await truncate(path, Math.floor((await stat(path)).size / 2));
  await repairTornGateSegment(directory, { seq: saved.seq, hash: saved.hash });
  expect(new FileLedger(path).head()).toEqual({ seq: saved.seq, hash: saved.hash });
});

it("refuses to repair a torn legacy JSONL segment", async () => {
  const directory = await mkdtemp(join(root, "legacy-"));
  const path = join(directory, "ledger.jsonl");
  const ledger = new FileLedger(path, { segmentFormat: "jsonl" });
  const saved = ledger.append({ type: "note", binding: "direct" }, now().toISOString());
  await tearAppend(path, { type: "note", binding: "direct" });
  const original = await readFile(path);
  await expect(
    repairTornGateSegment(directory, { seq: saved.seq, hash: saved.hash }),
  ).rejects.toThrow(
    "Gate ledger has a torn legacy JSONL segment; restore the gate directory from backup",
  );
  expect(await readFile(path)).toEqual(original);
});

it("reports an archived segment that cannot be parsed without reading it twice", async () => {
  const o = options();
  const { peer, gate: memory } = await createTestGate();
  await memory.close();
  await daemon.initGate(o);
  await daemon.pinPeer({ ...o, card: peer.card });
  const { input } = await signedInput(o, peer);
  const gate = await daemon.openGate(o);
  try {
    expect(await gate.check(input)).toMatchObject({ outcome: "admitted" });
  } finally {
    await gate.close();
  }
  // The current segment is readable; only the older archive is not.
  expect(new FileLedger(join(o.directory, "ledger.jsonl")).head().seq).toBeGreaterThan(0);
  await writeFile(join(o.directory, "ledger.jsonl.seg-000001"), "<urn:awp:broken\n", {
    mode: 0o600,
  });
  const status = await readGateStatus(o.directory);
  expect(status.ledger).toMatchObject({ ok: false, entries: 0 });
  expect(status.ledger.problem).toMatch(/Incomplete record block/);
  const print = vi.fn();
  const io = { print, signal: new AbortController().signal, confirm: approve };
  expect(await daemon.runCli(["gate", "status"], cliHost(), io)).toBe(1);
});

it("drops a torn authorization block beyond the saved head and recovers the check", async () => {
  const o = options();
  const { peer, gate: memory } = await createTestGate();
  await memory.close();
  await daemon.initGate(o);
  await daemon.pinPeer({ ...o, card: peer.card });
  const { input } = await signedInput(o, peer);
  const gate = await daemon.openGate(o);
  const ledgerPath = join(o.directory, "ledger.jsonl");
  const commit = AgentRuntime.prototype.commitBindingEvent;
  const crash = new Error("crashed during the authorization append");
  let before = 0;
  const writes = vi
    .spyOn(AgentRuntime.prototype, "commitBindingEvent")
    .mockImplementation(async function (this: AgentRuntime, record) {
      if (record.type !== "suite-gate-authorized") return commit.call(this, record);
      before = (await stat(ledgerPath)).size;
      throw crash;
    });
  try {
    await expect(gate.check(input)).rejects.toThrow(crash);
  } finally {
    writes.mockRestore();
    await gate.close();
  }
  // Write the authorization block, then tear it as a crash mid-append would.
  const saved = readRuntimeStateFile(join(o.directory, "state.json")).ledgerAuditHead;
  const store = new FileStateStore(join(o.directory, "state.json"));
  try {
    const ledger = new FileLedger(ledgerPath);
    expect(ledger.head()).toEqual(saved);
    ledger.append({ type: "suite-gate-authorized", binding: "direct" }, now().toISOString());
  } finally {
    store.close();
  }
  const after = (await stat(ledgerPath)).size;
  expect(after).toBeGreaterThan(before);
  await truncate(ledgerPath, before + Math.floor((after - before) / 2));
  expect(() => new FileLedger(ledgerPath)).toThrow();
  const base = join(o.directory, `verdict-${input.message.rawSha256}`);
  expect((await stat(`${base}.confirmed`)).isFile()).toBe(true);
  const messageDigest = `sha-256:${input.message.rawSha256}`;
  const reopened = await daemon.openGate(o);
  try {
    expect(reopened.decisions(0)).toMatchObject([
      { outcome: "refuse", reason: "indeterminate", messageDigest },
    ]);
    expect(await reopened.check(input)).toMatchObject({
      outcome: "refused",
      reason: "result-uncertain",
    });
  } finally {
    await reopened.close();
  }
  await expect(stat(`${base}.confirmed`)).rejects.toThrow();
});

it("fails closed when a torn block reaches the saved head", async () => {
  const o = options();
  const { peer, gate: memory } = await createTestGate();
  await memory.close();
  await daemon.initGate(o);
  await daemon.pinPeer({ ...o, card: peer.card });
  const { input } = await signedInput(o, peer);
  const gate = await daemon.openGate(o);
  try {
    expect(await gate.check(input)).toMatchObject({ outcome: "admitted" });
  } finally {
    await gate.close();
  }
  const ledgerPath = join(o.directory, "ledger.jsonl");
  const before = await readFile(ledgerPath);
  // Tear the last checkpointed block.
  await truncate(ledgerPath, before.length - 40);
  const torn = await readFile(ledgerPath);
  await expect(daemon.openGate(o)).rejects.toThrow();
  expect(await readFile(ledgerPath)).toEqual(torn);
});

it("faults when the fence may be gone and the proof cannot be withdrawn", async () => {
  const o = options();
  const { peer, gate: memory } = await createTestGate();
  await memory.close();
  await daemon.initGate(o);
  await daemon.pinPeer({ ...o, card: peer.card });
  const { input } = await signedInput(o, peer);
  const gate = await daemon.openGate(o);
  const fs = await vi.importActual<typeof import("fs/promises")>("fs/promises");
  const base = join(o.directory, `verdict-${input.message.rawSha256}`);
  vi.mocked(unlink).mockImplementation(async (path) => {
    if (path === `${base}.prepared`) {
      // The fence removal takes effect but reports an error.
      await fs.unlink(path);
      throw new Error("fence removal reported failure");
    }
    if (path === `${base}.confirmed`) throw new Error("confirmation cleanup failed");
    await fs.unlink(path);
  });
  try {
    await expect(gate.check(input)).rejects.toThrow("Gate proof durability is unknown");
    await expect(gate.check(input)).rejects.toThrow("Gate proof durability is unknown");
  } finally {
    vi.mocked(unlink).mockReset();
    await gate.close();
  }
  await expect(stat(`${base}.prepared`)).rejects.toThrow();
  expect((await stat(`${base}.confirmed`)).isFile()).toBe(true);
  const messageDigest = `sha-256:${input.message.rawSha256}`;
  const reopened = await daemon.openGate(o);
  try {
    expect(reopened.decisions(0)).toMatchObject([
      { outcome: "refuse", reason: "indeterminate", messageDigest },
    ]);
    expect(await reopened.check(input)).toMatchObject({
      outcome: "refused",
      reason: "result-uncertain",
    });
  } finally {
    await reopened.close();
  }
});

it.each(["admit", "refuse"])("replays an inbound %s without suite staging", async (outcome) => {
  const o = options();
  const { peer, gate: memory } = await createTestGate();
  await memory.close();
  await daemon.initGate(o);
  if (outcome === "admit") await daemon.pinPeer({ ...o, card: peer.card });
  const { input } = await signedInput(o, peer);
  const gate = await daemon.openGate(o);
  const commit = AgentRuntime.prototype.commitBindingEvent;
  const crash = new Error("interrupted before suite decision append");
  const interrupt = vi
    .spyOn(AgentRuntime.prototype, "commitBindingEvent")
    .mockImplementation(async function (this: AgentRuntime, record) {
      if (record.type !== "suite-gate-decision") return commit.call(this, record);
      await rm(join(o.directory, "decision-journal", "pending.json"), { force: true });
      throw crash;
    });
  try {
    await expect(gate.check(input)).rejects.toThrow(crash);
  } finally {
    interrupt.mockRestore();
    await gate.close();
  }
  const reopened = await daemon.openGate(o);
  try {
    const messageDigest = `sha-256:${input.message.rawSha256}`;
    expect(reopened.decisions(0)).toMatchObject([{ outcome, messageDigest }]);
    const [decision] = reopened.decisions(0);
    if (!decision) throw new Error("Missing recovered decision");
    const { gateSeq, gateHash } = decision;
    expect(reopened.evidence().gateEntries).toContainEqual({ seq: gateSeq, hash: gateHash });
  } finally {
    await reopened.close();
  }
});

it("replays a decision for a check that stopped right after the reference runtime committed", async () => {
  const o = options();
  const { peer, gate: memory } = await createTestGate();
  await memory.close();
  await daemon.initGate(o);
  await daemon.pinPeer({ ...o, card: peer.card });
  const { input } = await signedInput(o, peer);
  const gate = await daemon.openGate(o);
  const crash = new Error("process stopped");
  const { receive, commitBindingEvent } = AgentRuntime.prototype;
  let stopped = false;
  const received = vi.spyOn(AgentRuntime.prototype, "receive").mockImplementation(async function (
    this: AgentRuntime,
    ...args
  ) {
    await receive.apply(this, args);
    stopped = true;
    throw crash;
  });
  const writes = vi
    .spyOn(AgentRuntime.prototype, "commitBindingEvent")
    .mockImplementation(function (this: AgentRuntime, record) {
      return stopped ? Promise.reject(crash) : commitBindingEvent.call(this, record);
    });
  try {
    await expect(gate.check(input)).rejects.toThrow("Inbound gate could not record the check");
  } finally {
    received.mockRestore();
    writes.mockRestore();
    await gate.close();
  }
  const messageDigest = `sha-256:${input.message.rawSha256}`;
  const rows = readLedgerSegment(join(o.directory, "ledger.jsonl")).map(({ record }) => record);
  // The runtime admitted the message; the suite staged nothing after it.
  expect(rows).toContainEqual(expect.objectContaining({ type: "message-in" }));
  expect(rows.filter(({ type }) => type === "suite-gate-result")).toEqual([]);
  const reopened = await daemon.openGate(o);
  try {
    expect(reopened.decisions(0)).toMatchObject([
      { direction: "in", outcome: "refuse", reason: "indeterminate", messageDigest },
    ]);
    expect(await reopened.check(input)).toMatchObject({ reason: "result-uncertain" });
  } finally {
    await reopened.close();
  }
});

it("records the raw digest before the first verdict write after reference admission", async () => {
  const o = options();
  const { peer, gate: memory } = await createTestGate();
  await memory.close();
  await daemon.initGate(o);
  await daemon.pinPeer({ ...o, card: peer.card });
  const { input } = await signedInput(o, peer);
  const gate = await daemon.openGate(o);
  const ledgerPath = join(o.directory, "ledger.jsonl");
  const fs = await vi.importActual<typeof import("fs/promises")>("fs/promises");
  const crash = new Error("interrupted before verdict write");
  let interrupted = false;
  vi.mocked(open).mockImplementation(async (path, flags, mode) => {
    if (
      flags === "wx" &&
      readLedgerSegment(ledgerPath).some(({ record }) => record.type === "message-in")
    ) {
      interrupted = true;
      throw crash;
    }
    return fs.open(path, flags, mode);
  });
  const commit = AgentRuntime.prototype.commitBindingEvent;
  const interrupt = vi
    .spyOn(AgentRuntime.prototype, "commitBindingEvent")
    .mockImplementation(function (this: AgentRuntime, record) {
      if (interrupted) return Promise.reject(crash);
      return commit.call(this, record);
    });
  try {
    await expect(gate.check(input)).rejects.toThrow("Inbound gate could not record the check");
    expect(interrupted).toBe(true);
    interrupted = false;
    vi.mocked(open).mockReset();
    await expect(gate.check(input)).rejects.toThrow("Inbound gate could not record the check");
  } finally {
    interrupt.mockRestore();
    vi.mocked(open).mockReset();
    await gate.close();
  }

  const messageDigest = `sha-256:${input.message.rawSha256}`;
  expect(readLedgerSegment(ledgerPath).map(({ record }) => record)).toContainEqual(
    expect.objectContaining({ type: "suite-gate-result", outcome: "admit", messageDigest }),
  );
  const reopened = await daemon.openGate(o);
  try {
    expect(reopened.decisions(0)).toMatchObject([
      { outcome: "refuse", reason: "indeterminate", messageDigest },
    ]);
    await expect(reopened.check(input)).resolves.toMatchObject({
      outcome: "refused",
      reason: "result-uncertain",
    });
  } finally {
    await reopened.close();
  }
});

it.each([
  "warning",
  "parser refusal",
])("scopes a first account's parity %s across restarts", async (mode) => {
  const o = options();
  const { peer, gate: memory } = await createTestGate();
  await memory.close();
  await daemon.initGate(o);
  await daemon.pinPeer({ ...o, card: peer.card });
  const { input, jws } = await signedInput(o, peer);
  const mismatch = {
    ...input,
    binding: "email-mime",
    account: "different-footer",
    message: { ...input.message, warnings: ["human-parity-unverified"] },
  };
  const matching = { ...input, binding: "email-mime", account: "matching-footer" };
  const gate = await daemon.openGate(o);
  try {
    const decision =
      mode === "warning"
        ? await gate.check(mismatch)
        : await gate.recordParseRefusal({
            binding: mismatch.binding,
            account: mismatch.account,
            raw: encodeEnvelope(jws),
            reason: "human-parity-mismatch",
          });
    expect(decision).toMatchObject({
      outcome: "refused",
      reason: "human-parity-mismatch",
    });
    expect((await gate.status()).verdicts).toEqual({ admitted: 0, refused: 1, unstructured: 0 });
  } finally {
    await gate.close();
  }
  const reopened = await daemon.openGate(o);
  try {
    expect(await reopened.check(matching)).toMatchObject({ outcome: "admitted" });
    expect(await reopened.check({ ...mismatch, message: input.message })).toMatchObject({
      outcome: "refused",
      reason: "human-parity-mismatch",
    });
    expect(await reopened.check(matching)).toMatchObject({ outcome: "admitted" });
  } finally {
    await reopened.close();
  }
});

it.each([
  undefined,
  true,
])("holds a legacy cached admission without a commit (verified: %s)", async (verified) => {
  const o = options();
  const { peer, gate: memory } = await createTestGate();
  await memory.close();
  await daemon.initGate(o);
  const { input } = await signedInput(o, peer);
  await writeFile(
    join(o.directory, `verdict-${input.message.rawSha256}.json`),
    JSON.stringify({
      outcome: "admitted",
      verified,
      time: now().toISOString(),
      messageId: "urn:test:legacy",
      conversation: "urn:test:conversation",
    }),
    { mode: 0o600 },
  );
  const gate = await daemon.openGate(o);
  try {
    expect(await gate.check(input)).toMatchObject({
      outcome: "refused",
      reason: "result-uncertain",
    });
  } finally {
    await gate.close();
  }
});

it("holds a legacy shared parity refusal without a commit record", async () => {
  const o = options();
  const { peer, gate: memory } = await createTestGate();
  await memory.close();
  await daemon.initGate(o);
  await daemon.pinPeer({ ...o, card: peer.card });
  const { input } = await signedInput(o, peer);
  await writeFile(
    join(o.directory, `verdict-${input.message.rawSha256}.json`),
    JSON.stringify({
      outcome: "refused",
      reason: "human-parity-mismatch",
      time: now().toISOString(),
    }),
    { mode: 0o600 },
  );
  const gate = await daemon.openGate(o);
  try {
    const { jsonLdBlocks: _, ...unstructured } = input.message;
    expect(await gate.check({ ...input, message: unstructured })).toMatchObject({
      outcome: "refused",
      reason: "result-uncertain",
    });
    expect(await gate.check(input)).toMatchObject({
      outcome: "refused",
      reason: "result-uncertain",
    });
  } finally {
    await gate.close();
  }
});

it("pins the operator-reviewed peer and keeps the admitted verdict through restart", async () => {
  const o = options();
  const { peer, gate: memory } = await createTestGate();
  await memory.close();
  await daemon.initGate(o);
  const output: string[] = [];
  const card = peer.card;
  await expect(
    daemon.pinPeer({
      ...o,
      card,
      print: (line) => output.push(line),
      async confirm() {
        expect(output.join("\n")).toContain(card.actorKey.kid);
        expect(output.join("\n")).toContain(card.partyKey.kid);
        expect(output.join("\n")).toContain(card.notice);
        return true;
      },
    }),
  ).resolves.toBe(true);
  const { input, jws } = await signedInput(o, peer);
  const first = await daemon.openGate(o);
  const verdict = await first.check(input);
  await first.close();
  expect(verdict.outcome).toBe("admitted");
  const reopened = await daemon.openGate({ ...o, now: () => new Date("2026-10-20T08:00:00Z") });
  try {
    expect(await reopened.check(input)).toEqual(verdict);
    const status = await reopened.status();
    expect(status.peers).toContainEqual({
      subject: peer.identity.actor,
      thumbprint: card.actorKey.kid,
    });
    expect(status.ledger.ok).toBe(true);
    expect(status.verdicts).toEqual({ admitted: 1, refused: 0, unstructured: 0 });
    expect(JSON.stringify(status)).not.toContain(jws);
  } finally {
    await reopened.close();
  }
});

it("runs gate commands offline and takes the process lease only after confirmation", async () => {
  const stateDirectory = await mkdtemp(join(root, "state-"));
  const o = options();
  const local = daemon.createLocalState(stateDirectory);
  const composition = vi.fn(async () => {
    throw new Error("CLI gate commands are local");
  });
  const host = daemon.createCliHost({
    gate: { stateDirectory, agentWebId, ownerWebId, now },
    daemon: composition,
    local,
    ledger: new MemoryLedger(),
    launchCommand: ["/node", "run"],
    accounts: async () => [],
    openLoginUrl: vi.fn(),
    credentials: {
      store: new CredentialStore({ dir: stateDirectory }),
      transport: noTransport,
      now,
    },
  });
  const existing = await readdir(stateDirectory);
  const print = vi.fn();
  const io = {
    print,
    signal: new AbortController().signal,
    async confirm() {
      expect(await readdir(stateDirectory)).toEqual(existing);
      return true;
    },
  };
  expect(await daemon.runCli(["gate", "init", "--owner-dir", o.ownerDir], host, io)).toBe(0);
  expect(await readdir(stateDirectory)).toEqual(["gate", ...existing].sort());
  const { peer, gate } = await createTestGate();
  await gate.close();
  const cardPath = join(root, "peer.json");
  await writeFile(cardPath, JSON.stringify(peer.card), { mode: 0o600 });
  expect(await daemon.runCli(["gate", "pin", cardPath], host, { ...io, confirm: approve })).toBe(1);
  expect(print.mock.lastCall?.[0]).toContain("--default-lifetime-days");
  expect(
    await daemon.runCli(["gate", "pin", cardPath, "--default-lifetime-days", "365"], host, {
      ...io,
      confirm: approve,
    }),
  ).toBe(0);
  expect(await daemon.runCli(["gate", "status"], host, io)).toBe(0);
  const status = JSON.parse(print.mock.lastCall?.[0] ?? "{}");
  expect(status).toMatchObject({
    peers: expect.arrayContaining([
      { subject: peer.identity.actor, thumbprint: peer.actorKey.kid },
    ]),
    ledger: { ok: true, entries: 0 },
    verdicts: { admitted: 0, unstructured: 0, refused: 0 },
  });
  expect(composition).not.toHaveBeenCalled();
});

function localAudit(path: string, ledger: AuditFileLedger, print: (line: string) => void) {
  const host = daemon.createCliHost({
    gate: { stateDirectory: root, agentWebId, ownerWebId },
    daemon: async () => {
      throw new Error("Local audit does not start the daemon");
    },
    local: daemon.createLocalState(root),
    ledger,
    launchCommand: ["/node", "run"],
    accounts: async () => [],
    openLoginUrl: vi.fn(),
    credentials: { store: new CredentialStore({ dir: root }), transport: noTransport, now },
  });
  return () =>
    daemon.runCli(["audit", "--ledger", path], host, {
      print,
      signal: new AbortController().signal,
      confirm: vi.fn(),
    });
}

it("audits linked decisions, verifies the anchor, and detects an altered or truncated ledger", async () => {
  const o = options();
  await daemon.initGate(o);
  const gate = await daemon.openGate(o);
  const auditPath = join(root, "events.jsonl");
  let ledger: AuditFileLedger;
  let terminal: LedgerEntry;
  try {
    const digest = digestBytes("synthetic delivery");
    await gate.recordParseRefusal({
      binding: "direct",
      account: "fixture",
      reason: "malformed",
      digest,
    });
    const gateHead = gate.head();
    ledger = new AuditFileLedger(auditPath);
    const identity = { agent: agentWebId, owner: ownerWebId };
    const first = ledger.append(
      {
        ...identity,
        id: "urn:decision:1",
        type: "gate-decision",
        direction: "in",
        outcome: "refuse",
        reason: "malformed",
        messageDigest: digest,
        configuration: CONFIG_ED25519,
        gateSeq: gateHead.seq,
        gateHash: gateHead.hash,
      },
      now().toISOString(),
    );
    ledger.append(
      {
        ...identity,
        type: "record-anchor",
        id: "urn:anchor:1",
        seq: first.seq,
        hash: first.hash,
        jws: await gate.anchor({ seq: first.seq, hash: first.hash }),
      },
      now().toISOString(),
    );
    terminal = ledger.append(
      { ...identity, type: "control", id: "urn:control:1" },
      now().toISOString(),
    );
  } finally {
    await gate.close();
  }
  const print = vi.fn();
  const audit = localAudit(auditPath, ledger, print);
  expect(await audit()).toBe(0);
  expect(print).toHaveBeenCalledWith("PASS");
  expect(print).toHaveBeenCalledWith(expect.stringContaining("unwitnessed tail"));
  const original = await readFile(auditPath, "utf8");
  const [first, anchor] = ledger.entries();
  if (!first || anchor?.record.type !== "record-anchor") throw new Error("Fixture anchor missing");
  print.mockClear();
  await writeFile(auditPath, original.replace('"reason":"malformed"', '"reason":"bad-signature"'));
  expect(await audit()).toBe(1);
  expect(print).toHaveBeenCalledWith(expect.stringContaining("integrity"));
  print.mockClear();
  const jws = anchor.record.jws.replace(/\.[^.]+$/, `.${"a".repeat(86)}`);
  const forged = seal(anchor.seq, anchor.at, first.hash, { ...anchor.record, jws });
  const changedTail = seal(terminal.seq, terminal.at, forged.hash, terminal.record);
  await writeFile(
    auditPath,
    `${[first, forged, changedTail].map((e) => JSON.stringify(e)).join("\n")}\n`,
  );
  expect(await audit()).toBe(1);
  expect(print).toHaveBeenCalledWith(expect.stringContaining("invalid anchor signature"));

  print.mockClear();
  await writeFile(auditPath, `${JSON.stringify(first)}\n`);
  expect(await audit()).toBe(1);
  expect(print).toHaveBeenCalledWith(expect.stringContaining("witness anchor missing"));

  const reopened = await daemon.openGate(o);
  try {
    const anchored = (jws: string) =>
      seal(terminal.seq + 1, terminal.at, terminal.hash, {
        ...anchor.record,
        id: "urn:anchor:orphan",
        seq: terminal.seq,
        hash: terminal.hash,
        jws,
      });
    await expect(
      reopened.anchor({ seq: terminal.seq, hash: terminal.hash }, async (jws) => {
        await writeFile(auditPath, `${original}${JSON.stringify(anchored(jws))}\n`);
        throw new Error("crashed before witnessing");
      }),
    ).rejects.toThrow("crashed before witnessing");
    print.mockClear();
    expect(await audit()).toBe(1);
    expect(print).toHaveBeenCalledWith(
      expect.stringContaining("anchor has no matching gate witness"),
    );
    await reopened.anchor({ seq: terminal.seq, hash: terminal.hash });
  } finally {
    await reopened.close();
  }
  print.mockClear();
  await writeFile(auditPath, `${original.trimEnd().split("\n").slice(0, -1).join("\n")}\n`);
  expect(await audit()).toBe(1);
  expect(print).toHaveBeenCalledWith(expect.stringContaining("witnessed head"));
});

it.each([
  "RDF",
  "legacy JSON",
])("excludes a witness fsynced beyond the saved gate checkpoint from offline audit (%s)", async (format) => {
  const o = options();
  await daemon.initGate(o);
  const gate = await daemon.openGate(o);
  const statePath = join(o.directory, "state.json");
  const gatePath = join(o.directory, "ledger.jsonl");
  const auditPath = join(root, "events.jsonl");
  const ledger = new AuditFileLedger(auditPath);
  const identity = { agent: agentWebId, owner: ownerWebId };
  const at = now().toISOString();
  const { seq, hash } = ledger.append({ ...identity, type: "control", id: "urn:control:head" }, at);
  let saved: Buffer;
  try {
    await gate.recordParseRefusal({
      binding: "direct",
      account: "fixture",
      reason: "malformed",
      digest: digestBytes("fixture"),
    });
    saved =
      format === "legacy JSON"
        ? Buffer.from(JSON.stringify(readRuntimeStateFile(statePath)))
        : await readFile(statePath);
    const jws = await gate.anchor({ seq, hash });
    ledger.append(
      { ...identity, type: "record-anchor", id: "urn:anchor:unsaved", seq, hash, jws },
      at,
    );
  } finally {
    await gate.close();
  }
  const print = vi.fn();
  const audit = localAudit(auditPath, ledger, print);
  expect(await audit()).toBe(0);
  // Recreate the crash between the reference ledger fsync and state save.
  await writeFile(statePath, saved);
  const suffix = await readFile(gatePath);
  const paths = await readdir(o.directory);
  print.mockClear();
  expect(await audit()).toBe(1);
  expect(print).toHaveBeenCalledWith(
    expect.stringContaining("anchor has no matching gate witness"),
  );
  expect(await readFile(gatePath)).toEqual(suffix);
  expect(await readFile(statePath)).toEqual(saved);
  expect(await readdir(o.directory)).toEqual(paths);

  const reopened = await daemon.openGate(o);
  try {
    expect(reopened.evidence().witnessedHeads).toEqual([]);
  } finally {
    await reopened.close();
  }
});

it("refuses Unicode identities that would persist an oversized witness", async () => {
  const agentWebId = `https://agent.example/${"界".repeat(420)}#id`;
  const ownerWebId = `https://owner.example/${"界".repeat(420)}#id`;
  const o = { ...options(), agentWebId, ownerWebId };
  await daemon.initGate(o);
  await expect(daemon.openGate(o)).rejects.toThrow("Record anchor exceeds size bound");
  expect((await readGateStatus(o.directory)).ledger.entries).toBe(0);
});

it("rejects an oversized signed anchor before the runtime persists its witness", async () => {
  const { gate, ledger } = await createTestGate(now, {
    actor: `https://agent.example/${"界".repeat(420)}#id`,
    party: `https://owner.example/${"界".repeat(420)}#id`,
  });
  try {
    const before = ledger.entries();
    const publish = vi.fn();
    await expect(gate.anchor({ seq: 1, hash: digestBytes("fixture") }, publish)).rejects.toThrow(
      "Record anchor exceeds size bound",
    );
    expect(publish).not.toHaveBeenCalled();
    expect(ledger.entries()).toEqual(before);
  } finally {
    await gate.close();
  }
});
