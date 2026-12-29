// AUTHORED-BY Claude Opus 5.5
import { expect, it, vi } from "vitest";
import { STALE_INTENT_MS } from "../src/apps/chat/state/outbox";
import { box, room, sender, webId } from "./chat-outbox-helpers";

/** Move the clock past the staleness bound; `new Date()` in `send` keeps the real time. */
function later() {
  const start = Date.now();
  vi.spyOn(Date, "now").mockReturnValue(start + STALE_INTENT_MS + 60_000);
}

it("does not replay a queued message written over a day ago until the user retries it (PR 601 F7)", async () => {
  let online = false;
  const send = sender();
  const { queue, sdk } = box(send, () => online);
  await queue.ready;
  await queue.send(room, "written offline");
  expect(sdk.pending().map((item) => item.status)).toEqual(["waiting"]);
  later();
  online = true;
  await queue.flush();
  // Refused before any request: the room's members or access may have changed since.
  expect(send).not.toHaveBeenCalled();
  await vi.waitFor(() =>
    expect(queue.snapshot().map((row) => [row.status, row.stale])).toEqual([["failed", true]]),
  );
  expect(sdk.pending().map((item) => item.status)).toEqual(["failed"]);
  // Retry is the confirmation: it is sent to the room as it is now.
  await queue.retry(queue.snapshot()[0]?.id as string);
  expect(send).toHaveBeenCalledOnce();
  expect(sdk.pending()).toEqual([]);
  expect(queue.snapshot().map((row) => row.status)).toEqual([undefined]);
});

it("holds an old in-memory message for Retry too, and a discarded one forgets the confirmation", async () => {
  let online = false;
  const deliver = sender();
  // The direct path tries at once: offline, the request fails and the row keeps waiting.
  const send = vi.fn(async (...args: Parameters<typeof deliver>) => {
    if (!online) throw new TypeError("Failed to fetch");
    return deliver(...args);
  });
  const { queue } = box(send, () => online, webId, {
    open: () => {
      throw new Error("No IndexedDB");
    },
  });
  await queue.send(room, "in memory");
  await queue.send(room, "discarded");
  expect(queue.snapshot().map((row) => row.status)).toEqual(["sending", "sending"]);
  later();
  online = true;
  await queue.flush();
  expect(deliver).not.toHaveBeenCalled();
  expect(queue.snapshot().map((row) => [row.status, row.stale])).toEqual([
    ["failed", true],
    ["failed", true],
  ]);
  const [kept, dropped] = queue.snapshot();
  await queue.discard(dropped?.id as string);
  await queue.retry(kept?.id as string);
  await vi.waitFor(() => expect(deliver).toHaveBeenCalledOnce());
  expect(deliver.mock.calls[0]?.[1]).toBe("in memory");
  await vi.waitFor(() =>
    expect(queue.snapshot().map((row) => [row.status, row.stale])).toEqual([
      [undefined, undefined],
    ]),
  );
});
