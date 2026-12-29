// AUTHORED-BY Claude Opus 5.5
// sst-5c53, in its own file: the tab's direct-send lock is module state, asked for once per tab.
import { expect, it, vi } from "vitest";
import { box, room, sender, stubLocalStorage, webId } from "./chat-outbox-helpers";

const DIRECT = "solid-suite:chat-direct:";
const noIndexedDb = {
  open: () => {
    throw new Error("No IndexedDB");
  },
};

it("asks for the tab's lock again after a refused request, and ignores unnamed or missing lock lists", async () => {
  stubLocalStorage();
  const request = vi.fn((name: string, ..._rest: unknown[]) =>
    name.startsWith(DIRECT)
      ? Promise.reject(new DOMException("no", "AbortError"))
      : Promise.resolve((_rest.at(-1) as () => unknown)()),
  );
  let listing: { held?: { name?: string }[] } = {};
  vi.stubGlobal("navigator", {
    onLine: true,
    locks: { request, query: async () => listing },
  });
  const send = vi.fn(async () => {
    throw new TypeError("Failed to fetch");
  });
  const { queue } = box(send, () => false, webId, noIndexedDb);
  await queue.ready;
  await queue.send(room, "one");
  await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(1));
  await Promise.resolve();
  await queue.send(room, "two");
  expect(request.mock.calls.filter(([name]) => name.startsWith(DIRECT))).toHaveLength(2);
  listing = { held: [{}, { name: "unrelated" }] };
  const other = box(sender(), () => false, webId);
  await other.queue.ready;
  expect(other.queue.snapshot().map((row) => row.draft)).toEqual(["one", "two"]);
});
