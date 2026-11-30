// biome-ignore-all lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
// AUTHORED-BY Claude Opus 5.5 (Brief 60-80c)
import { MemoryLedger } from "@jeswr/agent-audit";
import { encodeEnvelope } from "@jeswr/agent-channels";
import { createDirectReader } from "@jeswr/agent-channels/direct";
import { RecordingTokenProvider } from "@jeswr/agent-channels/testing";
import { CredentialStore, noTransport } from "@jeswr/agent-credentials";
import {
  CONFIG_ED25519,
  FileLedger,
  generateSigningKey,
  PILOT_PROFILE,
  type SigningKey,
  signCompact,
  TrustStore,
} from "@jeswr/agent-reference";
import { craftSigned } from "@jeswr/agent-reference/scenarios/common";
import { chmod, mkdtemp, readFile, rm, stat, writeFile } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readGateStatus } from "../src/gate.js";
import * as daemon from "../src/index.js";
import { createTestGate } from "../src/testing.js";
import {
  EMPTY_TRUST_REGISTERS,
  type RegisterFetch,
  RegisterLookups,
  TRUST_REGISTERS_FILE,
} from "../src/trust-registers.js";

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "brief-60-80c-"));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const now = () => new Date("2026-10-19T08:00:00Z");
const agentWebId = "https://agent.example/card#id";
const ownerWebId = "https://owner.example/card#id";
const ROOT = "https://trust-root.example/";
const REGISTER = "https://sector-register.example/";
const SUB_REGISTER = "https://sector-body.example/";
const OTHER_REGISTER = "https://other-register.example/";
const PURPOSE = "urn:purpose:fictional-lending";
const CLAIMS = ["lender.status"];
const approve = async () => true;
const options = () => ({
  directory: join(root, "gate"),
  ownerDir: join(root, "owner"),
  agentWebId,
  ownerWebId,
  now,
  confirm: approve,
});

type Peer = Awaited<ReturnType<typeof createTestGate>>["peer"];
interface Keys {
  root: SigningKey;
  register: SigningKey;
  sub: SigningKey;
  other: SigningKey;
  attacker: SigningKey;
}
let keys: Keys;
let peer: Peer;
beforeEach(async () => {
  const [rootKey, register, sub, other, attacker] = await Promise.all(
    Array.from({ length: 5 }, async () => (await generateSigningKey()).key),
  );
  keys = {
    root: rootKey as SigningKey,
    register: register as SigningKey,
    sub: sub as SigningKey,
    other: other as SigningKey,
    attacker: attacker as SigningKey,
  };
  const fixture = await createTestGate();
  await fixture.gate.close();
  peer = fixture.peer;
});

const jwks = (...xs: SigningKey[]) => ({
  keys: xs.map((k) => ({ ...k.publicJwk, kid: k.kid, alg: k.alg, use: "sig" })),
});
const scope = (purposes = [PURPOSE], claimTypes = CLAIMS) => ({
  answerable: { claim_types: claimTypes, purposes },
});
const policy = (purposes = [PURPOSE], claimTypes = CLAIMS) => ({
  answerable: {
    claim_types: { subset_of: claimTypes },
    purposes: { subset_of: purposes },
  },
});

