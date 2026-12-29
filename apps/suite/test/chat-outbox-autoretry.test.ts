// AUTHORED-BY Claude Opus 5.5
import { StorageError } from "@jeswr/storage-client";
import { createMemoryStorage } from "@jeswr/storage-client/memory";
import { createOutbox } from "@jeswr/suite-sdk/offline";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AUTO_RETRY_DELAYS_MS, MAX_RETRY_AFTER_MS } from "../src/apps/chat/state/outbox";
import { box, reopen, required, room, sender, storageUrl, webId } from "./chat-outbox-helpers";

afterEach(() => vi.useRealTimers());
const fakeTimers = () => vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
const unavailable = () => Object.assign(new Error("Service Unavailable"), { status: 503 });
const statuses = (queue: { snapshot(): { status?: string | undefined }[] }) =>
  queue.snapshot().map((entry) => entry.status);
/** A queue factory without IndexedDB, so rows are sent directly. */
const direct = () => ({
  open: () => {
    vi.stubGlobal("indexedDB", undefined);
    return {
      outbox: createOutbox({ webId }),
      storage: async () => createMemoryStorage({ root: storageUrl, protocol: "solid" }),
    };
  },
});

describe("automatic retry of transient failures (PR 601 F9)", () => {
  it.each([
    ["queued", {}],
    ["direct", direct()],
  ])("shows Retry at once and delivers a %s row after a 503 without the person", async (_, options) => {
    fakeTimers();
    const send = sender();
    send.mockRejectedValueOnce(unavailable());
    const { queue } = box(send, () => true, webId, options);
    await queue.ready;
    await queue.send(room, "server blip");
    expect(statuses(queue)).toEqual(["failed"]);
    await vi.advanceTimersByTimeAsync(AUTO_RETRY_DELAYS_MS[0] - 1);
    expect(send).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(1);
    await vi.waitFor(() => expect(statuses(queue)).toEqual([undefined]));
    expect(send).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("backs off 2, 4, 8 and 16 seconds, then leaves the row for Retry, which starts over", async () => {
    fakeTimers();
    const send = sender();
    send.mockRejectedValue(new TypeError("Failed to fetch"));
    const { queue, sdk } = box(send, () => true);
    await queue.ready;
    await queue.send(room, "flaky link");
    for (const [index, delay] of AUTO_RETRY_DELAYS_MS.entries()) {
      await vi.advanceTimersByTimeAsync(delay - 1);
      expect(send).toHaveBeenCalledTimes(index + 1);
      await vi.advanceTimersByTimeAsync(1);
      await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(index + 2));
    }
    await vi.advanceTimersByTimeAsync(60_000);
    expect(send).toHaveBeenCalledTimes(AUTO_RETRY_DELAYS_MS.length + 1);
    expect(statuses(queue)).toEqual(["failed"]);
    expect(sdk.pending().map((item) => item.status)).toEqual(["failed"]);
    expect(vi.getTimerCount()).toBe(0);
    // The person's Retry fails transiently again: automatic retries start over.
    await queue.retry(required(queue.snapshot()[0]).id);
    expect(send).toHaveBeenCalledTimes(AUTO_RETRY_DELAYS_MS.length + 2);
    send.mockImplementation(sender());
    await vi.advanceTimersByTimeAsync(AUTO_RETRY_DELAYS_MS[0]);
    await vi.waitFor(() => expect(statuses(queue)).toEqual([undefined]));
    expect((await reopen()).pending()).toEqual([]);
  });

  it.each([
    ["a 403", () => Object.assign(new Error("Forbidden"), { status: 403 })],
    ["a refusal with no status", () => new Error("Refused")],
  ])("never retries %s on its own", async (_, failure) => {
    fakeTimers();
    const send = sender();
    send.mockRejectedValueOnce(failure());
    const { queue } = box(send, () => true);
    await queue.ready;
    await queue.send(room, "not allowed");
    expect(statuses(queue)).toEqual(["failed"]);
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(send).toHaveBeenCalledOnce();
  });

  it("retries a failed pod discovery, then delivers the waiting row", async () => {
    fakeTimers();
    let fail = true;
    const storage = vi.fn(async () => {
      if (fail) throw new TypeError("Failed to fetch");
      return createMemoryStorage({ root: storageUrl, protocol: "solid" });
    });
    let online = false;
    const send = sender();
    const { queue } = box(send, () => online, webId, { storage });
    await queue.ready;
    await queue.send(room, "queued offline");
    online = true;
    await queue.flush();
    await vi.waitFor(() => expect(statuses(queue)).toEqual(["failed"]));
    fail = false;
    await vi.advanceTimersByTimeAsync(AUTO_RETRY_DELAYS_MS[0]);
    await vi.waitFor(() => expect(statuses(queue)).toEqual([undefined]));
    expect(storage).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenCalledOnce();
  });

  it("retries a discovery that could not reach the pod (a network storage error, L5)", async () => {
    fakeTimers();
    let fail = true;
    const storage = vi.fn(async () => {
      if (fail) throw new StorageError("network", { url: storageUrl, method: "GET" });
      return createMemoryStorage({ root: storageUrl, protocol: "solid" });
    });
    let online = false;
    const send = sender();
    const { queue } = box(send, () => online, webId, { storage });
    await queue.ready;
    await queue.send(room, "queued offline");
    online = true;
    await queue.flush();
    await vi.waitFor(() => expect(statuses(queue)).toEqual(["failed"]));
    fail = false;
    await vi.advanceTimersByTimeAsync(AUTO_RETRY_DELAYS_MS[0]);
    await vi.waitFor(() => expect(statuses(queue)).toEqual([undefined]));
    expect(send).toHaveBeenCalledOnce();
  });

  it.each([
    ["a Retry-After longer than the backoff", 10_000, 10_000],
    ["a Retry-After past the cap", 3_600_000, MAX_RETRY_AFTER_MS],
    ["a Retry-After shorter than the backoff", 500, AUTO_RETRY_DELAYS_MS[0]],
  ])("waits for %s on a 429 (L5)", async (_, retryAfterMs, wait) => {
    fakeTimers();
    const send = sender();
    send.mockRejectedValueOnce(
      new StorageError("rate-limited", {
        url: storageUrl,
        method: "PUT",
        status: 429,
        retryAfterMs,
      }),
    );
    // Sent directly (no IndexedDB), so a retry's send is observable as soon as its timer fires.
    const { queue } = box(send, () => true, webId, direct());
    await queue.ready;
    await queue.send(room, "slow down");
    expect(statuses(queue)).toEqual(["failed"]);
    await vi.advanceTimersByTimeAsync(wait - 1);
    expect(send).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(1);
    await vi.waitFor(() => expect(statuses(queue)).toEqual([undefined]));
  });

  it("skips a row discarded before its retry, and arms nothing once closed", async () => {
    fakeTimers();
    const send = sender();
    send.mockRejectedValue(unavailable());
    const { queue, close } = box(send, () => true);
    await queue.ready;
    await queue.send(room, "discard me");
    await queue.discard(required(queue.snapshot()[0]).id);
    await vi.advanceTimersByTimeAsync(AUTO_RETRY_DELAYS_MS[0]);
    expect(send).toHaveBeenCalledOnce();
    await queue.send(room, "closing");
    expect(vi.getTimerCount()).toBe(1);
    close();
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(send).toHaveBeenCalledTimes(2);
  });
});
