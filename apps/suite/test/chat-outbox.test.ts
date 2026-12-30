// AUTHORED-BY Codex GPT-6.1-Sol
import { expect, it, vi } from "vitest";
import { ChatModelError } from "../src/apps/chat/lib/model";
import { ChatLocalState } from "../src/apps/chat/state/local-state";
import { box, reopen, required, result, room, webId } from "./chat-outbox-helpers";

it("keeps offline sends optimistic, flushes in order, and prunes acknowledged entries", async () => {
  let online = false;
  const { queue, sdk, send } = box(undefined, () => online);
  const one = queue.send(room, "one");
  expect(queue.snapshot()[0]?.status).toBe("sending");
  await one;
  await queue.send(room, "two");
  const pending = queue.snapshot();
  expect(sdk.pending()).toHaveLength(2);
  expect(send).not.toHaveBeenCalled();
  online = true;
  await Promise.all([queue.flush(), queue.flush()]);
  expect(send.mock.calls.map(([, text]) => text)).toEqual(["one", "two"]);
  expect(queue.snapshot().map((item) => item.status)).toEqual([undefined, undefined]);
  expect((await reopen()).pending()).toEqual([]);
  await queue.acknowledge(new Set([required(pending[0]).id]));
  expect(queue.snapshot()).toHaveLength(1);
  await queue.discard(required(pending[1]).id);
  expect(queue.snapshot()).toEqual([]);
});

it("calls the saved-message hook only after an acknowledged send, once per message", async () => {
  const saved = vi.fn();
  const { queue } = box(undefined, () => true, webId, { onSaved: saved });
  const sending = queue.send(room, "Mention");
  expect(saved).not.toHaveBeenCalled();
  await sending;
  expect(saved).toHaveBeenCalledOnce();
  expect(saved.mock.calls[0]?.[0]).toMatchObject({ content: "Mention" });
  await queue.flush();
  expect(saved).toHaveBeenCalledOnce();
});

it("keeps failed drafts durable until Retry or Discard, preserving the intent ID and timestamp", async () => {
  const send = vi.fn(async (...args: Parameters<typeof result>) => result(...args));
  send.mockRejectedValueOnce(new Error("unavailable"));
  const first = box(send, () => true);
  await first.queue.send(room, "Draft");
  const item = required(first.queue.snapshot()[0]);
  expect(item.status).toBe("failed");
  first.close();
  const restored = box(send, () => true);
  await restored.queue.ready;
  await restored.queue.flush();
  expect(restored.queue.snapshot()[0]?.status).toBe("failed");
  expect(send).toHaveBeenCalledOnce();
  await restored.queue.retry(item.id);
  expect(send).toHaveBeenCalledTimes(2);
  // Each attempt has its own deadline; the message, its ID and its time are the same.
  const [initial, retried] = send.mock.calls.map(([target, draft, { id, at } = {}]) => [
    target,
    draft,
    id,
    at,
  ]);
  expect(initial).toEqual([room, "Draft", item.localId, item.at]);
  expect(retried).toEqual(initial);
  expect(restored.sdk.pending()).toEqual([]);
  await restored.queue.retry("absent");
  await restored.queue.discard(item.id);
  expect(restored.queue.snapshot()).toEqual([]);
});

it("treats duplicate as confirmed delivery rather than a failed optimistic row", async () => {
  const send = vi.fn(async (...args: Parameters<typeof result>) => result(...args));
  send.mockRejectedValueOnce(new ChatModelError("duplicate"));
  const { queue, sdk } = box(send, () => true);
  await queue.send(room, "Already posted before closing");
  expect(queue.snapshot()[0]?.status).toBeUndefined();
  expect(sdk.pending()).toEqual([]);
});

it("stops on network failure and retries waiting entries after reconnection", async () => {
  let online = false;
  const send = vi.fn(async (): Promise<ReturnType<typeof result>> => {
    online = false;
    throw new TypeError("Failed to fetch");
  });
  const { queue, sdk } = box(send, () => online);
  await queue.send(room, "one");
  await queue.send(room, "two");
  online = true;
  await queue.flush();
  expect(send).toHaveBeenCalledOnce();
  expect(sdk.pending().map((item) => item.status)).toEqual(["waiting", "waiting"]);
  online = true;
  await queue.flush();
  expect(send).toHaveBeenCalledTimes(2);
});

it("restores the SDK queue by WebID with Date values and keeps drafts isolated", async () => {
  const first = box();
  await first.queue.send(room, "2026-01-01");
  await first.queue.send(`${room}sibling/`, "another room");
  const pending = first.queue.snapshot();
  first.close();
  const restored = box();
  const foreign = box(undefined, () => false, "https://bob.example/#me");
  await Promise.all([restored.queue.ready, foreign.queue.ready]);
  expect(restored.queue.snapshot()).toEqual(pending);
  expect(restored.queue.snapshot()[0]?.at).toBeInstanceOf(Date);
  expect(foreign.queue.snapshot()).toEqual([]);
  const data = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => data.get(key),
    setItem: (key: string, value: string) => data.set(key, value),
  });
  new ChatLocalState(webId).setDraft(room, "Unsent draft");
  expect(new ChatLocalState(webId).draft(room)).toBe("Unsent draft");
  expect(new ChatLocalState("other").draft(room)).toBe("");
  expect(new ChatLocalState(webId).draft(`${room}sibling/`)).toBe("");
});

