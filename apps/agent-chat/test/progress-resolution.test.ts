// AUTHORED-BY Codex GPT-6.1 Sol
import { AgentRuntime } from "@jeswr/agent-reference/host";
import { afterEach, expect, it, vi } from "vitest";
import type { Authorize } from "../src/engine/engine.js";
import { EngineHost } from "../src/engine/host/host.js";
import { Session } from "../src/engine/session.js";
import { WorkerHost } from "../src/engine/worker/proxy.js";
import { sessionStorage } from "./helpers/session-storage.js";
import { channelWorker } from "./helpers/worker.js";

const verified: Authorize = async (_bytes, _kind, challenge) => ({ status: "verified", challenge });
const sessions: Session[] = [];
afterEach(async () => {
  for (const session of sessions.splice(0)) await session.engine.close();
  vi.useRealTimers();
});

async function open(worker = false, now?: () => Date) {
  const storage = sessionStorage();
  const saveChat = vi.spyOn(storage, "saveChat");
  const session = new Session({
    demoMode: true,
    now,
    storage,
    openHost: worker
      ? (options) =>
          WorkerHost.open(
            channelWorker((workerOptions) => EngineHost.open({ ...workerOptions, storage })),
            options,
          )
      : undefined,
  });
  sessions.push(session);
  const { engine } = session;
  await engine.ready;
  await engine.setup(await engine.draftSetup(), verified);
  const pending = () => {
    const request = engine.getState().pending?.request;
    if (!request) throw new Error("Missing pending approval");
    return request;
  };
  const progress = () =>
    engine
      .getState()
      .chats.flatMap(({ messages }) => messages)
      .filter((message) => message.type === "progress")
      .at(-1);
  return { session, engine, pending, progress, saveChat };
}

it.each([
  false,
  true,
])("resolves and saves only the approved purchase's progress (worker=%s)", async (worker) => {
  const { session, engine, pending, progress, saveChat } = await open(worker);
  await session.send("buy socks");
  const request = pending();
  expect(progress()).toMatchObject({ requestId: request.id, steps: [{ state: "asked" }] });
  engine.newChat();
  await engine.respond(request.id, { kind: "approve" }, verified);
  expect(progress()).toMatchObject({ steps: [{ state: "done" }] });
  expect(engine.getState().chats.at(-1)?.messages).toEqual([]);
  expect(saveChat.mock.lastCall?.[1].chats[0]?.messages).toContainEqual(
    expect.objectContaining({
      type: "progress",
      steps: [expect.objectContaining({ state: "done" })],
    }),
  );
});

it.each([
  "purchase",
  "mortgage",
] as const)("shows the waiting %s without a completion", async (flow) => {
  const { session, engine, pending } = await open();
  if (flow === "mortgage") {
    await session.send("Get a mortgage decision in principle");
    await session.send("Go with North Bank");
    await engine.respond(pending().id, { kind: "approve" }, verified);
  }
  const invoke = vi.spyOn(AgentRuntime.prototype, "invokeUnderAgreement").mockResolvedValueOnce({
    disposition: "pending-agreement",
    outbound: [],
    decisions: [],
  });
  try {
    if (flow === "purchase") await session.send("buy socks");
    else await engine.respond(pending().id, { kind: "approve" }, verified);
    const messages = engine.getState().chats.flatMap(({ messages }) => messages);
    expect(messages).toContainEqual(
      expect.objectContaining({
        type: "text",
        text: "Waiting for the agreement to take effect.",
      }),
    );
    expect(messages.some(({ type }) => type === "receipt" || type === "offer")).toBe(false);
    expect(messages.findLast(({ type }) => type === "progress")).toMatchObject({
      steps: [{ state: "pending" }],
    });
  } finally {
    invoke.mockRestore();
  }
});

it.each([
  "deny",
  "stop",
  "cancel",
  "fail",
] as const)("handles %s without reporting a completed purchase", async (outcome) => {
  const { session, engine, pending, progress, saveChat } = await open();
  await session.send("buy socks");
  const id = pending().id;
  if (outcome === "stop") await engine.stop();
  else if (outcome === "deny") await engine.respond(id, { kind: "deny" }, verified);
  else
    await expect(
      engine.respond(id, { kind: "approve" }, async () =>
        outcome === "cancel"
          ? { status: "cancelled" }
          : { status: "failed", reason: "test refusal" },
      ),
    ).rejects.toThrow();
  const state = outcome === "cancel" || outcome === "fail" ? "asked" : "stopped";
  expect(progress()).toMatchObject({ steps: [{ state }] });
  expect(engine.getState().pending?.request.id).toBe(state === "asked" ? id : undefined);
  expect(
    engine
      .getState()
      .chats.flatMap(({ messages }) => messages)
      .some(({ type }) => type === "receipt"),
  ).toBe(false);
  expect(saveChat.mock.lastCall?.[1].chats[0]?.messages).toContainEqual(
    expect.objectContaining({ type: "progress", steps: [expect.objectContaining({ state })] }),
  );
});

it("follows the mortgage from face check through a narrower proposal to its signed decision", async () => {
  const { session, engine, pending, progress } = await open();
  await session.send("Get a mortgage decision in principle");
  await session.send("Go with North Bank");
  const face = pending();
  await engine.respond(face.id, { kind: "approve" }, verified);
  const evidence = pending();
  expect(progress()).toMatchObject({ requestId: evidence.id, steps: [{ state: "asked" }] });
  await engine.respond(evidence.id, { kind: "share-less", remove: ["deposit.balance"] }, verified);
  const narrower = pending();
  expect(progress()).toMatchObject({ requestId: narrower.id, steps: [{ state: "asked" }] });
  await engine.respond(narrower.id, { kind: "approve" }, verified);
  expect(progress()).toMatchObject({ steps: [{ state: "done" }] });
  expect(engine.getState().pending).toBeUndefined();
});

it("finishes a purchase covered by a newly signed limit", async () => {
  const { session, engine, pending, progress } = await open();
  await session.send("buy socks");
  await engine.respond(
    pending().id,
    {
      kind: "limit",
      limit: { kind: "monthly", store: "store:stride", limit: { minor: 10000, currency: "USD" } },
    },
    verified,
  );
  expect(progress()).toMatchObject({ steps: [{ state: "done" }] });
});

it("expires the waiting operation without completing it or producing a receipt", async () => {
  let at = Date.parse("2026-11-30T12:00:00Z");
  const { session, engine, progress } = await open(false, () => new Date(at));
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  await session.send("buy socks");
  at += 24 * 60 * 60 * 1000;
  await vi.advanceTimersByTimeAsync(24 * 60 * 60 * 1000);
  await engine.flushPersistence();
  expect(engine.getState().pending).toBeUndefined();
  expect(progress()).toMatchObject({ steps: [{ state: "stopped" }] });
  expect(engine.getState().chats.flatMap(({ messages }) => messages)).toContainEqual(
    expect.objectContaining({ type: "approval", state: "expired" }),
  );
});
