// AUTHORED-BY Codex GPT-6.1 Sol
// AUTHORED-BY Codex GPT-6
import { createGuardedFetch, type GuardOptions } from "@jeswr/guarded-fetch";
import { beforeEach, expect, it, vi } from "vitest";
import {
  DirectHttpBinding,
  DirectHttpTransmissionError,
  directHttpRequest,
} from "../src/bindings/direct-http.js";
import { Admission } from "../src/gates/inbound.js";
import {
  actionDigest,
  mandateSchema,
  type OwnerMandate,
  signApproval,
  signMandate,
} from "../src/mechanisms/mandate.js";
import { wireDigest } from "../src/runtime/transmission.js";
import { carriageBytes } from "../src/wire/carriage.js";
import { decodeCompactPayload } from "../src/wire/inspect.js";
import { statusFixture } from "./helpers/mandate-status.js";
import { fixture as proseFixture, plan as prosePlan } from "./helpers/prose-reply.js";
import { controlsFixture, operation, principal, required } from "./helpers/runtime-controls.js";

const transport = vi.hoisted(() => ({
  fetch: vi.fn<NonNullable<GuardOptions["pinningFetch"]>>(),
  lookup: vi.fn<() => Promise<void>>(),
}));
vi.mock("../src/bindings/direct-http-guarded-fetch.js", () => ({
  createDirectHttpGuardedFetch: (options: GuardOptions) =>
    createGuardedFetch({
      ...options,
      pinningFetch: transport.fetch,
      dnsLookup: async () => {
        await transport.lookup();
        return [{ address: "1.1.1.1", family: 4 }];
      },
    }),
}));
beforeEach(() => {
  transport.fetch.mockReset().mockResolvedValue(new Response(null, { status: 202 }));
  transport.lookup.mockReset().mockResolvedValue();
});

it.each([
  "stop",
  "approval",
  "expiry",
  "allowed",
] as const)("checks %s after held DNS, directly at dispatch", async (change) => {
  const f = await controlsFixture(change === "approval", change !== "approval");
  const rt = await f.make();
  const reached = deferred();
  const wait = deferred();
  transport.lookup.mockImplementation(async () => {
    reached.resolve();
    await wait.promise;
  });
  try {
    let step = await f.start(rt);
    if (change === "approval") {
      const pending = required(step.pendingApproval);
      step = await rt.submitApproval(
        await signApproval(f.receiver.ownerKey, {
          type: "OwnerApproval",
          id: "urn:approval:last-check",
          issuer: principal.party,
          actor: principal.actor,
          actionDigest: pending.actionDigest,
          conversation: pending.intent.conversation,
          decision: "approve",
          issuedAt: f.now().toISOString(),
          validUntil: new Date(f.now().getTime() + 1000).toISOString(),
        }),
      );
    }
    const out = required(step.outbound[0]);
    const binding = new DirectHttpBinding(
      {
        receive: rt.receive.bind(rt),
        mayRepeatReply: rt.mayRepeatReply.bind(rt),
        transmit: rt.transmit.bind(rt),
        endpointsFor: () => ["https://peer.example/awp/exchange"],
      },
      { maxEnvelopeBytes: 1024 * 1024 },
    );
    const sending = binding.send(out).catch((error: unknown) => error);
    await reached.promise;
    if (change === "stop") await rt.stop(await f.instruction("stop", 1));
    if (change === "approval") f.advance(1000);
    if (change === "expiry") f.advance(Date.parse(out.message.expiresAt) - f.now().getTime());
    wait.resolve();
    const result = await sending;
    if (change === "allowed") {
      expect(result).toMatchObject({ response: { status: 202 } });
      expect(transport.fetch).toHaveBeenCalledOnce();
      expect(rt.transmissions()).toMatchObject([{ status: "sent", attempts: 1 }]);
    } else {
      expect(result).toBeInstanceOf(DirectHttpTransmissionError);
      expect(result).toMatchObject({
        status: "refused",
        reason:
          change === "stop"
            ? "stopped-by-principal"
            : change === "expiry"
              ? "expired"
              : "not-authorised",
      });
      expect(transport.fetch).not.toHaveBeenCalled();
      expect(rt.transmissions()).toMatchObject([{ status: "not-sent", attempts: 1 }]);
    }
  } finally {
    wait.resolve();
    rt.close();
  }
});

