// AUTHORED-BY Claude Opus 5.5
import { createMemoryStorage } from "@jeswr/storage-client/memory";
import { createOutbox, type Outbox } from "@jeswr/suite-sdk/offline";
import { expect, it, vi } from "vitest";
import { ChatLocalState } from "../src/apps/chat/state/local-state";
import { ChatOutbox, chatOutboxNamespace } from "../src/apps/chat/state/outbox";
import {
  box,
  boxes,
  idb,
  room,
  sender,
  storageUrl,
  stubLocalStorage,
  webId,
} from "./chat-outbox-helpers";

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

it("keeps the text of a row for a room outside the storage until it is discarded", async () => {
  const data = stubLocalStorage();
  const foreign = "https://bob.example/chat/rooms/b/";
  for (const options of [{}, noIndexedDb]) {
    const send = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });
    const { queue } = box(send, () => true, webId, options);
    await queue.ready;
    await queue.send(foreign, "not lost");
    expect(queue.snapshot()).toMatchObject([{ status: "failed", unsaved: true, kept: true }]);
    expect(new ChatLocalState(webId).read("outbox", foreign)).toMatchObject([
      { draft: "not lost" },
    ]);
    await queue.discard(queue.snapshot()[0]?.id as string);
    expect(data.size).toBe(0);
  }
});

it("shows it as not sent after a reload, and only Retry sends it", async () => {
  const data = stubLocalStorage();
  const foreign = "https://bob.example/chat/rooms/b/";
  const failing = vi.fn(async () => {
    throw new TypeError("Failed to fetch");
  });
  const first = box(failing, () => true);
  await first.queue.ready;
  await first.queue.send(foreign, "not lost");
  first.close();
  const send = sender();
  const { queue } = box(send, () => true);
  await queue.ready;
  expect(queue.snapshot()).toMatchObject([
    { draft: "not lost", status: "failed", unsaved: true, kept: true },
  ]);
  await queue.flush();
  expect(send).not.toHaveBeenCalled();
  await queue.retry(queue.snapshot()[0]?.id as string);
  expect(send).toHaveBeenCalledOnce();
  expect(queue.snapshot().map((row) => row.status)).toEqual([undefined]);
  expect(data.size).toBe(0);
});

it("does not import a row this tab already sends directly when the queue connects (review r3 finding 6)", async () => {
  const data = stubLocalStorage();
  const deliver = sender();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const send = vi.fn(async (...args: Parameters<typeof deliver>) => {
    await gate;
    return deliver(...args);
  });
  const sdk = createOutbox({ webId, idb, namespace: chatOutboxNamespace(storageUrl) });
  boxes.push(sdk);
  const queue = new ChatOutbox(
    { webId, send, storageUrl },
    () => true,
    () => ({
      outbox: sdk,
      storage: async () => createMemoryStorage({ root: storageUrl, protocol: "solid" }),
    }),
  );
  // Sent before the queue connects: delivered directly, with a localStorage copy.
  const sending = queue.send(room, "direct");
  await vi.waitFor(() => expect(send).toHaveBeenCalledOnce());
  expect(data.size).toBe(1);
  const close = queue.connect();
  await queue.ready;
  // The copy was not imported into IndexedDB, and stays until the direct send settles.
  expect(sdk.pending()).toEqual([]);
  expect(data.size).toBe(1);
  release();
  await sending;
  await queue.flush();
  expect(send).toHaveBeenCalledOnce();
  expect(queue.snapshot().map((row) => row.status)).toEqual([undefined]);
  expect(data.size).toBe(0);
  close();
});
