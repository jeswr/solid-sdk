// AUTHORED-BY Codex GPT-6.2 Sol
import { encodeEnvelope, readEnvelope } from "@jeswr/agent-channels";
import { CONFIG_ED25519, PILOT_PROFILE } from "@jeswr/agent-reference";
import { Cast, craftSigned, mandateOf } from "@jeswr/agent-reference/scenarios/common";
import { BASELINE } from "@jeswr/agent-reference/suites/baseline";
import { describe, expect, it, vi } from "vitest";
import { createGate, inboundDecision, type StoredVerdict, storedVerdict } from "../src/gate.js";

it.each([
  false,
  true,
])("checks the accepted agreement configuration before reading the ledger (0.2: %s)", async (unsupported) => {
  const now = () => new Date("2026-10-19T08:00:00Z");
  const cast = new Cast(now);
  await cast.add(
    { name: "gate", actor: "urn:test:gate", party: "urn:test:owner" },
    mandateOf("deny-all", []),
    [],
  );
  const { runtime, ledger } = await cast.runtime("gate", [], [], [CONFIG_ED25519], {
    gates: {
      configuration: BASELINE,
      configurations: {
        [CONFIG_ED25519]: { ...BASELINE, versions: { commitments: unsupported ? "0.2" : "0.1" } },
      },
    },
  });
  const entries = vi.spyOn(ledger, "entries");
  const open = () =>
    createGate(
      runtime,
      {
        get: async () => undefined,
        put: async () => {},
        digests: async () => [],
      },
      ledger,
      [],
      now,
    );
  if (unsupported) {
    expect(open).toThrow("This host does not support version 0.2 of the agreement rules yet.");
    expect(entries).not.toHaveBeenCalled();
    runtime.close();
  } else {
    await open().close();
  }
});

describe("W17 signed-message compatibility", () => {
  it("admits a reference-signed describe message recovered from the W17 carrier", async () => {
    const now = () => new Date("2026-10-19T08:00:00Z");
    const cast = new Cast(now);
    const denyAll = mandateOf("deny-all", []);
    const peer = await cast.add(
      {
        name: "peer",
        actor: "https://peer.example/agent#id",
        party: "https://peer.example/owner#id",
      },
      denyAll,
      [],
    );
    const receiver = await cast.add(
      {
        name: "receiver",
        actor: "https://receiver.example/agent#id",
        party: "https://receiver.example/owner#id",
      },
      denyAll,
      [],
    );
    cast.pin("receiver", "peer");
    const { runtime } = await cast.runtime("receiver", []);
    try {
      const message = {
        profile: PILOT_PROFILE,
        configuration: CONFIG_ED25519,
        id: "urn:uuid:00000000-0000-4000-8000-000000000001",
        conversation: "urn:uuid:00000000-0000-4000-8000-100000000001",
        kind: "describe",
        from: { actor: peer.identity.actor },
        to: { actor: receiver.identity.actor },
        createdAt: now().toISOString(),
        expiresAt: new Date(now().getTime() + 3_600_000).toISOString(),
        body: {},
      };
      const wire = await craftSigned(peer, message);
      const carrier = encodeEnvelope(wire.jws);
      const { compactJws } = readEnvelope(carrier);
      expect(compactJws).toBe(wire.jws);

      const step = await runtime.receive(
        { format: wire.format, jws: compactJws },
        { binding: "direct" },
      );
      expect({
        disposition: step.disposition,
        reason: step.reason,
        detail: step.detail,
        messageId: step.messageId,
      }).toEqual({
        disposition: "accepted",
        reason: undefined,
        detail: undefined,
        messageId: message.id,
      });
    } finally {
      await runtime.close();
    }
  });
});

