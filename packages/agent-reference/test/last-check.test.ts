// AUTHORED-BY Codex GPT-6.1 Sol
import { expect, it, vi } from "vitest";
import { TransmissionLastCheckError, wireDigest } from "../src/runtime/transmission.js";
import type { RuntimeState } from "../src/store/state.js";
import { controlsFixture, required } from "./helpers/runtime-controls.js";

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

it.each([
  "accepted",
  "rejected",
  "throw",
] as const)("keeps the provider outcome after a successful check (%s)", async (outcome) => {
  const f = await controlsFixture();
  const rt = await f.make();
  try {
    const out = required((await f.start(rt)).outbound[0]);
    const result = await rt.transmit(
      { messageId: out.id, binding: "test", externalId: "test", wireDigest: wireDigest(out.wire) },
      {
        send: async (_, lastCheck) => {
          lastCheck();
          await rt.stop(await f.instruction("stop", 1));
          expect(lastCheck).toThrow(TransmissionLastCheckError);
          if (outcome === "throw") throw new Error("lost reply");
          return outcome === "accepted"
            ? { outcome, providerRef: "test" }
            : { outcome, detail: "rejected" };
        },
      },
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
  const rt = await f.make();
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
    expect(rt.transmissions()).toMatchObject([{ status: "uncertain", attempts: 2 }]);
  } finally {
    rt.close();
  }
});

it.each([
  false,
  true,
])("settles a timed-out preparation as definitely unsent (resend: %s)", async (resend) => {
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
    const result = await rt.transmit(req, {
      idempotentResend: true,
      send: async (_, lastCheck) => {
        await wait.promise;
        lastCheck();
        return { outcome: "accepted", providerRef: "test" };
      },
    });
    expect(result.status).toBe("uncertain");
    f.advance(Date.parse(out.message.expiresAt) - f.now().getTime());
    wait.resolve();
    await vi.waitFor(() =>
      expect(f.ledger.entries().map(({ record }) => record)).toContainEqual(
        expect.objectContaining({ type: "transmission-refused", reason: "expired" }),
      ),
    );
    expect(rt.transmissions()).toMatchObject([{ status: resend ? "uncertain" : "not-sent" }]);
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
            if (!accepted) throw error;
          }
          return { outcome: "accepted", providerRef: "test" };
        },
      },
    );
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
  false,
  true,
])("queues a withheld reply's correction behind a waiting turn (called inside turn: %s)", async (inside) => {
  const f = await controlsFixture();
  const reached = deferred();
  const wait = deferred();
  let busy = false;
  let request: import("../src/runtime/transmission.js").TransmitRequest;
  let decision: boolean | undefined;
  const rt = await f.make({
    recordPolicy: { period: "P30D" },
    handlers: [
      {
        ...f.handler,
        async onInvoke(ctx) {
          if (busy) {
            ctx.setState("reply-withhold-work", "half-done", null);
            if (inside) decision = rt.releaseReply(request, true);
            reached.resolve();
            await wait.promise;
            ctx.setState("reply-withhold-work", "done", null);
            ctx.record({ type: "fixture-work-finished" });
          }
          return f.onInvoke(ctx);
        },
      },
    ],
  });
  let turn: Promise<unknown> | undefined;
  try {
    const out = required((await rt.receive(await f.signed(1))).outbound[0]);
    request = {
      messageId: out.id,
      binding: "reply-test",
      externalId: "reply-test",
      wireDigest: wireDigest(out.wire),
    };
    expect(
      await rt.transmit(request, {
        send: async () => ({ outcome: "accepted", providerRef: "reply" }),
      }),
    ).toMatchObject({ status: "sent" });
    vi.spyOn(rt, "disclosureHold").mockReturnValue({
      protected: true,
      holds: false,
      reason: "release no longer holds",
    });
    const save = vi.spyOn(f.store, "save");
    busy = true;
    turn = rt.receive(await f.signed(2));
    await reached.promise;
    save.mockClear();
    const records = f.ledger.entries().length;
    if (!inside) decision = rt.releaseReply(request, true);
    expect(decision).toBe(false);
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(save).not.toHaveBeenCalled();
    expect(f.ledger.entries()).toHaveLength(records);
    expect(Object.values(f.store.load().domain)).not.toContain("half-done");
    expect(rt.transmissions()).toMatchObject([{ status: "sent" }]);
    wait.resolve();
    await turn;
    await rt.checkpoint();
    expect(Object.values(f.store.load().domain)).toContain("done");
    expect(f.store.load().transmissions[out.id]?.status).toBe("not-sent");
    const correction = f.ledger
      .entries()
      .findIndex(
        ({ record }) =>
          record.type === "transmission" &&
          record.message === out.id &&
          record.status === "not-sent",
      );
    const turnEnd = f.ledger
      .entries()
      .findIndex(({ record }) => record.type === "fixture-work-finished");
    expect(turnEnd).toBeGreaterThanOrEqual(0);
    expect(correction).toBeGreaterThan(turnEnd);
    expect(f.ledger.entries().map(({ record }) => record)).toContainEqual(
      expect.objectContaining({
        type: "transmission-refused",
        message: out.id,
        conversation: out.conversation,
      }),
    );
  } finally {
    wait.resolve();
    await turn;
    rt.close();
  }
});

