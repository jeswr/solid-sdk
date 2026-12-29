// AUTHORED-BY Claude Opus 5.5
// sst-5c53: a tab without a usable IndexedDB sends rows directly and keeps a localStorage copy;
// another tab must not import that copy and send it a second time while the first is open.
import { expect, it, vi } from "vitest";
import { ChatLocalState } from "../src/apps/chat/state/local-state";
import { box, room, sender, stubLocalStorage, webId } from "./chat-outbox-helpers";

const DIRECT = "solid-suite:chat-direct:";
/** An in-memory Web Locks stub: a lock is held while its callback runs. */
function stubLocks(query?: () => Promise<{ held: { name?: string }[] }>) {
  const held = new Set<string>();
  const request = vi.fn((name: string, ...rest: unknown[]) => {
    const callback = rest.at(-1) as () => Promise<unknown>;
    held.add(name);
    return Promise.resolve(callback()).finally(() => held.delete(name));
  });
  vi.stubGlobal("navigator", {
    onLine: true,
    locks: {
      request,
      query: query ?? (async () => ({ held: [...held].map((name) => ({ name })) })),
    },
  });
  return { held, request };
}
const noIndexedDb = {
  open: () => {
    throw new Error("No IndexedDB");
  },
};
const copy = (localId: string, tab?: string) => ({
  localId,
  at: new Date().toISOString(),
  draft: `draft ${localId}`,
  status: "sending",
  ...(tab ? { tab } : {}),
});
const stored = () =>
  (new ChatLocalState(webId).read("outbox", room) as { localId: string }[] | null)?.map(
    (value) => value.localId,
  );

it("marks a directly sent copy with this tab, holding one lock for the tab's lifetime", async () => {
  stubLocalStorage();
  const { held, request } = stubLocks();
  const send = vi.fn(async () => {
    throw new TypeError("Failed to fetch");
  });
  const { queue } = box(send, () => false, webId, noIndexedDb);
  await queue.send(room, "one");
  await queue.send(room, "two");
  const values = new ChatLocalState(webId).read("outbox", room) as { tab?: string }[];
  expect(values).toHaveLength(2);
  const [tab] = [...held].filter((name) => name.startsWith(DIRECT));
  expect(tab).toBeDefined();
  expect(values.map((value) => `${DIRECT}${value.tab}`)).toEqual([tab, tab]);
  expect(request.mock.calls.filter(([name]) => name.startsWith(DIRECT))).toHaveLength(1);
  // This tab's own copies are still its to show and send on the next mount.
  const again = box(sender(), () => true, webId, noIndexedDb);
  await again.queue.ready;
  expect(again.queue.snapshot().map((row) => row.draft)).toEqual(["one", "two"]);
});

it("leaves another open tab's copy alone, and imports it once that tab has closed", async () => {
  const data = stubLocalStorage();
  const { held } = stubLocks();
  new ChatLocalState(webId).write("outbox", room, [
    copy("theirs", "tab-b"),
    copy("closed", "tab-c"),
    copy("unmarked"),
  ]);
  held.add(`${DIRECT}tab-b`);
  const send = sender();
  const first = box(send, () => false, webId);
  await first.queue.ready;
  // tab-c is not open and the unmarked copy predates marks: both are imported.
  expect(first.sdk.pending()).toHaveLength(2);
  expect(first.queue.snapshot().map((row) => row.localId)).toEqual(["closed", "unmarked"]);
  expect(stored()).toEqual(["theirs"]);
  first.close();
  // tab-b closes without sending: its copy is abandoned, and the next mount imports it.
  held.delete(`${DIRECT}tab-b`);
  const second = box(send, () => false, webId);
  await second.queue.ready;
  expect(second.sdk.pending()).toHaveLength(3);
  expect(data.size).toBe(0);
});

it("does not hold another open tab's copy when this tab has no IndexedDB either", async () => {
  stubLocalStorage();
  const { held } = stubLocks();
  new ChatLocalState(webId).write("outbox", room, [copy("theirs", "tab-b"), copy("mine")]);
  held.add(`${DIRECT}tab-b`);
  const send = sender();
  const { queue } = box(send, () => true, webId, noIndexedDb);
  await queue.ready;
  expect(queue.snapshot().map((row) => row.localId)).toEqual(["mine"]);
  await queue.flush();
  expect(send).toHaveBeenCalledOnce();
  expect(stored()).toEqual(["theirs"]);
});

it("treats every copy as abandoned when the held locks cannot be listed", async () => {
  stubLocalStorage();
  stubLocks(async () => {
    throw new DOMException("no", "SecurityError");
  });
  new ChatLocalState(webId).write("outbox", room, [copy("theirs", "tab-b")]);
  const { queue } = box(sender(), () => false, webId);
  await queue.ready;
  expect(queue.snapshot().map((row) => row.localId)).toEqual(["theirs"]);
  expect(stored()).toBeUndefined();
});

it("counts a tab whose lock is still pending as open (review L6)", async () => {
  stubLocalStorage();
  stubLocks(async () => ({ held: [], pending: [{ name: `${DIRECT}tab-b` }] }) as never);
  new ChatLocalState(webId).write("outbox", room, [copy("theirs", "tab-b"), copy("mine")]);
  const { queue } = box(sender(), () => false, webId);
  await queue.ready;
  expect(queue.snapshot().map((row) => row.localId)).toEqual(["mine"]);
  expect(stored()).toEqual(["theirs"]);
});

it("writes the envelope back from a fresh read, so copies changed meanwhile are respected (review L6)", async () => {
  stubLocalStorage();
  const { held } = stubLocks();
  held.add(`${DIRECT}tab-b`);
  const local = new ChatLocalState(webId);
  local.write("outbox", room, [copy("theirs", "tab-b"), copy("gone", "tab-b"), copy("mine")]);
  const { queue } = box(sender(), () => false, webId, {
    onOpen: (sdk) => {
      const enqueue = sdk.enqueue.bind(sdk);
      vi.spyOn(sdk, "enqueue").mockImplementation((...args) => {
        // While this tab imports, tab-b sends and removes one copy and another tab adds one.
        local.write("outbox", room, [copy("theirs", "tab-b"), copy("new", "tab-d")]);
        return enqueue(...args);
      });
    },
  });
  await queue.ready;
  expect(queue.snapshot().map((row) => row.localId)).toEqual(["mine"]);
  expect(stored()).toEqual(["theirs", "new"]);
});
