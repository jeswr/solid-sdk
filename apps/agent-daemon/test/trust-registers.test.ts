// biome-ignore-all lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 fix round 7)
// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 fix round 6)
// AUTHORED-BY Claude Opus 5.5 (Brief 60-80c)
// AUTHORED-BY Codex GPT-6 (Review round 5)
import { MemoryLedger } from "@jeswr/agent-audit";
import { encodeEnvelope } from "@jeswr/agent-channels";
import { createDirectReader } from "@jeswr/agent-channels/direct";
import { RecordingTokenProvider } from "@jeswr/agent-channels/testing";
import { CredentialStore, noTransport } from "@jeswr/agent-credentials";
import { digestBytes } from "@jeswr/agent-model";
import {
  CONFIG_ED25519,
  FileLedger,
  generateSigningKey,
  introduce,
  PILOT_PROFILE,
  type SigningKey,
  signCompact,
  TrustStore,
  type TrustStoreData,
} from "@jeswr/agent-reference";
import { A2A_BINDING, a2aRequest } from "@jeswr/agent-reference/bindings/a2a";
import { MessageNode } from "@jeswr/agent-reference/model/message-nodes";
import { craftSigned, signClaim } from "@jeswr/agent-reference/scenarios/common";
import { addSourceRule, pinIssuer, provisionAgent, saveTrust } from "@jeswr/agent-reference/setup";
import { type SignedAnswer, stillBacked } from "@jeswr/agent-reference/trust/signed-answers";
import { carriageBytes } from "@jeswr/agent-reference/wire/carriage";
import { writeMessagePacket } from "@jeswr/agent-reference/wire/message-packet";
import { randomUUID } from "crypto";
import { chmod, mkdtemp, readFile, rm, stat, writeFile } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createGate, readGate, readGateStatus, trustedVerdicts } from "../src/gate.js";
import { denyAllMandate } from "../src/gate-setup.js";
import * as daemon from "../src/index.js";
import { createTestGate } from "../src/testing.js";
import {
  EMPTY_TRUST_REGISTERS,
  OWN_LIST,
  type RegisterFetch,
  RegisterLookups,
  TRUST_ADMISSION_EVENT,
  TRUST_REGISTERS_FILE,
} from "../src/trust-registers.js";

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "brief-60-80c-"));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const START = new Date("2026-10-19T08:00:00Z");
let clock = START;
beforeEach(() => {
  clock = START;
});
const now = () => clock;
const agentWebId = "https://agent.example/card#id";
const ownerWebId = "https://owner.example/card#id";
const ROOT = "https://trust-root.example/";
const REGISTER = "https://sector-register.example/";
const SUB_REGISTER = "https://sector-body.example/";
const OTHER_REGISTER = "https://other-register.example/";
const PURPOSE = "urn:purpose:fictional-lending";
const OTHER_PURPOSE = "urn:purpose:fictional-marketing";
const OPERATION = "urn:op:fictional-status";
const CLAIMS = ["lender.status"];
const approve = async () => true;
/** The gate offers one fictional public operation, so a scoped invocation reaches admission. */
const admission = {
  taskId: "urn:test:fictional-lending-task",
  reliance: {
    id: "urn:test:fictional-reliance",
    rules: [
      {
        id: "urn:test:fictional-status-rule",
        claimType: "lender.status",
        methods: ["recorded-by-authority"],
        maxAgeDays: 30,
        text: "Require the lender's recent status record.",
      },
    ],
  },
  handlers: [
    {
      description: {
        id: OPERATION,
        version: "1",
        label: "Receive a status request",
        access: "public" as const,
        pattern: "invoke" as const,
        roles: ["responder"] as const,
        models: [],
        effects: [],
        outcomes: [],
      },
      requiresRepresentation: false,
      // Answering the sender needs a reply; acknowledging needs none.
      onInvoke: (_context: unknown, body: { input: { refuse?: unknown } }) =>
        body.input.refuse
          ? ({ type: "refuse", reason: "purpose-not-permitted" } as const)
          : ({ type: "none" } as const),
    },
  ],
};
const options = () => ({
  directory: join(root, "gate"),
  ownerDir: join(root, "owner"),
  agentWebId,
  ownerWebId,
  now,
  defaultLifetimeDays: 365,
  confirm: approve,
  admission,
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

type Statement = {
  iat: number;
  metadata: { answerable: { claim_types: readonly string[]; status?: string } };
  metadata_policy?: { answerable: { claim_types: { subset_of: readonly string[] } } };
};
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
    iat?: number;
    exp?: number;
    /** The registration status the register signs for the party: `authorized` by default (TF-5). */
    status?: string;
    /** The window the register signs for the party's first key. */
    keyWindow?: { nbf?: number; exp?: number };
    party?: string;
    /** Change the statements, in order, before each issuer signs them. */
    edit?: (statements: Record<string, unknown>[]) => void;
  } = {},
): Promise<string[]> {
  const iat = o.iat ?? Math.floor(now().getTime() / 1000) - 60;
  const exp = o.exp ?? iat + 86_400;
  const register = o.register ?? { id: REGISTER, key: keys.register };
  const partyKeys = o.partyKeys ?? [peer.actorKey];
  const party = o.party ?? peer.identity.actor;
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
        jwks: {
          keys: jwks(...partyKeys).keys.map((k, i) => (i ? k : { ...k, ...o.keyWindow })),
        },
        authority_hints: [issuer.id],
        metadata: { answerable: { ...scope().answerable, status: o.status ?? "authorized" } },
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
  o.edit?.(records.map((r) => r.payload as Record<string, unknown>));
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
type Shape = {
  signer?: Peer;
  actor?: string;
  onBehalfOf?: string;
  /** What the named party signed for the sender. */
  representation?: string;
  /** A register-scoped invocation (default), another purpose, or a purpose-free describe. */
  purpose?: string | null;
  /** The invocation asks for an answer, so the gate replies to the sender. */
  reply?: boolean;
  /** Spoil the signature. */
  forged?: boolean;
};
function messageOf(o: ReturnType<typeof options>, shape: Shape = {}) {
  messageCounter++;
  const suffix = String(messageCounter).padStart(12, "0");
  const signer = shape.signer ?? peer;
  const purpose = shape.purpose === undefined ? PURPOSE : shape.purpose;
  return {
    profile: PILOT_PROFILE,
    configuration: CONFIG_ED25519,
    id: `urn:uuid:00000000-0000-4000-8000-${suffix}`,
    conversation: `urn:uuid:00000000-0000-4000-9000-${suffix}`,
    ...(purpose === null
      ? { kind: "describe" as const, body: {} }
      : {
          kind: "invoke" as const,
          body: {
            operation: { id: OPERATION, version: "1" },
            input: shape.reply ? { refuse: true } : {},
            basis: { kind: "public" as const },
            purpose,
          },
        }),
    from: {
      actor: shape.actor ?? signer.identity.actor,
      ...(shape.onBehalfOf && { onBehalfOf: shape.onBehalfOf }),
    },
    to: { actor: o.agentWebId },
    ...(shape.representation && {
      evidence: [
        {
          role: "representation" as const,
          format: "jws-compact" as const,
          value: shape.representation,
        },
      ],
    }),
    createdAt: now().toISOString(),
    expiresAt: new Date(now().getTime() + 3_600_000).toISOString(),
  };
}
/** A party other than the one the sender's pin names. It has signed that the sender acts for it. */
async function declareParty(o: ReturnType<typeof options>) {
  const onBehalfOf = "https://declared.example/owner#id";
  expect(onBehalfOf).not.toBe(peer.identity.party);
  const [owner, actor] = await Promise.all([generateSigningKey(), generateSigningKey()]);
  const provision = (identity: string, actorKey: SigningKey) =>
    provisionAgent({
      identity: { name: "declared", actor: identity, party: onBehalfOf },
      now: now(),
      mandate: denyAllMandate,
      representationOperations: [OPERATION],
      fixedKeys: { owner: owner.key, actor: actorKey },
    });
  const { card } = await provision("https://declared.example/agent#id", actor.key);
  await daemon.pinPeer({ ...o, card });
  const { representationJws } = await provision(peer.identity.actor, peer.actorKey);
  return { onBehalfOf, representation: representationJws };
}
async function signedJws(o: ReturnType<typeof options>, shape: Shape = {}) {
  const { jws } = await craftSigned(shape.signer ?? peer, messageOf(o, shape));
  return jws;
}
async function signedInput(o: ReturnType<typeof options>, shape: Shape = {}) {
  const signed = await signedJws(o, shape);
  return directInput(
    shape.forged ? signed.replace(/[^.]+$/, (s) => [...s].reverse().join("")) : signed,
  );
}
function directInput(jws: string) {
  const direct = createDirectReader(
    { inboxes: new Map(), accepted: new Map() },
    new RecordingTokenProvider(),
  );
  return {
    jws,
    input: {
      binding: "direct",
      account: "fixture",
      message: direct.ingest.parse({
        id: `message-${messageCounter}`,
        raw: encodeEnvelope(jws),
      }),
    },
  };
}
const engineRecords = (o: ReturnType<typeof options>) =>
  new FileLedger(join(o.directory, "ledger.jsonl")).entries().map((e) => e.record);

const integrityChecks = (o: ReturnType<typeof options>) =>
  engineRecords(o).filter((r) => r.type === "gate-check" && r.check === "integrity");

/**
 * The register path admits: integrity verified with the key the register answer carried, an
 * inbound admit, and an admitted daemon verdict. With `reply`, the operation answers the
 * sender with a refusal of its own, which the engine releases to the key the register verified
 * and which becomes the verdict. Each call checks only the ledger records its own `check` wrote.
 */
async function expectAdmission(
  o: ReturnType<typeof options>,
  check: () => Promise<daemon.GateVerdict>,
  { reply = false, kid = peer.actorKey.kid } = {},
) {
  const mark = engineRecords(o).length;
  const verdict = await check();
  const records = engineRecords(o).slice(mark);
  const verifications = records.filter((r) => r.type === "verification");
  expect(verifications).toEqual([
    expect.objectContaining({
      verificationMaterial: kid,
      attributedTo: peer.identity.actor,
      outcome: "valid",
      mechanism: expect.stringContaining("resolved identity document discovery"),
    }),
  ]);
  const after = records.slice(records.indexOf(verifications[0] as never) + 1);
  expect(after.find((r) => r.type === "gate-decision" && r.gate === "inbound-gate")).toMatchObject({
    outcome: "admit",
  });
  const lookup = after.find((r) => r.type === "trust-lookup");
  expect(lookup).toMatchObject({ outcome: "accepted", party: peer.identity.actor, kid });
  if (reply) {
    expect(
      after.find((r) => r.type === "gate-decision" && r.gate === "outbound-gate"),
    ).toMatchObject({ outcome: "go" });
    expect(verdict).toMatchObject({ outcome: "refused", reason: "purpose-not-permitted" });
  } else {
    expect(verdict).toMatchObject({ outcome: "admitted" });
  }
  return verdict;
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
  async function statementInput(
    o: ReturnType<typeof options>,
    id: string,
    changes = {},
    key = peer.actorKey,
  ) {
    const party = peer.identity.actor;
    const value = await signClaim(key, {
      id: `urn:test:${id}`,
      issuer: party,
      subject: party,
      claimType: "lender.status",
      method: "recorded-by-authority",
      asOf: now().toISOString(),
      ...changes,
    });
    const { jws } = await craftSigned(peer, {
      ...messageOf(o),
      evidence: [{ role: "credential", format: "jws-compact", value }],
    });
    const direct = createDirectReader(
      { inboxes: new Map(), accepted: new Map() },
      new RecordingTokenProvider(),
    );
    return {
      binding: "direct",
      account: "fixture",
      message: direct.ingest.parse({ id, raw: encodeEnvelope(jws) }),
    };
  }
  it("admits only the registered sender's own statement for the registered kind and purpose", async () => {
    const o = options();
    await configure(o);
    const gate = await daemon.openGate({
      ...o,
      registerFetch: fetcher({ [REGISTER]: () => answer() }),
    });
    const party = peer.identity.actor;
    const check = async (id: string, changes = {}, key = peer.actorKey) =>
      gate.check(await statementInput(o, id, changes, key));
    try {
      await check("other-subject", { subject: ownerWebId });
      await check("relayed", { issuer: ownerWebId, subject: ownerWebId });
      await check("other-key", {}, keys.other);
      await check("other-key-same-kid", {}, { ...keys.other, kid: peer.actorKey.kid });
      const { key } = await generateSigningKey("ES256");
      await check("other-kind", { claimType: "lender.other" });
      expect(gate.facts()).toEqual([]);
      expect(
        engineRecords(o).filter(
          (r) => r.type === "gate-check" && r.check === "source" && r.reason === "unknown-key",
        ),
      ).toHaveLength(5);
      const mark = engineRecords(o).length;
      await check("other-algorithm-same-kid", {}, { ...key, kid: peer.actorKey.kid });
      expect(engineRecords(o).slice(mark)).toContainEqual(
        expect.objectContaining({
          type: "gate-check",
          check: "source",
          verdict: "fail",
          reason: "unknown-key",
        }),
      );
      expect(gate.facts()).toEqual([]);
      await check("own");
      expect(gate.facts()).toEqual([
        expect.objectContaining({ id: "urn:test:own", source: party }),
      ]);
    } finally {
      await gate.close();
    }
  });
  it("keeps the local subject restriction for a registered sender's own statement", async () => {
    const o = options();
    await configure(o);
    const { trust } = await readGate(o.directory);
    await saveTrust(
      root,
      "gate",
      addSourceRule(trust, {
        id: "urn:test:local-source",
        version: "1",
        source: peer.identity.actor,
        claimTypes: CLAIMS,
        subjects: [ownerWebId],
      }),
    );
    const gate = await daemon.openGate({
      ...o,
      registerFetch: fetcher({ [REGISTER]: () => answer() }),
    });
    try {
      // The invocation can proceed without its optional statement.
      await gate.check(await statementInput(o, "restricted"));
      expect(engineRecords(o)).toContainEqual(
        expect.objectContaining({
          type: "gate-check",
          check: "source",
          verdict: "fail",
          reason: "source-not-authoritative",
        }),
      );
      expect(gate.facts()).toEqual([]);
    } finally {
      await gate.close();
    }
  });
  it.each([
    ROOT,
    REGISTER,
    SUB_REGISTER,
  ])("refuses saved and fresh deliveries when %s is blocked", async (party) => {
    const o = options();
    await configure(o);
    const registerFetch = fetcher({
      [REGISTER]: () => answer({ sub: { id: SUB_REGISTER, key: keys.sub } }),
    });
    const { input } = await signedInput(o);
    const gate = await daemon.openGate({ ...o, registerFetch });
    try {
      await expectAdmission(o, () => gate.check(input));
    } finally {
      await gate.close();
    }
    await daemon.blockParty({ directory: o.directory, party, confirm: approve });
    const reopened = await daemon.openGate({ ...o, registerFetch });
    try {
      const fresh = await statementInput(o, "blocked");
      for (const delivery of [input, fresh]) {
        expect(await reopened.check(delivery)).toMatchObject({
          outcome: "refused",
          reason: "unknown-key",
        });
      }
      expect(reopened.facts()).toEqual([]);
    } finally {
      await reopened.close();
    }
  });
  it("admits a peer known only through a register at the inbound gate and records the path", async () => {
    const o = options();
    await configure(o);
    const registerFetch = fetcher({ [REGISTER]: () => answer() });
    const gate = await daemon.openGate({ ...o, registerFetch });
    try {
      const { input, jws } = await signedInput(o);
      await expectAdmission(o, async () => gate.check(input));
      expect(registerFetch).toHaveBeenCalledTimes(1);
      expect(registerFetch.mock.calls[0]?.[0]).toMatchObject({
        register: REGISTER,
        root: ROOT,
        purpose: PURPOSE,
        claimTypes: CLAIMS,
      });
      const second = await signedInput(o);
      await expectAdmission(o, async () => gate.check(second.input));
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
        decision: { outcome: "admit", reason: "admit", messageDigest: expect.any(String) },
      });
      // TF-6: each answer keeps its own times.
      const signed = {
        checkedAt: now().toISOString(),
        fetchedAt: now().toISOString(),
        issuedAt: new Date(START.getTime() - 60_000).toISOString(),
        expires: new Date(START.getTime() - 60_000 + 86_400_000).toISOString(),
      };
      expect(first?.path).toEqual([
        {
          at: OWN_LIST,
          kind: "own-list",
          says: "no-entry",
          checkedAt: now().toISOString(),
        },
        { at: ROOT, kind: "root", says: "delegates", ...signed },
        { at: REGISTER, kind: "register", says: "accepted", ...signed },
      ]);
      expect(first?.decision?.messageDigest).toBe(`sha-256:${input.message.rawSha256}`);
      // The cached signed answer was verified again for this message, at this time.
      expect(cached).toMatchObject({
        outcome: "accepted",
        cached: true,
        checkedAt: now().toISOString(),
      });
      expect(status.trust).toEqual({
        roots: [{ id: ROOT, thumbprints: [keys.root.kid] }],
        registers: [
          {
            id: REGISTER,
            root: ROOT,
            purpose: PURPOSE,
            claimTypes: CLAIMS,
            maxHops: 3,
            maxAnswerSeconds: 3600,
          },
        ],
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
      await expectAdmission(o, async () => gate.check((await signedInput(o)).input));
      expect((await gate.status()).trustLookups.at(-1)?.path).toMatchObject([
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
          { at: ROOT, kind: "root", says: "delegates" },
          { at: REGISTER, kind: "register", says: "delegates" },
          { at: SUB_REGISTER, kind: "register", says: "out-of-scope" },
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

  it("refuses an answer that omits the sender's key as unknown-key", async () => {
    const o = options();
    await configure(o);
    const registerFetch = fetcher({ [REGISTER]: () => answer({ partyKeys: [keys.attacker] }) });
    const gate = await daemon.openGate({ ...o, registerFetch });
    try {
      expect(await gate.check((await signedInput(o)).input)).toMatchObject({
        outcome: "refused",
        reason: "unknown-key",
      });
      expect((await gate.status()).trustLookups.at(-1)).toMatchObject({
        outcome: "not-accepted",
        reason: "unknown-key",
        path: [{ at: OWN_LIST }, { at: ROOT }, { at: REGISTER, says: "key-not-listed" }],
      });
      // TA-9: the register answered, so the check fails. It is not undecided.
      expect(integrityChecks(o)).toEqual([
        expect.objectContaining({ verdict: "fail", reason: "unknown-key" }),
      ]);
    } finally {
      await gate.close();
    }
  });

  it.each([
    ["an expired answer", true, () => answer({ expiredEntry: true })],
    [
      "a party's own statement that has expired",
      "party",
      () =>
        answer({
          edit: ([, , , own]) => Object.assign(own as object, { exp: own?.iat }),
        }),
    ],
    [
      "a delegation to a register the operator did not configure",
      true,
      () => answer({ register: { id: OTHER_REGISTER, key: keys.other } }),
    ],
    ["a truncated chain", false, async () => (await answer()).slice(1)],
    ["statements that are not strings", false, async () => [1, 2, 3, 4] as unknown as string[]],
    [
      "a verified route through an unconfigured register that is out of scope",
      true,
      () =>
        answer({
          register: { id: OTHER_REGISTER, key: keys.other },
          delegationPurposes: ["urn:purpose:business-only"],
        }),
    ],
    // A truncated chain and one that is not text are controls, and so is every verdict here.
  ] as const)("refuses %s as lookup-failed (verified: %s)", async (_label, rooted, respond) => {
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
          // TF-6: the path as far as it was established, and where it stopped.
          ...(rooted ? [{ at: ROOT, kind: "root", says: "delegates" }] : []),
          ...(rooted === "party"
            ? [
                { at: REGISTER, says: "accepted", issuedAt: expect.any(String) },
                { at: digestBytes(peer.identity.actor), kind: "party", says: "unverifiable" },
              ]
            : [{ at: REGISTER, kind: "register", says: "unverifiable" }]),
        ],
      });
    } finally {
      await gate.close();
    }
  });

  // TA-9: the register answered, and what it sent is invalid. That is not an outage.
  it("fails an answer that its register did not sign with evidence-invalid", async () => {
    const o = options();
    await configure(o);
    const wrong = await answer({ entrySigner: keys.attacker });
    const right = await answer();
    const responses = [wrong, right];
    const gate = await daemon.openGate({
      ...o,
      registerFetch: fetcher({ [REGISTER]: async () => responses.shift() ?? null }),
    });
    try {
      expect(await gate.check((await signedInput(o)).input)).toMatchObject({
        outcome: "refused",
        reason: "evidence-invalid",
      });
      expect((await gate.status()).trustLookups.at(-1)).toMatchObject({
        outcome: "not-accepted",
        reason: "evidence-invalid",
        path: [
          { kind: "own-list", says: "no-entry" },
          { at: ROOT, kind: "root", says: "delegates" },
          { at: REGISTER, kind: "register", says: "unverifiable" },
        ],
      });
      expect(integrityChecks(o)).toEqual([
        expect.objectContaining({ verdict: "fail", reason: "evidence-invalid" }),
      ]);
      // Nothing about it is kept: the next message asks the register again.
      expect(await gate.check((await signedInput(o)).input)).toMatchObject({ outcome: "admitted" });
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
      // Control for `unknown-key`, which fails: TF-7 leaves this check undecided.
      expect(integrityChecks(o)).toEqual([
        expect.objectContaining({ verdict: "indeterminate", reason: "lookup-failed" }),
      ]);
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
    await daemon.pinPeer({ ...o, card: peer.card });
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
      await expectAdmission(o, async () => gate.check((await signedInput(o)).input));
      expect(noEntryFirst.mock.calls.map(([q]) => q.register)).toEqual([REGISTER, OTHER_REGISTER]);
      expect((await gate.status()).trustLookups.at(-1)?.path).toMatchObject([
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
    const verdict = await expectAdmission(o, () => first.check(input));
    await first.close();
    const offline = await readGateStatus(o.directory);
    expect(offline.trust).toEqual({
      roots: [{ id: ROOT, thumbprints: [keys.root.kid] }],
      registers: [
        {
          id: REGISTER,
          root: ROOT,
          purpose: PURPOSE,
          claimTypes: CLAIMS,
          maxHops: 3,
          maxAnswerSeconds: 3600,
        },
      ],
      blocked: ["https://blocked.example/agent#id"],
    });
    // TF-6: the saved path, its times and the decision it supported survive the restart.
    expect(offline.trustLookups).toEqual([
      expect.objectContaining({
        outcome: "accepted",
        register: REGISTER,
        checkedAt: START.toISOString(),
        path: [
          expect.objectContaining({ at: OWN_LIST, checkedAt: START.toISOString() }),
          ...[ROOT, REGISTER].map((at) =>
            expect.objectContaining({
              at,
              checkedAt: START.toISOString(),
              fetchedAt: START.toISOString(),
              issuedAt: expect.any(String),
              expires: expect.any(String),
            }),
          ),
        ],
        decision: {
          outcome: "admit",
          reason: "admit",
          messageDigest: `sha-256:${input.message.rawSha256}`,
        },
      }),
    ]);
    const reopened = await daemon.openGate({ ...o, registerFetch });
    try {
      expect((await reopened.status()).trustLookups).toEqual(offline.trustLookups);
      expect(await reopened.check(input)).toEqual(verdict);
      await expectAdmission(o, async () => reopened.check((await signedInput(o)).input));
      expect(registerFetch).toHaveBeenCalledTimes(2);
      expect((await reopened.status()).trust).toEqual(offline.trust);
    } finally {
      await reopened.close();
    }
  });

  it("keeps pinned peers on the own list without asking a register", async () => {
    const o = options();
    await configure(o);
    await daemon.pinPeer({ ...o, card: peer.card });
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
    await daemon.pinPeer({ ...o, card: peer.card });
    // Same identities, a fresh unpinned key.
    const fixture = await createTestGate();
    await fixture.gate.close();
    const impostor = fixture.peer;
    expect(impostor.actorKey.kid).not.toBe(peer.actorKey.kid);
    const registerFetch = vi.fn<RegisterFetch>(async () => answer());
    const gate = await daemon.openGate({ ...o, registerFetch });
    try {
      for (const actor of [peer.identity.actor, agentWebId]) {
        const verdict = await gate.check((await signedInput(o, { signer: impostor, actor })).input);
        expect(verdict).toMatchObject({ outcome: "refused", reason: "unknown-key" });
      }
      expect(registerFetch).not.toHaveBeenCalled();
    } finally {
      await gate.close();
    }
  });
});

const signal = () => new AbortController().signal;
type Opened = Awaited<ReturnType<typeof daemon.openGate>>;
/** One signed message delivered by polling, direct HTTP or A2A. */
const deliveries = {
  polling: async (gate: Opened, o: ReturnType<typeof options>, shape: Shape) =>
    gate.check((await signedInput(o, shape)).input),
  "direct-http": async (gate: Opened, o: ReturnType<typeof options>, shape: Shape) =>
    gate.receiveCarriage(
      {
        binding: "direct-http",
        delivery: carriageBytes({ format: "awp-jws-compact/0.1", jws: await signedJws(o, shape) }),
      },
      signal(),
    ),
  a2a: async (gate: Opened, o: ReturnType<typeof options>, shape: Shape) =>
    gate.receiveCarriage(
      {
        binding: A2A_BINDING,
        delivery: {
          carriage: "a2a-request",
          frame: a2aRequest(
            carriageBytes({ format: "awp-jws-compact/0.1", jws: await signedJws(o, shape) }),
            `a2a-${messageCounter}`,
            "/a2a",
          ),
        },
      },
      signal(),
    ),
} as const;
const ledgerText = (o: ReturnType<typeof options>) =>
  readFile(join(o.directory, "ledger.jsonl"), "utf8");

describe("review round 1: blocks, binding, purpose and budgets", () => {
  it.each(
    (["polling", "direct-http", "a2a"] as const).flatMap((binding) =>
      (["actor", "party"] as const).map((target) => [binding, target] as const),
    ),
  )("refuses a pinned peer over %s once its %s is blocked", async (binding, target) => {
    const o = options();
    await configure(o);
    await daemon.pinPeer({ ...o, card: peer.card });
    const deliver = deliveries[binding];
    let gate = await daemon.openGate(o);
    try {
      expect(await deliver(gate, o, { purpose: null })).toMatchObject({ outcome: "admitted" });
    } finally {
      await gate.close();
    }
    const blocked = peer.identity[target];
    await daemon.blockParty({ directory: o.directory, party: blocked, confirm: approve });
    gate = await daemon.openGate(o);
    try {
      // The message names only the actor; a block on the pinned key's party still applies.
      expect(await deliver(gate, o, { purpose: null })).toMatchObject({
        outcome: "refused",
        reason: "source-not-authoritative",
      });
      const lookup = (await gate.status()).trustLookups.at(-1);
      expect(lookup).toMatchObject({
        outcome: "blocked",
        block: blocked,
        kid: peer.actorKey.kid,
        path: [{ at: "urn:awp:own-list", kind: "own-list", says: "blocked" }],
        decision: { outcome: "refuse", reason: "source-not-authoritative" },
      });
      expect(lookup).not.toHaveProperty("party");
    } finally {
      await gate.close();
    }
  });

  it("does not reuse an earlier admission after a new block, across a restart", async () => {
    const o = options();
    await configure(o);
    await daemon.pinPeer({ ...o, card: peer.card });
    const { input } = await signedInput(o, { purpose: null });
    let gate = await daemon.openGate(o);
    try {
      expect(await gate.check(input)).toMatchObject({ outcome: "admitted" });
    } finally {
      await gate.close();
    }
    await daemon.blockParty({
      directory: o.directory,
      party: peer.identity.party,
      confirm: approve,
    });
    gate = await daemon.openGate(o);
    try {
      // The same delivery, retried after a restart, meets the block.
      expect(await gate.check(input)).toMatchObject({ outcome: "refused", reason: "unknown-key" });
      expect(gate.facts()).toEqual([]);
    } finally {
      await gate.close();
    }
    await daemon.unblockParty({
      directory: o.directory,
      party: peer.identity.party,
      confirm: approve,
    });
    gate = await daemon.openGate(o);
    try {
      expect(await gate.check(input)).toMatchObject({ outcome: "admitted" });
    } finally {
      await gate.close();
    }
  });

  it("does not reuse a register admission once its register is withdrawn or the party blocked", async () => {
    const o = options();
    await configure(o);
    const registerFetch = fetcher({ [REGISTER]: () => answer() });
    const { input } = await signedInput(o);
    let gate = await daemon.openGate({ ...o, registerFetch });
    try {
      await expectAdmission(o, () => gate.check(input));
    } finally {
      await gate.close();
    }
    gate = await daemon.openGate({ ...o, registerFetch });
    try {
      expect(await gate.check(input)).toMatchObject({ outcome: "admitted" });
    } finally {
      await gate.close();
    }
    await daemon.blockParty({
      directory: o.directory,
      party: peer.identity.actor,
      confirm: approve,
    });
    gate = await daemon.openGate({ ...o, registerFetch });
    try {
      expect(await gate.check(input)).toMatchObject({ outcome: "refused", reason: "unknown-key" });
    } finally {
      await gate.close();
    }
    await daemon.unblockParty({
      directory: o.directory,
      party: peer.identity.actor,
      confirm: approve,
    });
    await daemon.removeTrustRegister({
      directory: o.directory,
      register: REGISTER,
      confirm: approve,
    });
    gate = await daemon.openGate({ ...o, registerFetch });
    try {
      expect(await gate.check(input)).toMatchObject({ outcome: "refused", reason: "unknown-key" });
    } finally {
      await gate.close();
    }
  });

  it.each([
    ["names another actor for the listed party", "https://foreign.example/agent#id", undefined],
    ["acts for another party", undefined, "https://other-party.example/owner#id"],
  ])("never lends a party's register key to a sender that %s", async (_label, actor, party) => {
    const o = options();
    await configure(o);
    const registerFetch = vi.fn<RegisterFetch>(async () => answer());
    const gate = await daemon.openGate({ ...o, registerFetch });
    try {
      const mark = engineRecords(o).length;
      const shape = actor
        ? { actor, onBehalfOf: peer.identity.actor }
        : { onBehalfOf: party as string };
      expect(await gate.check((await signedInput(o, shape)).input)).toMatchObject({
        outcome: "refused",
        reason: "unknown-key",
      });
      expect(registerFetch).not.toHaveBeenCalled();
      expect(
        engineRecords(o)
          .slice(mark)
          .filter((r) => r.type === "verification" && r.outcome === "valid"),
      ).toEqual([]);
    } finally {
      await gate.close();
    }
  });

  it("uses a register answer only for the purpose the operator accepted it for", async () => {
    const o = options();
    await configure(o);
    const registerFetch = fetcher({ [REGISTER]: () => answer() });
    const gate = await daemon.openGate({ ...o, registerFetch });
    try {
      await expectAdmission(o, async () => gate.check((await signedInput(o)).input));
      // Same sender, same register, same claim kinds; another purpose, or none at all.
      for (const purpose of [OTHER_PURPOSE, null])
        expect(await gate.check((await signedInput(o, { purpose })).input)).toMatchObject({
          outcome: "refused",
          reason: "unknown-key",
        });
      expect(registerFetch).toHaveBeenCalledTimes(1);
      expect((await gate.status()).trustLookups).toHaveLength(1);
    } finally {
      await gate.close();
    }
  });

  it("decides two queued checks each on its own lookup while the first fetch is pending", async () => {
    const o = options();
    await configure(o);
    const fixture = await createTestGate();
    await fixture.gate.close();
    const stranger = fixture.peer;
    let releaseFirst: (() => void) | undefined;
    const registerFetch = vi.fn<RegisterFetch>(async ({ party }) => {
      if (party !== peer.identity.actor) return null;
      await new Promise<void>((resolve) => {
        releaseFirst = resolve;
      });
      return answer();
    });
    const gate = await daemon.openGate({ ...o, registerFetch });
    try {
      const first = gate.check((await signedInput(o)).input);
      const second = gate.check(
        (await signedInput(o, { signer: stranger, actor: "https://stranger.example/agent#id" }))
          .input,
      );
      await vi.waitFor(() => expect(releaseFirst).toBeDefined());
      releaseFirst?.();
      expect(await first).toMatchObject({ outcome: "admitted" });
      expect(await second).toMatchObject({ outcome: "refused", reason: "source-unknown" });
      expect(registerFetch.mock.calls.map(([q]) => q.party)).toEqual([
        peer.identity.actor,
        "https://stranger.example/agent#id",
      ]);
      expect((await gate.status()).trustLookups).toEqual([
        expect.objectContaining({
          outcome: "accepted",
          party: peer.identity.actor,
          decision: expect.objectContaining({ outcome: "admit" }),
        }),
        expect.objectContaining({
          outcome: "no-route",
          kid: stranger.actorKey.kid,
          decision: expect.objectContaining({ reason: "source-unknown" }),
        }),
      ]);
    } finally {
      await gate.close();
    }
  });

  it("charges the party only for fetches its verified messages used, never a cached sender", async () => {
    const o = options();
    await configure(o);
    const fixture = await createTestGate();
    await fixture.gate.close();
    const [second, third] = await Promise.all(
      [0, 1].map(async () => (await generateSigningKey()).key as SigningKey),
    );
    const listed = [peer.actorKey, second as SigningKey, third as SigningKey];
    const registerFetch = vi.fn<RegisterFetch>(async ({ party }) =>
      party === peer.identity.actor ? answer({ partyKeys: listed }) : null,
    );
    const gate = await daemon.openGate({
      ...o,
      registerFetch,
      registerLimits: { windowMs: 60_000, perWindow: 5, perParty: 2 },
    });
    const as = (actorKey: SigningKey) => ({ signer: { ...peer, actorKey } });
    const reason = async (shape: Shape) =>
      (await gate.check((await signedInput(o, shape)).input)).reason;
    const from = (n: number) => ({
      signer: fixture.peer,
      actor: `https://party-${n}.example/agent#id`,
    });
    try {
      await expectAdmission(o, async () => gate.check((await signedInput(o)).input));
      // Keys that never verify spend the window's total, not the party's count.
      const claims = [];
      for (let n = 0; n < 2; n++)
        claims.push(await reason(as((await generateSigningKey()).key as SigningKey)));
      expect(claims).toEqual(["unknown-key", "unknown-key"]);
      expect(registerFetch).toHaveBeenCalledTimes(3);
      // A forged message naming the cached key gets the key, fails the signature, and leaves no
      // accepted record.
      const forger = { ...peer, actorKey: { ...keys.attacker, kid: peer.actorKey.kid } };
      expect(await reason({ signer: forger })).toBe("bad-signature");
      // The genuine sender's current cached evidence still goes through.
      await expectAdmission(o, async () => gate.check((await signedInput(o)).input));
      expect(registerFetch).toHaveBeenCalledTimes(3);
      // A second verified key is the party's second fetch; a third key finds its count spent.
      await expectAdmission(
        o,
        async () => gate.check((await signedInput(o, as(second as SigningKey))).input),
        { kid: (second as SigningKey).kid },
      );
      expect(registerFetch).toHaveBeenCalledTimes(4);
      expect(await reason(as(third as SigningKey))).toBe("lookup-failed");
      expect(registerFetch).toHaveBeenCalledTimes(4);
      // The window's total across parties.
      expect([await reason(from(1)), await reason(from(2))]).toEqual([
        "source-unknown",
        "lookup-failed",
      ]);
      expect(registerFetch).toHaveBeenCalledTimes(5);
      expect((await gate.status()).trustLookups.map(({ outcome }) => outcome)).toEqual([
        "accepted",
        "not-accepted",
        "not-accepted",
        "accepted",
        "accepted",
        "no-route",
      ]);
      clock = new Date(START.getTime() + 61_000);
      expect(await reason(from(2))).toBe("source-unknown");
    } finally {
      await gate.close();
    }
  });

  it("charges a refresh that an unverified message triggers to the window, not the party", async () => {
    const o = options();
    await configure(o);
    const second = (await generateSigningKey()).key as SigningKey;
    const registerFetch = vi.fn<RegisterFetch>(async () =>
      answer({ partyKeys: [peer.actorKey, second] }),
    );
    const gate = await daemon.openGate({
      ...o,
      registerFetch,
      registerLimits: { windowMs: 60_000, perWindow: 10, perParty: 1 },
    });
    try {
      await expectAdmission(o, async () => gate.check((await signedInput(o)).input));
      clock = new Date(START.getTime() + 61_000);
      await expectAdmission(
        o,
        async () =>
          gate.check((await signedInput(o, { signer: { ...peer, actorKey: second } })).input),
        { kid: second.kid },
      );
      // Both cached chains have passed the operator's cap. A forged message naming the first,
      // already verified, key triggers its refresh but never verifies.
      clock = new Date(START.getTime() + 3_700_000);
      const forger = { ...peer, actorKey: { ...keys.attacker, kid: peer.actorKey.kid } };
      expect((await gate.check((await signedInput(o, { signer: forger })).input)).reason).toBe(
        "bad-signature",
      );
      expect(registerFetch).toHaveBeenCalledTimes(3);
      // The party's one fetch in this window is still its own.
      await expectAdmission(
        o,
        async () =>
          gate.check((await signedInput(o, { signer: { ...peer, actorKey: second } })).input),
        { kid: second.kid },
      );
      expect(registerFetch).toHaveBeenCalledTimes(4);
    } finally {
      await gate.close();
    }
  });

  it("charges the party only for the register that supplied its verified key", async () => {
    const o = options();
    await configure(o, [REGISTER, OTHER_REGISTER]);
    const registerFetch = vi.fn<RegisterFetch>(async ({ register, party }) =>
      register === OTHER_REGISTER && party === peer.identity.actor
        ? answer({
            register: { id: OTHER_REGISTER, key: keys.other },
            partyKeys: [peer.actorKey, keys.sub, keys.attacker],
          })
        : null,
    );
    const gate = await daemon.openGate({
      ...o,
      registerFetch,
      registerLimits: { windowMs: 60_000, perWindow: 4, perParty: 2 },
    });
    const check = async (actorKey: SigningKey, actor = peer.identity.actor) =>
      gate.check((await signedInput(o, { signer: { ...peer, actorKey }, actor })).input);
    const fetchedFrom = () => registerFetch.mock.calls.map(([query]) => query.register);
    try {
      await expectAdmission(o, () => check(peer.actorKey));
      expect(fetchedFrom()).toEqual([REGISTER, OTHER_REGISTER]);
      await expectAdmission(o, () => check(keys.sub), { kid: keys.sub.kid });
      expect(fetchedFrom()).toEqual([REGISTER, OTHER_REGISTER, OTHER_REGISTER]);
      expect(await check(keys.attacker)).toMatchObject({
        outcome: "refused",
        reason: "lookup-failed",
      });
      expect(fetchedFrom()).toEqual([REGISTER, OTHER_REGISTER, OTHER_REGISTER]);
      // The earlier no-entry fetch still spent the total. A new party has room for just one call.
      expect(await check(keys.attacker, "https://stranger.example/agent#id")).toMatchObject({
        outcome: "refused",
        reason: "lookup-failed",
      });
      expect(fetchedFrom()).toEqual([REGISTER, OTHER_REGISTER, OTHER_REGISTER, REGISTER]);
    } finally {
      await gate.close();
    }
  });

  it("drops a party's cached chains once the register answers that it has no entry", async () => {
    const o = options();
    await configure(o);
    let listed = true;
    const registerFetch = vi.fn<RegisterFetch>(async () => (listed ? answer() : null));
    const gate = await daemon.openGate({ ...o, registerFetch });
    try {
      await expectAdmission(o, async () => gate.check((await signedInput(o)).input));
      listed = false;
      const impostor = { ...peer, actorKey: (await generateSigningKey()).key as SigningKey };
      expect((await gate.check((await signedInput(o, { signer: impostor })).input)).reason).toBe(
        "source-unknown",
      );
      // The newer "no entry" answer withdraws the older chain for the genuine key as well.
      expect(await gate.check((await signedInput(o)).input)).toMatchObject({
        outcome: "refused",
        reason: "source-unknown",
      });
      expect(registerFetch).toHaveBeenCalledTimes(2);
    } finally {
      await gate.close();
    }
  });

  it("keeps a genuine cached key working after an impostor key's lookup times out", async () => {
    const o = options();
    await configure(o);
    let calls = 0;
    const registerFetch = vi.fn<RegisterFetch>(async ({ signal }) =>
      ++calls === 1
        ? answer()
        : new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason))),
    );
    const gate = await daemon.openGate({ ...o, registerFetch, registerTimeoutMs: 50 });
    try {
      await expectAdmission(o, async () => gate.check((await signedInput(o)).input));
      const impostor = { ...peer, actorKey: (await generateSigningKey()).key as SigningKey };
      expect(await gate.check((await signedInput(o, { signer: impostor })).input)).toMatchObject({
        outcome: "refused",
        reason: "lookup-failed",
      });
      expect((await gate.status()).trustLookups.at(-1)?.path.at(-1)).toMatchObject({
        says: "unreachable",
      });
      // The failed fetch belongs to the impostor's key; the genuine key's chain is still current.
      await expectAdmission(o, async () => gate.check((await signedInput(o)).input));
      expect(registerFetch).toHaveBeenCalledTimes(2);
    } finally {
      await gate.close();
    }
  });

  it("ends a slow lookup at one deadline across all register calls", async () => {
    const o = options();
    await configure(o, [REGISTER, OTHER_REGISTER]);
    // Each register answers "no entry" after 100 ms: either call fits a 150 ms allowance on its
    // own, but not both within one deadline.
    const registerFetch = vi.fn<RegisterFetch>(
      ({ signal }) =>
        new Promise((resolve, reject) => {
          const timer = setTimeout(() => resolve(null), 100);
          signal.addEventListener("abort", () => {
            clearTimeout(timer);
            reject(signal.reason);
          });
        }),
    );
    const gate = await daemon.openGate({
      ...o,
      registerFetch,
      registerTimeoutMs: 5_000,
      registerDeadlineMs: 150,
    });
    try {
      const started = Date.now();
      expect(await gate.check((await signedInput(o)).input)).toMatchObject({
        outcome: "refused",
        reason: "lookup-failed",
      });
      expect(Date.now() - started).toBeLessThan(1_000);
      expect(registerFetch.mock.calls.map(([q]) => q.register)).toEqual([REGISTER, OTHER_REGISTER]);
      expect((await gate.status()).trustLookups.at(-1)?.path).toMatchObject([
        { at: "urn:awp:own-list", kind: "own-list", says: "no-entry" },
        { at: REGISTER, kind: "register", says: "no-entry" },
        { at: OTHER_REGISTER, kind: "register", says: "unreachable" },
      ]);
    } finally {
      await gate.close();
    }
  });

  it("asks again once a cached chain's signed expiry passes, before the operator's cap", async () => {
    const o = options();
    await configure(o);
    const registerFetch = vi.fn<RegisterFetch>(async () =>
      answer({ exp: Math.floor(now().getTime() / 1000) + 120 }),
    );
    const gate = await daemon.openGate({ ...o, registerFetch });
    try {
      await expectAdmission(o, async () => gate.check((await signedInput(o)).input));
      expect((await gate.status()).trustLookups.at(-1)?.expires).toBe(
        new Date(START.getTime() + 120_000).toISOString(),
      );
      clock = new Date(START.getTime() + 130_000);
      await expectAdmission(o, async () => gate.check((await signedInput(o)).input));
      expect(registerFetch).toHaveBeenCalledTimes(2);
    } finally {
      await gate.close();
    }
  });

  it("asks again for a rotated key without a restart", async () => {
    const o = options();
    await configure(o);
    const rotated = (await generateSigningKey()).key as SigningKey;
    let partyKeys = [peer.actorKey];
    const registerFetch = vi.fn<RegisterFetch>(async () => answer({ partyKeys }));
    const gate = await daemon.openGate({ ...o, registerFetch });
    try {
      await expectAdmission(o, async () => gate.check((await signedInput(o)).input));
      partyKeys = [peer.actorKey, rotated];
      clock = new Date(START.getTime() + 1000);
      await expectAdmission(
        o,
        async () =>
          gate.check((await signedInput(o, { signer: { ...peer, actorKey: rotated } })).input),
        { kid: rotated.kid },
      );
      expect(registerFetch).toHaveBeenCalledTimes(2);
    } finally {
      await gate.close();
    }
  });

  it.each([
    "same IRI, new key",
    "new IRI",
  ] as const)("does not revive an admission when a withdrawn register returns under a root with a %s", async (reroot) => {
    const o = options();
    await configure(o);
    const registerFetch = fetcher({ [REGISTER]: () => answer() });
    const { input } = await signedInput(o);
    let gate = await daemon.openGate({ ...o, registerFetch });
    try {
      await expectAdmission(o, () => gate.check(input));
    } finally {
      await gate.close();
    }
    const directory = o.directory;
    await daemon.removeTrustRegister({ directory, register: REGISTER, confirm: approve });
    await daemon.removeTrustRoot({ directory, root: ROOT, confirm: approve });
    const root = {
      id: reroot === "new IRI" ? "https://other-root.example/" : ROOT,
      keys: [{ kid: keys.other.kid, alg: "EdDSA", publicJwk: keys.other.publicJwk }],
    };
    await daemon.addTrustRoot({ directory, root, confirm: approve });
    await daemon.addTrustRegister({
      directory,
      register: { ...registerConfig(), root: root.id },
      confirm: approve,
    });
    gate = await daemon.openGate({ ...o, registerFetch });
    try {
      expect(await gate.check(input)).toMatchObject({
        outcome: "refused",
        reason: "unknown-key",
      });
    } finally {
      await gate.close();
    }
  });

  it("refuses a saved and a fresh delivery once their declared party is blocked", async () => {
    const o = options();
    await configure(o);
    await daemon.pinPeer({ ...o, card: peer.card });
    const shape = await declareParty(o);
    const declared = shape.onBehalfOf;
    const { input } = await signedInput(o, shape);
    let gate = await daemon.openGate(o);
    try {
      expect(await gate.check(input)).toMatchObject({ outcome: "admitted" });
    } finally {
      await gate.close();
    }
    // The basis names the declared party, and a retry is reused only because it was written.
    expect(engineRecords(o).filter((r) => r.type === "trust-admission")).toEqual([
      expect.objectContaining({
        basis: "pin",
        kid: peer.actorKey.kid,
        actor: digestBytes(peer.identity.actor),
        declaredParty: digestBytes(declared),
        admission: expect.stringMatching(/^[0-9a-f-]{36}$/),
      }),
    ]);
    gate = await daemon.openGate(o);
    try {
      expect(await gate.check(input)).toMatchObject({ outcome: "admitted" });
    } finally {
      await gate.close();
    }
    await daemon.blockParty({ directory: o.directory, party: declared, confirm: approve });
    gate = await daemon.openGate(o);
    try {
      expect(await gate.check(input)).toMatchObject({ outcome: "refused", reason: "unknown-key" });
      expect(await gate.check((await signedInput(o, shape)).input)).toMatchObject({
        outcome: "refused",
        reason: "source-not-authoritative",
      });
    } finally {
      await gate.close();
    }
    // The offline status counts verdicts as the live gate would reuse them.
    expect((await readGateStatus(o.directory)).verdicts).toMatchObject({ admitted: 0 });
  });

  it("names the blocked declared party of a signed document and still admits unrelated pinned messages", async () => {
    const o = options();
    await configure(o);
    await daemon.pinPeer({ ...o, card: peer.card });
    const shape = await declareParty(o);
    const declared = shape.onBehalfOf;
    const document = async () => {
      const message = messageOf(o, shape);
      const packet = await writeMessagePacket(MessageNode.toNode(message as never), {
        suite: "jws",
        key: peer.actorKey,
        verificationMethod: `urn:awp:key:${peer.actorKey.kid}`,
        created: message.createdAt,
      });
      return { binding: "direct-http" as const, delivery: carriageBytes(packet) };
    };
    let gate = await daemon.openGate(o);
    try {
      expect(await deliveries["direct-http"](gate, o, {})).toMatchObject({
        outcome: "admitted",
      });
      expect(await gate.receiveCarriage(await document(), signal())).toMatchObject({
        outcome: "admitted",
      });
    } finally {
      await gate.close();
    }
    await daemon.blockParty({ directory: o.directory, party: declared, confirm: approve });
    gate = await daemon.openGate(o);
    try {
      expect(await deliveries["direct-http"](gate, o, {})).toMatchObject({
        outcome: "admitted",
      });
      const blocked = await document();
      const refusal = {
        outcome: "refused",
        reason: "source-not-authoritative",
        detail: `${declared} is blocked.`,
      };
      expect(await gate.receiveCarriage(blocked, signal())).toMatchObject(refusal);
      expect((await gate.status()).trustLookups.at(-1)).toMatchObject({
        outcome: "blocked",
        block: declared,
        kid: peer.actorKey.kid,
        decision: { outcome: "refuse", reason: "source-not-authoritative" },
      });
      expect(await gate.receiveCarriage(blocked, signal())).toMatchObject(refusal);
      expect(await deliveries["direct-http"](gate, o, shape)).toMatchObject(refusal);
      expect(gate.facts()).toEqual([]);
    } finally {
      await gate.close();
    }
  });

  it("looks up the declared sender of a signed document and records the register basis", async () => {
    const o = options();
    await configure(o);
    const registerFetch = fetcher({ [REGISTER]: () => answer() });
    const document = async (shape: Shape = {}) => {
      const message = messageOf(o, shape);
      const packet = await writeMessagePacket(MessageNode.toNode(message as never), {
        suite: "jws",
        key: peer.actorKey,
        verificationMethod: `urn:awp:key:${peer.actorKey.kid}`,
        created: message.createdAt,
      });
      return { binding: "direct-http" as const, delivery: carriageBytes(packet) };
    };
    let gate = await daemon.openGate({ ...o, registerFetch });
    try {
      const delivery = await document();
      await expectAdmission(o, () => gate.receiveCarriage(delivery, signal()));
      expect(registerFetch).toHaveBeenCalledTimes(1);
      expect(engineRecords(o).filter((r) => r.type === "trust-admission")).toEqual([
        expect.objectContaining({
          basis: "register",
          register: REGISTER,
          kid: peer.actorKey.kid,
          actor: digestBytes(peer.identity.actor),
        }),
      ]);
      // A purpose no register covers finds no route, as on the compact path.
      expect(
        await gate.receiveCarriage(
          await document({ purpose: "https://purposes.example/other" }),
          signal(),
        ),
      ).toMatchObject({ outcome: "refused", reason: "unknown-key" });
    } finally {
      await gate.close();
    }
    const declared = "https://declared.example/owner#id";
    await daemon.blockParty({ directory: o.directory, party: declared, confirm: approve });
    registerFetch.mockClear();
    gate = await daemon.openGate({ ...o, registerFetch });
    try {
      const mark = engineRecords(o).length;
      expect(
        await gate.receiveCarriage(await document({ onBehalfOf: declared }), signal()),
      ).toMatchObject({ outcome: "refused", detail: `${declared} is blocked.` });
      expect(registerFetch).not.toHaveBeenCalled();
      // The seam refused it, so the runtime never verified or processed the message.
      expect(
        engineRecords(o)
          .slice(mark)
          .some((r) => r.type === "message-in"),
      ).toBe(false);
    } finally {
      await gate.close();
    }
  });

  it("keeps the generic fail-closed verdict for an unrelated pinned signed document and its retry", async () => {
    const o = options();
    await configure(o);
    await daemon.pinPeer({ ...o, card: peer.card });
    await daemon.blockParty({
      directory: o.directory,
      party: "https://unrelated.example/agent#id",
      confirm: approve,
    });
    const message = messageOf(o);
    const packet = await writeMessagePacket(MessageNode.toNode(message as never), {
      suite: "jws",
      key: peer.actorKey,
      verificationMethod: `urn:awp:key:${peer.actorKey.kid}`,
      created: message.createdAt,
    });
    const gate = await daemon.openGate(o);
    try {
      // The daemon cannot tie a document's verified sender to its envelope unambiguously, so it
      // fails closed while any block is in force.
      const delivery = { binding: "direct-http" as const, delivery: carriageBytes(packet) };
      const refusal = await gate.receiveCarriage(delivery, signal());
      expect(refusal).toEqual({
        outcome: "refused",
        reason: "source-not-authoritative",
        digest: expect.any(String),
      });
      expect(await gate.receiveCarriage(delivery, signal())).toEqual(refusal);
      expect((await gate.status()).trustLookups.at(-1)).toMatchObject({
        outcome: "blocked",
        block: OWN_LIST,
        kid: peer.actorKey.kid,
      });
      expect(gate.facts()).toEqual([]);
      expect(await gate.check((await signedInput(o)).input)).toMatchObject({
        outcome: "admitted",
      });
    } finally {
      await gate.close();
    }
  });

  it("omits the own-list sentinel detail when replaying a refusal saved by round 6", async () => {
    const runtime = {
      assertHostAgreementSupport() {},
      commitBindingEvent: async () => {},
      close: () => {},
    };
    const gate = createGate(
      runtime as never,
      {
        get: async () => ({
          outcome: "refused",
          reason: "source-not-authoritative",
          detail: `${OWN_LIST} is blocked.`,
          time: now().toISOString(),
        }),
        put: async () => {},
        digests: async () => [],
      },
      { entries: () => [] },
      [],
      now,
    );
    try {
      expect(await gate.check((await signedInput(options())).input)).toEqual({
        outcome: "refused",
        reason: "source-not-authoritative",
        digest: expect.any(String),
      });
    } finally {
      await gate.close();
    }
  });

  it("does not reuse a register admission once the operator pins that actor under another key", async () => {
    const o = options();
    await configure(o);
    const registerFetch = fetcher({ [REGISTER]: () => answer() });
    const { input } = await signedInput(o);
    let gate = await daemon.openGate({ ...o, registerFetch });
    try {
      await expectAdmission(o, () => gate.check(input));
    } finally {
      await gate.close();
    }
    gate = await daemon.openGate({ ...o, registerFetch });
    try {
      expect(await gate.check(input)).toMatchObject({ outcome: "admitted" });
    } finally {
      await gate.close();
    }
    const other = { kid: keys.other.kid, alg: "EdDSA" as const, publicJwk: keys.other.publicJwk };
    await daemon.pinPeer({
      ...o,
      card: { ...peer.card, actorKey: other },
      confirm: approve,
    });
    gate = await daemon.openGate({ ...o, registerFetch });
    try {
      expect(await gate.check(input)).toMatchObject({ outcome: "refused", reason: "unknown-key" });
    } finally {
      await gate.close();
    }
  });

  it("records a pin basis for a signed document when no block is configured", async () => {
    const o = options();
    await configure(o);
    await daemon.pinPeer({ ...o, card: peer.card });
    const statement = {
      id: "urn:test:fictional-status-fact",
      issuer: "https://issuer.example/org#id",
      subject: peer.identity.actor,
      claimType: "lender.status",
      method: "recorded-by-authority",
      asOf: START.toISOString(),
    };
    const { trust } = await readGate(o.directory);
    await saveTrust(
      root,
      "gate",
      addSourceRule(
        pinIssuer(trust, statement.issuer, keys.other, undefined, {
          now,
          defaultLifetimeDays: 365,
        }),
        {
          id: "urn:test:fictional-status-source",
          version: "1",
          source: statement.issuer,
          claimTypes: [statement.claimType],
          subjects: [statement.subject],
        },
      ),
    );
    const credential = await signClaim(keys.other, statement);
    const message = messageOf(o);
    const packet = await writeMessagePacket(
      MessageNode.toNode({
        ...message,
        evidence: [{ role: "credential", format: "jws-compact", value: credential }],
      } as never),
      {
        suite: "jws",
        key: peer.actorKey,
        verificationMethod: `urn:awp:key:${peer.actorKey.kid}`,
        created: message.createdAt,
      },
    );
    const fact = expect.objectContaining({ id: statement.id, source: statement.issuer });
    let gate = await daemon.openGate(o);
    try {
      expect(
        await gate.receiveCarriage(
          { binding: "direct-http", delivery: carriageBytes(packet) },
          signal(),
        ),
      ).toMatchObject({ outcome: "admitted" });
      expect(gate.facts()).toEqual([fact]);
    } finally {
      await gate.close();
    }
    expect(engineRecords(o).filter((r) => r.type === "trust-admission")).toEqual([
      expect.objectContaining({
        basis: "pin",
        kid: peer.actorKey.kid,
        actor: digestBytes(peer.identity.actor),
        pinnedParty: digestBytes(peer.identity.party),
      }),
    ]);
    // Offline status reads the wall clock. Use the gate's clock for the pin window.
    vi.setSystemTime(now());
    try {
      expect((await readGateStatus(o.directory)).verdicts).toMatchObject({ admitted: 1 });
    } finally {
      vi.useRealTimers();
    }
    gate = await daemon.openGate(o);
    try {
      expect(gate.facts()).toEqual([fact]);
    } finally {
      await gate.close();
    }
  });

  it("keeps the fact from a statement that a register-only sender signed itself", async () => {
    const o = options();
    await configure(o);
    const gate = await daemon.openGate({
      ...o,
      registerFetch: fetcher({ [REGISTER]: () => answer() }),
    });
    const statement = await signClaim(peer.actorKey, {
      id: "urn:test:fictional-own-status",
      issuer: peer.identity.actor,
      subject: peer.identity.actor,
      claimType: CLAIMS[0] as string,
      method: "recorded-by-authority",
      asOf: START.toISOString(),
    });
    const { jws } = await craftSigned(peer, {
      ...messageOf(o),
      evidence: [{ role: "credential", format: "jws-compact", value: statement }],
    });
    try {
      expect(await gate.check(directInput(jws).input)).toMatchObject({ outcome: "admitted" });
      expect(gate.facts()).toEqual([
        expect.objectContaining({
          id: "urn:test:fictional-own-status",
          source: peer.identity.actor,
        }),
      ]);
    } finally {
      await gate.close();
    }
    expect(engineRecords(o).filter((r) => r.type === "gate-check" && r.check === "source")).toEqual(
      [expect.objectContaining({ verdict: "pass", reason: "source-accepted" })],
    );
  });

  it("records when each register answered, however old its cached answer is", async () => {
    const o = options();
    await configure(o, [REGISTER, OTHER_REGISTER]);
    const registerFetch = fetcher({
      [REGISTER]: async () => null,
      [OTHER_REGISTER]: () =>
        answer({ register: { id: OTHER_REGISTER, key: keys.other }, iat: START.getTime() / 1000 }),
    });
    const gate = await daemon.openGate({ ...o, registerFetch });
    try {
      await expectAdmission(o, async () => gate.check((await signedInput(o)).input));
      clock = new Date(START.getTime() + 70_000);
      await expectAdmission(o, async () => gate.check((await signedInput(o)).input));
      // The "no entry" answer had lapsed and was asked again. The signed answer was reused.
      expect(registerFetch.mock.calls.map(([q]) => q.register)).toEqual([
        REGISTER,
        OTHER_REGISTER,
        REGISTER,
      ]);
      const lookup = (await gate.status()).trustLookups.at(-1);
      expect(lookup?.path).toMatchObject([
        { at: OWN_LIST, checkedAt: now().toISOString() },
        {
          at: REGISTER,
          says: "no-entry",
          checkedAt: now().toISOString(),
          fetchedAt: now().toISOString(),
          expires: new Date(START.getTime() + 130_000).toISOString(),
        },
        { at: ROOT, checkedAt: now().toISOString(), fetchedAt: START.toISOString() },
        {
          at: OTHER_REGISTER,
          says: "accepted",
          checkedAt: now().toISOString(),
          fetchedAt: START.toISOString(),
          issuedAt: START.toISOString(),
        },
      ]);
    } finally {
      await gate.close();
    }
  });

  const minute = (n: number) => new Date(START.getTime() - n * 60_000);
  /** A chain through two registers whose four signers signed at different times. */
  const dated = (edit: (statements: Record<string, unknown>[]) => void = () => undefined) =>
    answer({
      sub: { id: SUB_REGISTER, key: keys.sub },
      edit: (statements) => {
        for (const [i, statement] of statements.entries())
          Object.assign(statement, {
            iat: minute(50 - i * 10).getTime() / 1000,
            exp: minute(-600 - i * 10).getTime() / 1000,
          });
        edit(statements);
      },
    });
  const signedAt = (i: number) => ({
    issuedAt: minute(50 - i * 10).toISOString(),
    expires: minute(-600 - i * 10).toISOString(),
  });
  const setStatus = (statement: Record<string, unknown> | undefined, status: string) =>
    Object.assign((statement as { metadata: { answerable: object } }).metadata.answerable, {
      status,
    });
  const chain = [
    { at: OWN_LIST, says: "no-entry" },
    { at: ROOT, kind: "root", says: "delegates", ...signedAt(1) },
    { at: REGISTER, kind: "register", says: "delegates", ...signedAt(2) },
    { at: SUB_REGISTER, kind: "register", says: "accepted", ...signedAt(3) },
  ];

  it("TF-6: records each issuer's answer with the times that issuer signed", async () => {
    const o = options();
    await configure(o);
    const gate = await daemon.openGate({ ...o, registerFetch: async () => dated() });
    try {
      await expectAdmission(o, async () => gate.check((await signedInput(o)).input));
      expect((await gate.status()).trustLookups.at(-1)?.path).toMatchObject(chain);
    } finally {
      await gate.close();
    }
  });

  it.each([
    ["the root's delegation", 1, "withdrawn", "status-withdrawn", { at: ROOT, says: "withdrawn" }],
    [
      "a register's delegation",
      2,
      "suspended",
      "status-withdrawn",
      { at: REGISTER, says: "suspended" },
    ],
    [
      "the party's registration",
      3,
      "withdrawn",
      "source-not-authoritative",
      { at: SUB_REGISTER, says: "withdrawn" },
    ],
    [
      "the party's own registration, by the party",
      4,
      "withdrawn",
      "source-not-authoritative",
      { kind: "party", says: "withdrawn-by-party", ...signedAt(4) },
    ],
  ] as const)("TA-9: names the issuer that ended %s (statement %i, %s: %s)", async (_, index, status, reason, last) => {
    const o = options();
    await configure(o);
    const registerFetch = async () => dated((statements) => setStatus(statements[index], status));
    const gate = await daemon.openGate({ ...o, registerFetch });
    try {
      expect(await gate.check((await signedInput(o)).input)).toMatchObject({
        outcome: "refused",
        reason,
      });
      const lookup = (await gate.status()).trustLookups.at(-1);
      expect(lookup).toMatchObject({ outcome: "not-accepted", reason });
      const party = { at: digestBytes(peer.identity.actor) };
      expect(lookup?.path).toMatchObject([
        ...chain.slice(0, index),
        { ...(chain[index] ?? party), ...last },
      ]);
      expect(integrityChecks(o)).toEqual([expect.objectContaining({ verdict: "fail", reason })]);
      // The record names no party that did not sign the message.
      expect(JSON.stringify(lookup)).not.toContain(peer.identity.actor);
    } finally {
      await gate.close();
    }
  });

  it("TA-7: a withdrawn delegation ends the cached chains of every party behind it", async () => {
    const o = options();
    await configure(o);
    let withdrawn = false;
    const registerFetch = vi.fn<RegisterFetch>(async ({ party }) =>
      answer({
        party,
        partyKeys: [party === peer.identity.actor ? peer.actorKey : keys.other],
        edit: (statements) => {
          if (withdrawn) setStatus(statements[1], "withdrawn");
        },
      }),
    );
    const gate = await daemon.openGate({ ...o, registerFetch });
    try {
      await expectAdmission(o, async () => gate.check((await signedInput(o)).input));
      withdrawn = true;
      // The news arrives with a message from someone else.
      const other = {
        signer: { ...peer, actorKey: keys.other },
        actor: "https://second-lender.example/agent#id",
      };
      for (const shape of [other, {}])
        expect(await gate.check((await signedInput(o, shape)).input)).toMatchObject({
          reason: "status-withdrawn",
        });
      expect(registerFetch).toHaveBeenCalledTimes(3);
    } finally {
      await gate.close();
    }
  });

  it("TA-6: never accepts from memory an answer it refused when it arrived", async () => {
    const o = options();
    await configure(o);
    const from = new Date(START.getTime() + 60_000);
    let reachable = true;
    const registerFetch = vi.fn<RegisterFetch>(async () => {
      if (!reachable) throw new Error("unreachable fixture register");
      return answer({ keyWindow: { nbf: from.getTime() / 1000 } });
    });
    const gate = await daemon.openGate({ ...o, registerFetch });
    const check = async () => gate.check((await signedInput(o)).input);
    try {
      expect(await check()).toMatchObject({ outcome: "refused", reason: "unknown-key" });
      clock = from;
      reachable = false;
      expect(await check()).toMatchObject({ outcome: "refused", reason: "lookup-failed" });
      // Once the register answers again, the same key is accepted.
      clock = new Date(from.getTime() + 61_000);
      reachable = true;
      await expectAdmission(o, check);
    } finally {
      await gate.close();
    }
  });

  it.each([
    [false],
    [true],
  ])("TA-20: evaluates a message again after a lookup that failed (restart: %s)", async (restart) => {
    const o = options();
    await configure(o);
    let reachable = false;
    const registerFetch = vi.fn<RegisterFetch>(async () => {
      if (!reachable) throw new Error("unreachable fixture register");
      return answer();
    });
    const { input } = await signedInput(o);
    let gate = await daemon.openGate({ ...o, registerFetch });
    try {
      expect(await gate.check(input)).toMatchObject({ reason: "lookup-failed" });
      reachable = true;
      if (restart) {
        await gate.close();
        gate = await daemon.openGate({ ...o, registerFetch });
      } else {
        // The failed fetch is still remembered, so the register is not asked again yet.
        expect(await gate.check(input)).toMatchObject({ reason: "lookup-failed" });
        expect(registerFetch).toHaveBeenCalledTimes(1);
        clock = new Date(START.getTime() + 61_000);
      }
      await expectAdmission(o, () => gate.check(input));
      // Each attempt stays in the record.
      expect(integrityChecks(o).map((r) => r.verdict)).toEqual(
        restart ? ["indeterminate", "pass"] : ["indeterminate", "indeterminate", "pass"],
      );
      // An admission is still answered from the record.
      expect(await gate.check(input)).toMatchObject({ outcome: "admitted" });
    } finally {
      await gate.close();
    }
  });

  it.each([
    [false],
    [true],
  ])("TA-7: ends a saved admission with the register's answer (restart: %s)", async (restart) => {
    const o = options();
    await configure(o);
    const registerFetch = fetcher({ [REGISTER]: () => answer() });
    const { input } = await signedInput(o);
    let gate = await daemon.openGate({ ...o, registerFetch });
    try {
      await expectAdmission(o, () => gate.check(input));
      for (const [ms, outcome] of [
        [3_600_000 - 1, "admitted"],
        [3_600_000, "refused"],
      ] as const) {
        clock = new Date(START.getTime() + ms);
        if (restart) {
          await gate.close();
          gate = await daemon.openGate({ ...o, registerFetch });
        }
        expect(await gate.check(input)).toMatchObject({ outcome });
      }
    } finally {
      await gate.close();
    }
  });

  it.each([
    ["the party's registration", 2, false],
    ["the party's registration", 2, true],
    ["the root's delegation", 1, true],
  ])("TA-7: a later signed withdrawal of %s ends a saved admission (statement %i, restart: %s)", async (_, index, restart) => {
    const o = options();
    await configure(o);
    let withdrawn = false;
    const registerFetch = vi.fn<RegisterFetch>(async () =>
      answer(withdrawn ? { edit: (s) => setStatus(s[index], "withdrawn") } : {}),
    );
    const { input } = await signedInput(o);
    let gate = await daemon.openGate({ ...o, registerFetch });
    const reopen = async () => {
      if (!restart) return;
      await gate.close();
      gate = await daemon.openGate({ ...o, registerFetch });
    };
    const counts = async () => (await gate.status()).verdicts;
    try {
      await expectAdmission(o, () => gate.check(input));
      expect(await gate.check(input)).toMatchObject({ outcome: "admitted" });
      expect(await counts()).toMatchObject({ admitted: 1 });
      withdrawn = true;
      clock = new Date(START.getTime() + 60_000);
      // Another key of the same party brings the withdrawal.
      const other = { signer: { ...peer, actorKey: keys.sub } };
      expect(await gate.check((await signedInput(o, other)).input)).toMatchObject({
        outcome: "refused",
      });
      await reopen();
      expect(await gate.check(input)).toMatchObject({ outcome: "refused" });
      expect(await counts()).toMatchObject({ admitted: 0 });
      // An older answer does not undo the withdrawal. A newer one admits a new message, and the
      // saved admission still needs fresh evidence.
      withdrawn = false;
      clock = START;
      const old = await answer();
      clock = new Date(START.getTime() + 120_000);
      registerFetch.mockResolvedValueOnce(old);
      expect(await gate.check((await signedInput(o)).input)).toMatchObject({
        outcome: "refused",
        reason: index === 1 ? "status-withdrawn" : "source-not-authoritative",
      });
      expect((await gate.status()).trustLookups.at(-1)?.path.at(-1)).toMatchObject({
        at: index === 1 ? ROOT : REGISTER,
        says: "superseded",
      });
      await reopen();
      await expectAdmission(o, async () => gate.check((await signedInput(o)).input));
      expect(await gate.check(input)).toMatchObject({ outcome: "refused" });
    } finally {
      await gate.close();
    }
  });

  // The first answer admits a message from key A. The second arrives with one from key B.
  const signedAtMinute = (n: number) => START.getTime() / 1000 + n * 60;
  const both = () => [peer.actorKey, keys.sub];
  type Given = Parameters<typeof answer>[0];
  const onlyOther = () => ({ iat: signedAtMinute(20), partyKeys: [keys.sub] });
  it.each<
    [string, number, () => Given, { forged?: boolean; other: string | undefined; keeps: boolean }]
  >([
    [
      "TA-3: a withdrawal by a register that may not answer for this purpose",
      10,
      () => ({
        iat: signedAtMinute(20),
        partyKeys: both(),
        status: "withdrawn",
        delegationPurposes: [OTHER_PURPOSE],
      }),
      { other: "source-not-authoritative", keeps: true },
    ],
    [
      "TA-7: a withdrawal signed before the registration in use",
      20,
      () => ({ iat: signedAtMinute(10), partyKeys: both(), status: "withdrawn" }),
      { other: undefined, keeps: true },
    ],
    [
      "TA-7: a later registration that lists only the other key",
      10,
      onlyOther,
      { other: undefined, keeps: false },
    ],
    [
      "TA-7: such a registration, fetched for a forged message",
      10,
      onlyOther,
      { forged: true, other: "bad-signature", keeps: false },
    ],
    [
      "TA-7: an earlier registration that lists only the other key",
      20,
      () => ({ iat: signedAtMinute(10), partyKeys: [keys.sub] }),
      { other: undefined, keeps: true },
    ],
  ])("%s", async (_, first, second, { forged, other, keeps }) => {
    for (const restart of [false, true]) {
      const o = { ...options(), directory: join(root, `gate-${restart}`) };
      clock = START;
      await configure(o);
      clock = new Date(START.getTime() + 30 * 60_000);
      const registerFetch = vi.fn<RegisterFetch>(async () => {
        throw new Error("unreachable fixture register");
      });
      const next = async (given: Given) => registerFetch.mockResolvedValueOnce(await answer(given));
      const initial = { iat: signedAtMinute(first), partyKeys: both() };
      let gate = await daemon.openGate({ ...o, registerFetch });
      const reopen = async () => {
        if (!restart) return;
        await gate.close();
        gate = await daemon.openGate({ ...o, registerFetch });
      };
      try {
        await next(initial);
        const { input } = await signedInput(o);
        await expectAdmission(o, () => gate.check(input));
        await reopen();
        await next(second());
        const shape = { signer: { ...peer, actorKey: keys.sub }, forged };
        const verdict = await gate.check((await signedInput(o, shape)).input);
        // After a restart the later registration is known but no longer held, so an outdated
        // withdrawal leaves the other key undecided.
        const undecided = restart && second()?.status && !other;
        const reason = undecided ? "lookup-failed" : other;
        expect(verdict).toMatchObject(
          reason ? { outcome: "refused", reason } : { outcome: "admitted" },
        );
        await reopen();
        expect(await gate.check(input), `saved, restart: ${restart}`).toMatchObject({
          outcome: keeps ? "admitted" : "refused",
        });
        // The register gives its first answer again.
        await next(initial);
        clock = new Date(clock.getTime() + 61_000);
        expect(await gate.check((await signedInput(o)).input)).toMatchObject(
          keeps ? { outcome: "admitted" } : { outcome: "refused", reason: "unknown-key" },
        );
      } finally {
        await gate.close();
      }
    }
  });

  // One row for each later answer: who signs it, for which claims, when, and the keys it lists or
  // `null` for a withdrawal. Body S registered the sender's key K for both claims at minute 10.
  // `K` and `L` are the sender's keys. Each answer arrives with a message from a third key.
  const S = { id: SUB_REGISTER, key: () => keys.sub };
  const T = { id: "https://second-body.example/", key: () => keys.other };
  type Later = readonly [typeof S, readonly string[], number, readonly ("K" | "L")[] | null];
  const [A, B] = [CLAIMS[0] as string, "lender.address"];
  it.each<[string, readonly Later[], keeps: boolean, again: string | undefined]>([
    ["a list with K", [[S, [A, B], 20, ["K", "L"]]], true, undefined],
    ["a list without K", [[S, [A, B], 20, ["L"]]], false, "unknown-key"],
    ["a withdrawal", [[S, [A, B], 20, null]], false, "source-not-authoritative"],
    // TF-4: K stays for the other claim. A new message needs every claim the operator asks for.
    ["a list without K for one claim", [[S, [A], 20, ["L"]]], true, "unknown-key"],
    ["a withdrawal of one claim", [[S, [A], 20, null]], true, "source-not-authoritative"],
    [
      "a list without K for one claim, then a withdrawal of the other",
      [
        [S, [A], 20, ["L"]],
        [S, [B], 21, null],
      ],
      false,
      "source-not-authoritative",
    ],
    ["another body's list without K", [[T, [A, B], 20, ["L"]]], true, undefined],
    ["another body's withdrawal", [[T, [A, B], 20, null]], true, undefined],
    [
      "two lists of one time, one without K",
      [
        [S, [A, B], 20, ["K"]],
        [S, [A, B], 20, ["L"]],
      ],
      false,
      "unknown-key",
    ],
    [
      "a list with K and a withdrawal of one time",
      [
        [S, [A, B], 20, ["K"]],
        [S, [A, B], 20, null],
      ],
      false,
      "source-not-authoritative",
    ],
  ])("TA-7: what is left of a key after %s", async (name, later, keeps, again) => {
    const cases = [later, [...later].reverse()].flatMap((order) =>
      [false, true].map((restart) => ({ order, restart })),
    );
    for (const [index, { order, restart }] of cases.entries()) {
      const label = `${name}, order ${order.map(([, , , listed]) => listed).join("; ")}, restart: ${restart}`;
      const o = { ...options(), directory: join(root, `gate-${index}`) };
      clock = START;
      await daemon.initGate(o);
      await daemon.addTrustRoot({ directory: o.directory, root: rootConfig(), confirm: approve });
      const register = { ...registerConfig(), claimTypes: [A, B] };
      await daemon.addTrustRegister({ directory: o.directory, register, confirm: approve });
      clock = new Date(START.getTime() + 30 * 60_000);
      const registerFetch = vi.fn<RegisterFetch>(async () => {
        throw new Error("unreachable fixture register");
      });
      const next = async ([body, claims, minute, listed]: Later) => {
        const party = { K: peer.actorKey, L: keys.root };
        const given = await answer({
          sub: { id: body.id, key: body.key() },
          partyKeys: (listed ?? ["K", "L"]).map((key) => party[key]),
          iat: signedAtMinute(10),
          edit: (statements) => {
            for (const { metadata, metadata_policy } of statements as Statement[]) {
              metadata.answerable.claim_types = [A, B];
              if (metadata_policy) metadata_policy.answerable.claim_types.subset_of = [A, B];
            }
            const entry = statements[3] as Statement;
            entry.iat = signedAtMinute(minute);
            entry.metadata.answerable.claim_types = claims;
            entry.metadata.answerable.status = listed ? "authorized" : "withdrawn";
          },
        });
        registerFetch.mockResolvedValueOnce(given);
      };
      const first: Later = [S, [A, B], 10, ["K", "L"]];
      let gate = await daemon.openGate({ ...o, registerFetch });
      const reopen = async () => {
        if (!restart) return;
        await gate.close();
        gate = await daemon.openGate({ ...o, registerFetch });
      };
      try {
        await next(first);
        const { input } = await signedInput(o);
        await expectAdmission(o, () => gate.check(input));
        for (const one of order) {
          await next(one);
          const stranger = { signer: { ...peer, actorKey: keys.attacker } };
          expect(await gate.check((await signedInput(o, stranger)).input), label).toMatchObject({
            outcome: "refused",
            reason: one[3] ? "unknown-key" : "source-not-authoritative",
          });
          await reopen();
        }
        expect(await gate.check(input), `saved: ${label}`).toMatchObject({
          outcome: keeps ? "admitted" : "refused",
        });
        // The first answer arrives again, with a new message from K.
        await next(first);
        expect(await gate.check((await signedInput(o)).input), `new: ${label}`).toMatchObject(
          again ? { outcome: "refused", reason: again } : { outcome: "admitted" },
        );
      } finally {
        await gate.close();
      }
    }
  });

  // At the limit the gate remembers the root's and the register's own statements and two scopes
  // about parties. Everything about the first sender is older than what is said about the second,
  // so it is forgotten, whichever arrives first.
  it.each([
    [false],
    [true],
  ])("TA-7: looks a sender up again once answers about it are forgotten (restart: %s)", async (restart) => {
    const second = {
      signer: { ...peer, actorKey: keys.other },
      actor: "https://second-lender.example/agent#id",
    };
    const stranger = { signer: { ...peer, actorKey: keys.attacker } };
    const about = (minute: number, partyKeys: SigningKey[], party?: string) =>
      answer({
        party,
        partyKeys,
        iat: signedAtMinute(minute),
        edit: ([root, delegation]) => {
          for (const statement of [root, delegation])
            (statement as Statement).iat = signedAtMinute(25);
        },
      });
    const listed = () => about(10, [peer.actorKey, keys.sub]);
    const ended = async (check: (shape: Shape) => Promise<daemon.GateVerdict>, next: Next) => {
      next(await about(15, [keys.sub]));
      expect(await check(stranger)).toMatchObject({ outcome: "refused", reason: "unknown-key" });
    };
    const crowded = async (check: (shape: Shape) => Promise<daemon.GateVerdict>, next: Next) => {
      next(await about(20, [keys.other], second.actor));
      expect(await check(second)).toMatchObject({ outcome: "admitted" });
    };
    type Next = (given: readonly string[]) => void;
    const orders = [[ended, crowded], [crowded, ended], [crowded]];
    for (const [answers, again] of [
      [4, ["admitted", "admitted", "admitted"]],
      // Control: with room for every answer, the later list decides in both orders.
      [100, ["refused", "refused", "admitted"]],
    ] as const)
      for (const [index, steps] of orders.entries()) {
        const label = `room for ${answers}, order ${index}`;
        const o = { ...options(), directory: join(root, `gate-${answers}-${index}`) };
        clock = START;
        await configure(o);
        clock = new Date(START.getTime() + 30 * 60_000);
        const registerFetch = vi.fn<RegisterFetch>(async () => {
          throw new Error("unreachable fixture register");
        });
        const open = () =>
          daemon.openGate({ ...o, registerFetch, registerLimits: { answers, perParty: 20 } });
        let gate = await open();
        const reopen = async () => {
          if (!restart) return;
          await gate.close();
          gate = await open();
        };
        const next: Next = (given) => registerFetch.mockResolvedValueOnce(given);
        const check = async (shape: Shape = {}) => gate.check((await signedInput(o, shape)).input);
        try {
          next(await listed());
          const { input } = await signedInput(o);
          await expectAdmission(o, () => gate.check(input));
          for (const one of steps) {
            await one(check, next);
            await reopen();
          }
          // Neither the saved admission nor the cached chain is used from memory at the limit.
          const kept = answers === 100 && steps.length === 1;
          expect(await gate.check(input), `saved: ${label}`).toMatchObject({
            outcome: kept ? "admitted" : "refused",
          });
          const fetches = registerFetch.mock.calls.length;
          next(await listed());
          expect(await check(), `new: ${label}`).toMatchObject({ outcome: again[index] });
          const cached = kept && !restart;
          expect(registerFetch, label).toHaveBeenCalledTimes(fetches + (cached ? 0 : 1));
        } finally {
          await gate.close();
        }
      }
  });

  it("TA-7: records an answer that may end a key the gate has forgotten, also for a forged message", async () => {
    const o = options();
    clock = START;
    await configure(o);
    clock = new Date(START.getTime() + 30 * 60_000);
    const registerFetch = vi.fn<RegisterFetch>();
    const next = async (given: Parameters<typeof answer>[0]) =>
      registerFetch.mockResolvedValueOnce(await answer(given));
    let gate = await daemon.openGate({ ...o, registerFetch, registerLimits: { answers: 4 } });
    try {
      await next({ iat: signedAtMinute(10), partyKeys: both() });
      const { input } = await signedInput(o);
      await expectAdmission(o, () => gate.check(input));
      const party = "https://second-lender.example/agent#id";
      await next({ iat: signedAtMinute(20), partyKeys: [keys.other], party });
      const second = { signer: { ...peer, actorKey: keys.other }, actor: party };
      await gate.check((await signedInput(o, second)).input);
      await next({ iat: signedAtMinute(25), partyKeys: [keys.sub] });
      const forged = { signer: { ...peer, actorKey: keys.sub }, forged: true };
      expect(await gate.check((await signedInput(o, forged)).input)).toMatchObject({
        reason: "bad-signature",
      });
      // The record alone, read into a memory with room for all of it, ends the saved admission.
      await gate.close();
      gate = await daemon.openGate({ ...o, registerFetch });
      expect(await gate.check(input)).toMatchObject({ outcome: "refused", reason: "unknown-key" });
    } finally {
      await gate.close();
    }
  });

  it.each([
    "suspended",
    "withdrawn",
  ] as const)("TF-5: refuses a sender whose registration is signed as %s", async (status) => {
    const o = options();
    await configure(o, [REGISTER, OTHER_REGISTER]);
    const registerFetch = fetcher({
      [REGISTER]: () => answer({ status }),
      [OTHER_REGISTER]: () => answer({ register: { id: OTHER_REGISTER, key: keys.other } }),
    });
    const gate = await daemon.openGate({ ...o, registerFetch });
    try {
      expect(await gate.check((await signedInput(o)).input)).toMatchObject({
        outcome: "refused",
        reason: "source-not-authoritative",
      });
      // The first register that answers decides.
      expect(registerFetch).toHaveBeenCalledTimes(1);
      expect((await gate.status()).trustLookups.at(-1)).toMatchObject({
        outcome: "not-accepted",
        reason: "source-not-authoritative",
        path: [
          { at: OWN_LIST },
          { at: ROOT, says: "delegates" },
          { at: REGISTER, says: status, issuedAt: expect.any(String), expires: expect.any(String) },
        ],
        decision: { outcome: "refuse", reason: "source-not-authoritative" },
      });
    } finally {
      await gate.close();
    }
  });

  it.each([
    "suspended",
    "withdrawn",
  ] as const)("TF-5: a signed %s answer for one key ends the use of the party's other cached chains", async (status) => {
    const o = options();
    await configure(o);
    let current: string | undefined;
    let partyKeys = [peer.actorKey, keys.sub];
    const registerFetch = vi.fn<RegisterFetch>(async () =>
      answer({ partyKeys, ...(current ? { status: current } : {}) }),
    );
    const gate = await daemon.openGate({ ...o, registerFetch });
    const second = { signer: { ...peer, actorKey: keys.sub } };
    const refused = { outcome: "refused", reason: "source-not-authoritative" };
    try {
      await expectAdmission(o, async () => gate.check((await signedInput(o)).input));
      current = status;
      expect(await gate.check((await signedInput(o, second)).input)).toMatchObject(refused);
      expect(await gate.check((await signedInput(o)).input)).toMatchObject(refused);
      // A register that authorises the party again is asked again, not answered from memory.
      current = undefined;
      clock = new Date(START.getTime() + 1000);
      await expectAdmission(o, async () => gate.check((await signedInput(o)).input));
      // The status is the register's word about the party, also when it no longer lists the key.
      current = status;
      partyKeys = [peer.actorKey];
      expect(await gate.check((await signedInput(o, second)).input)).toMatchObject(refused);
      expect(await gate.check((await signedInput(o)).input)).toMatchObject(refused);
    } finally {
      await gate.close();
    }
  });

  it("ID-4: admits a sender whose register states a key expiry in milliseconds", async () => {
    const o = options();
    await configure(o);
    const registerFetch = fetcher({
      [REGISTER]: () => answer({ keyWindow: { exp: START.getTime() + 86_400_000 } }),
    });
    const gate = await daemon.openGate({ ...o, registerFetch });
    try {
      await expectAdmission(
        o,
        async () => gate.check((await signedInput(o, { reply: true })).input),
        {
          reply: true,
        },
      );
    } finally {
      await gate.close();
    }
  });

  it("ID-4: stops using a register's key at the end of the window the register signed", async () => {
    const o = options();
    await configure(o);
    const until = new Date(START.getTime() + 120_000);
    const registerFetch = fetcher({
      [REGISTER]: () => answer({ keyWindow: { exp: until.getTime() / 1000 } }),
    });
    const gate = await daemon.openGate({ ...o, registerFetch });
    try {
      await expectAdmission(o, async () => gate.check((await signedInput(o)).input));
      expect((await gate.status()).trustLookups.at(-1)?.expires).toBe(until.toISOString());
      clock = new Date(until.getTime() - 1);
      await expectAdmission(o, async () => gate.check((await signedInput(o)).input));
      clock = until;
      expect(await gate.check((await signedInput(o)).input)).toMatchObject({
        outcome: "refused",
        reason: "unknown-key",
      });
    } finally {
      await gate.close();
    }
  });

  it("ID-4: records a pin basis for a pinned key that states a current window", async () => {
    const o = options();
    await configure(o);
    await daemon.pinPeer({ ...o, card: peer.card });
    const { trust } = await readGate(o.directory);
    const windowed = (validUntil: string) =>
      saveTrust(root, "gate", {
        ...trust,
        keys: trust.keys.map((key) =>
          key.kid === peer.actorKey.kid
            ? { ...key, validFrom: "2026-01-01T00:00:00Z", validUntil }
            : key,
        ),
      });
    await windowed("2100-01-01T00:00:00Z");
    const { input } = await signedInput(o);
    let gate = await daemon.openGate(o);
    try {
      expect(await gate.check(input)).toMatchObject({ outcome: "admitted" });
      expect(engineRecords(o).filter((r) => r.type === "trust-admission")).toEqual([
        expect.objectContaining({ basis: "pin", kid: peer.actorKey.kid }),
      ]);
    } finally {
      await gate.close();
    }
    // The saved admission is reused while the pin holds, and needs fresh evidence once it ends.
    gate = await daemon.openGate(o);
    try {
      expect(await gate.check(input)).toMatchObject({ outcome: "admitted" });
    } finally {
      await gate.close();
    }
    await windowed(START.toISOString());
    gate = await daemon.openGate(o);
    try {
      expect(await gate.check(input)).toMatchObject({ outcome: "refused" });
    } finally {
      await gate.close();
    }
  });

  it("reuses an answer no longer than the operator's maximum", async () => {
    const o = options();
    await daemon.initGate(o);
    await daemon.addTrustRoot({ directory: o.directory, root: rootConfig(), confirm: approve });
    await daemon.addTrustRegister({
      directory: o.directory,
      register: { ...registerConfig(), maxAnswerSeconds: 60 },
      confirm: approve,
    });
    const registerFetch = fetcher({ [REGISTER]: () => answer() });
    const gate = await daemon.openGate({ ...o, registerFetch });
    try {
      await expectAdmission(o, async () => gate.check((await signedInput(o)).input));
      expect((await gate.status()).trustLookups.at(-1)?.expires).toBe(
        new Date(START.getTime() + 60_000).toISOString(),
      );
      clock = new Date(START.getTime() + 30_000);
      await expectAdmission(o, async () => gate.check((await signedInput(o)).input));
      expect(registerFetch).toHaveBeenCalledTimes(1);
      clock = new Date(START.getTime() + 61_000);
      await expectAdmission(o, async () => gate.check((await signedInput(o)).input));
      expect(registerFetch).toHaveBeenCalledTimes(2);
    } finally {
      await gate.close();
    }
  });

  it("verifies an answer at the time it arrived", async () => {
    const o = options();
    await configure(o);
    const arrived = new Date(START.getTime() + 5_000);
    const registerFetch = fetcher({
      [REGISTER]: async () => {
        // The register signs its answer after the question was sent.
        clock = arrived;
        return answer({ iat: Math.floor(arrived.getTime() / 1000) });
      },
    });
    const gate = await daemon.openGate({ ...o, registerFetch });
    try {
      await expectAdmission(o, async () => gate.check((await signedInput(o)).input));
      expect((await gate.status()).trustLookups.at(-1)?.checkedAt).toBe(arrived.toISOString());
    } finally {
      await gate.close();
    }
  });

  it("answers a register-only sender with a reply bound to the key the register verified", async () => {
    const o = options();
    await configure(o);
    const gate = await daemon.openGate({
      ...o,
      registerFetch: fetcher({ [REGISTER]: () => answer() }),
    });
    try {
      for (let delivery = 0; delivery < 2; delivery++)
        await expectAdmission(
          o,
          async () => gate.check((await signedInput(o, { reply: true })).input),
          { reply: true },
        );
    } finally {
      await gate.close();
    }
  });

  it("never records raw unauthenticated sender fields", async () => {
    const o = options();
    await configure(o);
    const blockedActor = "https://blocked.example/agent#id";
    await daemon.blockParty({ directory: o.directory, party: blockedActor, confirm: approve });
    const fixture = await createTestGate();
    await fixture.gate.close();
    const signer = fixture.peer;
    const registerFetch = vi.fn<RegisterFetch>(async () => null);
    const gate = await daemon.openGate({ ...o, registerFetch });
    try {
      for (const shape of [
        { signer, actor: blockedActor, onBehalfOf: "urn:fictional:SENTINEL-on-behalf" },
        { signer, actor: "https://sentinel.example/SENTINEL-actor#id" },
        { signer, actor: "https://sentinel.example/SENTINEL-actor#id", purpose: null },
      ])
        expect(await gate.check((await signedInput(o, shape)).input)).toMatchObject({
          outcome: "refused",
        });
      const status = await gate.status();
      expect(status.trustLookups).toEqual([
        expect.objectContaining({ outcome: "blocked", block: blockedActor }),
        expect.objectContaining({ outcome: "no-route", partyDigest: expect.any(String) }),
      ]);
      expect(JSON.stringify(status)).not.toContain("SENTINEL");
      expect(await ledgerText(o)).not.toContain("SENTINEL");
      expect(JSON.stringify(await readGateStatus(o.directory))).not.toContain("SENTINEL");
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

  it("rejects control characters in identifiers before anything is shown", async () => {
    const o = options();
    await daemon.initGate(o);
    const confirm = vi.fn(approve);
    const print = vi.fn();
    for (const id of [
      "https://trust-root.example/\u001b[2J",
      "https://trust-root.example/\tpath",
      "https://trust-root.example/\npath",
      "https://trust-root.example/\u202epath",
      "https://trust-root.example/ path",
    ]) {
      await expect(
        daemon.addTrustRoot({
          directory: o.directory,
          root: { ...rootConfig(), id },
          confirm,
          print,
        }),
      ).rejects.toThrow();
      await expect(
        daemon.blockParty({ directory: o.directory, party: id, confirm, print }),
      ).rejects.toThrow();
    }
    await daemon.addTrustRoot({ directory: o.directory, root: rootConfig(), confirm: approve });
    await expect(
      daemon.addTrustRegister({
        directory: o.directory,
        register: { ...registerConfig(), id: "https://register.example/\u0007" },
        confirm,
        print,
      }),
    ).rejects.toThrow();
    expect(confirm).not.toHaveBeenCalled();
    expect(print).not.toHaveBeenCalled();
  });

  it("shows the effective limits and refuses a change the operator did not see", async () => {
    const o = options();
    await daemon.initGate(o);
    await daemon.addTrustRoot({ directory: o.directory, root: rootConfig(), confirm: approve });
    const output: string[] = [];
    // Another register is accepted while the operator is still confirming this one.
    const racing = async () => {
      await daemon.addTrustRegister({
        directory: o.directory,
        register: registerConfig(OTHER_REGISTER),
        confirm: approve,
      });
      return true;
    };
    await expect(
      daemon.addTrustRegister({
        directory: o.directory,
        register: registerConfig(),
        confirm: racing,
        print: (line) => output.push(line),
      }),
    ).rejects.toThrow("changed during confirmation");
    expect(output.join("\n")).toContain("Delegation hop limit: 3");
    expect(output.join("\n")).toContain("Answers reused for at most: 3600 seconds");
    expect(output.join("\n")).toContain("Recipients for operations: none");
    expect(output.join("\n")).toContain("Consulted in position: 1");
    expect((await readGateStatus(o.directory)).trust?.registers.map(({ id }) => id)).toEqual([
      OTHER_REGISTER,
    ]);
  });

  it("refuses a register confirmed against a root key that changed meanwhile", async () => {
    const o = options();
    await daemon.initGate(o);
    await daemon.addTrustRoot({ directory: o.directory, root: rootConfig(), confirm: approve });
    const output: string[] = [];
    const rekey = async () => {
      await daemon.removeTrustRoot({ directory: o.directory, root: ROOT, confirm: approve });
      await daemon.addTrustRoot({
        directory: o.directory,
        root: {
          id: ROOT,
          keys: [{ kid: keys.other.kid, alg: "EdDSA", publicJwk: keys.other.publicJwk }],
        },
        confirm: approve,
      });
      return true;
    };
    await expect(
      daemon.addTrustRegister({
        directory: o.directory,
        register: registerConfig(),
        confirm: rekey,
        print: (line) => output.push(line),
      }),
    ).rejects.toThrow("changed during confirmation");
    expect(output.join("\n")).toContain(`Root thumbprint: ${keys.root.kid}`);
    expect((await readGateStatus(o.directory)).trust?.registers).toEqual([]);
  });

  it("withdraws roots, registers and blocks with confirmation", async () => {
    const o = options();
    await configure(o, [REGISTER, OTHER_REGISTER]);
    const blocked = "https://blocked.example/agent#id";
    await daemon.blockParty({ directory: o.directory, party: blocked, confirm: approve });
    const deny = vi.fn(async (_prompt: string) => false);
    const status = async () => (await readGateStatus(o.directory)).trust;
    expect(
      await daemon.removeTrustRegister({
        directory: o.directory,
        register: REGISTER,
        confirm: deny,
      }),
    ).toBe(false);
    expect(deny.mock.lastCall?.[0]).toContain("Consulted in position: 1");
    await expect(
      daemon.removeTrustRoot({ directory: o.directory, root: ROOT, confirm: approve }),
    ).rejects.toThrow("remove the register first");
    for (const register of [REGISTER, OTHER_REGISTER])
      expect(
        await daemon.removeTrustRegister({ directory: o.directory, register, confirm: approve }),
      ).toBe(true);
    expect(
      await daemon.removeTrustRoot({ directory: o.directory, root: ROOT, confirm: approve }),
    ).toBe(true);
    expect(
      await daemon.unblockParty({ directory: o.directory, party: blocked, confirm: approve }),
    ).toBe(true);
    expect(await status()).toEqual({ roots: [], registers: [], blocked: [] });
    await expect(
      daemon.unblockParty({ directory: o.directory, party: blocked, confirm: approve }),
    ).rejects.toThrow("not blocked");
    await expect(
      daemon.removeTrustRoot({ directory: o.directory, root: ROOT, confirm: approve }),
    ).rejects.toThrow("No such trust root");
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
      registers: [
        {
          id: REGISTER,
          root: ROOT,
          purpose: PURPOSE,
          claimTypes: CLAIMS,
          maxHops: 3,
          maxAnswerSeconds: 3600,
        },
      ],
      blocked: ["https://blocked.example/agent#id"],
    });
    expect(await daemon.runCli(["gate", "register"], host, io(approve))).toBe(2);
    expect(
      await daemon.runCli(
        ["gate", "unblock", "https://blocked.example/agent#id"],
        host,
        io(approve),
      ),
    ).toBe(0);
    expect(print).toHaveBeenLastCalledWith("Block lifted");
    expect(await daemon.runCli(["gate", "unregister", REGISTER], host, io(approve))).toBe(0);
    expect(print).toHaveBeenLastCalledWith("Trust register withdrawn");
    expect(await daemon.runCli(["gate", "unroot", ROOT], host, io(deny))).toBe(0);
    expect(print).toHaveBeenLastCalledWith("cancelled");
    expect(await daemon.runCli(["gate", "unroot", ROOT], host, io(approve))).toBe(0);
    expect(print).toHaveBeenLastCalledWith("Trust root withdrawn");
    expect((await readGateStatus(gateDirectory)).trust).toEqual({
      roots: [],
      registers: [],
      blocked: [],
    });
  });
});

describe("the gate's trust resolver", () => {
  const blocked = "https://blocked.example/agent#id";
  async function resolverFixture(
    o: {
      fetch?: RegisterFetch;
      operations?: string[];
      limits?: { answers: number };
      trust?: TrustStore;
      blocked?: string[];
      sourceAuthority?: TrustStoreData["sourceAuthority"];
      claimTypes?: string[];
    } = {},
  ) {
    const trust =
      o.trust ??
      (await TrustStore.load({
        version: 1,
        owner: ownerWebId,
        keys: [],
        sourceAuthority: o.sourceAuthority ?? [],
      }));
    return new RegisterLookups({
      config: {
        ...EMPTY_TRUST_REGISTERS,
        roots: [rootConfig() as never],
        registers: [
          {
            ...registerConfig(),
            claimTypes: o.claimTypes ?? CLAIMS,
            ...(o.operations && { operations: o.operations }),
          },
        ],
        blocked: o.blocked ?? [blocked],
      },
      trust,
      identity: { actor: agentWebId, party: ownerWebId },
      fetch: o.fetch ?? (async () => answer()),
      now,
      limits: o.limits,
    });
  }
  const at = () => now().toISOString();
  const ask = (
    lookups: RegisterLookups,
    {
      source = peer.identity.actor,
      claimType = CLAIMS[0] as string,
      purpose = PURPOSE as string | undefined,
    } = {},
  ) =>
    lookups.resolver.resolveSource({
      evaluator: agentWebId,
      source,
      claimType,
      at: at(),
      ...(purpose !== undefined && { purpose }),
    });
  const recipient = (lookups: RegisterLookups, party: string, task = OPERATION, role = false) =>
    lookups.resolver.resolveRecipient({
      party,
      task,
      taskLabel: "a status request",
      at: at(),
      registeredRole: role,
    }).outcome;

  it.each([
    "expired",
    "unreviewed",
  ])("refuses a recipient with an %s introduction", async (state) => {
    const data = introduce(TrustStore.empty(ownerWebId).data, peer.card, undefined, {
      now,
      defaultLifetimeDays: 1,
    });
    const lookups = await resolverFixture({ trust: await TrustStore.load(data) });
    const parties = [peer.identity.party, peer.identity.actor];
    for (const party of parties) expect(recipient(lookups, party)).toBe("accepted");
    const stale =
      state === "expired"
        ? lookups
        : await resolverFixture({
            trust: await TrustStore.load({
              ...data,
              keys: data.keys.map(({ validUntil: _, ...key }) => key),
            }),
          });
    const askedAt = state === "expired" ? "2026-10-20T08:00:00Z" : at();
    for (const party of parties) {
      expect(stale.pinned(party)).toBe(true);
      expect(
        stale.resolver.resolveRecipient({
          party,
          task: OPERATION,
          taskLabel: "a status request",
          at: askedAt,
        }).outcome,
      ).toBe("no-route");
    }
  });

  it("serves a register key only inside its receive and requires the purpose and verified sender", async () => {
    const lookups = await resolverFixture();
    const o = options();
    const jws = await signedJws(o);
    const { result, scope } = await lookups.receive(async () => {
      const key = await lookups.keySeam.resolve(jws);
      const sender = { subject: peer.identity.actor, kid: peer.actorKey.kid };
      const question = {
        evaluator: agentWebId,
        source: sender.subject,
        claimType: "lender.status",
        purpose: PURPOSE,
        at: at(),
      };
      expect(lookups.resolver.statementKey(question, sender)?.key.kid).toBe(sender.kid);
      expect(
        lookups.resolver.statementKey({ ...question, purpose: OTHER_PURPOSE }, sender),
      ).toBeUndefined();
      expect(
        lookups.resolver.statementKey({ ...question, at: "2026-10-20T08:00:00Z" }, sender),
      ).toBeUndefined();
      return {
        key,
        blocked: ask(lookups, { source: blocked }).outcome,
      };
    });
    expect(result).toEqual({
      key: {
        ok: true,
        key: expect.objectContaining({
          kid: peer.actorKey.kid,
          subject: peer.identity.actor,
          party: peer.identity.actor,
          role: "actor",
        }),
        backing: expect.any(Array),
        answers: expect.any(Array),
      },
      blocked: "blocked",
    });
    expect(scope.records).toEqual([expect.objectContaining({ outcome: "accepted" })]);
    // Nothing outlives the receive: no key afterwards.
    expect(await lookups.keySeam.resolve(jws)).toBeUndefined();
  });

  /** Ask within the receive of a message whose sender the register's answer verified. */
  const within = async <T>(lookups: RegisterLookups, work: () => T | Promise<T>) => {
    const jws = await signedJws(options());
    return (
      await lookups.receive(async () => {
        expect(await lookups.keySeam.resolve(jws)).toMatchObject({ ok: true });
        return work();
      })
    ).result;
  };

  it("takes the party a register vouched for as a source, within the register's scope", async () => {
    const lookups = await resolverFixture();
    const other = "https://second-lender.example/agent#id";
    const answers = await within(lookups, () => ({
      covered: ask(lookups),
      purpose: ask(lookups, { purpose: "https://purposes.example/marketing" }),
      noPurpose: lookups.resolver.resolveSource({
        evaluator: agentWebId,
        source: peer.identity.actor,
        claimType: CLAIMS[0] as string,
        at: at(),
      }),
      claimType: ask(lookups, { claimType: "lender.balance" }),
      narrower: ask(lookups, { claimType: `${CLAIMS[0]}.history` }),
      other: ask(lookups, { source: other }),
      register: ask(lookups, { source: REGISTER }),
    }));
    expect(answers.covered).toMatchObject({
      outcome: "accepted",
      path: [
        { at: OWN_LIST, says: expect.stringMatching(/^no-entry/) },
        { at: ROOT, says: expect.stringMatching(/^delegates/) },
        { at: REGISTER, says: expect.stringMatching(/^accepted/) },
      ],
      rule: { id: REGISTER },
      authorities: [ROOT, REGISTER],
      expires: expect.any(String),
    });
    for (const refused of ["purpose", "noPurpose", "claimType", "narrower"] as const) {
      expect(answers[refused], refused).toMatchObject({ outcome: "not-accepted" });
      expect(answers[refused].path.at(-1), refused).toMatchObject({ at: REGISTER });
      expect(answers[refused].authorities, refused).toBeUndefined();
    }
    expect(answers.other).toMatchObject({ outcome: "not-accepted" });
    expect(answers.register).toMatchObject({ outcome: "not-accepted" });
    // The acceptance belongs to that receive.
    expect(ask(lookups).outcome).toBe("not-accepted");
    await lookups.receive(async () => expect(ask(lookups).outcome).toBe("not-accepted"));
  });

  it("does not take a source from a register answer that expired or was ended since", async () => {
    let status: string | undefined;
    const lookups = await resolverFixture({
      fetch: async () => answer({ iat: now().getTime() / 1000 - 60, status }),
    });
    const [before, ended] = await within(lookups, async () => {
      const first = ask(lookups).outcome;
      // Another message meanwhile brings the register's later answer.
      status = "withdrawn";
      clock = new Date(clock.getTime() + 1000);
      const jws = await signedJws(options(), { signer: { ...peer, actorKey: keys.sub } });
      const news = await lookups.receive(() => lookups.keySeam.resolve(jws));
      expect(news.result).toMatchObject({ ok: false });
      return [first, ask(lookups).outcome];
    });
    expect([before, ended]).toEqual(["accepted", "not-accepted"]);

    const short = await resolverFixture();
    const expired = await within(short, () => {
      const { expires } = ask(short);
      clock = new Date(expires as string);
      return ask(short).outcome;
    });
    expect(expired).toBe("not-accepted");
  });

  it("stops using the register key only for the claim kind a later answer ended", async () => {
    const address = "lender.address";
    const claimTypes = [...CLAIMS, address];
    let withdrawn = false;
    const lookups = await resolverFixture({
      claimTypes,
      fetch: async () =>
        answer({
          status: withdrawn ? "withdrawn" : "authorized",
          edit: (statements) => {
            for (const { metadata, metadata_policy } of statements as Statement[]) {
              metadata.answerable.claim_types = claimTypes;
              if (metadata_policy) metadata_policy.answerable.claim_types.subset_of = claimTypes;
            }
            if (withdrawn) (statements[2] as Statement).metadata.answerable.claim_types = [address];
          },
        }),
    });
    const sender = { subject: peer.identity.actor, kid: peer.actorKey.kid };
    const keyFor = (claimType: string) =>
      lookups.resolver.statementKey(
        { evaluator: agentWebId, source: sender.subject, claimType, purpose: PURPOSE, at: at() },
        sender,
      );
    await within(lookups, async () => {
      expect(keyFor(address)?.key.kid).toBe(sender.kid);
      withdrawn = true;
      clock = new Date(clock.getTime() + 1000);
      const jws = await signedJws(options(), { signer: { ...peer, actorKey: keys.sub } });
      const news = await lookups.receive(() => lookups.keySeam.resolve(jws));
      expect(news.result).toMatchObject({ ok: false, reason: "source-not-authoritative" });
      expect(ask(lookups, { claimType: address }).outcome).toBe("not-accepted");
      expect(keyFor(address)).toBeUndefined();
      expect(ask(lookups).outcome).toBe("accepted");
      expect(keyFor("lender.status")?.key.kid).toBe(sender.kid);
    });
  });

  it("does not take an ended source again once the answer that ended it is forgotten", async () => {
    const second = "https://second-lender.example/agent#id";
    let status: string | undefined;
    const lookups = await resolverFixture({
      // Room for the chain of one party.
      limits: { answers: 4 },
      fetch: async ({ party }) =>
        answer({
          party,
          partyKeys: [party === second ? keys.other : peer.actorKey],
          iat: now().getTime() / 1000 - 60,
          status: party === second ? undefined : status,
        }),
    });
    const later = async (shape: Shape) => {
      clock = new Date(clock.getTime() + 1000);
      const jws = await signedJws(options(), shape);
      return (await lookups.receive(() => lookups.keySeam.resolve(jws))).result;
    };
    const outcomes = await within(lookups, async () => {
      const before = ask(lookups).outcome;
      status = "withdrawn";
      expect(await later({ signer: { ...peer, actorKey: keys.sub } })).toMatchObject({ ok: false });
      const ended = ask(lookups).outcome;
      const other = { signer: { ...peer, actorKey: keys.other }, actor: second };
      expect(await later(other)).toMatchObject({ ok: true });
      return [before, ended, ask(lookups).outcome];
    });
    expect(outcomes).toEqual(["accepted", "not-accepted", "not-accepted"]);
  });

  it("asks again when the answer that ends a cached chain comes and goes while it is verified", async () => {
    const second = "https://second-lender.example/agent#id";
    let status: string | undefined;
    const lookups = await resolverFixture({
      limits: { answers: 4 },
      fetch: async ({ party }) =>
        answer({
          party,
          partyKeys: [party === second ? keys.other : peer.actorKey],
          iat: now().getTime() / 1000 - 60,
          status: party === second ? undefined : status,
        }),
    });
    const resolve = async (shape: Shape = {}) =>
      lookups.keySeam.resolve(await signedJws(options(), shape));
    const later = (shape: Shape) => {
      clock = new Date(clock.getTime() + 1000);
      return lookups.receive(() => resolve(shape));
    };
    const verify = crypto.subtle.verify.bind(crypto.subtle);
    let reached: () => void = () => undefined;
    let release: () => void = () => undefined;
    const waiting = new Promise<void>((done) => {
      reached = done;
    });
    const held = new Promise<void>((done) => {
      release = done;
    });
    await within(lookups, async () => {
      expect(ask(lookups).outcome).toBe("accepted");
      const spy = vi.spyOn(crypto.subtle, "verify").mockImplementationOnce(async (...args) => {
        reached();
        await held;
        return verify(...(args as Parameters<typeof verify>));
      });
      try {
        const cached = resolve();
        await waiting;
        status = "withdrawn";
        const withdrawal = await later({ signer: { ...peer, actorKey: keys.sub } });
        expect(withdrawal.result).toMatchObject({ ok: false });
        const other = { signer: { ...peer, actorKey: keys.other }, actor: second };
        expect((await later(other)).result).toMatchObject({ ok: true });
        release();
        expect(await cached).toMatchObject({ ok: false, reason: "source-not-authoritative" });
        expect(ask(lookups).outcome).toBe("not-accepted");
      } finally {
        release();
        spy.mockRestore();
      }
    });
  });

  it.each([
    ["no block", undefined, "accepted"],
    ["the discarded route blocked", OTHER_REGISTER, "accepted"],
    ["the accepted route blocked", SUB_REGISTER, "blocked"],
  ])("rests a source only on the chain it accepted, not on an outdated answer: %s", async (_, block, outcome) => {
    const partyKeys = [peer.actorKey, keys.sub];
    let fetches = 0;
    const blocks: string[] = [];
    const lookups = await resolverFixture({
      blocked: blocks,
      fetch: async () => {
        fetches++;
        const iat = START.getTime() / 1000 - 60 * fetches;
        if (fetches === 1)
          return answer({ sub: { id: SUB_REGISTER, key: keys.other }, partyKeys, iat });
        // For the party's other key: an older chain, through another register, that ends it.
        return answer({
          sub: { id: OTHER_REGISTER, key: keys.attacker },
          partyKeys,
          iat,
          edit: (statements) =>
            Object.assign(
              (statements.at(-1) as { metadata: { answerable: object } }).metadata.answerable,
              { status: "withdrawn" },
            ),
        });
      },
    });
    await within(lookups, () => undefined);
    const jws = await signedJws(options(), { signer: { ...peer, actorKey: keys.sub } });
    const { result, scope } = await lookups.receive(async () => {
      expect(await lookups.keySeam.resolve(jws)).toMatchObject({ ok: true });
      // The key seam already checks blocks. Exercise the resolver against the accepted path.
      if (block) blocks.push(block);
      return ask(lookups);
    });
    expect(fetches).toBe(2);
    expect(result.outcome).toBe(outcome);
    if (outcome === "accepted") expect(result.authorities).toEqual([ROOT, REGISTER, SUB_REGISTER]);
    // The record keeps every route that was tried.
    expect(scope.records[0]?.path.map(({ at }) => at)).toContain(OTHER_REGISTER);
    expect(scope.records[0]).not.toHaveProperty("authorities");
  });

  it("still takes a source from an answer just looked up when its memory is full", async () => {
    const lookups = await resolverFixture({ limits: { answers: 1 } });
    expect(await within(lookups, () => ask(lookups).outcome)).toBe("accepted");
  });

  it.each([
    ["root", ROOT],
    ["register", REGISTER],
  ])("takes no source from a chain whose %s the operator blocked", async (_, party) => {
    const blocks: string[] = [];
    const lookups = await resolverFixture({ blocked: blocks });
    await within(lookups, () => {
      blocks.push(party);
      expect(ask(lookups)).toMatchObject({ outcome: "blocked" });
      const source = peer.identity.actor;
      expect(
        lookups.resolver.statementKey(
          { evaluator: agentWebId, source, claimType: "lender.status", purpose: PURPOSE, at: at() },
          { subject: source, kid: peer.actorKey.kid },
        ),
      ).toBeUndefined();
    });
  });

  it("answers from the operator's own source rule before a register", async () => {
    const rule = {
      id: "urn:test:fictional-lender-source",
      version: "1",
      source: peer.identity.actor,
      claimTypes: CLAIMS,
    };
    const accepting = await resolverFixture({
      sourceAuthority: [{ ...rule, subjects: "any" }],
    });
    expect(await within(accepting, () => ask(accepting))).toMatchObject({
      outcome: "accepted",
      rule: { id: rule.id },
    });
    // A rule for named subjects cannot answer a question that names none, and is not passed over.
    const unresolved = await resolverFixture({
      sourceAuthority: [{ ...rule, subjects: [ownerWebId] }],
    });
    expect(await within(unresolved, () => ask(unresolved))).toMatchObject({
      outcome: "unresolved",
    });
    await within(unresolved, () => {
      expect(
        unresolved.resolver.resolveSource({
          evaluator: agentWebId,
          source: peer.identity.actor,
          subject: peer.identity.actor,
          claimType: "lender.status",
          purpose: PURPOSE,
          at: at(),
        }).outcome,
      ).toBe("not-accepted");
    });
  });

  it("tells the engine a key is revoked only on a block, and gives it any signed status", async () => {
    const o = options();
    const seam = async (register: RegisterFetch, shape: Shape = {}) => {
      const lookups = await resolverFixture({ fetch: register });
      const jws = await signedJws(o, shape);
      return (await lookups.receive(() => lookups.keySeam.resolve(jws))).result;
    };
    const refused = { ok: false, reason: "unknown-key" };
    expect(await seam(() => answer({ status: "suspended" }))).toEqual({
      ok: false,
      reason: "source-not-authoritative",
      answers: expect.any(Array),
    });
    expect(await seam(() => answer(), { actor: blocked })).toEqual({ ...refused, revoked: true });
    expect(await seam(async () => null)).toEqual(refused);
    expect(await seam(() => Promise.reject(new Error("unreachable")))).toEqual({
      ok: false,
      reason: "lookup-failed",
    });
    // A message that states no purpose is never looked up.
    expect(await seam(() => answer({ status: "suspended" }), { purpose: null })).toBeUndefined();
  });

  it("gives the engine the signed answers that end a key, and those the key rests on", async () => {
    const o = options();
    let index = 0;
    let second = 0;
    const lookups = await resolverFixture({
      fetch: async () =>
        answer({
          iat: now().getTime() / 1000 - 60 + second,
          partyKeys: second ? [keys.sub] : [peer.actorKey, keys.sub],
          edit: (statements) => {
            const { metadata } = statements[index] as { metadata: { answerable: object } };
            if (index) Object.assign(metadata.answerable, { status: "withdrawn" });
          },
        }),
    });
    const seam = async (shape: Shape = {}) => {
      const jws = await signedJws(o, shape);
      return (await lookups.receive(() => lookups.keySeam.resolve(jws))).result;
    };
    const accepted = await seam();
    if (!accepted?.ok) throw new Error("The fixture key was not accepted");
    const other = { signer: { ...peer, actorKey: keys.sub } };
    const ended = (answers: readonly SignedAnswer[] = []) =>
      !stillBacked(accepted.backing, answers);
    expect(ended(accepted.answers)).toBe(false);
    // The party's other key brings the news.
    for (index of [1, 2, 3]) {
      clock = new Date(clock.getTime() + 1000);
      const refused = await seam(other);
      expect(refused).toMatchObject({ ok: false });
      expect(ended(refused?.answers)).toBe(true);
    }
    // So does an accepted answer that lists only that key.
    index = 0;
    second = 1;
    const listed = await seam(other);
    expect(listed).toMatchObject({ ok: true });
    expect(ended(listed?.answers)).toBe(true);
  });

  it.each([
    ["the sender's later answer first", [30, 20]],
    ["the other party's answer first", [20, 30]],
  ])("tells the engine up to when it may have forgotten answers, so no reply rests on them: %s", async (_, order) => {
    const o = options();
    const second = "https://second-lender.example/agent#id";
    for (const [answers, kept] of [
      [1, false],
      // Room for the chain of one party.
      [4, false],
      [100, true],
    ] as const) {
      clock = START;
      // Signed this many seconds into the last minute: the sender's at 10 and 30, the other's at 20.
      let signedAt = 10;
      const lookups = await resolverFixture({
        limits: { answers },
        fetch: async ({ party }) =>
          answer({
            party,
            partyKeys: [party === second ? keys.other : peer.actorKey],
            iat: START.getTime() / 1000 - 60 + signedAt,
          }),
      });
      const seam = async (shape: Shape = {}) => {
        const jws = await signedJws(o, shape);
        return (await lookups.receive(() => lookups.keySeam.resolve(jws))).result;
      };
      const first = await seam();
      if (!first?.ok) throw new Error("The fixture key was not accepted");
      let bound: typeof first.backing | undefined = first.backing;
      for (signedAt of order) {
        const news = await seam(
          signedAt === 20 ? { signer: { ...peer, actorKey: keys.other }, actor: second } : {},
        );
        expect(news).toMatchObject({ ok: true });
        bound = bound && stillBacked(bound, news?.answers ?? [], news?.forgotten);
      }
      expect(!!bound, `room for ${answers}`).toBe(kept);
      // A lookup that finds nothing says the same.
      const none = await seam({ signer: { ...peer, actorKey: keys.sub } });
      expect(none).toMatchObject({ ok: false });
      expect(!!stillBacked(first.backing, [], none?.forgotten), `room for ${answers}`).toBe(kept);
    }
  });

  it("keeps each receive's acceptance its own while another receive holds one", async () => {
    const lookups = await resolverFixture({
      operations: [OPERATION],
      fetch: async ({ party }) => (party === peer.identity.actor ? answer() : null),
    });
    const o = options();
    const fixture = await createTestGate();
    await fixture.gate.close();
    const stranger = fixture.peer;
    let hold: (() => void) | undefined;
    let accepted: (() => void) | undefined;
    const holding = new Promise<void>((resolve) => {
      accepted = resolve;
    });
    const jws = await signedJws(o);
    const first = lookups.receive(async () => {
      const key = await lookups.keySeam.resolve(jws);
      accepted?.();
      await new Promise<void>((resolve) => {
        hold = resolve;
      });
      return { key, recipient: recipient(lookups, peer.identity.actor) };
    });
    await holding;
    const strangerJws = await signedJws(o, {
      signer: stranger,
      actor: "https://stranger.example/agent#id",
    });
    // Receive A holds an acceptance for the peer; receive B must not see it.
    const second = await lookups.receive(async () => ({
      key: await lookups.keySeam.resolve(strangerJws),
      recipient: recipient(lookups, peer.identity.actor),
    }));
    expect(second.result).toEqual({
      key: { ok: false, reason: "unknown-key" },
      recipient: "no-route",
    });
    expect(second.scope.records).toEqual([
      expect.objectContaining({ outcome: "no-route", reason: "source-unknown" }),
    ]);
    hold?.();
    expect((await first).result).toEqual({
      key: expect.objectContaining({
        ok: true,
        key: expect.objectContaining({ kid: peer.actorKey.kid }),
      }),
      recipient: "accepted",
    });
  });

  describe("the envelope attribution behind an admission", () => {
    const issuer = "https://credential-issuer.example/org#id";
    const envelopeDigest = digestBytes("fictional envelope bytes");
    const message = { id: "urn:uuid:fictional-message", conversation: "urn:uuid:fictional-conv" };
    /** The envelope verified, then a credential from another issuer, then the message. */
    const records = (
      o: { onBehalfOf?: string; envelopes?: number; credentialDigest?: string } = {},
    ) => [
      ...Array.from({ length: o.envelopes ?? 1 }, () => ({
        type: "verification",
        protectedObject: envelopeDigest,
        verificationMaterial: peer.actorKey.kid,
        attributedTo: peer.identity.actor,
        outcome: "valid",
      })),
      {
        type: "verification",
        protectedObject: o.credentialDigest ?? digestBytes("fictional credential bytes"),
        verificationMaterial: keys.other.kid,
        attributedTo: issuer,
        outcome: "valid",
      },
      {
        type: "message-in",
        ...message,
        from: peer.identity.actor,
        ...(o.onBehalfOf && { onBehalfOfClaim: o.onBehalfOf }),
      },
    ];
    const accepted = () =>
      ({
        kid: peer.actorKey.kid,
        party: peer.identity.actor,
        scope: registerConfig(),
        path: [
          { at: ROOT, kind: "root" },
          { at: REGISTER, kind: "register" },
        ],
      }) as never;

    it("records a pinned document sender's basis alongside another actor's compact credential", async () => {
      const trust = await TrustStore.load(
        introduce(TrustStore.empty(ownerWebId).data, peer.card, undefined, {
          now,
          defaultLifetimeDays: 365,
        }),
      );
      const lookups = new RegisterLookups({
        config: EMPTY_TRUST_REGISTERS,
        trust,
        identity: { actor: agentWebId, party: ownerWebId },
        now,
      });
      const credential = await signClaim(keys.other, {
        id: "urn:test:fictional-credential",
        issuer,
        claimType: "lender.status",
      });
      const credentialDigest = digestBytes(credential);
      const { scope } = await lookups.receive(async () => {
        await lookups.keySeam.resolveDeclared(CONFIG_ED25519, peer.actorKey.kid);
        await lookups.keySeam.resolve(credential);
      });
      expect([...scope.envelopes]).toEqual([credentialDigest]);
      const receipt = randomUUID();
      const declared = "https://declared.example/owner#id";
      const verified = records({ credentialDigest, onBehalfOf: declared });
      expect(lookups.admission(verified, { ...message, receipt }, scope)).toEqual({
        basis: {
          admission: receipt,
          basis: "pin",
          kid: peer.actorKey.kid,
          actor: digestBytes(peer.identity.actor),
          pinnedParty: digestBytes(peer.identity.party),
          declaredParty: digestBytes(declared),
        },
      });
      expect(
        lookups.admission(
          records({ envelopes: 2, credentialDigest }),
          { ...message, receipt },
          scope,
        ),
      ).toEqual({});
      expect(
        lookups.admission(
          [{ ...verified[0], verificationMaterial: keys.attacker.kid }, ...verified.slice(1)],
          { ...message, receipt },
          scope,
        ),
      ).toEqual({});
    });

    it("applies a declared-party block past an intervening credential verification", async () => {
      const lookups = await resolverFixture();
      const receipt = randomUUID();
      // A signed document: the seam saw no compact envelope.
      expect(
        lookups.admission(
          records({ onBehalfOf: blocked }),
          { ...message, receipt },
          { envelopes: new Set() },
        ),
      ).toEqual({ block: blocked, kid: peer.actorKey.kid });
      // A compact envelope: its own verification decides, never the credential's.
      expect(
        lookups.admission(
          records({ onBehalfOf: blocked }),
          { ...message, receipt },
          { envelopes: new Set([envelopeDigest]) },
        ),
      ).toEqual({ block: blocked, kid: peer.actorKey.kid });
      expect(
        lookups.admission(
          records(),
          { ...message, receipt },
          { envelopes: new Set([envelopeDigest]), accepted: accepted() },
        ),
      ).toEqual({
        basis: expect.objectContaining({
          admission: receipt,
          basis: "register",
          kid: peer.actorKey.kid,
          actor: digestBytes(peer.identity.actor),
          authorities: [digestBytes(ROOT), digestBytes(REGISTER)],
        }),
      });
    });

    it("refuses a signed admission whose envelope attribution is ambiguous while blocks exist", async () => {
      const lookups = await resolverFixture();
      const receipt = randomUUID();
      for (const scope of [
        { envelopes: new Set<string>(), accepted: accepted() },
        { envelopes: new Set([envelopeDigest, digestBytes("another envelope")]) },
      ])
        expect(lookups.admission(records(), { ...message, receipt }, scope)).toMatchObject({
          block: OWN_LIST,
        });
      expect(
        lookups.admission(
          records({ envelopes: 2 }),
          { ...message, receipt },
          { envelopes: new Set([envelopeDigest]), accepted: accepted() },
        ),
      ).toMatchObject({ block: OWN_LIST });
    });
  });

  it("reuses a saved admission only while its own receipt's basis is retained", async () => {
    const receipt = randomUUID();
    const later = randomUUID();
    const basis = (admission: string) => ({
      record: {
        type: TRUST_ADMISSION_EVENT,
        admission,
        basis: "pin",
        kid: peer.actorKey.kid,
        actor: digestBytes(peer.identity.actor),
      },
    });
    const saved = {
      outcome: "admitted" as const,
      messageId: "urn:uuid:fictional-message",
      conversation: "urn:uuid:fictional-conv",
      time: START.toISOString(),
    };
    const stored = new Map<string, typeof saved & { admissionReceipt?: string }>([
      ["a", { ...saved, admissionReceipt: receipt }],
      ["b", saved],
    ]);
    // The first delivery's basis, then a later delivery that reused its message identifiers.
    let retained = [basis(receipt), basis(later)];
    const verdicts = trustedVerdicts(
      {
        get: async (hex) => stored.get(hex),
        put: async () => undefined,
        digests: async () => [...stored.keys()],
      },
      { entries: () => retained as never },
      { stillAdmits: (b) => b !== undefined },
    );
    expect(await verdicts.get("a")).toMatchObject({ outcome: "admitted" });
    // Pruned after the gate has read it: the later delivery's basis never stands in for it.
    retained = [basis(later)];
    expect(await verdicts.get("a")).toEqual({
      outcome: "refused",
      reason: "unknown-key",
      time: saved.time,
    });
    // A verdict with no receipt has no basis of its own.
    expect(await verdicts.get("b")).toMatchObject({ outcome: "refused", reason: "unknown-key" });
  });

  it("stops recalling a live fact once its admission's basis is pruned", async () => {
    const receipt = randomUUID();
    let retained = [
      {
        record: {
          type: TRUST_ADMISSION_EVENT,
          admission: receipt,
          basis: "pin",
          kid: peer.actorKey.kid,
          actor: digestBytes(peer.identity.actor),
        },
      },
    ];
    const runtime = {
      assertHostAgreementSupport() {},
      admittedFacts: ({ isAdmittedReceipt }: { isAdmittedReceipt: (r: string) => boolean }) =>
        isAdmittedReceipt(receipt)
          ? [{ id: "urn:fact:fictional", admittingDelivery: receipt }]
          : [],
    };
    const gate = createGate(
      runtime as never,
      { get: async () => undefined, put: async () => undefined, digests: async () => [] },
      { entries: () => retained as never },
      [],
      now,
      new Set([receipt]),
      undefined,
      false,
      (basis) => basis !== undefined,
    );
    expect(gate.facts()).toEqual([{ id: "urn:fact:fictional" }]);
    retained = [];
    expect(gate.facts()).toEqual([]);
  });

  it("accepts a register-listed recipient only for the operations the operator listed", async () => {
    const o = options();
    for (const operations of [undefined, [OPERATION]]) {
      const lookups = await resolverFixture(operations ? { operations } : {});
      const jws = await signedJws(o);
      const { result } = await lookups.receive(async () => {
        await lookups.keySeam.resolve(jws);
        return {
          listed: recipient(lookups, peer.identity.actor),
          other: recipient(lookups, peer.identity.actor, "urn:op:fictional-transfer"),
          role: recipient(lookups, peer.identity.actor, OPERATION, true),
          blocked: recipient(lookups, blocked),
          unlisted: recipient(lookups, "https://unlisted.example/agent#id"),
        };
      });
      expect(result).toEqual({
        listed: operations ? "accepted" : "no-route",
        other: "no-route",
        role: "no-route",
        blocked: "blocked",
        unlisted: "no-route",
      });
      // Outside the receive, no register answer accepts a recipient.
      expect(recipient(lookups, peer.identity.actor)).toBe("no-route");
    }
  });
});
