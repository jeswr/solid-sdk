// AUTHORED-BY Claude Opus 5.5
import { afterEach, expect, it, vi } from "vitest";
import { ChatClient, type Message } from "../src/apps/chat/lib/client";
import { createDemoPod } from "../src/lib/demo-pod/pod";

const ROOT = "https://alice.example/";
const ME = `${ROOT}profile#me`;
afterEach(() => vi.restoreAllMocks());

it("sends a reply that names its parent and reads it back as a thread reply", async () => {
  const client = new ChatClient(createDemoPod({ root: ROOT }).fetch, ROOT, ME);
  const room = await client.createRoom({ name: "Threads", members: [] });
  const parent = await client.send(room.url, "Lunch on Friday?");
  const reply = await client.send(room.url, "Yes please", { inReplyTo: parent.id });
  expect(reply.inReplyTo).toBe(parent.id);
  const { messages } = await client.messages(room.url);
  expect(messages.find((message) => message.id === reply.id)?.inReplyTo).toBe(parent.id);
  expect(messages.find((message) => message.id === parent.id)?.inReplyTo).toBeUndefined();
});

it("refuses a reply to anything that is not a message of this room, before any write", async () => {
  const pod = createDemoPod({ root: ROOT });
  const fetch = vi.fn(pod.fetch);
  const client = new ChatClient(fetch, ROOT, ME);
  const room = await client.createRoom({ name: "Threads", members: [] });
  const other = await client.createRoom({ name: "Other", members: [] });
  const elsewhere = await client.send(other.url, "Elsewhere");
  fetch.mockClear();
  for (const inReplyTo of [elsewhere.id, "https://evil.example/x#y", `${room.url}index.ttl#it`])
    await expect(client.send(room.url, "Reply", { inReplyTo })).rejects.toThrow();
  expect(fetch).not.toHaveBeenCalled();
});

it("matches is:thread against replies and drops hostile reply targets from the search snapshot", async () => {
  const client = new ChatClient(createDemoPod({ root: ROOT }).fetch, ROOT, ME);
  const room = await client.createRoom({ name: "Threads", members: [] });
  const parent = await client.send(room.url, "Garden plan");
  const reply = await client.send(room.url, "Garden reply", { inReplyTo: parent.id });
  const result = await client.search("is:thread", { timeZone: "UTC" });
  expect(result.results.map(({ message }) => message.id)).toEqual([reply.id]);
  const base = result.results[0]?.message as Message;
  vi.spyOn(client, "messages").mockResolvedValue({
    messages: [
      { ...base, id: `${base.id}1`, inReplyTo: "x".repeat(5000) },
      { ...base, id: `${base.id}2`, inReplyTo: "  " },
      { ...base, id: `${base.id}3`, inReplyTo: "https://alice.example/\ud800" },
      base,
    ],
    next: null,
  });
  const hostile = await client.search("is:thread", { timeZone: "UTC" });
  expect(hostile.results.map(({ message }) => message.id)).toEqual([reply.id]);
  expect(hostile.droppedRecords).toBe(3);
});

it("posts nothing more for a send whose signal has ended", async () => {
  const pod = createDemoPod({ root: ROOT });
  const limit = new AbortController();
  let ending = false;
  const methods: string[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const response = await pod.fetch(input, init);
    if (ending) {
      methods.push(init?.method ?? "GET");
      limit.abort(new Error("Too late"));
    }
    return response;
  };
  const client = new ChatClient(fetch, ROOT, ME);
  const room = await client.createRoom({ name: "Threads", members: [] });
  ending = true;
  await expect(client.send(room.url, "Late", { signal: limit.signal })).rejects.toThrow();
  expect(methods).toEqual(["GET"]);
  ending = false;
  expect((await client.messages(room.url)).messages).toEqual([]);
});