it("retains the mandate-signed 0.2 answer through DNS, including its expiry, and refreshes it next time", async () => {
  const f = await statusFixture();
  const rt = await f.make("sam");
  const reached = deferred();
  const wait = deferred();
  transport.lookup.mockImplementationOnce(async () => {
    reached.resolve();
    await wait.promise;
  });
  try {
    const out = required((await f.propose(rt)).outbound[0]);
    const binding = new DirectHttpBinding(
      {
        receive: rt.receive.bind(rt),
        mayRepeatReply: rt.mayRepeatReply.bind(rt),
        transmit: rt.transmit.bind(rt),
        endpointsFor: () => ["https://peer.example/awp/exchange"],
      },
      { maxEnvelopeBytes: 1024 * 1024 },
    );
    const sending = binding.send(out).catch((error: unknown) => error);
    await Promise.race([
      reached.promise,
      sending.then((result) => {
        expect(result).toEqual("waiting at DNS");
      }),
    ]);
    const reads = f.asked.sam.length;
    f.advance(60_000);
    wait.resolve();
    expect(await sending).toMatchObject({ status: "refused", reason: "lookup-failed" });
    expect(f.asked.sam).toHaveLength(reads);
    expect(transport.fetch).not.toHaveBeenCalled();
    expect(rt.transmissions()).toMatchObject([{ status: "not-sent" }]);
    expect(await binding.send(out)).toMatchObject({ response: { status: 202 } });
    expect(f.asked.sam.length).toBeGreaterThan(reads);
    expect(transport.fetch).toHaveBeenCalledOnce();
  } finally {
    wait.resolve();
    rt.close();
  }
});

it.each([
  "expiry",
  "stop",
] as const)("withholds a reply when %s lands after its first send check", async (change) => {
  const f = await controlsFixture();
  const rt = await f.make();
  try {
    const request = directHttpRequest(carriageBytes(await f.signed(1)));
    const stop = await f.instruction("stop", 1);
    const transmit = rt.transmit.bind(rt);
    let reached = false;
    vi.spyOn(rt, "transmit").mockImplementation((req, io) =>
      transmit(req, {
        ...io,
        send: async (out, lastCheck) => {
          reached = true;
          if (change === "expiry") f.advance(24 * 3600_000);
          else await rt.stop(stop);
          return io.send(out, lastCheck);
        },
      }),
    );
    expect((await new DirectHttpBinding(rt).handle(request)).status).toBe(202);
    expect(reached).toBe(true);
    await vi.waitFor(() => expect(rt.transmissions()).toMatchObject([{ status: "not-sent" }]));
  } finally {
    rt.close();
  }
});

it("withholds a sent challenge on retry after its own deadline", async () => {
  const f = await controlsFixture();
  const rt = await f.make();
  const complete = vi.spyOn(Admission.prototype, "complete").mockResolvedValueOnce({
    ok: false,
    reason: "missing-context",
    detail: "Evidence is incomplete.",
    askMore: true,
  });
  try {
    const wire = await f.signed(1);
    const step = await rt.receive(wire);
    const { message } = required(step.outbound[0]);
    if (message.kind !== "challenge") throw new Error("Expected challenge");
    const request = directHttpRequest(carriageBytes(wire));
    const binding = new DirectHttpBinding(rt);
    expect((await binding.handle(request)).status).toBe(200);
    await vi.waitFor(() => expect(rt.transmissions()).toMatchObject([{ status: "sent" }]));
    expect((await binding.handle(request)).status).toBe(200);
    f.advance(Date.parse(message.body.needs.expiresAt) - f.now().getTime() + 1);
    expect(f.now().getTime()).toBeLessThan(Date.parse(message.expiresAt));
    expect((await binding.handle(request)).status).toBe(202);
  } finally {
    complete.mockRestore();
    rt.close();
  }
});

