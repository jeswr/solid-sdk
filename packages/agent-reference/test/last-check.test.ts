// AUTHORED-BY Codex GPT-6.1 Sol
// AUTHORED-BY Claude Opus 5.6
import { expect, it, vi } from "vitest";
import { DirectHttpBinding, directHttpRequest } from "../src/bindings/direct-http.js";
import { Admission } from "../src/gates/inbound.js";
import { CONFIG_ED25519 } from "../src/profile/configurations.js";
import {
  respondWithReplies,
  TransmissionLastCheckError,
  wireDigest,
} from "../src/runtime/transmission.js";
import type { RuntimeState } from "../src/store/state.js";
import { carriageBytes } from "../src/wire/carriage.js";
import {
  controlsFixture,
  operation,
  pausePoint,
  required,
  sender,
} from "./helpers/runtime-controls.js";

it.each([
  "throw",
  "wrap",
  "reject",
] as const)("records a last-check refusal even when send handles it by %s", async (mode) => {
  const f = await controlsFixture();
  const rt = await f.make();
  try {
    const out = required((await f.start(rt)).outbound[0]);
    const dispatched = vi.fn();
    const result = await rt.transmit(
      { messageId: out.id, binding: "test", externalId: "test", wireDigest: wireDigest(out.wire) },
      {
        send: async (_, lastCheck) => {
          await rt.stop(await f.instruction("stop", 1));
          try {
            lastCheck();
          } catch (error) {
            expect(error).toBeInstanceOf(TransmissionLastCheckError);
            if (mode === "throw") throw error;
            if (mode === "wrap") throw new Error("wrapped", { cause: error });
            return { outcome: "rejected", detail: "binding hid the reason" };
          }
          dispatched();
          return { outcome: "accepted", providerRef: "test" };
        },
      },
    );
    expect(result).toMatchObject({ status: "refused", reason: "stopped-by-principal" });
    expect(dispatched).not.toHaveBeenCalled();
    expect(rt.transmissions()).toMatchObject([{ status: "not-sent" }]);
    expect(f.ledger.entries().some(({ record }) => record.type === "transmission-refused")).toBe(
      true,
    );
  } finally {
    rt.close();
  }
});

it("keeps refusing an unsent attempt after its disclosure condition recovers", async () => {
  const f = await controlsFixture();
  let holds = true;
  const rt = await f.make({
    disclosureChecks: {
      available: () => (holds ? { ok: true } : { ok: false, reason: "unavailable" }),
    },
  });
  try {
    const out = required(
      (
        await rt.startInvocation({
          peer: sender,
          operation,
          input: {},
          basis: { kind: "public" },
          models: [],
          configuration: CONFIG_ED25519,
          discover: false,
          conditions: [{ kind: "available", ref: {} }],
        })
      ).outbound[0],
    );
    const provider = vi.fn(() => ({ outcome: "accepted" as const, providerRef: "test" }));
    const refusals: unknown[] = [];
    const result = await rt.transmit(
      { messageId: out.id, binding: "test", externalId: "test", wireDigest: wireDigest(out.wire) },
      {
        send: async (_, lastCheck) => {
          holds = false;
          try {
            lastCheck();
          } catch (error) {
            refusals.push(error);
          }
          holds = true;
          try {
            lastCheck();
          } catch (error) {
            refusals.push(error);
            throw error;
          }
          return provider();
        },
      },
    );
    expect(refusals).toHaveLength(2);
    expect(refusals[0]).toBeInstanceOf(TransmissionLastCheckError);
    expect(refusals[1]).toBe(refusals[0]);
    expect(provider).not.toHaveBeenCalled();
    expect(result).toMatchObject({ status: "refused", reason: "condition-failed" });
    expect(rt.transmissions()).toMatchObject([{ status: "not-sent", unsent: 1, unsentAttempt: 1 }]);
  } finally {
    rt.close();
  }
});