it("imports legacy entries once, removes empty room keys, and prunes acknowledgements", async () => {
  const data = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    get length() {
      return data.size;
    },
    key: (index: number) => [...data.keys()][index] ?? null,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
    removeItem: (key: string) => data.delete(key),
  });
  const local = new ChatLocalState(webId);
  const entry = {
    localId: "old",
    at: "2026-06-01T12:00:00Z",
    draft: "restored",
    status: "sending",
    owner: "closed-tab",
  };
  local.write("outbox", room, [
    null,
    { ...entry, at: "bad" },
    entry,
    { ...entry, localId: "failed", status: "failed" },
  ]);
  local.write("outbox", `${room}empty/`, []);
  new ChatLocalState("other").write("outbox", room, [entry]);
  const a = box(),
    b = box();
  await Promise.all([a.queue.ready, b.queue.ready]);
  expect((await reopen()).pending()).toHaveLength(2);
  expect(a.queue.snapshot().map((item) => item.status)).toEqual(["sending", "failed"]);
  expect(local.pendingRooms()).toEqual([]);
  expect(data.size).toBe(1); // Another WebID's legacy queue is untouched.
  await b.queue.acknowledge(new Set(a.queue.snapshot().map((item) => item.id)));
  expect((await reopen()).pending()).toEqual([]);
});

it("reconnects cleanly when an effect is torn down before hydration finishes", async () => {
  const first = box();
  first.close();
  const disconnect = first.queue.connect();
  try {
    await first.queue.ready;
    await first.queue.send(room, "after effect replay");
    expect(first.queue.snapshot()[0]?.draft).toBe("after effect replay");
    expect((await reopen()).pending()).toHaveLength(1);
  } finally {
    disconnect();
  }
});

it("keeps a queued reply in its thread through the durable queue and delivers it there", async () => {
  let online = false;
  const { queue, send, sdk } = box(undefined, () => online);
  const parent = `${room}2026/11/01.ttl#parent`;
  await queue.send(room, "In the thread", parent);
  expect(queue.snapshot()[0]?.inReplyTo).toBe(parent);
  // Another tab decodes the stored intent, thread included.
  const other = box(undefined, () => false);
  await other.queue.ready;
  expect(other.queue.snapshot()[0]?.inReplyTo).toBe(parent);
  // An intent whose reply target is not a string is refused rather than sent to the room.
  const good = required(queue.snapshot()[0]);
  await sdk.enqueue({
    op: "write",
    url: required(good.id.split("#")[0]),
    body: JSON.stringify({
      webId,
      storageUrl: "https://alice.example/",
      room,
      draft: "bad",
      localId: "bad-1",
      at: good.at.toISOString(),
      inReplyTo: 5,
    }),
    contentType: "application/vnd.solid-suite.chat-intent+json",
    label: "Send chat message",
    guard: { tag: "chat.message.v1" },
    initialStatus: "waiting",
  });
  online = true;
  await queue.flush();
  expect(send).toHaveBeenCalledWith(room, "In the thread", {
    id: good.localId,
    at: good.at,
    inReplyTo: parent,
    signal: expect.any(AbortSignal),
  });
  expect(send.mock.calls.map(([, text]) => text)).not.toContain("bad");
});

it("keeps that a message was forwarded, and when it was written, through a reload", async () => {
  const at = new Date(Date.now() - 60_000);
  const first = box(undefined, () => false);
  await first.queue.send(room, "Passed on", undefined, { at, forwarded: true });
  await first.queue.send(room, "Mine");
  expect(first.queue.snapshot().map(({ forwarded }) => forwarded)).toEqual([true, undefined]);
  first.close();
  const send = vi.fn(async (...args: Parameters<typeof result>) => result(...args));
  const restored = box(send, () => true);
  await restored.queue.ready;
  await restored.queue.flush();
  expect(send.mock.calls.map(([, text, options]) => [text, options])).toEqual([
    ["Passed on", expect.objectContaining({ at, forwarded: true })],
    ["Mine", expect.not.objectContaining({ forwarded: expect.anything() })],
  ]);
});

// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
it("retires a pending own-pod send once its SolidOS day is read back outside chat/", async () => {
  const { queue, sdk, send } = box(undefined, () => false);
  const elsewhere = "https://alice.example/Orchard/";
  await queue.send(elsewhere, "Orchard");
  const entry = required(queue.snapshot()[0]);
  expect(sdk.pending()).toHaveLength(1);
  const stored = { id: entry.id.replace(".ttl#", "/chat.ttl#"), author: webId };
  await queue.acknowledge(new Set([stored.id]), [stored]);
  expect(queue.snapshot()).toEqual([]);
  expect(sdk.pending()).toEqual([]);
  expect(send).not.toHaveBeenCalled();
});
