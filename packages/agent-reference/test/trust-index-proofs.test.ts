// AUTHORED-BY Codex GPT-6
import { expect, it } from "vitest";
import { DEFAULT_LIMITS } from "../src/core/limits.js";
import { GateMemory } from "../src/gates/common.js";
import { InboundGate } from "../src/gates/inbound.js";
import { signStatement } from "../src/mechanisms/statements.js";
import { TrustStore } from "../src/mechanisms/trust.js";
import { testKey } from "../src/reference/keys.js";
import { signClaim } from "../src/scenarios/common.js";
import { buildIndexLog } from "../src/standins/trusted-index.js";
import { checkIndexReceipt } from "../src/suites/trust-index.js";
import type { TraceEventInput } from "../src/trace/types.js";
import { TrustResolver } from "../src/trust/resolver.js";
import { decodeCompactPayload } from "../src/wire/inspect.js";

it("refuses missing, forged, stale, uncovered, substituted and inconsistent log evidence", async () => {
  const key = await testKey("trust-index/log"),
    source = "urn:index",
    at = "2026-11-13T09:00:00.000Z";
  const input = {
    key,
    source,
    records: ["source-signed record A", "source-signed record B"],
    sources: ["urn:lender-a", "urn:lender-b"],
    register: "urn:register",
    at,
  };
  const log = await buildIndexLog(input);
  const trust = await TrustStore.load({
    version: 1,
    owner: "urn:sam",
    keys: [
      { kid: key.kid, alg: key.alg, publicJwk: key.publicJwk, role: "issuer", subject: source },
    ],
    sourceAuthority: [
      {
        id: "urn:index-policy",
        version: "1",
        source,
        claimTypes: ["index.transparency"],
        subjects: [source],
      },
    ],
  });
  const record = { role: "credential" as const, format: "jws-compact", value: input.records[0]! };
  const receipts = [...log.receipts.values()];
  const verify = (items = receipts, policy = log.policy, time = at) =>
    checkIndexReceipt(record, items, policy, trust, time, "urn:sam-agent", () => {});
  expect(await verify()).toBe(true);
  expect(await verify([])).toBe(false);
  expect(await verify(receipts, { ...log.policy, source: "urn:unaccepted-index" })).toBe(false);
  expect(await verify(receipts, { ...log.policy, register: "urn:other-register" })).toBe(false);
  expect(await verify(receipts, { ...log.policy, sources: ["urn:other-lender"] })).toBe(false);
  expect(await verify(receipts, log.policy, "2026-11-15T09:00:00.000Z")).toBe(false);
  expect(await verify(receipts, log.policy, "2026-11-12T09:00:00.000Z")).toBe(false);
  expect(
    await verify([{ ...receipts[0]!, value: receipts[0]!.value.slice(0, -5) + "AAAAA" }]),
  ).toBe(false);
  expect(
    await checkIndexReceipt(
      { ...record, value: "substituted source bytes" },
      receipts,
      log.policy,
      trust,
      at,
      "urn:sam-agent",
      () => {},
    ),
  ).toBe(false);
  for (const field of ["consistency", "inclusion", "previousHead", "head"]) {
    const value = decodeCompactPayload(receipts[0]!.value);
    value[field] = field === "head" || field === "previousHead" ? "not-a-signed-head" : [];
    const bad = {
      ...receipts[0]!,
      value: await signStatement(key, "awp-index-receipt+jws", value),
    };
    expect(await verify([bad]), field).toBe(false);
  }
  const fork = await buildIndexLog({ ...input, fork: true });
  expect(await verify([...fork.receipts.values()])).toBe(false);
});

it("refuses an intact receipt from a blocked index and records its source lookup", async () => {
  const [indexKey, lenderKey] = await Promise.all([
    testKey("sst-ans.275b/index"),
    testKey("sst-ans.275b/indexed-lender"),
  ]);
  const index = "urn:test:index",
    lender = "urn:test:lender",
    owner = "urn:test:sam";
  const at = "2026-11-13T09:00:00.000Z";
  const item = {
    role: "credential" as const,
    format: "jws-compact",
    value: await signClaim(lenderKey, {
      id: "urn:test:product",
      issuer: lender,
      claimType: "mortgage.product",
      value: {},
    }),
  };
  const log = await buildIndexLog({
    key: indexKey,
    source: index,
    records: [item.value, "other record"],
    sources: [lender],
    register: "urn:test:register",
    at,
  });
  const trust = await TrustStore.load({
    version: 1,
    owner,
    keys: [
      { subject: index, key: indexKey },
      { subject: lender, key: lenderKey },
    ].map(({ subject, key }) => ({
      kid: key.kid,
      alg: key.alg,
      publicJwk: key.publicJwk,
      role: "issuer" as const,
      subject,
    })),
    sourceAuthority: [
      {
        id: "urn:test:index-rule",
        version: "1",
        source: index,
        claimTypes: ["index.transparency"],
        subjects: [index],
      },
      {
        id: "urn:test:lender-rule",
        version: "1",
        source: lender,
        claimTypes: ["mortgage.product"],
        subjects: "any",
      },
    ],
  });
  const events: TraceEventInput[] = [];
  const receipts = [...log.receipts.values()];
  expect(await checkIndexReceipt(item, receipts, log.policy, trust, at, owner, () => {})).toBe(
    true,
  );
  const gate = new InboundGate({
    identity: { actor: owner, party: owner },
    trust,
    limits: DEFAULT_LIMITS,
    now: () => at,
    record: () => {},
    memory: new GateMemory(),
    gate: {
      trustedIndex: log.policy,
      resolver: new TrustResolver({
        principal: "Sam",
        trust,
        ownList: [{ party: index, tasks: [], block: true }],
        name: String,
      }),
      sink: { agent: owner, emit: (e) => events.push(e) },
    },
    agreementTerms: () => undefined,
  });
  expect(
    await gate.claimChecks(
      item,
      undefined,
      {
        task: "urn:test:mortgage",
        carriedBy: index,
        messageEvidence: receipts,
      },
      "source",
      new Map(),
    ),
  ).toBe(false);
  expect(events).toContainEqual(
    expect.objectContaining({
      check: "source",
      verdict: "fail",
      reason: "source-not-authoritative",
      resolution: expect.objectContaining({
        question: expect.stringContaining(index),
        path: [
          { at: "Sam's own list", kind: "own-list", says: "The principal blocked this source." },
        ],
      }),
    }),
  );
  expect(events.map((event) => event.caption)).not.toContainEqual(
    expect.stringContaining("does not verify against its issuer's pinned key"),
  );
});
