// AUTHORED-BY Claude Sonnet 5.5
import { createMemoryStorage } from "@jeswr/storage-client/memory";
import { createOutbox, type Outbox } from "@jeswr/suite-sdk/offline";
import { describe, expect, it, vi } from "vitest";
import { messageSubject } from "../src/apps/chat/lib/model";
import { countUnsentChat, discardUnsentChat } from "../src/apps/chat/state/discard-unsent";
import {
  canonicalStorage,
  chatOutboxNamespace,
  formerChatOutboxNamespace,
} from "../src/apps/chat/state/outbox";
import { box, boxes, idb, reopen, required, result, sender, webId } from "./chat-outbox-helpers";

const A = "https://alice.example/";
const B = "https://alice.example/second-storage/";
const roomA = `${A}chat/rooms/a/`;
const roomB = `${B}chat/rooms/b/`;

it("derives one stable namespace per storage that the SDK accepts", () => {
  const names = [A, B, "https://alice.example/second/", "https://other.example/"].map(
    chatOutboxNamespace,
  );
  expect(new Set(names).size).toBe(names.length);
  expect(chatOutboxNamespace(A)).toBe(chatOutboxNamespace(A));
  for (const name of names) expect(name).toMatch(/^chat-[0-9a-f]{14}$/);
});

it("keeps the first storage's rows untouched while a session on another storage of the same WebID runs", async () => {
  const first = box(undefined, () => false, webId, { storageUrl: A });
  await first.queue.send(roomA, "For storage A");
  expect(first.sdk.pending()).toHaveLength(1);
  first.close();
  const sendB = vi.fn(async (...args: Parameters<typeof result>) => result(...args));
  const second = box(sendB, () => true, webId, { storageUrl: B });
  await second.queue.ready;
  // Same WebID, other pod: nothing of A's is shown, replayed or marked failed.
  expect(second.queue.snapshot()).toEqual([]);
  expect(second.sdk.pending()).toEqual([]);
  await second.queue.send(roomB, "For storage B");
  await second.queue.flush();
  expect(sendB.mock.calls.map(([room]) => room)).toEqual([roomB]);
  second.close();
  const stored = await reopen(webId, A);
  expect(stored.pending().map((item) => item.status)).toEqual(["waiting"]);
  const back = box(undefined, () => true, webId, { storageUrl: A });
  await back.queue.ready;
  expect(back.queue.snapshot().map((row) => [row.draft, row.status])).toEqual([
    ["For storage A", "sending"],
  ]);
  await back.queue.flush();
  expect(back.send.mock.calls.map(([room, text]) => [room, text])).toEqual([
    [roomA, "For storage A"],
  ]);
});

it("hides and never sends an intent recorded for another storage, even in the same database", async () => {
  // A collision in the hashed namespace would put A's record in B's database: simulate it.
  const send = vi.fn(async (...args: Parameters<typeof result>) => result(...args));
  const other = box(send, () => true, webId, { storageUrl: B });
  await other.queue.ready;
  await other.sdk.enqueue({
    op: "write",
    url: `${B}chat/rooms/b/2026/01/01.ttl`,
    body: JSON.stringify({
      webId,
      storageUrl: A,
      room: roomB,
      draft: "Wrong storage",
      localId: "x",
      at: "2026-01-01T00:00:00.000Z",
    }),
    contentType: "application/vnd.solid-suite.chat-intent+json",
    guard: { tag: "chat.message.v1" },
  });
  await other.queue.flush();
  expect(other.queue.snapshot()).toEqual([]);
  expect(send).not.toHaveBeenCalled();
});

