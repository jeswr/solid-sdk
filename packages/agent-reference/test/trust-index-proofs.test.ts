// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-36 / sst-ans.275d)
import { expect, it } from "vitest";
import { digestOf } from "../src/core/canonical.js";
import { DEFAULT_LIMITS } from "../src/core/limits.js";
import { GateMemory } from "../src/gates/common.js";
import { InboundGate } from "../src/gates/inbound.js";
import { signStatement, TYP } from "../src/mechanisms/statements.js";
import { TrustStore } from "../src/mechanisms/trust.js";
import { testKey } from "../src/reference/keys.js";
import { buildIndexLog } from "../src/standins/trusted-index.js";
import { checkIndexReceipt } from "../src/suites/trust-index.js";
import { messageSubject } from "../src/trace/gate-subject.js";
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

it("attributes receipt and index authority failures to the index after verifying the lender", async () => {
  const owner = "urn:sam";
  const lender = "urn:lender";
  const index = "urn:index";
  const at = "2026-11-13T09:00:00.000Z";
  const [lenderKey, indexKey] = await Promise.all([
    testKey("trust-index/lender"),
    testKey("trust-index/publisher"),
  ]);
  const pin = (key: typeof lenderKey, subject: string) => ({
    kid: key.kid,
    alg: key.alg,
    publicJwk: key.publicJwk,
    role: "issuer" as const,
    subject,
  });
  const trust = await TrustStore.load({
    version: 1,
    owner,
    keys: [pin(lenderKey, lender), pin(indexKey, index)],
    sourceAuthority: [
      {
        id: "urn:lender-policy",
        version: "1",
        source: lender,
        claimTypes: ["mortgage.product"],
        subjects: [lender],
      },
      {
        id: "urn:index-policy",
        version: "1",
        source: index,
        claimTypes: ["index.transparency"],
        subjects: [index],
      },
    ],
  });
  const product = {
    role: "credential" as const,
    format: "jws-compact",
    value: await signStatement(lenderKey, TYP.statement, {
      id: "urn:product",
      issuer: lender,
      subject: lender,
      claimType: "mortgage.product",
      method: "recorded-by-authority",
      asOf: at,
      value: "Mortgage product",
    }),
  };
  const log = await buildIndexLog({
    key: indexKey,
    source: index,
    records: [product.value],
    sources: [lender],
    register: "urn:register",
    at,
  });
  const receipts = [...log.receipts.values()];
  const check = async (withReceipt: boolean, blocked: boolean, outsideScope = false) => {
    const events: TraceEventInput[] = [];
    const gate = new InboundGate({
      identity: { actor: owner },
      trust,
      limits: DEFAULT_LIMITS,
      now: () => at,
      record: () => {},
      memory: new GateMemory(),
      agreementTerms: () => undefined,
      gate: {
        resolver: new TrustResolver({
          principal: "Sam",
          trust,
          name: String,
          ownList: blocked ? [{ party: index, tasks: [], block: true }] : [],
          ownListOnly: outsideScope,
        }),
        ...(outsideScope ? {} : { trustedIndex: log.policy }),
        sink: { agent: owner, emit: (event) => events.push(event) },
      },
    });
    const accepted = await gate.claimChecks(
      messageSubject(digestOf(receipts), "message-object"),
      outsideScope
        ? {
            ...product,
            value: await signStatement(lenderKey, TYP.statement, {
              ...decodeCompactPayload(product.value),
              claimType: "lender.other",
            }),
          }
        : product,
      lender,
      {
        task: "urn:task",
        carriedBy: outsideScope ? lender : index,
        messageEvidence: withReceipt ? receipts : [],
      },
      "source",
      new Map(),
    );
    return { accepted, events };
  };
  const outside = await check(false, false, true);
  expect(outside.accepted).toBe(false);
  expect(outside.events.some((event) => event.kind === "ask-principal")).toBe(false);
  expect(outside.events).toContainEqual(
    expect.objectContaining({
      check: "source",
      verdict: "fail",
      reason: "source-not-authoritative",
    }),
  );
  expect((await check(true, false)).accepted).toBe(true);
  const missing = await check(false, false);
  expect(missing.accepted).toBe(false);
  expect(missing.events).toContainEqual(
    expect.objectContaining({
      check: "source",
      verdict: "fail",
      reason: "evidence-invalid",
      caption: expect.stringContaining("The index receipt"),
    }),
  );
  const blocked = await check(true, true);
  expect(blocked.accepted).toBe(false);
  expect(blocked.events).toContainEqual(
    expect.objectContaining({
      check: "source",
      verdict: "fail",
      reason: "source-not-authoritative",
      caption: expect.stringContaining("blocked index"),
      resolution: {
        question: expect.stringContaining(index),
        answer: "Blocked.",
        path: [{ at: "Sam's own list", kind: "own-list", says: `${index} is blocked.` }],
      },
    }),
  );
  for (const { events } of [missing, blocked])
    expect(events.some((event) => event.caption.includes("against its issuer's pinned key"))).toBe(
      false,
    );
});