it.each([
  "accepted",
  "rejected",
  "throw",
] as const)("keeps the provider outcome after a successful check (%s)", async (outcome) => {
  const f = await controlsFixture();
  const rt = await f.make();
  try {
    const out = required((await f.start(rt)).outbound[0]);
    const reached: string[] = [];
    let returned: unknown;
    const result = await rt.transmit(
      { messageId: out.id, binding: "test", externalId: "test", wireDigest: wireDigest(out.wire) },
      {
        send: async (_, lastCheck) => {
          lastCheck();
          reached.push("first check");
          await rt.stop(await f.instruction("stop", 1));
          expect(lastCheck).toThrow(TransmissionLastCheckError);
          reached.push("second check");
          if (outcome === "throw") throw new Error("lost reply");
          const answer =
            outcome === "accepted"
              ? { outcome, providerRef: "test" }
              : { outcome, detail: "rejected" };
          returned = answer;
          return answer;
        },
      },
    );
    expect(reached).toEqual(["first check", "second check"]);
    expect(returned).toEqual(
      outcome === "throw"
        ? undefined
        : outcome === "accepted"
          ? { outcome, providerRef: "test" }
          : { outcome, detail: "rejected" },
    );
    expect(result.status).toBe(
      outcome === "accepted" ? "sent" : outcome === "rejected" ? "not-sent" : "uncertain",
    );
  } finally {
    rt.close();
  }
});

it("keeps an accepted outcome even if the only last check refused", async () => {
  const f = await controlsFixture();
  const rt = await f.make();
  try {
    const out = required((await f.start(rt)).outbound[0]);
    expect(
      await rt.transmit(
        {
          messageId: out.id,
          binding: "test",
          externalId: "test",
          wireDigest: wireDigest(out.wire),
        },
        {
          send: async (_, lastCheck) => {
            f.advance(Date.parse(out.message.expiresAt) - f.now().getTime());
            expect(lastCheck).toThrow(TransmissionLastCheckError);
            return { outcome: "accepted", providerRef: "test" };
          },
        },
      ),
    ).toMatchObject({ status: "sent" });
  } finally {
    rt.close();
  }
});

it("a resend refused at the fence leaves the earlier attempt unresolved", async () => {
  const f = await controlsFixture();
  const rt = await f.make({ retention: { closedRetentionMs: 0 } });
  try {
    const out = required((await f.start(rt)).outbound[0]);
    const req = {
      messageId: out.id,
      binding: "test",
      externalId: "test",
      wireDigest: wireDigest(out.wire),
    };
    expect(
      (
        await rt.transmit(req, {
          send: async () => {
            throw new Error("lost");
          },
        })
      ).status,
    ).toBe("uncertain");
    expect(
      await rt.transmit(req, {
        idempotentResend: true,
        send: async (_, lastCheck) => {
          f.advance(Date.parse(out.message.expiresAt) - f.now().getTime());
          lastCheck();
          return { outcome: "accepted", providerRef: "test" };
        },
      }),
    ).toMatchObject({ status: "refused", reason: "expired" });
    f.advance(1);
    await rt.compact();
    expect(rt.transmissions()).toMatchObject([{ status: "uncertain", attempts: 2 }]);
  } finally {
    rt.close();
  }
});

