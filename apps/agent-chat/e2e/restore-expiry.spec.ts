// AUTHORED-BY Codex GPT-6.1 Sol
// AUTHORED-BY Codex GPT-6
import { expect, test } from "@playwright/test";
import type { Authorize } from "../src/engine/engine.js";
import { confirmDemo, send } from "./browser.ts";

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

test("a secondary tab preserves the writer's waiting cards and can approve after handover", async ({
  page,
  context,
}) => {
  await page.goto("/?demo=1");
  await page.getByRole("button", { name: "Confirm setup", exact: true }).click();
  await confirmDemo(page);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await send(page, "buy socks");
  const approve = page.getByRole("button", { name: "Approve once", exact: true });
  await expect(approve).toBeVisible();

  const secondary = await context.newPage();
  await secondary.goto("/?demo=1");
  await expect(secondary.getByText(/Errand is open in another tab/)).toBeVisible();
  await expect(secondary.getByRole("button", { name: /^Waiting for you:/ })).toBeVisible();
  await expect(secondary.locator(".progress .steps .asked")).toHaveCount(1);
  await expect(secondary.locator(".progress .steps .stopped")).toHaveCount(0);
  await expect(secondary.getByRole("button", { name: /^Expired:/ })).toHaveCount(0);
  await expect(secondary.getByRole("button", { name: "Approve once", exact: true })).toHaveCount(0);
  await expect(approve).toBeEnabled();
  const saved = await secondary.evaluate(async () => {
    const storageModule = "/src/engine/storage.ts";
    const { indexedDbEngineStorage } = (await import(
      storageModule
    )) as typeof import("../src/engine/storage.js");
    const storage = indexedDbEngineStorage(true);
    const { principalKid } = await storage.loadControl();
    if (!principalKid) throw new Error("Missing the writer's principal");
    return (await storage.loadChat?.(principalKid))?.chats.flatMap(({ messages }) => messages);
  });
  expect(saved).toContainEqual(expect.objectContaining({ type: "approval", state: "pending" }));
  expect(saved).toContainEqual(
    expect.objectContaining({
      type: "progress",
      requestId: expect.any(String),
      steps: [expect.objectContaining({ state: "asked" })],
    }),
  );

  await page.close();
  const nextApprove = secondary.getByRole("button", { name: "Approve once", exact: true });
  await expect(nextApprove).toBeEnabled();
  await expect(secondary.getByText(/Errand is open in another tab/)).toHaveCount(0);
  await nextApprove.click();
  await confirmDemo(secondary);
  await expect(secondary.locator(".receipt-head")).toHaveCount(1);
  const progress = secondary.locator(".progress").filter({ hasText: "Checking the purchase" });
  await expect(progress).toContainText("1 of 1 done");
  await secondary.reload();
  await expect(progress).toContainText("1 of 1 done");
  await expect(secondary.locator(".receipt-head")).toHaveCount(1);
});

for (const legacy of ["unique", "expired", "ambiguous"] as const) {
  test(`restores pre-PR progress without a requestId (${legacy})`, async ({ page }) => {
    await page.goto("/");
    const result = await page.evaluate(async (legacy) => {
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
        const { deviceKid, pending } = session.engine.getState();
        if (!deviceKid || !pending) throw new Error("Missing the saved purchase request");
        await session.engine.close();
        const saved = await storage.loadChat?.(deviceKid);
        if (!saved) throw new Error("Missing the saved chat");
        const chats = saved.chats.map((chat) => ({
          ...chat,
          messages: chat.messages.map((message) => {
            if (message.type !== "progress") return message;
            // Pre-PR persisted progress had no requestId property at all.
            const { requestId: _requestId, ...untagged } = message;
            return untagged;
          }),
        }));
        const waiting = chats[0]?.messages.find(
          (message) => message.type === "progress" && message.steps[0]?.state === "asked",
        );
        if (!waiting) throw new Error("Missing legacy waiting progress");
        if (legacy === "ambiguous")
          chats[0]?.messages.push({ ...waiting, id: "another-legacy-operation" });
        chats.push({ id: "other-chat", title: "Other chat", messages: [waiting] });
        await storage.saveChat?.(deviceKid, { ...saved, chats, activeChat: "other-chat" });
        if (legacy === "expired") at += 24 * 60 * 60 * 1000;
        session = new Session(options);
        await session.engine.ready;
        await session.engine.flushPersistence();
        const restored = session.engine.getState();
        const migrated = await storage.loadChat?.(deviceKid);
        if (legacy === "unique") {
          await session.engine.respond(pending.request.id, { kind: "approve" }, verified);
          await session.engine.close();
          session = new Session(options);
          await session.engine.ready;
        }
        return {
          requestId: pending.request.id,
          restored,
          migrated,
          completed: session.engine.getState(),
          saved: await storage.loadChat?.(deviceKid),
        };
      } finally {
        await session.engine.close();
      }
    }, legacy);
    expect(result.restored.startupError).toBeUndefined();
    expect(result.completed.startupError).toBeUndefined();
    expect(result.restored.pending?.request.id).toBe(
      legacy === "expired" ? undefined : result.requestId,
    );
    for (const state of [result.restored, result.migrated]) {
      const waiting = state?.chats[0]?.messages.filter(
        (message) => message.type === "progress" && message.steps[0]?.state === "asked",
      );
      expect(waiting).toHaveLength(legacy === "ambiguous" ? 2 : 1);
      for (const message of waiting ?? [])
        if (legacy === "unique") expect(message).toMatchObject({ requestId: result.requestId });
        else expect(message).not.toHaveProperty("requestId");
      expect(state?.chats[1]?.messages[0]).toMatchObject({
        steps: [{ state: "asked" }],
      });
      expect(state?.chats[1]?.messages[0]).not.toHaveProperty("requestId");
    }
    if (legacy === "unique")
      for (const state of [result.completed, result.saved]) {
        expect(state?.chats[0]?.messages).toContainEqual(
          expect.objectContaining({
            type: "progress",
            steps: [expect.objectContaining({ state: "done" })],
          }),
        );
        expect(state?.chats[0]?.messages.filter(({ type }) => type === "receipt")).toHaveLength(1);
        expect(state?.chats[1]?.messages[0]).toMatchObject({
          steps: [{ state: "asked" }],
        });
        expect(state?.chats[1]?.messages[0]).not.toHaveProperty("requestId");
      }
  });
}
