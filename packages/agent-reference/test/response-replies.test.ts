// AUTHORED-BY Codex GPT-6.1 Sol
import { expect, it, vi } from "vitest";
import { DirectHttpBinding, directHttpRequest } from "../src/bindings/direct-http.js";
import type { ActionIntent } from "../src/core/types.js";
import type { AgentRuntime, OutboundMessage } from "../src/runtime/agent.js";
import { type ResponseReply, respondWithReplies, wireDigest } from "../src/runtime/transmission.js";
import { carriageBytes } from "../src/wire/carriage.js";
import { controlsFixture, required } from "./helpers/runtime-controls.js";

const reply = (out: OutboundMessage): ResponseReply<string> => ({
  request: {
    messageId: out.id,
    binding: "response-test",
    externalId: out.id,
    wireDigest: wireDigest(out.wire),
  },
  reply: out.id,
  providerRef: "response:200",
});

it("writes before recording sent, and a write failure stays uncertain", async () => {
  const f = await controlsFixture();
  const rt = await f.make();
  try {
    const first = required((await rt.receive(await f.signed(1))).outbound[0]);
    const results = await respondWithReplies(rt, [reply(first)], (included) => {
      expect(included).toEqual([first.id]);
      expect(rt.transmissions()).toMatchObject([{ status: "attempting" }]);
      expect(f.store.load().transmissions[first.id]?.status).toBe("attempting");
    });
    expect(results).toMatchObject([{ status: "sent" }]);
    const second = required((await rt.receive(await f.signed(2))).outbound[0]);
    await expect(
      respondWithReplies(rt, [reply(second)], () => {
        throw new Error("write failed");
      }),
    ).rejects.toThrow("write failed");
    expect(rt.transmissions()).toContainEqual(
      expect.objectContaining({ messageId: second.id, status: "uncertain" }),
    );
  } finally {
    rt.close();
  }
});

it("two responses of the same reply stay truthful when one is withheld", async () => {
  const f = await controlsFixture();
  const rt = await f.make();
  try {
    const out = required((await rt.receive(await f.signed(1))).outbound[0]);
    let firstWritten: readonly string[] = [];
    let secondWritten: readonly string[] = [];
    const first = respondWithReplies(rt, [reply(out)], (included) => {
      firstWritten = included;
    });
    const second = respondWithReplies(rt, [reply(out)], (included) => {
      secondWritten = included;
    });
    const results = await Promise.all([first, second]);
    expect(firstWritten).toEqual([out.id]);
    expect(secondWritten).toEqual([]);
    expect(results[0]).toMatchObject([{ status: "sent" }]);
    expect(results[1]).toMatchObject([{ status: "uncertain" }]);
    expect(rt.transmissions()).toMatchObject([{ status: "sent", attempts: 1 }]);
    f.advance(Date.parse(out.message.expiresAt) - f.now().getTime());
    expect(
      await respondWithReplies(rt, [reply(out)], (included) => expect(included).toEqual([])),
    ).toMatchObject([{ status: "duplicate" }]);
    expect(rt.transmissions()).toMatchObject([{ status: "sent" }]);
  } finally {
    rt.close();
  }
});

it("a transmission that ended after timing out is omitted from the response", async () => {
  const f = await controlsFixture();
  const rt = await f.make({ effectTimeoutMs: 20 });
  const resume = deferred();
  const ready = deferred();
  try {
    const first = required((await rt.receive(await f.signed(1))).outbound[0]);
    const second = required((await rt.receive(await f.signed(2))).outbound[0]);
    const runtime = {
      mayRepeatReply: rt.mayRepeatReply.bind(rt),
      transmit: async (request, io) => {
        if (request.messageId === second.id) {
          ready.resolve();
          await resume.promise;
        }
        return rt.transmit(request, io);
      },
    } satisfies Pick<AgentRuntime, "transmit" | "mayRepeatReply">;
    const write = vi.fn();
    const response = respondWithReplies(runtime, [reply(first), reply(second)], write);
    await ready.promise;
    await vi.waitFor(() => expect(rt.transmissions()).toMatchObject([{ status: "uncertain" }]));
    resume.resolve();
    expect(await response).toMatchObject([{ status: "uncertain" }, { status: "sent" }]);
    expect(write).toHaveBeenCalledExactlyOnceWith([second.id]);
    await rt.checkpoint();
    expect(write).toHaveBeenCalledOnce();
  } finally {
    resume.resolve();
    rt.close();
  }
});

it("closes after the response write and recovers the attempting reply on restart", async () => {
  const f = await controlsFixture();
  const rt = await f.make();
  const request = directHttpRequest(carriageBytes(await f.signed(1)));
  const send = rt.transmit.bind(rt);
  let returned: unknown;
  vi.spyOn(rt, "transmit").mockImplementation((req, io) =>
    send(req, {
      ...io,
      send: async (out, check) => {
        const result = await io.send(out, check);
        returned = result;
        rt.close();
        return result;
      },
    }),
  );
  const response = await new DirectHttpBinding(rt).handle(request);
  expect(response.status).toBe(200);
  await vi.waitFor(() => expect(returned).toMatchObject({ outcome: "accepted" }));
  expect(Object.values(f.store.load().transmissions)).toMatchObject([{ status: "attempting" }]);
  const restarted = await f.make();
  try {
    const repeated = await new DirectHttpBinding(restarted).handle(request);
    expect(repeated).toEqual(response);
    await vi.waitFor(() =>
      expect(restarted.transmissions()).toMatchObject([{ status: "sent", attempts: 2 }]),
    );
    expect(f.onInvoke).toHaveBeenCalledOnce();
  } finally {
    restarted.close();
  }
});