it.each([
  false,
  true,
])("a withheld fresh reply preserves earlier attempt uncertainty (resend: %s)", async (resend) => {
  const f = await controlsFixture();
  const rt = await f.make();
  try {
    const out = required((await rt.receive(await f.signed(1))).outbound[0]);
    const request = {
      messageId: out.id,
      binding: "reply-test",
      externalId: "reply-test",
      wireDigest: wireDigest(out.wire),
    };
    if (resend)
      expect(
        await rt.transmit(request, {
          send: async () => {
            throw new Error("lost response");
          },
        }),
      ).toMatchObject({ status: "uncertain" });
    expect(
      await rt.transmit(request, {
        idempotentResend: true,
        send: async () => ({ outcome: "accepted", providerRef: "reply" }),
      }),
    ).toMatchObject({ status: "sent" });
    f.advance(Date.parse(out.message.expiresAt) - f.now().getTime());
    expect(rt.releaseReply(request, true)).toBe(false);
    await rt.checkpoint();
    expect(f.store.load().transmissions[out.id]).toMatchObject({
      status: resend ? "uncertain" : "not-sent",
      attempts: resend ? 2 : 1,
    });
  } finally {
    rt.close();
  }
});

it.each([
  "newer attempt",
  "changed status",
  "closed",
] as const)("queued reply correction preserves a %s", async (change) => {
  const f = await controlsFixture();
  const rt = await f.make();
  try {
    const out = required((await rt.receive(await f.signed(1))).outbound[0]);
    const request = {
      messageId: out.id,
      binding: "reply-test",
      externalId: "reply-test",
      wireDigest: wireDigest(out.wire),
    };
    await rt.transmit(request, {
      send: async () => ({ outcome: "accepted", providerRef: "reply" }),
    });
    f.advance(Date.parse(out.message.expiresAt) - f.now().getTime());
    const save = vi.spyOn(f.store, "save");
    const records = f.ledger.entries().length;
    expect(rt.releaseReply(request, true)).toBe(false);
    if (change === "closed") {
      rt.close();
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(save).not.toHaveBeenCalled();
      expect(f.ledger.entries()).toHaveLength(records);
      expect(f.store.load().transmissions[out.id]?.status).toBe("sent");
    } else {
      const state = (rt as unknown as { state: RuntimeState }).state;
      const previous = required(state.transmissions[out.id]);
      const replacement = {
        ...previous,
        ...(change === "newer attempt"
          ? { attempts: previous.attempts + 1 }
          : { status: "uncertain" as const }),
      };
      state.transmissions[out.id] = replacement;
      await rt.checkpoint();
      expect(rt.transmissions()[0]).toEqual(replacement);
      expect(
        f.ledger
          .entries()
          .slice(records)
          .some(({ record }) => record.type === "transmission"),
      ).toBe(false);
    }
  } finally {
    rt.close();
  }
});