it("requires a positive inbound admission even when the protocol result is accepted", async () => {
  let verdict: StoredVerdict | undefined;
  const gate = createGate(
    {
      identity: { actor: "urn:actor:fixture", party: "urn:party:fixture" },
      assertHostAgreementSupport: vi.fn(),
      recordHead: vi.fn(),
      witnessRecordHead: vi.fn(),
      receive: async () => ({
        disposition: "accepted",
        messageId: "urn:test:message",
        conversation: "urn:test:conversation",
        outbound: [],
        decisions: [],
      }),
      commitBindingEvent: vi.fn(),
      admittedFacts: () => [],
      publicKeys: () => [],
      close: vi.fn(),
    },
    {
      get: async () => verdict,
      put: async (_hex, next) => {
        verdict = next;
      },
      digests: async () => [],
    },
    { entries: () => [] },
    [],
    () => new Date("2026-10-19T08:00:00Z"),
  );
  expect(
    await gate.check({
      binding: "direct",
      account: "fixture",
      message: {
        channel: "direct",
        textBody: "",
        signals: {},
        rawSha256: "a".repeat(64),
        rawByteLength: 0,
        rawMediaType: "application/json",
        warnings: [],
        jsonLdBlocks: [encodeEnvelope("a.b.c")],
      },
    }),
  ).toMatchObject({ outcome: "refused", reason: "indeterminate" });
});

it("keeps a refusal for the sender's rate only until the window ends", async () => {
  const stored = new Map<string, StoredVerdict>();
  let at = Date.parse("2026-10-19T08:00:00Z");
  const now = () => new Date(at);
  const step = { outbound: [], decisions: [] };
  const receive = vi
    .fn()
    .mockImplementationOnce(async () => ({
      ...step,
      disposition: "rejected",
      reason: "bounds-exceeded",
      retryAfter: "2026-10-19T08:01:00.000Z",
    }))
    .mockImplementation(async () => ({
      ...step,
      disposition: "accepted",
      admitted: true,
      messageId: "urn:test:message",
      conversation: "urn:test:conversation",
    }));
  const gate = createGate(
    {
      identity: { actor: "urn:actor:fixture", party: "urn:party:fixture" },
      assertHostAgreementSupport: vi.fn(),
      recordHead: vi.fn(),
      witnessRecordHead: vi.fn(),
      receive,
      commitBindingEvent: vi.fn(),
      admittedFacts: () => [],
      publicKeys: () => [],
      close: vi.fn(),
    },
    {
      get: async (hex) => stored.get(hex),
      put: async (hex, next) => {
        stored.set(hex, storedVerdict.parse(next));
      },
      digests: async () => [],
    },
    { entries: () => [] },
    [],
    now,
  );
  const send = () =>
    gate.check({
      binding: "direct",
      account: "fixture",
      message: {
        channel: "direct",
        textBody: "",
        signals: {},
        rawSha256: "a".repeat(64),
        rawByteLength: 0,
        rawMediaType: "application/json",
        warnings: [],
        jsonLdBlocks: [encodeEnvelope("a.b.c")],
      },
    });
  const refusal = {
    outcome: "refused",
    reason: "bounds-exceeded",
    digest: `sha-256:${"a".repeat(64)}`,
  };
  expect(await send()).toEqual(refusal);
  // Sending it again and again within the window costs no further check.
  at += 59_999;
  expect(await send()).toEqual(refusal);
  expect(receive).toHaveBeenCalledTimes(1);
  at += 1;
  expect(await send()).toMatchObject({ outcome: "admitted", messageId: "urn:test:message" });
  expect(await send()).toMatchObject({ outcome: "admitted", messageId: "urn:test:message" });
  expect(receive).toHaveBeenCalledTimes(2);
});

it("gives a peer the code that is meant for it, not the owner's own reason", () => {
  for (const disposition of ["accepted", "rejected"] as const)
    expect(
      inboundDecision({
        disposition,
        reason: "limit-exceeded",
        peerReason: "not-authorised",
        outbound: [],
        decisions: [],
      }),
    ).toEqual({ outcome: "refused", reason: "not-authorised" });
});