it.each([
  "mandate expiry",
  "action permission",
])("withholds a saved HTTP reply after %s changes after receive", async (change) => {
  const f = await controlsFixture();
  const original = mandateSchema.parse(
    decodeCompactPayload(required(f.receiver.mandateJws)),
  ) as OwnerMandate;
  const mandate = { ...original, validUntil: new Date(f.now().getTime() + 1000).toISOString() };
  const rt = await f.make({ mandateJws: await signMandate(f.receiver.ownerKey, mandate) });
  try {
    const request = directHttpRequest(carriageBytes(await f.signed(1)));
    const binding = new DirectHttpBinding(rt);
    const first = await binding.handle(request);
    expect(first.status).toBe(200);
    await vi.waitFor(() => expect(rt.transmissions()).toMatchObject([{ status: "sent" }]));
    expect((await binding.handle(request)).body).toEqual(first.body);

    const removed = await signMandate(f.receiver.ownerKey, {
      ...mandate,
      version: mandate.version + 1,
      autonomous: { ...mandate.autonomous, permissions: [] },
    });
    const receive = rt.receive.bind(rt);
    vi.spyOn(rt, "receive").mockImplementationOnce(async (...args) => {
      const result = await receive(...args);
      expect(result.outbound).toHaveLength(1);
      const head = f.ledger.head();
      const counts = [...rt["countedApprovals"]];
      expect(rt.mayRepeatReply(required(result.outbound[0]).id)).toBe(true);
      expect(f.ledger.head()).toEqual(head);
      expect([...rt["countedApprovals"]]).toEqual(counts);
      if (change === "mandate expiry") f.advance(1000);
      else expect(await rt.reloadMandate(removed)).toMatchObject({ ok: true });
      return result;
    });

    const repeat = await binding.handle(request);
    expect(repeat.status).toBe(202);
    expect(repeat.body).toEqual(new Uint8Array());
  } finally {
    rt.close();
  }
});

it("repeats a mandate-signed 0.2 delivery in the HTTP response", async () => {
  const f = await statusFixture();
  const sam = await f.make("sam");
  const bank = await f.make("bank", { trackHandOff: true });
  try {
    const out = required((await f.question(sam)).outbound[0]);
    const request = directHttpRequest(carriageBytes(out.wire));
    const binding = new DirectHttpBinding(bank, { maxEnvelopeBytes: 1024 * 1024 });
    const first = await binding.handle(request);
    expect(first.status).toBe(200);
    await vi.waitFor(() => expect(bank.transmissions()).toMatchObject([{ status: "sent" }]));
    const reads = f.asked.bank.length;
    const repeat = await binding.handle(request);
    expect(f.asked.bank.length).toBeGreaterThan(reads);
    expect(repeat.status).toBe(200);
    expect(repeat.body).toEqual(first.body);
    expect(bank.transmissions()).toMatchObject([{ status: "sent", attempts: 1 }]);
  } finally {
    sam.close();
    bank.close();
  }
});