/** A fictional register answer: root, delegations, the register's entry, the party's own statement. */
async function answer(
  o: {
    register?: { id: string; key: SigningKey };
    sub?: { id: string; key: SigningKey };
    delegationPurposes?: string[];
    expiredEntry?: boolean;
    entrySigner?: SigningKey;
    partyKeys?: SigningKey[];
  } = {},
): Promise<string[]> {
  const iat = Math.floor(now().getTime() / 1000) - 60;
  const exp = iat + 86_400;
  const register = o.register ?? { id: REGISTER, key: keys.register };
  const partyKeys = o.partyKeys ?? [peer.actorKey];
  const party = peer.identity.actor;
  const records: { key: SigningKey; payload: object }[] = [
    {
      key: keys.root,
      payload: {
        iss: ROOT,
        sub: ROOT,
        iat,
        exp,
        jwks: jwks(keys.root),
        authority_hints: [],
        metadata: scope(),
      },
    },
    {
      key: keys.root,
      payload: {
        iss: ROOT,
        sub: register.id,
        iat,
        exp,
        jwks: jwks(register.key),
        authority_hints: [ROOT],
        metadata: scope(),
        metadata_policy: policy(o.delegationPurposes),
      },
    },
  ];
  let issuer = register;
  if (o.sub) {
    records.push({
      key: register.key,
      payload: {
        iss: register.id,
        sub: o.sub.id,
        iat,
        exp,
        jwks: jwks(o.sub.key),
        authority_hints: [register.id],
        metadata: scope(),
      },
    });
    issuer = o.sub;
  }
  records.push(
    {
      key: o.entrySigner ?? issuer.key,
      payload: {
        iss: issuer.id,
        sub: party,
        iat: o.expiredEntry ? iat - 7200 : iat,
        exp: o.expiredEntry ? iat - 3600 : exp,
        jwks: jwks(...partyKeys),
        authority_hints: [issuer.id],
        metadata: scope(),
      },
    },
    {
      key: partyKeys[0] as SigningKey,
      payload: {
        iss: party,
        sub: party,
        iat,
        exp,
        jwks: jwks(...partyKeys),
        authority_hints: [issuer.id],
        metadata: scope(),
      },
    },
  );
  return Promise.all(records.map((r) => signCompact(r.key, "entity-statement+jwt", r.payload)));
}

const rootConfig = () => ({
  id: ROOT,
  keys: [{ kid: keys.root.kid, alg: "EdDSA", publicJwk: keys.root.publicJwk }],
});
const registerConfig = (id = REGISTER) => ({
  id,
  root: ROOT,
  purpose: PURPOSE,
  claimTypes: CLAIMS,
});

async function configure(o: ReturnType<typeof options>, registers = [REGISTER]) {
  await daemon.initGate(o);
  expect(
    await daemon.addTrustRoot({ directory: o.directory, root: rootConfig(), confirm: approve }),
  ).toBe(true);
  for (const id of registers)
    expect(
      await daemon.addTrustRegister({
        directory: o.directory,
        register: registerConfig(id),
        confirm: approve,
      }),
    ).toBe(true);
}

let messageCounter = 0;
async function signedInput(o: ReturnType<typeof options>, signer: Peer = peer, actor?: string) {
  messageCounter++;
  const suffix = String(messageCounter).padStart(12, "0");
  const { jws } = await craftSigned(signer, {
    profile: PILOT_PROFILE,
    configuration: CONFIG_ED25519,
    id: `urn:uuid:00000000-0000-4000-8000-${suffix}`,
    conversation: `urn:uuid:00000000-0000-4000-9000-${suffix}`,
    kind: "describe",
    from: { actor: actor ?? signer.identity.actor },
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
      message: direct.ingest.parse({ id: `message-${suffix}`, raw: encodeEnvelope(jws) }),
    },
  };
}

/**
 * The register path admits at the reference inbound gate: integrity verified with the key the
 * register answer carried, then an inbound admit. The engine then stops the protocol reply
 * because its outbound recipient-key binding (`recipientBound`) reads pinned keys only, so the
 * daemon verdict is the engine's `not-authorised` refusal (reported as an engine gap).
 */
function expectInboundAdmission(
  o: ReturnType<typeof options>,
  verdict: daemon.GateVerdict,
  kid = peer.actorKey.kid,
) {
  const records = new FileLedger(join(o.directory, "ledger.jsonl")).entries().map((e) => e.record);
  const verified = records.findLastIndex(
    (r) =>
      r.type === "verification" &&
      r.verificationMaterial === kid &&
      r.attributedTo === peer.identity.actor &&
      r.outcome === "valid" &&
      String(r.mechanism).includes("resolved identity document discovery"),
  );
  expect(verified).toBeGreaterThan(-1);
  const after = records.slice(verified + 1);
  expect(after.find((r) => r.type === "gate-decision" && r.gate === "inbound-gate")).toMatchObject({
    outcome: "admit",
  });
  expect(after.find((r) => r.type === "gate-decision" && r.gate === "outbound-gate")).toMatchObject(
    { outcome: "stop", reason: "not-authorised" },
  );
  expect(verdict).toMatchObject({ outcome: "refused", reason: "not-authorised" });
}

