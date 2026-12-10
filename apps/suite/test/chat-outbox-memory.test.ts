// AUTHORED-BY Claude Opus 5.5
import type { Outbox } from "@jeswr/suite-sdk/offline";
import { expect, it, vi } from "vitest";
import { ChatLocalState } from "../src/apps/chat/state/local-state";
import { box, room, sender, stubLocalStorage, webId } from "./chat-outbox-helpers";

const noIndexedDb = {
  open: () => {
    throw new Error("No IndexedDB");
  },
};
/** A send that fails while offline, as the direct path tries at once. */
function transport(online: () => boolean) {
  const deliver = sender();
  const send = vi.fn(async (...args: Parameters<typeof deliver>) => {
    if (!online()) throw new TypeError("Failed to fetch");
    return deliver(...args);
  });
  return { send, deliver };
}

it("keeps a row sent directly over an unmount, and sends it from the next mount (int12 delta D7)", async () => {
  const data = stubLocalStorage();
  let online = false;
  const { send, deliver } = transport(() => online);
  const first = box(send, () => online, webId, noIndexedDb);
  await first.queue.send(room, "kept over unmount", `${room}2026/01/01.ttl#parent`);
  expect(first.queue.snapshot().map((row) => row.status)).toEqual(["sending"]);
  const [stored] = new ChatLocalState(webId).read("outbox", room) as Record<string, unknown>[];
  expect(stored).toMatchObject({
    localId: first.queue.snapshot()[0]?.localId,
    draft: "kept over unmount",
    status: "sending",
    inReplyTo: `${room}2026/01/01.ttl#parent`,
  });
  // Chat unmounts (another app opens); the in-memory queue is gone.
  first.close();
  online = true;
  const second = box(send, () => online, webId, noIndexedDb);
  expect(second.queue.snapshot().map((row) => row.draft)).toEqual(["kept over unmount"]);
  await second.queue.flush();
  expect(deliver).toHaveBeenCalledOnce();
  expect(deliver.mock.calls[0]?.[2]).toMatchObject({ id: stored?.localId });
  expect(second.queue.snapshot().map((row) => row.status)).toEqual([undefined]);
  expect(data.size).toBe(0);
});

it("keeps a row whose enqueue failed until it is sent, and drops the copy of a discarded one", async () => {
  const data = stubLocalStorage();
  let online = false;
  const { send, deliver } = transport(() => online);
  const { queue } = box(send, () => online, webId, {
    onOpen: (sdk: Outbox) => {
      vi.spyOn(sdk, "enqueue").mockRejectedValue(new DOMException("full", "QuotaExceededError"));
    },
  });
  await queue.ready;
  await queue.send(room, "quota");
  await queue.send(room, "discarded");
  expect(
    (new ChatLocalState(webId).read("outbox", room) as { draft: string }[]).map((v) => v.draft),
  ).toEqual(["quota", "discarded"]);
  await queue.discard(queue.snapshot()[1]?.id as string);
  expect(
    (new ChatLocalState(webId).read("outbox", room) as { draft: string }[]).map((v) => v.draft),
  ).toEqual(["quota"]);
  online = true;
  await queue.flush();
  expect(deliver).toHaveBeenCalledOnce();
  expect(data.size).toBe(0);
});

it("still sends from memory when localStorage refuses the copy", async () => {
  stubLocalStorage();
  vi.spyOn(localStorage, "setItem").mockImplementation(() => {
    throw new DOMException("full", "QuotaExceededError");
  });
  const send = sender();
  const { queue } = box(send, () => true, webId, noIndexedDb);
  await queue.send(room, "memory only");
  await vi.waitFor(() => expect(send).toHaveBeenCalledOnce());
  expect(queue.snapshot().map((row) => row.status)).toEqual([undefined]);
});
