// AUTHORED-BY Claude Opus 5.6
/** The root page sends waiting changes before it goes on to the suite (sst-9ce7). */
import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DiaryStore, type SyncState } from "@/lib/cache/diary-store";
import { MemoryKv } from "@/lib/cache/kv";
import { SessionContext, type SessionValue } from "@/lib/session/context";
import { suiteDiaryUrl } from "@/lib/suite-url";
import { makeSession } from "../../test/session-harness";
import { LEAVE_LIMIT_MS, LeaveForSuite } from "./leave-for-suite";

const cache = vi.hoisted(() => ({ kv: undefined as unknown }));
vi.mock("@/lib/cache/kv", async (original) => ({
  ...(await original<typeof import("@/lib/cache/kv")>()),
  defaultKv: () => cache.kv,
}));

let kv: MemoryKv;
const go = vi.fn();
beforeEach(() => {
  vi.useFakeTimers();
  go.mockReset();
  kv = new MemoryKv();
  cache.kv = kv;
});
afterEach(() => vi.useRealTimers());

const cached = (sync: SyncState) =>
  new DiaryStore(kv, "https://alice.example/profile/card#me").putSymptom({
    kind: "symptom",
    ulid: "s1",
    url: "https://alice.example/health/diary/s1.ttl",
    symptomType: "bloating",
    onset: "2026-12-01T10:00:00.000Z",
    createdAt: "2026-12-01T10:00:00.000Z",
    sync,
  });
const page = (value: Partial<SessionValue>) => (
  <SessionContext.Provider value={{ ...makeSession().value, ...value }}>
    <LeaveForSuite go={go} />
  </SessionContext.Provider>
);
const settle = () => act(() => vi.advanceTimersByTimeAsync(0));

it("goes on at once, without waiting for the session, when nothing is waiting", async () => {
  await cached("synced");
  await kv.set("safety", { kind: "safetyContext", updatedAt: "2026-12-01T10:00:00.000Z" });
  const reconcile = vi.fn(async () => {});
  render(page({ status: "loading", reconcile }));
  await settle();
  expect(go).toHaveBeenCalledExactlyOnceWith(suiteDiaryUrl());
  expect(reconcile).not.toHaveBeenCalled();
});

it.each(["pending", "error"] as const)("sends a change marked %s first, then goes on", async (sync) => {
  await cached(sync);
  let finish = () => {};
  const reconcile = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
  const { rerender } = render(page({ status: "loading", reconcile }));
  await settle();
  expect(screen.getByRole("status")).toHaveTextContent("Saving your latest changes first");
  expect(screen.getByRole("link", { name: "Open it now" })).toHaveAttribute("href", suiteDiaryUrl());
  expect(reconcile).not.toHaveBeenCalled();
  rerender(page({ status: "authed", reconcile }));
  await settle();
  expect(reconcile).toHaveBeenCalledOnce();
  expect(go).not.toHaveBeenCalled();
  finish();
  await settle();
  expect(go).toHaveBeenCalledExactlyOnceWith(suiteDiaryUrl());
  // The limit passing later does not leave a second time.
  await act(() => vi.advanceTimersByTimeAsync(LEAVE_LIMIT_MS));
  expect(go).toHaveBeenCalledOnce();
});

it("goes on when the changes cannot be sent", async () => {
  await cached("pending");
  render(page({ status: "authed", reconcile: vi.fn(async () => Promise.reject(new Error("503"))) }));
  await settle();
  expect(go).toHaveBeenCalledOnce();
});

it("goes on when the person is signed out", async () => {
  await cached("pending");
  render(page({ status: "anonymous" }));
  await settle();
  expect(go).toHaveBeenCalledOnce();
});

it("goes on when the cache cannot be read", async () => {
  vi.spyOn(kv, "keys").mockRejectedValue(new Error("blocked"));
  render(page({ status: "loading" }));
  await settle();
  expect(go).toHaveBeenCalledOnce();
});

it.each([
  ["the session never settles", { status: "loading" }],
  ["the storage never answers", { status: "authed", reconcile: () => new Promise<void>(() => {}) }],
] as const)("never hangs when %s", async (_name, value) => {
  await cached("pending");
  render(page(value));
  await act(() => vi.advanceTimersByTimeAsync(LEAVE_LIMIT_MS - 1));
  expect(go).not.toHaveBeenCalled();
  await act(() => vi.advanceTimersByTimeAsync(1));
  expect(go).toHaveBeenCalledOnce();
});

it("does not leave after the person has gone elsewhere", async () => {
  const { unmount } = render(page({ status: "loading" }));
  unmount();
  await act(() => vi.advanceTimersByTimeAsync(LEAVE_LIMIT_MS));
  expect(go).not.toHaveBeenCalled();
});