describe("one queue per storage root, however it is spelled (D8)", () => {
  const spelled = "https://ALICE.example:443";
  const canonical = "https://alice.example/";
  const room = `${canonical}chat/rooms/a/`;
  const formerName = () => formerChatOutboxNamespace(spelled) as string;
  async function openFormer() {
    const outbox = createOutbox({ webId, idb, namespace: formerName() });
    boxes.push(outbox);
    await outbox.ready;
    return outbox;
  }
  /** Queue an intent under the former (exact-string) namespace, as Chat did before D8. */
  async function queueFormer(
    draft: string,
    initialStatus: "waiting" | "failed" = "waiting",
    body?: string,
    tag = "chat.message.v1",
  ) {
    const outbox = await openFormer();
    const localId = crypto.randomUUID();
    // Recent: a chat intent written over a day ago waits for Retry instead of sending itself.
    const at = new Date(Date.now() - 60_000);
    await outbox.enqueue({
      op: "write",
      url: messageSubject(room, at, localId).split("#")[0] as string,
      body:
        body ??
        JSON.stringify({
          webId,
          storageUrl: spelled,
          room,
          draft,
          localId,
          at: at.toISOString(),
        }),
      contentType: "application/vnd.solid-suite.chat-intent+json",
      guard: { tag },
      initialStatus,
    });
    outbox.close();
  }
  /** Today's queue for the spelled root, adopting from the former namespace. */
  function current(
    send = sender(),
    online = () => false,
    former: () => Outbox | undefined = () => createOutbox({ webId, idb, namespace: formerName() }),
    enqueue?: (sdk: Outbox) => void,
  ) {
    return box(send, online, webId, {
      storageUrl: spelled,
      open: () => {
        const sdk = createOutbox({ webId, idb, namespace: chatOutboxNamespace(spelled) });
        boxes.push(sdk);
        enqueue?.(sdk);
        return {
          outbox: sdk,
          storage: async () => createMemoryStorage({ root: canonical, protocol: "solid" }),
          former: () => {
            const outbox = former();
            if (outbox) boxes.push(outbox);
            return outbox;
          },
        };
      },
    });
  }

  it("names one namespace for every spelling of a root, and the former one only when it differs", () => {
    expect(canonicalStorage(spelled)).toBe(canonical);
    expect(canonicalStorage("not a url")).toBe("not a url");
    expect(chatOutboxNamespace(spelled)).toBe(chatOutboxNamespace(canonical));
    expect(chatOutboxNamespace("https://alice.example")).toBe(chatOutboxNamespace(canonical));
    expect(formerChatOutboxNamespace(canonical)).toBeUndefined();
    expect(formerChatOutboxNamespace("not a url")).toBeUndefined();
    expect(formerName()).toMatch(/^chat-[0-9a-f]{14}$/);
    expect(formerName()).not.toBe(chatOutboxNamespace(spelled));
  });

  it("moves rows queued under the former namespace over once, keeping waiting and failed", async () => {
    await queueFormer("waiting");
    await queueFormer("failed", "failed");
    await queueFormer("junk", "waiting", "{not json");
    await queueFormer("other", "waiting", "{}", "other.tag");
    let online = false;
    const send = sender();
    const { queue } = current(send, () => online);
    await queue.ready;
    expect(queue.snapshot().map((row) => [row.draft, row.status])).toEqual([
      ["waiting", "sending"],
      ["failed", "failed"],
    ]);
    // Moved rows and undecodable chat intents leave; another tag's record is not Chat's.
    expect((await openFormer()).pending().map((item) => item.guard?.tag)).toEqual(["other.tag"]);
    online = true;
    await queue.flush();
    await queue.retry(required(queue.snapshot()[1]).id);
    expect(send.mock.calls.map(([, draft]) => draft)).toEqual(["waiting", "failed"]);
    expect(queue.snapshot().map((row) => row.status)).toEqual([undefined, undefined]);
  });

  it("keeps a former row whose body cannot be read for the next mount (L4)", async () => {
    await queueFormer("unreadable");
    const { queue, close } = current(
      sender(),
      () => false,
      () => {
        const outbox = createOutbox({ webId, idb, namespace: formerName() });
        vi.spyOn(outbox, "localBody").mockRejectedValue(new DOMException("x", "UnknownError"));
        return outbox;
      },
    );
    await queue.ready;
    expect(queue.snapshot()).toEqual([]);
    close();
    expect((await openFormer()).pending()).toHaveLength(1);
    // Read normally, it moves over.
    const next = current();
    await next.queue.ready;
    expect(next.queue.snapshot().map((row) => row.draft)).toEqual(["unreadable"]);
  });

  it("drops a former row whose body was read and is missing, so it is not kept forever (PR 872 F4)", async () => {
    await queueFormer("bodiless");
    await queueFormer("whole");
    const { queue } = current(
      sender(),
      () => false,
      () => {
        const outbox = createOutbox({ webId, idb, namespace: formerName() });
        const read = outbox.localBody.bind(outbox);
        // The first row's record has no body; the read itself succeeds.
        let first = true;
        vi.spyOn(outbox, "localBody").mockImplementation(async (id) => {
          if (!first) return read(id);
          first = false;
          return null;
        });
        return outbox;
      },
    );
    await queue.ready;
    expect(queue.snapshot().map((row) => row.draft)).toEqual(["whole"]);
    // Gone from the former queue, so it is neither retried on mount nor counted at sign-out.
    expect((await openFormer()).pending()).toEqual([]);
    expect(await countUnsentChat({ webId, storageUrl: spelled }, idb, false)).toBe(1);
  });

  it("a discard waits for a move in progress, so the row it read cannot come back (r8 L3)", async () => {
    await queueFormer("racing");
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let reading = () => {};
    const read = new Promise<void>((resolve) => {
      reading = resolve;
    });
    // Another tab's Chat is mid-move: it has read the former row and not yet queued it here.
    const { queue } = current(sender(), undefined, () => {
      const outbox = createOutbox({ webId, idb, namespace: formerName() });
      const real = outbox.localBody.bind(outbox);
      vi.spyOn(outbox, "localBody").mockImplementation(async (id) => {
        const body = await real(id);
        reading();
        await gate;
        return body;
      });
      return outbox;
    });
    await read;
    const discarding = discardUnsentChat({ webId, storageUrl: spelled }, idb, false);
    await new Promise((resolve) => setTimeout(resolve, 20));
    release();
    await Promise.all([queue.ready, discarding]);
    // Without the move's lock the discard would empty both queues first, and the move would
    // then write the row it read into today's queue.
    expect(await countUnsentChat({ webId, storageUrl: spelled }, idb, false)).toBe(0);
    await vi.waitFor(() => expect(queue.snapshot()).toEqual([]));
  });

  it("accepts an intent whose root is spelled differently from this session's", async () => {
    // Stored by a session that spelled the root canonically, read by one that does not.
    const first = box(undefined, () => false, webId, { storageUrl: canonical });
    await first.queue.send(room, "from the canonical session");
    first.close();
    const { queue } = current();
    await queue.ready;
    expect(queue.snapshot().map((row) => row.draft)).toEqual(["from the canonical session"]);
  });

  it("keeps a row in the former queue when it cannot be queued here, and survives a broken one", async () => {
    await queueFormer("kept");
    const { queue, close } = current(
      sender(),
      () => false,
      undefined,
      (sdk) => {
        vi.spyOn(sdk, "enqueue").mockRejectedValue(new DOMException("full", "QuotaExceededError"));
      },
    );
    await queue.ready;
    expect(queue.snapshot()).toEqual([]);
    close();
    expect((await openFormer()).pending()).toHaveLength(1);
    const broken = current(
      sender(),
      () => false,
      () => {
        throw new Error("cannot open");
      },
    );
    await broken.queue.ready;
    broken.close();
    const none = current(
      sender(),
      () => false,
      () => undefined,
    );
    await none.queue.ready;
    expect(none.queue.snapshot()).toEqual([]);
  });
});
