// AUTHORED-BY Claude Fable 5.2
import type { Outbox } from "@jeswr/suite-sdk/offline";
import { expect, it, vi } from "vitest";
import type { Message } from "../src/apps/chat/lib/client";
import { ChatModelError } from "../src/apps/chat/lib/model";
import { box, result, room, sender, webId } from "./chat-outbox-helpers";

type Delegate = Parameters<Outbox["registerDelegate"]>[1];

it("announces a delivered v2 message once when its record is replayed again", async () => {
  const stored = `${room}members/alice/2026/06/01.ttl#stored`;
  let online = false;
  let delegate!: Delegate;
  const saved = vi.fn<(message: Message) => void>();
  const send = vi
    .fn<(...args: Parameters<typeof result>) => Promise<Message>>()
    // A v2 room stores the message under another ID than the room-level intent ID.
    .mockImplementationOnce(async (...args) => ({ ...result(...args), id: stored }))
    // The SDK could not drop the record: the next replay reports the same duplicate.
    .mockRejectedValue(new ChatModelError("duplicate", stored));
  const { queue, sdk } = box(send, () => online, webId, {
    onSaved: saved,
    onOpen: (opened) => {
      const register = opened.registerDelegate.bind(opened);
      vi.spyOn(opened, "registerDelegate").mockImplementation((tag, handler) => {
        delegate = handler;
        return register(tag, handler);
      });
    },
  });
  await queue.send(room, "Hello");
  const [record] = sdk.pending();
  const delivery = {
    op: "write",
    purpose: "replay",
    url: record?.url,
    body: await sdk.localBody(record?.id as string),
  } as Parameters<Delegate>[0];
  const context = { signal: new AbortController().signal } as Parameters<Delegate>[1];
  online = true;
  await delegate(delivery, context);
  expect(saved).toHaveBeenCalledOnce();
  await delegate(delivery, context);
  expect(send).toHaveBeenCalledTimes(2);
  expect(saved).toHaveBeenCalledOnce();
  expect(saved.mock.calls[0]?.[0].id).toBe(stored);
});

it("reads a record that is not a chat intent once, not on every refresh", async () => {
  const reads: string[] = [];
  const { queue, sdk } = box(sender(), () => false, webId, {
    onOpen: (opened) => {
      const localBody = opened.localBody.bind(opened);
      vi.spyOn(opened, "localBody").mockImplementation((id) => {
        reads.push(id);
        return localBody(id);
      });
    },
  });
  await queue.ready;
  // Tagged as Chat's, but its body is not an intent (corrupt, or misplaced).
  const corrupt = await sdk.enqueue({
    op: "write",
    url: `${room}2026/06/01.ttl`,
    body: "not json",
    contentType: "application/vnd.solid-suite.chat-intent+json",
    label: "Send chat message",
    guard: { tag: "chat.message.v1" },
  });
  await queue.send(room, "one");
  await queue.send(room, "two");
  await queue.discard(queue.snapshot()[0]?.id as string);
  expect(queue.snapshot().map((entry) => entry.draft)).toEqual(["two"]);
  // `remove` reads its first ID once on purpose; refreshes add no further read of the record.
  expect(reads.filter((id) => id === corrupt.id)).toHaveLength(1);
});

it("reads an intent again on the next refresh after its body read failed", async () => {
  let fail = true;
  const a = box(sender(), () => false, webId, {
    onOpen: (opened) => {
      const localBody = opened.localBody.bind(opened);
      vi.spyOn(opened, "localBody").mockImplementation(async (id) => {
        if (fail) throw new DOMException("read failed", "UnknownError");
        return localBody(id);
      });
    },
  });
  const b = box();
  await Promise.all([a.queue.ready, b.queue.ready]);
  await b.queue.send(room, "one");
  await vi.waitFor(() => expect(a.sdk.localBody).toHaveBeenCalled());
  expect(a.queue.snapshot()).toEqual([]);
  fail = false;
  await b.queue.send(room, "two");
  await vi.waitFor(() =>
    expect(a.queue.snapshot().map((row) => row.draft)).toEqual(["one", "two"]),
  );
});