it.each([
  ["after receive", false],
  ["while saving the attempt", false],
  ["after receive", true],
  ["while saving the attempt", true],
])("withholds a prose reply whose action is prohibited %s (text approved: %s)", async (when, approved) => {
  const f = await proseFixture({ note: approved });
  const rt = f.runtime;
  try {
    const incoming = await f.receive();
    const planned = await rt.sendMessage(required(incoming.conversation), prosePlan(incoming));
    const sent = approved ? await rt.submitApproval(await f.approve(planned)) : planned;
    const out = required(sent.outbound[0]);
    const entry = required(f.store.load().outbox[out.id]);
    expect(entry.approval !== undefined).toBe(approved);
    expect(entry.heldRelease?.rule).toBeUndefined();
    expect(rt["isAuthored"](entry, out.message)).toBe(true);
    const mandate = required(rt["mandate"]).mandate;
    const prohibition = await signMandate(f.receiver.ownerKey, {
      ...mandate,
      version: mandate.version + 1,
      autonomous: {
        ...mandate.autonomous,
        prohibitions: [
          {
            type: "prohibition",
            action: "use",
            target: operation.id,
            constraints: [
              {
                leftOperand: "dateTime",
                operator: "gteq",
                rightOperand: new Date(f.now().getTime() + 1000).toISOString(),
              },
            ],
          },
        ],
      },
    });
    expect(await rt.reloadMandate(prohibition)).toMatchObject({ ok: true });

    if (when === "after receive") {
      const request = directHttpRequest(carriageBytes(await f.signed(1)));
      const binding = new DirectHttpBinding(rt);
      expect((await binding.handle(request)).status).toBe(200);
      await vi.waitFor(() => expect(rt.transmissions()).toMatchObject([{ status: "sent" }]));
      const receive = rt.receive.bind(rt);
      vi.spyOn(rt, "receive").mockImplementationOnce(async (...args) => {
        const result = await receive(...args);
        expect(result.outbound.map(({ id }) => id)).toEqual([out.id]);
        f.advance(1000);
        return result;
      });
      expect(await binding.handle(request)).toMatchObject({ status: 202, body: new Uint8Array() });
    } else {
      const save = f.store.save.bind(f.store);
      let attempted = false;
      using saving = vi.spyOn(f.store, "save").mockImplementation((state) => {
        save(state);
        if (!attempted && state.transmissions[out.id]?.status === "attempting") {
          attempted = true;
          f.advance(1000);
        }
      });
      const send = vi.fn(async () => ({ outcome: "accepted" as const, providerRef: "prose" }));
      expect(
        await rt.transmit(
          {
            messageId: out.id,
            binding: "test",
            externalId: "prose",
            wireDigest: wireDigest(out.wire),
          },
          { send },
        ),
      ).toMatchObject({ status: "refused", reason: "not-authorised" });
      expect(attempted).toBe(true);
      expect(send).not.toHaveBeenCalled();
    }
  } finally {
    rt.close();
  }
});

it("preserves the order of counted approvals when checking a saved reply", async () => {
  const f = await controlsFixture();
  const rt = await f.make();
  try {
    const out = required((await rt.receive(await f.signed(1))).outbound[0]);
    const intent = required(f.store.load().outbox[out.id]?.intent);
    const approvals = rt["countedApprovals"];
    approvals.set(actionDigest(intent), { ids: new Set(["urn:approval:first"]), about: {} });
    approvals.set("other-action", { ids: new Set(["urn:approval:second"]), about: {} });
    const before = [...approvals];
    expect(rt.mayRepeatReply(out.id)).toBe(true);
    expect([...rt["countedApprovals"]]).toEqual(before);
  } finally {
    rt.close();
  }
});

it("writes the HTTP reply in the same turn as the last check", async () => {
  const f = await controlsFixture();
  const rt = await f.make();
  let afterCheck = false;
  const transmit = rt.transmit.bind(rt);
  vi.spyOn(rt, "transmit").mockImplementation((req, io) =>
    transmit(req, {
      ...io,
      send: (out, lastCheck) =>
        io.send(out, () => {
          lastCheck();
          queueMicrotask(() => {
            afterCheck = true;
          });
        }),
    }),
  );
  const write = vi.fn(() => expect(afterCheck).toBe(false));
  try {
    const request = directHttpRequest(carriageBytes(await f.signed(1)));
    const binding = new DirectHttpBinding(rt);
    const response = await binding.handleBody(request, async () => request.body, 1000, write);
    expect(response.status).toBe(200);
    expect(write).toHaveBeenCalledExactlyOnceWith(response);
    await vi.waitFor(() => expect(rt.transmissions()).toMatchObject([{ status: "sent" }]));
  } finally {
    rt.close();
  }
});