function fetcher(answers: Record<string, () => Promise<readonly string[] | null>>) {
  return vi.fn<RegisterFetch>(async ({ register, party }) => {
    expect(party).toBe(peer.identity.actor);
    const respond = answers[register];
    if (!respond) throw new Error("unreachable fixture register");
    return respond();
  });
}

describe("register-chain lookups in the daemon gate", () => {
  it("admits a peer known only through a register at the inbound gate and records the path", async () => {
    const o = options();
    await configure(o);
    const registerFetch = fetcher({ [REGISTER]: () => answer() });
    const gate = await daemon.openGate({ ...o, registerFetch });
    try {
      const { input, jws } = await signedInput(o);
      expectInboundAdmission(o, await gate.check(input));
      expect(registerFetch).toHaveBeenCalledTimes(1);
      expect(registerFetch.mock.calls[0]?.[0]).toMatchObject({
        register: REGISTER,
        root: ROOT,
        purpose: PURPOSE,
        claimTypes: CLAIMS,
      });
      const second = await signedInput(o);
      expectInboundAdmission(o, await gate.check(second.input));
      // A verified answer is kept, with its path, until it expires.
      expect(registerFetch).toHaveBeenCalledTimes(1);
      const status = await gate.status();
      expect(status.trustLookups).toHaveLength(2);
      const [first, cached] = status.trustLookups;
      expect(first).toMatchObject({
        binding: "direct",
        party: peer.identity.actor,
        kid: peer.actorKey.kid,
        outcome: "accepted",
        checkedAt: now().toISOString(),
        expires: expect.any(String),
        path: [
          { at: "urn:awp:own-list", kind: "own-list", says: "no-entry" },
          { at: ROOT, kind: "root", says: "delegates" },
          { at: REGISTER, kind: "register", says: "accepted" },
        ],
        decision: {
          outcome: "refuse",
          reason: "not-authorised",
          messageDigest: expect.any(String),
        },
      });
      expect(first?.decision?.messageDigest).toBe(`sha-256:${input.message.rawSha256}`);
      expect(cached).toMatchObject({ outcome: "accepted", cached: true });
      expect(status.trust).toEqual({
        roots: [{ id: ROOT, thumbprints: [keys.root.kid] }],
        registers: [{ id: REGISTER, root: ROOT, purpose: PURPOSE, claimTypes: CLAIMS, maxHops: 3 }],
        blocked: [],
      });
      // Content-free: no message, statement or key material.
      const text = JSON.stringify(status);
      expect(text).not.toContain(jws);
      expect(text).not.toContain(peer.actorKey.publicJwk.x as string);
      expect(text).not.toContain((await answer())[2]?.split(".")[1]);
    } finally {
      await gate.close();
    }
  });

  it("admits through a delegated register within scope and refuses outside it", async () => {
    const o = options();
    await configure(o);
    const sub = { id: SUB_REGISTER, key: keys.sub };
    let narrowed = false;
    const registerFetch = fetcher({
      [REGISTER]: () =>
        answer({ sub, ...(narrowed && { delegationPurposes: ["urn:purpose:business-only"] }) }),
    });
    let gate = await daemon.openGate({ ...o, registerFetch });
    try {
      expectInboundAdmission(o, await gate.check((await signedInput(o)).input));
      expect((await gate.status()).trustLookups.at(-1)?.path).toEqual([
        { at: "urn:awp:own-list", kind: "own-list", says: "no-entry" },
        { at: ROOT, kind: "root", says: "delegates" },
        { at: REGISTER, kind: "register", says: "delegates" },
        { at: SUB_REGISTER, kind: "register", says: "accepted" },
      ]);
    } finally {
      await gate.close();
    }
    narrowed = true;
    gate = await daemon.openGate({ ...o, registerFetch });
    try {
      expect(await gate.check((await signedInput(o)).input)).toEqual(
        expect.objectContaining({ outcome: "refused", reason: "source-not-authoritative" }),
      );
      expect((await gate.status()).trustLookups.at(-1)).toMatchObject({
        outcome: "not-accepted",
        reason: "source-not-authoritative",
        path: [
          { kind: "own-list", says: "no-entry" },
          { at: REGISTER, kind: "register", says: "out-of-scope" },
        ],
        decision: { outcome: "refuse", reason: "source-not-authoritative" },
      });
    } finally {
      await gate.close();
    }
  });

  it("refuses a delegation deeper than the configured hop limit", async () => {
    const o = options();
    await daemon.initGate(o);
    await daemon.addTrustRoot({ directory: o.directory, root: rootConfig(), confirm: approve });
    await daemon.addTrustRegister({
      directory: o.directory,
      register: { ...registerConfig(), maxHops: 2 },
      confirm: approve,
    });
    const registerFetch = fetcher({
      [REGISTER]: () => answer({ sub: { id: SUB_REGISTER, key: keys.sub } }),
    });
    const gate = await daemon.openGate({ ...o, registerFetch });
    try {
      expect(await gate.check((await signedInput(o)).input)).toMatchObject({
        outcome: "refused",
        reason: "lookup-failed",
      });
    } finally {
      await gate.close();
    }
  });

  it.each([
    ["an expired answer", () => answer({ expiredEntry: true })],
    ["a wrongly signed answer", () => answer({ entrySigner: keys.attacker })],
    ["an answer that omits the sender's key", () => answer({ partyKeys: [keys.attacker] })],
    [
      "a delegation to a register the operator did not configure",
      () => answer({ register: { id: OTHER_REGISTER, key: keys.other } }),
    ],
    ["a truncated chain", async () => (await answer()).slice(1)],
    ["statements that are not strings", async () => [1, 2, 3, 4] as unknown as string[]],
  ])("refuses %s as lookup-failed", async (_label, respond) => {
    const o = options();
    await configure(o);
    const gate = await daemon.openGate({ ...o, registerFetch: fetcher({ [REGISTER]: respond }) });
    try {
      expect(await gate.check((await signedInput(o)).input)).toMatchObject({
        outcome: "refused",
        reason: "lookup-failed",
      });
      expect((await gate.status()).trustLookups.at(-1)).toMatchObject({
        outcome: "unresolved",
        reason: "lookup-failed",
        path: [
          { kind: "own-list", says: "no-entry" },
          { at: REGISTER, kind: "register", says: "unverifiable" },
        ],
      });
    } finally {
      await gate.close();
    }
  });

  it("gives indeterminate lookup-failed for an unreachable register and never asks a later one", async () => {
    const o = options();
    await configure(o, [REGISTER, OTHER_REGISTER]);
    const registerFetch = fetcher({ [OTHER_REGISTER]: () => answer() });
    const gate = await daemon.openGate({ ...o, registerFetch });
    try {
      expect(await gate.check((await signedInput(o)).input)).toMatchObject({
        outcome: "refused",
        reason: "lookup-failed",
      });
      expect(registerFetch.mock.calls.map(([q]) => q.register)).toEqual([REGISTER]);
      expect((await gate.status()).trustLookups.at(-1)).toMatchObject({
        outcome: "unresolved",
        reason: "lookup-failed",
        path: [
          { kind: "own-list", says: "no-entry" },
          { at: REGISTER, kind: "register", says: "unreachable" },
        ],
        decision: { outcome: "refuse", reason: "lookup-failed" },
      });
    } finally {
      await gate.close();
    }
  });

  it("treats a missing fetcher and a timed-out register as unreachable", async () => {
    const o = options();
    await configure(o);
    let gate = await daemon.openGate(o);
    try {
      expect(await gate.check((await signedInput(o)).input)).toMatchObject({
        outcome: "refused",
        reason: "lookup-failed",
      });
    } finally {
      await gate.close();
    }
    let aborted = false;
    gate = await daemon.openGate({
      ...o,
      registerTimeoutMs: 20,
      registerFetch: ({ signal }) =>
        new Promise((resolve) => {
          signal.addEventListener("abort", () => {
            aborted = true;
            setTimeout(() => resolve(null), 5);
          });
        }),
    });
    try {
      expect(await gate.check((await signedInput(o)).input)).toMatchObject({
        outcome: "refused",
        reason: "lookup-failed",
      });
      expect(aborted).toBe(true);
    } finally {
      await gate.close();
    }
  });

  it("lets an own-list block beat both a register entry and a pin", async () => {
    const o = options();
    await configure(o);
    expect(
      await daemon.blockParty({
        directory: o.directory,
        party: peer.identity.actor,
        confirm: approve,
      }),
    ).toBe(true);
    const registerFetch = fetcher({ [REGISTER]: () => answer() });
    let gate = await daemon.openGate({ ...o, registerFetch });
    try {
      expect(await gate.check((await signedInput(o)).input)).toMatchObject({
        outcome: "refused",
        reason: "source-not-authoritative",
      });
      expect(registerFetch).not.toHaveBeenCalled();
      expect((await gate.status()).trustLookups.at(-1)).toMatchObject({
        outcome: "blocked",
        path: [{ at: "urn:awp:own-list", kind: "own-list", says: "blocked" }],
        decision: { outcome: "refuse", reason: "source-not-authoritative" },
      });
    } finally {
      await gate.close();
    }
    await daemon.pinPeer({ directory: o.directory, card: peer.card, confirm: approve });
    gate = await daemon.openGate({ ...o, registerFetch });
    try {
      expect(await gate.check((await signedInput(o)).input)).toMatchObject({
        outcome: "refused",
        reason: "source-not-authoritative",
      });
    } finally {
      await gate.close();
    }
  });

  it("consults registers in the configured order", async () => {
    const o = options();
    await configure(o, [REGISTER, OTHER_REGISTER]);
    const otherAnswer = () => answer({ register: { id: OTHER_REGISTER, key: keys.other } });
    // The first register has no entry, so the second one answers.
    const noEntryFirst = fetcher({ [REGISTER]: async () => null, [OTHER_REGISTER]: otherAnswer });
    let gate = await daemon.openGate({ ...o, registerFetch: noEntryFirst });
    try {
      expectInboundAdmission(o, await gate.check((await signedInput(o)).input));
      expect(noEntryFirst.mock.calls.map(([q]) => q.register)).toEqual([REGISTER, OTHER_REGISTER]);
      expect((await gate.status()).trustLookups.at(-1)?.path).toEqual([
        { at: "urn:awp:own-list", kind: "own-list", says: "no-entry" },
        { at: REGISTER, kind: "register", says: "no-entry" },
        { at: ROOT, kind: "root", says: "delegates" },
        { at: OTHER_REGISTER, kind: "register", says: "accepted" },
      ]);
    } finally {
      await gate.close();
    }
    // The first register answers out of scope; the second, which would accept, is not asked.
    const refusingFirst = fetcher({
      [REGISTER]: () => answer({ delegationPurposes: ["urn:purpose:business-only"] }),
      [OTHER_REGISTER]: otherAnswer,
    });
    gate = await daemon.openGate({ ...o, registerFetch: refusingFirst });
    try {
      expect(await gate.check((await signedInput(o)).input)).toMatchObject({
        outcome: "refused",
        reason: "source-not-authoritative",
      });
      expect(refusingFirst.mock.calls.map(([q]) => q.register)).toEqual([REGISTER]);
    } finally {
      await gate.close();
    }
    // No register lists the party.
    const none = fetcher({ [REGISTER]: async () => null, [OTHER_REGISTER]: async () => null });
    gate = await daemon.openGate({ ...o, registerFetch: none });
    try {
      expect(await gate.check((await signedInput(o)).input)).toMatchObject({
        outcome: "refused",
        reason: "source-unknown",
      });
    } finally {
      await gate.close();
    }
  });

  it("keeps the configuration and recorded lookups through a restart", async () => {
    const o = options();
    await configure(o);
    await daemon.blockParty({
      directory: o.directory,
      party: "https://blocked.example/agent#id",
      confirm: approve,
    });
    const file = join(o.directory, TRUST_REGISTERS_FILE);
    expect((await stat(file)).mode & 0o777).toBe(0o600);
    const registerFetch = fetcher({ [REGISTER]: () => answer() });
    const first = await daemon.openGate({ ...o, registerFetch });
    const { input } = await signedInput(o);
    const verdict = await first.check(input);
    expectInboundAdmission(o, verdict);
    await first.close();
    const offline = await readGateStatus(o.directory);
    expect(offline.trust).toEqual({
      roots: [{ id: ROOT, thumbprints: [keys.root.kid] }],
      registers: [{ id: REGISTER, root: ROOT, purpose: PURPOSE, claimTypes: CLAIMS, maxHops: 3 }],
      blocked: ["https://blocked.example/agent#id"],
    });
    expect(offline.trustLookups).toHaveLength(1);
    const reopened = await daemon.openGate({ ...o, registerFetch });
    try {
      expect(await reopened.check(input)).toEqual(verdict);
      expectInboundAdmission(o, await reopened.check((await signedInput(o)).input));
      expect(registerFetch).toHaveBeenCalledTimes(2);
      expect((await reopened.status()).trust).toEqual(offline.trust);
    } finally {
      await reopened.close();
    }
  });

  it("keeps pinned peers on the own list without asking a register", async () => {
    const o = options();
    await configure(o);
    await daemon.pinPeer({ directory: o.directory, card: peer.card, confirm: approve });
    const registerFetch = fetcher({ [REGISTER]: () => answer() });
    const gate = await daemon.openGate({ ...o, registerFetch });
    try {
      expect(await gate.check((await signedInput(o)).input)).toMatchObject({
        outcome: "admitted",
      });
      expect(registerFetch).not.toHaveBeenCalled();
      expect((await gate.status()).trustLookups).toEqual([]);
    } finally {
      await gate.close();
    }
  });

  it("never looks up an unpinned key that claims a pinned identity or the gate", async () => {
    const o = options();
    await configure(o);
    await daemon.pinPeer({ directory: o.directory, card: peer.card, confirm: approve });
    // Same identities, a fresh unpinned key.
    const fixture = await createTestGate();
    await fixture.gate.close();
    const impostor = fixture.peer;
    expect(impostor.actorKey.kid).not.toBe(peer.actorKey.kid);
    const registerFetch = vi.fn<RegisterFetch>(async () => answer());
    const gate = await daemon.openGate({ ...o, registerFetch });
    try {
      for (const actor of [peer.identity.actor, agentWebId]) {
        const verdict = await gate.check((await signedInput(o, impostor, actor)).input);
        expect(verdict.outcome).toBe("refused");
        expect(verdict.reason).not.toBe("admit");
      }
      expect(registerFetch).not.toHaveBeenCalled();
    } finally {
      await gate.close();
    }
  });
});

