// AUTHORED-BY Codex GPT-6.1 Sol
import { expect, test } from "@playwright/test";
import type { Authorize } from "../src/engine/engine.js";

for (const expired of [true, false]) {
  test(`reconciles saved purchase cards against restored pending requests (expired=${expired})`, async ({
    page,
  }) => {
    await page.goto("/");
    const result = await page.evaluate(async (expired) => {
      const sessionModule = "/src/engine/session.ts";
      const storageModule = "/src/engine/storage.ts";
      const { Session } = (await import(
        sessionModule
      )) as typeof import("../src/engine/session.js");
      const { indexedDbEngineStorage } = (await import(
        storageModule
      )) as typeof import("../src/engine/storage.js");
      const storage = indexedDbEngineStorage(true);
      let at = Date.now();
      const options = { demoMode: true, storage, now: () => new Date(at) };
      const verified: Authorize = async (_bytes, _kind, challenge) => ({
        status: "verified",
        challenge,
      });
      let session = new Session(options);
      try {
        await session.engine.ready;
        await session.engine.setup(await session.engine.draftSetup(), verified);
        await session.send("buy socks");
        const before = session.engine.getState();
        const kid = before.deviceKid;
        if (!kid || !before.pending) throw new Error("Missing the saved purchase request");
        const requestId = before.pending.request.id;
        const beforeMessages = before.chats.flatMap(({ messages }) => messages);
        // Restore in a different active chat to check reconciliation covers all conversations.
        session.engine.newChat();
        await session.engine.close();
        if (expired) at += 24 * 60 * 60 * 1000;
        session = new Session(options);
        await session.engine.ready;
        await session.engine.flushPersistence();
        const restored = session.engine.getState();
        const saved = await storage.loadChat?.(kid);
        await session.engine.close();
        session = new Session(options);
        await session.engine.ready;
        return {
          requestId,
          beforeMessages,
          pending: restored.pending?.request.id,
          messages: restored.chats.flatMap(({ messages }) => messages),
          saved: saved?.chats.flatMap(({ messages }) => messages),
          reopened: session.engine.getState().chats.flatMap(({ messages }) => messages),
          startupError: restored.startupError ?? session.engine.getState().startupError,
        };
      } finally {
        await session.engine.close();
      }
    }, expired);
    expect(result.startupError).toBeUndefined();
    expect(result.beforeMessages).toContainEqual(
      expect.objectContaining({ type: "approval", requestId: result.requestId, state: "pending" }),
    );
    expect(result.beforeMessages).toContainEqual(
      expect.objectContaining({
        type: "progress",
        requestId: result.requestId,
        steps: [expect.objectContaining({ state: "asked" })],
      }),
    );
    expect(result.pending).toBe(expired ? undefined : result.requestId);
    for (const messages of [result.messages, result.saved, result.reopened]) {
      expect(messages).toContainEqual(
        expect.objectContaining({
          type: "approval",
          requestId: result.requestId,
          state: expired ? "expired" : "pending",
          ...(expired ? { resolvedAt: expect.any(String) } : {}),
        }),
      );
      expect(messages).toContainEqual(
        expect.objectContaining({
          type: "progress",
          steps: [expect.objectContaining({ state: expired ? "stopped" : "asked" })],
        }),
      );
      expect(messages?.some(({ type }) => type === "receipt")).toBe(false);
    }
  });
}