function deferred() {
  let resolve = () => {};
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

it("records a late DNS refusal after the runtime send timed out as not sent", async () => {
  const f = await controlsFixture();
  const rt = await f.make({ effectTimeoutMs: 20 });
  const wait = deferred();
  transport.lookup.mockImplementationOnce(() => wait.promise);
  try {
    const out = required((await f.start(rt)).outbound[0]);
    const binding = new DirectHttpBinding({
      receive: rt.receive.bind(rt),
      mayRepeatReply: rt.mayRepeatReply.bind(rt),
      transmit: rt.transmit.bind(rt),
      endpointsFor: () => ["https://peer.example/awp/exchange"],
    });
    await expect(binding.send(out)).rejects.toMatchObject({ status: "uncertain" });
    f.advance(Date.parse(out.message.expiresAt) - f.now().getTime());
    wait.resolve();
    await vi.waitFor(() => expect(rt.transmissions()).toMatchObject([{ status: "not-sent" }]));
    expect(transport.fetch).not.toHaveBeenCalled();
    expect(f.ledger.entries().map(({ record }) => record)).toContainEqual(
      expect.objectContaining({ type: "transmission-refused", reason: "expired" }),
    );
  } finally {
    wait.resolve();
    rt.close();
  }
});

it("fences a caller-supplied exchange immediately before calling it", async () => {
  const f = await controlsFixture();
  const rt = await f.make();
  const exchange = vi.fn(async () => ({
    status: 202,
    headers: { "content-length": "0" },
    body: new Uint8Array(),
  }));
  try {
    const out = required((await f.start(rt)).outbound[0]);
    const binding = new DirectHttpBinding(
      {
        receive: rt.receive.bind(rt),
        mayRepeatReply: rt.mayRepeatReply.bind(rt),
        endpointsFor: () => ["https://peer.example/awp/exchange"],
        transmit: (req, io) =>
          rt.transmit(req, {
            ...io,
            send: (outbound, lastCheck) => {
              f.advance(Date.parse(outbound.message.expiresAt) - f.now().getTime());
              return io.send(outbound, lastCheck);
            },
          }),
      },
      { exchange },
    );
    await expect(binding.send(out)).rejects.toMatchObject({ status: "refused", reason: "expired" });
    expect(exchange).not.toHaveBeenCalled();
    expect(rt.transmissions()).toMatchObject([{ status: "not-sent", attempts: 1 }]);
  } finally {
    rt.close();
  }
});

it.each([
  "save",
  "DNS",
] as const)("refuses a condition that lapses during %s without recording from the check", async (where) => {
  const f = await controlsFixture();
  let holds = true;
  const rt = await f.make({
    handlers: [
      {
        ...f.handler,
        onInvoke: (ctx) => ({
          ...f.onInvoke(ctx),
          conditions: [{ kind: "subscription", ref: {} }],
        }),
      },
    ],
    disclosureChecks: {
      subscription: () => (holds ? { ok: true } : { ok: false, reason: "subscription lapsed" }),
    },
  });
  try {
    const out = required((await rt.receive(await f.signed(1))).outbound[0]);
    const save = f.store.save.bind(f.store);
    if (where === "save")
      vi.spyOn(f.store, "save").mockImplementation((state) => {
        save(state);
        if (state.transmissions[out.id]?.status === "attempting") holds = false;
      });
    else
      transport.lookup.mockImplementationOnce(async () => {
        holds = false;
      });
    const binding = new DirectHttpBinding({
      receive: rt.receive.bind(rt),
      transmit: rt.transmit.bind(rt),
      mayRepeatReply: rt.mayRepeatReply.bind(rt),
      endpointsFor: () => ["https://peer.example/awp/exchange"],
    });
    await expect(binding.send(out)).rejects.toMatchObject({
      status: "refused",
      reason: "condition-failed",
      detail: "subscription: subscription lapsed",
    });
    expect(transport.fetch).not.toHaveBeenCalled();
    expect(rt.transmissions()).toMatchObject([{ status: "not-sent" }]);
  } finally {
    rt.close();
  }
});
