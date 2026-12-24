// AUTHORED-BY Claude Opus 5.6
import { beforeEach, expect, it, vi } from "vitest";
import { addressKey, onBlockedListChange } from "../src/lib/chat-blocked";
import {
  BLOCKED_DEADLINE_MS,
  createBlockedSenders,
} from "../src/shell/notifications/blocked-senders";
import "./drive-ui-dom";

const load = vi.hoisted(() => vi.fn());
vi.mock("../src/apps/chat/state/blocked-list", () => ({ loadBlockedWebIds: load }));

const BOB = "https://bob.example/~bob/card#me";
const fetch = vi.fn<typeof globalThis.fetch>();
const account = { webId: "https://a.example/me", storageUrl: "https://a.example/", fetch };
beforeEach(() => {
  vi.resetAllMocks();
  load.mockResolvedValue(new Set([BOB]));
});

it.each([
  "https://BOB.example/~bob/card#me",
  "HTTPS://bob.example:443/~bob/card#me",
  "https://bob.example/%7Ebob/card#me",
  "https://bob.example/%7ebob/c%61rd#me",
  "https://bob.example/x/../~bob/card#me",
])("knows a blocked person by another spelling of their address: %s", async (spelling) => {
  expect((await createBlockedSenders(account)())(spelling)).toBe(true);
});

it.each([
  "https://bob.example/~bob/card",
  "https://bob.example/~bob/card#other",
  "https://bob.example/~BOB/card#me",
  "https://bob.example.evil/~bob/card#me",
  "bob",
])("does not take another address for theirs: %s", async (other) => {
  expect((await createBlockedSenders(account)())(other)).toBe(false);
});

it("keeps escapes that change what an address means", () => {
  expect(addressKey("https://a.example/x%2fy")).toBe("https://a.example/x%2Fy");
  expect(addressKey("https://a.example/x%2fy")).not.toBe(addressKey("https://a.example/x/y"));
});

it("shares one read between sources, and reads again for the next refresh", async () => {
  const blocked = createBlockedSenders(account);
  await Promise.all([blocked(), blocked()]);
  expect(load).toHaveBeenCalledTimes(1);
  load.mockResolvedValue(new Set());
  expect((await blocked())(BOB)).toBe(false);
  expect(load).toHaveBeenCalledTimes(2);
});

it("still answers when the list can't be read, with what it last knew", async () => {
  const blocked = createBlockedSenders(account);
  load.mockRejectedValueOnce(new Error("offline"));
  expect((await blocked())(BOB)).toBe(false);
  expect((await blocked())(BOB)).toBe(true);
  load.mockRejectedValueOnce(new Error("offline"));
  expect((await blocked())(BOB)).toBe(true);
});

it("stops waiting for a pod that doesn't answer", async () => {
  const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(AbortSignal.abort());
  await createBlockedSenders(account)();
  expect(timeout).toHaveBeenCalledWith(BLOCKED_DEADLINE_MS);
  const [session] = load.mock.calls[0] as [typeof account];
  await expect(session.fetch("https://a.example/list")).rejects.toMatchObject({
    name: "AbortError",
  });
});

it("hears of a change made in another window, and of nothing else", async () => {
  vi.useFakeTimers();
  const changed = vi.fn();
  const stop = onBlockedListChange(changed);
  const stored = (key: string | null) => {
    const event = new Event("storage");
    window.dispatchEvent(Object.assign(event, { key }));
    vi.runAllTimers();
  };
  for (const other of [null, "x", 'solid-suite:chat:v1:blocked-name:["a","b"]']) stored(other);
  expect(changed).not.toHaveBeenCalled();
  stored('solid-suite:chat:v1:blocked:["a","b"]');
  stored('solid-suite:chat:v1:blocked-here:["a","b"]');
  expect(changed).toHaveBeenCalledTimes(2);
  stop();
  stored('solid-suite:chat:v1:blocked:["a","b"]');
  expect(changed).toHaveBeenCalledTimes(2);
  vi.useRealTimers();
});