it("mayRepeatReply is read-only and checks stop, expiry and disclosure", async () => {
  const f = await controlsFixture();
  const rt = await f.make();
  try {
    const out = required((await rt.receive(await f.signed(1))).outbound[0]);
    const stop = await f.instruction("stop", 1);
    const resume = await f.instruction("resume", 2);
    await rt.stop(stop);
    expect(rt.mayRepeatReply(out.id)).toBe(false);
    await rt.resume(resume);
    const save = vi.spyOn(f.store, "save");
    const before = f.ledger.entries().length;
    expect(rt.mayRepeatReply(out.id)).toBe(true);
    const disclosure = vi
      .spyOn(rt, "disclosureHold")
      .mockReturnValue({ protected: true, holds: false });
    expect(rt.mayRepeatReply(out.id)).toBe(false);
    disclosure.mockRestore();
    f.advance(Date.parse(out.message.expiresAt) - f.now().getTime());
    expect(rt.mayRepeatReply(out.id)).toBe(false);
    expect(save).not.toHaveBeenCalled();
    expect(f.ledger.entries()).toHaveLength(before);
    rt.close();
    expect(rt.mayRepeatReply(out.id)).toBe(false);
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

it("handles recording errors after Direct HTTP responds and releases its in-progress slot", async () => {
  const f = await controlsFixture();
  const rt = await f.make();
  const transmit = rt.transmit.bind(rt);
  let failed = false;
  vi.spyOn(rt, "transmit").mockImplementation(async (req, io) => {
    await transmit(req, io);
    failed = true;
    throw new Error("record unavailable after response write");
  });
  try {
    const binding = new DirectHttpBinding(rt, { maxInProgress: 1 });
    expect((await binding.handle(directHttpRequest(carriageBytes(await f.signed(1))))).status).toBe(
      200,
    );
    await vi.waitFor(() => expect(failed).toBe(true));
    expect((await binding.handle(directHttpRequest(carriageBytes(await f.signed(2))))).status).toBe(
      200,
    );
  } finally {
    rt.close();
  }
});

it("rejects an oversized Direct HTTP reply in send without waiting or recording it sent", async () => {
  const f = await controlsFixture();
  const rt = await f.make();
  try {
    const request = directHttpRequest(carriageBytes(await f.signed(1)));
    const out = required(
      (await rt.receive({ bytes: request.body, mediaType: request.headers["content-type"] }))
        .outbound[0],
    );
    expect(carriageBytes(out.wire).bytes.byteLength).toBeGreaterThan(request.body.byteLength);
    expect(
      (
        await new DirectHttpBinding(rt, { maxEnvelopeBytes: request.body.byteLength }).handle(
          request,
        )
      ).status,
    ).toBe(202);
    await vi.waitFor(() =>
      expect(rt.transmissions()).toMatchObject([
        { status: "not-sent", detail: "Direct HTTP reply exceeds the envelope limit" },
      ]),
    );
  } finally {
    rt.close();
  }
});

it("a timed-out send whose outcome is queued can still be written and settle as sent", async () => {
  const f = await controlsFixture();
  const rt = await f.make({ effectTimeoutMs: 20 });
  const firstReady = deferred();
  const queueHeld = deferred();
  const resume = deferred();
  try {
    const first = required((await rt.receive(await f.signed(1))).outbound[0]);
    const second = required((await rt.receive(await f.signed(2))).outbound[0]);
    const preparation = rt as unknown as {
      refreshApprovalActors(intent: ActionIntent, newKid?: string): Promise<void>;
    };
    const refresh = preparation.refreshApprovalActors.bind(rt);
    vi.spyOn(preparation, "refreshApprovalActors").mockImplementation(async (intent, newKid) => {
      if (intent.conversation === second.conversation) {
        queueHeld.resolve();
        await resume.promise;
      }
      await refresh(intent, newKid);
    });
    vi.useFakeTimers();
    const write = vi.fn();
    const response = respondWithReplies(
      rt,
      [
        {
          ...reply(first),
          prepare: () => {
            firstReady.resolve();
            return { reply: first.id };
          },
        },
        reply(second),
      ],
      write,
    );
    await Promise.all([firstReady.promise, queueHeld.promise]);
    await vi.advanceTimersByTimeAsync(25);
    expect(rt.transmissions()).toMatchObject([{ messageId: first.id, status: "attempting" }]);
    expect(write).not.toHaveBeenCalled();
    resume.resolve();
    const results = await response;
    expect(write).toHaveBeenCalledExactlyOnceWith([first.id, second.id]);
    expect(results[0]).toMatchObject({
      status: "uncertain",
      detail: expect.stringContaining("timed out"),
    });
    expect(results[1]).toMatchObject({ status: "sent" });
    await rt.checkpoint();
    expect(f.store.load().transmissions[first.id]).toMatchObject({
      status: "sent",
      providerRef: "response:200",
    });
    expect(f.store.load().transmissions[second.id]?.status).toBe("sent");
  } finally {
    resume.resolve();
    vi.useRealTimers();
    rt.close();
  }
});