describe("operator commands for roots, registers and blocks", () => {
  it("refuses every change without confirmation and writes nothing", async () => {
    const o = options();
    await daemon.initGate(o);
    const prompts: string[] = [];
    const deny = async (prompt: string) => {
      prompts.push(prompt);
      return false;
    };
    const output: string[] = [];
    const print = (line: string) => output.push(line);
    expect(
      await daemon.addTrustRoot({
        directory: o.directory,
        root: rootConfig(),
        confirm: deny,
        print,
      }),
    ).toBe(false);
    expect(output.join("\n")).toContain(keys.root.kid);
    expect(prompts.at(-1)).toContain("out of band");
    await daemon.addTrustRoot({ directory: o.directory, root: rootConfig(), confirm: approve });
    const before = await readFile(join(o.directory, TRUST_REGISTERS_FILE), "utf8");
    expect(
      await daemon.addTrustRegister({
        directory: o.directory,
        register: registerConfig(),
        confirm: deny,
        print,
      }),
    ).toBe(false);
    expect(output.join("\n")).toContain(`Accepted for purpose: ${PURPOSE}`);
    expect(
      await daemon.blockParty({
        directory: o.directory,
        party: peer.identity.actor,
        confirm: deny,
      }),
    ).toBe(false);
    expect(await readFile(join(o.directory, TRUST_REGISTERS_FILE), "utf8")).toBe(before);
    expect(prompts).toHaveLength(3);
  });

  it("rejects invalid roots and registers before confirmation", async () => {
    const o = options();
    await daemon.initGate(o);
    const confirm = vi.fn(approve);
    const wrongKid = { ...rootConfig(), keys: [{ ...rootConfig().keys[0], kid: keys.other.kid }] };
    for (const root of [
      wrongKid,
      { ...rootConfig(), id: "not an iri" },
      { ...rootConfig(), id: ownerWebId },
      { ...rootConfig(), keys: [] },
    ])
      await expect(
        daemon.addTrustRoot({ directory: o.directory, root, confirm }),
      ).rejects.toThrow();
    // A register needs an accepted root.
    await expect(
      daemon.addTrustRegister({ directory: o.directory, register: registerConfig(), confirm }),
    ).rejects.toThrow();
    await expect(
      daemon.blockParty({ directory: o.directory, party: agentWebId, confirm }),
    ).rejects.toThrow();
    await expect(
      daemon.blockParty({ directory: o.directory, party: "javascript:alert(1)", confirm }),
    ).rejects.toThrow();
    expect(confirm).not.toHaveBeenCalled();
    await daemon.addTrustRoot({ directory: o.directory, root: rootConfig(), confirm });
    await expect(
      daemon.addTrustRoot({ directory: o.directory, root: rootConfig(), confirm }),
    ).rejects.toThrow("Trust root exists");
    for (const register of [
      { ...registerConfig(), root: "https://unknown-root.example/" },
      { ...registerConfig(), id: ROOT },
      { ...registerConfig(), claimTypes: [] },
      { ...registerConfig(), maxHops: 9 },
      { ...registerConfig(), extra: true },
    ])
      await expect(
        daemon.addTrustRegister({ directory: o.directory, register, confirm }),
      ).rejects.toThrow();
  });

  it("refuses to open a gate whose register file is not private or not valid", async () => {
    const o = options();
    await configure(o);
    const file = join(o.directory, TRUST_REGISTERS_FILE);
    const text = await readFile(file, "utf8");
    await chmod(file, 0o644);
    await expect(daemon.openGate(o)).rejects.toThrow();
    await chmod(file, 0o600);
    await writeFile(file, JSON.stringify({ ...JSON.parse(text), roots: [] }));
    await expect(daemon.openGate(o)).rejects.toThrow();
  });

  it("runs root, register and block through awp gate with confirmation", async () => {
    const stateDirectory = await mkdtemp(join(root, "state-"));
    const host = daemon.createCliHost({
      gate: { stateDirectory, agentWebId, ownerWebId },
      daemon: async () => {
        throw new Error("CLI gate commands are local");
      },
      local: daemon.createLocalState(stateDirectory),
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
    const print = vi.fn();
    const io = (confirm: (prompt: string) => Promise<boolean>) => ({
      print,
      signal: new AbortController().signal,
      confirm,
    });
    const ownerDir = join(root, "owner");
    expect(await daemon.runCli(["gate", "init", "--owner-dir", ownerDir], host, io(approve))).toBe(
      0,
    );
    const rootPath = join(root, "root.json");
    const registerPath = join(root, "register.json");
    await writeFile(rootPath, JSON.stringify(rootConfig()), { mode: 0o600 });
    await writeFile(registerPath, JSON.stringify(registerConfig()), { mode: 0o600 });
    const deny = async () => false;
    expect(await daemon.runCli(["gate", "root", rootPath], host, io(deny))).toBe(0);
    expect(print).toHaveBeenLastCalledWith("cancelled");
    const gateDirectory = join(stateDirectory, "gate");
    expect((await readGateStatus(gateDirectory)).trust?.roots).toEqual([]);
    expect(await daemon.runCli(["gate", "root", rootPath], host, io(approve))).toBe(0);
    expect(print).toHaveBeenLastCalledWith("Trust root accepted");
    expect(await daemon.runCli(["gate", "register", registerPath], host, io(approve))).toBe(0);
    expect(print).toHaveBeenLastCalledWith("Trust register accepted");
    expect(
      await daemon.runCli(["gate", "block", "https://blocked.example/agent#id"], host, io(approve)),
    ).toBe(0);
    expect(print).toHaveBeenLastCalledWith("Party blocked");
    expect(await daemon.runCli(["gate", "status"], host, io(approve))).toBe(0);
    expect(JSON.parse(print.mock.lastCall?.[0] ?? "{}").trust).toEqual({
      roots: [{ id: ROOT, thumbprints: [keys.root.kid] }],
      registers: [{ id: REGISTER, root: ROOT, purpose: PURPOSE, claimTypes: CLAIMS, maxHops: 3 }],
      blocked: ["https://blocked.example/agent#id"],
    });
    expect(await daemon.runCli(["gate", "register"], host, io(approve))).toBe(2);
  });
});

describe("the gate's trust resolver", () => {
  it("answers source questions from the own list first and register lookups only in scope", async () => {
    const trust = await TrustStore.load({
      version: 1,
      owner: ownerWebId,
      keys: [],
      sourceAuthority: [],
    });
    const config = {
      ...EMPTY_TRUST_REGISTERS,
      roots: [rootConfig() as never],
      registers: [registerConfig()],
      blocked: ["https://blocked.example/agent#id"],
    };
    const lookups = new RegisterLookups({
      config,
      trust,
      identity: { actor: agentWebId, party: ownerWebId },
      fetch: async () => answer(),
      now,
    });
    const at = now().toISOString();
    const source = (s: string, claimType = CLAIMS[0] as string) =>
      lookups.resolver.resolveSource({ evaluator: agentWebId, source: s, claimType, at });
    expect(source(peer.identity.actor).outcome).not.toBe("accepted");
    const { jws } = await craftSigned(peer, {
      profile: PILOT_PROFILE,
      configuration: CONFIG_ED25519,
      id: "urn:uuid:00000000-0000-4000-8000-0000000000aa",
      conversation: "urn:uuid:00000000-0000-4000-9000-0000000000aa",
      kind: "describe",
      from: { actor: peer.identity.actor },
      to: { actor: agentWebId },
      createdAt: at,
      expiresAt: "2026-10-19T09:00:00Z",
      body: {},
    });
    expect(await lookups.prepare({ format: "awp-jws-compact/0.1", jws })).toMatchObject({
      outcome: "accepted",
    });
    expect(await lookups.keySeam.resolve(jws)).toMatchObject({
      ok: true,
      key: { kid: peer.actorKey.kid, subject: peer.identity.actor, role: "actor" },
    });
    lookups.finish();
    // The seam serves a key only during the receive whose lookup accepted it.
    expect(await lookups.keySeam.resolve(jws)).toBeUndefined();
    expect(source(peer.identity.actor)).toMatchObject({
      outcome: "accepted",
      rule: { id: REGISTER },
    });
    // CORE-IN-5: acceptance for one claim kind does not carry over to another.
    expect(source(peer.identity.actor, "income.amount").outcome).not.toBe("accepted");
    expect(source("https://blocked.example/agent#id").outcome).toBe("blocked");
    expect(
      lookups.resolver.resolveSource({
        evaluator: agentWebId,
        source: peer.identity.actor,
        claimType: CLAIMS[0] as string,
        at: "2026-10-21T08:00:00Z",
      }).outcome,
    ).not.toBe("accepted");
    // Recipients: blocked first, then pins, then a current register answer (never a role).
    const recipient = (party: string, registeredRole = false, when = at) =>
      lookups.resolver.resolveRecipient({
        party,
        task: "urn:op:x",
        taskLabel: "x",
        at: when,
        registeredRole,
      }).outcome;
    expect(recipient("https://blocked.example/agent#id")).toBe("blocked");
    expect(recipient(peer.identity.actor)).toBe("accepted");
    expect(recipient(peer.identity.actor, true)).toBe("no-route");
    expect(recipient(peer.identity.actor, false, "2026-10-21T08:00:00Z")).toBe("no-route");
    expect(recipient("https://unlisted.example/agent#id")).toBe("no-route");
  });
});