it.each([
  ["first send, refused late", false, false],
  ["resend, refused late", true, false],
  ["resend, refused before the time-out", true, true],
] as const)("settles a timed-out preparation as definitely unsent (%s)", async (_, resend, early) => {
  const f = await controlsFixture();
  const rt = await f.make({ effectTimeoutMs: 20 });
  const wait = deferred();
  try {
    const out = required((await f.start(rt)).outbound[0]);
    const req = {
      messageId: out.id,
      binding: "test",
      externalId: "test",
      wireDigest: wireDigest(out.wire),
    };
    if (resend)
      await rt.transmit(req, {
        send: async () => {
          throw new Error("lost");
        },
      });
    const expire = () => f.advance(Date.parse(out.message.expiresAt) - f.now().getTime());
    const result = await rt.transmit(req, {
      idempotentResend: true,
      send: async (_, lastCheck) => {
        if (early) expire();
        else await wait.promise;
        try {
          lastCheck();
        } finally {
          // The time-out then sees the refusal before the send promise settles.
          if (early) await wait.promise;
        }
        return { outcome: "accepted", providerRef: "test" };
      },
    });
    expect(result.status).toBe(early ? "refused" : "uncertain");
    if (!early) expire();
    wait.resolve();
    // Let the send promise queue its late settlement before the checkpoint.
    await new Promise<void>((resolve) => setImmediate(resolve));
    await rt.checkpoint();
    expect(f.ledger.entries().map(({ record }) => record)).toContainEqual(
      expect.objectContaining({ type: "transmission-refused", reason: "expired" }),
    );
    expect(rt.transmissions()).toMatchObject([
      { status: resend ? "uncertain" : "not-sent", attempts: resend ? 2 : 1, unsent: 1 },
    ]);
  } finally {
    wait.resolve();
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

it.each([
  false,
  true,
])("a closed runtime keeps an unrecorded acceptance uncertain (%s)", async (accepted) => {
  const f = await controlsFixture();
  const rt = await f.make();
  try {
    const out = required((await f.start(rt)).outbound[0]);
    const save = vi.spyOn(f.store, "save");
    let checked = false;
    let returned: unknown;
    const result = await rt.transmit(
      { messageId: out.id, binding: "test", externalId: "test", wireDigest: wireDigest(out.wire) },
      {
        send: async (_, lastCheck) => {
          rt.close();
          save.mockClear();
          try {
            lastCheck();
          } catch (error) {
            expect(error).toBeInstanceOf(TransmissionLastCheckError);
            checked = true;
            if (!accepted) throw error;
          }
          checked = true;
          const answer = { outcome: "accepted" as const, providerRef: "test" };
          returned = answer;
          return answer;
        },
      },
    );
    expect(checked).toBe(true);
    expect(returned).toEqual(accepted ? { outcome: "accepted", providerRef: "test" } : undefined);
    expect(result).toMatchObject(
      accepted
        ? { status: "uncertain", detail: "the runtime closed before the outcome was recorded" }
        : { status: "refused", reason: "unknown-message" },
    );
    expect(save).not.toHaveBeenCalled();
    expect(f.store.load().transmissions[out.id]?.status).toBe("attempting");
  } finally {
    rt.close();
  }
});

it("rejects an outbox entry replaced during transport preparation", async () => {
  const f = await controlsFixture();
  const rt = await f.make();
  try {
    const out = required((await f.start(rt)).outbound[0]);
    const dispatch = vi.fn();
    expect(
      await rt.transmit(
        {
          messageId: out.id,
          binding: "test",
          externalId: "test",
          wireDigest: wireDigest(out.wire),
        },
        {
          send: async (_, lastCheck) => {
            const state = (rt as unknown as { state: RuntimeState }).state;
            state.outbox[out.id] = { ...required(state.outbox[out.id]) };
            lastCheck();
            dispatch();
            return { outcome: "accepted", providerRef: "test" };
          },
        },
      ),
    ).toMatchObject({ status: "refused", reason: "unknown-message" });
    expect(dispatch).not.toHaveBeenCalled();
    expect(rt.transmissions()).toMatchObject([{ status: "not-sent" }]);
  } finally {
    rt.close();
  }
});

it.each([
  ["its window has ended", "expired"],
  ["another challenge is open", "protocol-violation"],
] as const)("doesn't send a saved challenge when %s before the last check", async (when, reason) => {
  const f = await controlsFixture();
  const rt = await f.make();
  const complete = vi.spyOn(Admission.prototype, "complete").mockResolvedValueOnce({
    ok: false,
    reason: "missing-context",
    detail: "Evidence is incomplete.",
    askMore: true,
  });
  try {
    const out = required((await rt.receive(await f.signed(1))).outbound[0]);
    const { message } = out;
    if (message.kind !== "challenge") throw new Error("Expected challenge");
    expect(rt.undeliveredOutbound().map(({ id }) => id)).toEqual([out.id]);
    const dispatched = vi.fn();
    const result = await rt.transmit(
      { messageId: out.id, binding: "test", externalId: "test", wireDigest: wireDigest(out.wire) },
      {
        send: async (_, lastCheck) => {
          if (reason === "expired")
            f.advance(Date.parse(message.body.needs.expiresAt) - f.now().getTime());
          else {
            const conversation = required(rt["state"].conversations[message.conversation]);
            const { challenge } = conversation;
            rt["state"].conversations[message.conversation] = {
              ...conversation,
              challenge: { ...required(challenge), id: "urn:test:later-challenge" },
            };
          }
          lastCheck();
          dispatched();
          return { outcome: "accepted", providerRef: "test" };
        },
      },
    );
    expect(f.now().getTime()).toBeLessThan(Date.parse(message.expiresAt));
    expect(result).toMatchObject({ status: "refused", reason });
    expect(dispatched).not.toHaveBeenCalled();
    expect(rt.transmissions()).toMatchObject([{ status: "not-sent" }]);
    const rows = f.ledger.entries().map(({ record }) => record);
    expect(
      rows.filter((row) => row.type === "gate-decision" && row.outcome === "stop"),
    ).toMatchObject([{ reason }]);
    expect(rows.filter(({ type }) => type === "transmission-refused")).toHaveLength(1);
    expect(rt.undeliveredOutbound()).toEqual([]);
    expect(rt.mayRepeatReply(out.id)).toBe(false);
  } finally {
    complete.mockRestore();
    rt.close();
  }
});

it.each([
  "nothing",
  "its request is still remembered",
  "a try has no known outcome",
] as const)("makes room after an unsent challenge has ended, unless %s", async (kept) => {
  const f = await controlsFixture();
  const rt = await f.make({
    retention: {
      maxClosedConversations: 0,
      closedRetentionMs: 0,
      maxRetainedConversations: 1,
    },
  });
  using _incomplete = vi.spyOn(Admission.prototype, "complete").mockResolvedValueOnce({
    ok: false,
    reason: "missing-context",
    detail: "Evidence is incomplete.",
    askMore: true,
  });
  try {
    const out = required((await rt.receive(await f.signed(1))).outbound[0]);
    if (out.message.kind !== "challenge") throw new Error("Expected challenge");
    const end = Date.parse(out.message.body.needs.expiresAt);
    const uncertain = kept === "a try has no known outcome";
    await rt.transmit(
      { messageId: out.id, binding: "test", externalId: "test", wireDigest: wireDigest(out.wire) },
      {
        send: async (_, lastCheck) => {
          if (!uncertain) f.advance(end - f.now().getTime());
          lastCheck();
          throw new Error("no answer");
        },
      },
    );
    expect(rt.transmissions()).toMatchObject([{ status: uncertain ? "uncertain" : "not-sent" }]);
    rt["closeLocally"](out.conversation, "refused", "closed for the test");
    if (kept !== "its request is still remembered") f.advance(3 * 3600_000);
    const next = await rt.receive(await f.signed(2));
    if (kept === "nothing") expect(next.reason).not.toBe("capacity");
    else expect(next).toMatchObject({ disposition: "rejected", reason: "capacity" });
    expect(!!rt.conversation(out.conversation)).toBe(kept !== "nothing");
  } finally {
    rt.close();
  }
});

it.each([
  ["nothing", undefined],
  ["its time is over", "expired"],
  ["its exchange has ended", "protocol-violation"],
] as const)("records why a repeated challenge stays out of a response: %s", async (ends, reason) => {
  const f = await controlsFixture();
  const rt = await f.make();
  using _incomplete = vi.spyOn(Admission.prototype, "complete").mockResolvedValueOnce({
    ok: false,
    reason: "missing-context",
    detail: "Evidence is incomplete.",
    askMore: true,
  });
  try {
    const out = required((await rt.receive(await f.signed(1))).outbound[0]);
    const { message } = out;
    if (message.kind !== "challenge") throw new Error("Expected challenge");
    const request = {
      messageId: out.id,
      binding: "test",
      externalId: "test",
      wireDigest: wireDigest(out.wire),
    };
    const send = async () => ({ outcome: "accepted" as const, providerRef: "test" });
    expect(await rt.transmit(request, { send })).toMatchObject({ status: "sent" });
    const start = f.ledger.entries().length;
    const write = vi.fn();
    const results = await respondWithReplies(
      {
        replyWithheld: rt.replyWithheld.bind(rt),
        transmit: async (...args) => {
          const result = await rt.transmit(...args);
          // The challenge ends between this answer and the response.
          if (reason === "expired")
            f.advance(Date.parse(message.body.needs.expiresAt) - f.now().getTime());
          if (reason === "protocol-violation")
            rt["closeLocally"](out.conversation, "refused", "closed for the test");
          return result;
        },
      },
      [{ request, reply: "bytes", providerRef: "response" }],
      write,
    );
    expect(results).toMatchObject([{ status: "duplicate" }]);
    expect(write).toHaveBeenCalledExactlyOnceWith(ends === "nothing" ? ["bytes"] : []);
    expect(
      f.ledger
        .entries()
        .slice(start)
        .map(({ record }) => record)
        .filter((row) => row.type === "gate-decision" && row.outcome === "stop"),
    ).toMatchObject(reason ? [{ reason }] : []);
  } finally {
    rt.close();
  }
});

it.each([
  ["saved", 202],
  ["not saved", 500],
  ["left to the next start", 202],
] as const)("answers without a reply once its refusal is %s", async (refusal, status) => {
  const f = await controlsFixture();
  const rt = await f.make();
  using _incomplete = vi.spyOn(Admission.prototype, "complete").mockResolvedValueOnce({
    ok: false,
    reason: "missing-context",
    detail: "Evidence is incomplete.",
    askMore: true,
  });
  let endTurn = () => {};
  try {
    const request = directHttpRequest(carriageBytes(await f.signed(1)));
    const binding = new DirectHttpBinding(rt);
    expect((await binding.handle(request)).status).toBe(200);
    await vi.waitFor(() => expect(rt.transmissions()).toMatchObject([{ status: "sent" }]));
    const withheld = rt.replyWithheld.bind(rt);
    const start = f.ledger.entries().length;
    const stops = () =>
      f.ledger
        .entries()
        .slice(start)
        .filter(({ record }) => record.type === "gate-decision" && record.outcome === "stop");
    using _ends = vi.spyOn(rt, "replyWithheld").mockImplementationOnce((id) => {
      f.advance(3600_000);
      if (refusal === "not saved")
        vi.spyOn(f.store, "save").mockImplementationOnce(() => {
          throw new Error("not saved");
        });
      const turn = new Promise<void>((resolve) => {
        endTurn = resolve;
      });
      // Another step has its turn first.
      void rt["exclusive"](() => turn);
      setTimeout(() => {
        if (refusal === "left to the next start") rt.close();
        endTurn();
      }, 20);
      return withheld(id);
    });
    const answer = binding.handle(request).then((response) => ({ response, rows: stops() }));
    const { response, rows } = await answer;
    expect(response).toMatchObject({ status, body: new Uint8Array() });
    if (status === 202) expect(rows).toHaveLength(refusal === "saved" ? 1 : 0);
    await new Promise((resolve) => setTimeout(resolve, 20));
    if (refusal === "left to the next start") expect(stops()).toEqual([]);
  } finally {
    endTurn();
    rt.close();
  }
});

it("records one refusal when a resend answers after its timeout, and stays unresolved", async () => {
  const f = await controlsFixture();
  const rt = await f.make({ effectTimeoutMs: 50 });
  using _incomplete = vi.spyOn(Admission.prototype, "complete").mockResolvedValueOnce({
    ok: false,
    reason: "missing-context",
    detail: "Evidence is incomplete.",
    askMore: true,
  });
  try {
    const out = required((await rt.receive(await f.signed(1))).outbound[0]);
    const { message } = out;
    if (message.kind !== "challenge") throw new Error("Expected challenge");
    const request = {
      messageId: out.id,
      binding: "test",
      externalId: "test",
      wireDigest: wireDigest(out.wire),
    };
    const failed = async () => {
      throw new Error("no answer");
    };
    expect(await rt.transmit(request, { send: failed })).toMatchObject({ status: "uncertain" });
    const start = f.ledger.entries().length;
    let endTurn = () => {};
    const turn = new Promise<void>((resolve) => {
      endTurn = resolve;
    });
    let other: Promise<void> | undefined;
    const resend = rt.transmit(request, {
      idempotentResend: true,
      send: async (_, lastCheck) => {
        other = rt["exclusive"](() => turn);
        await new Promise((resolve) => setTimeout(resolve, 150));
        f.advance(Date.parse(message.body.needs.expiresAt) - f.now().getTime());
        setTimeout(endTurn, 20);
        lastCheck();
        return { outcome: "accepted", providerRef: "test" };
      },
    });
    expect(await resend).toMatchObject({ status: "refused", reason: "expired" });
    await other;
    await rt.checkpoint();
    const rows = f.ledger
      .entries()
      .slice(start)
      .map(({ record }) => record);
    expect(
      rows.filter((row) => row.type === "gate-decision" && row.outcome === "stop"),
    ).toMatchObject([{ reason: "expired" }]);
    expect(rows.filter(({ type }) => type === "transmission-refused")).toHaveLength(1);
    expect(rt.transmissions()).toMatchObject([{ status: "uncertain" }]);
  } finally {
    rt.close();
  }
});
