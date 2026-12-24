// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.5
// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  renderHook,
} from "../../../packages/suite-ui/node_modules/@testing-library/react";
import type { PodSession } from "../src/lib/session/pod-session";

const mocks = vi.hoisted(() => ({
  reconnect: vi.fn<() => Promise<void>>(),
  notify: vi.fn(),
  release: vi.fn(),
  watch: vi.fn(),
  stopWatch: vi.fn(),
  shape: {} as object,
}));
vi.mock("../src/lib/session/watch-live", () => ({ watchLive: mocks.watch }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("../src/apps/docs/editor/persistence", () => ({
  DocumentPersistence: class {
    online = true;
    stored = { url: "https://pod.example/docs/plan.ttl" };
    notify = mocks.notify;
    onCreated = () => {};
    reconnect = mocks.reconnect;
    release = mocks.release;
    flush = vi.fn().mockResolvedValue(undefined);
    destroy = vi.fn().mockResolvedValue(undefined);
    open = vi.fn().mockResolvedValue(undefined);
    constructor(readonly session: PodSession) {
      Object.assign(this, mocks.shape);
    }
  },
}));

import { useDocument } from "../src/apps/docs/hooks/use-document";

const session = { webId: "https://pod.example/profile#me" } as PodSession;
let visibility: DocumentVisibilityState = "visible";
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  visibility = "visible";
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility });
  mocks.reconnect.mockReset().mockResolvedValue(undefined);
  mocks.notify.mockReset();
  mocks.watch.mockReset().mockReturnValue(mocks.stopWatch);
  mocks.stopWatch.mockReset();
  mocks.shape = {};
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("merges others' changes every 30 seconds only while visible and online, one run at a time", async () => {
  const hook = renderHook(() => useDocument(session, "https://pod.example/docs/plan.ttl"));
  await act(async () => vi.advanceTimersByTimeAsync(0));
  expect(hook.result.current.runtime).not.toBeNull();
  let finish!: () => void;
  mocks.reconnect.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  await act(async () => vi.advanceTimersByTimeAsync(30_000));
  expect(mocks.reconnect).toHaveBeenCalledTimes(1);
  // Within the run's timeout (twice the interval) the loop waits for it.
  await act(async () => vi.advanceTimersByTimeAsync(59_000));
  expect(mocks.reconnect).toHaveBeenCalledTimes(1);
  finish();
  visibility = "hidden";
  await act(async () => vi.advanceTimersByTimeAsync(60_000));
  expect(mocks.reconnect).toHaveBeenCalledTimes(1);
  // Hidden: a visibility event alone does not merge; returning to the page does.
  await act(async () => document.dispatchEvent(new Event("visibilitychange")));
  expect(mocks.reconnect).toHaveBeenCalledTimes(1);
  visibility = "visible";
  await act(async () => document.dispatchEvent(new Event("visibilitychange")));
  expect(mocks.reconnect).toHaveBeenCalledTimes(2);
  (hook.result.current.runtime as { online: boolean }).online = false;
  await act(async () => vi.advanceTimersByTimeAsync(60_000));
  expect(mocks.reconnect).toHaveBeenCalledTimes(2);
  hook.unmount();
  expect(mocks.release).toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(120_000);
  expect(mocks.reconnect).toHaveBeenCalledTimes(2);
});

// On a server that can't push, the other person's words took up to 30 seconds to appear.
it("merges others' changes as they are saved, once for each save", async () => {
  const log = "https://pod.example/docs/plan/updates/";
  const collaboration = { shouldPoll: true, store: { container: log } };
  mocks.shape = { collaboration };
  const hook = renderHook(() => useDocument(session, "https://pod.example/docs/plan.ttl"));
  await act(async () => vi.advanceTimersByTimeAsync(0));
  expect(mocks.watch).toHaveBeenCalledWith(session, log, expect.any(Function));
  const saved = mocks.watch.mock.calls[0]?.[2] as (url: string) => void;
  saved(log);
  saved(`${log}1`);
  await act(async () => vi.advanceTimersByTimeAsync(100));
  expect(mocks.reconnect).toHaveBeenCalledTimes(1);
  // The live channel brings the changes by itself.
  collaboration.shouldPoll = false;
  saved(`${log}2`);
  await act(async () => vi.advanceTimersByTimeAsync(100));
  expect(mocks.reconnect).toHaveBeenCalledTimes(1);
  hook.unmount();
  expect(mocks.stopWatch).toHaveBeenCalledTimes(1);
});
it("shows a reader what the writers save, and leaves the demo alone", async () => {
  const url = "https://pod.example/docs/plan.ttl";
  mocks.shape = { readOnly: true };
  renderHook(() => useDocument(session, url));
  await act(async () => vi.advanceTimersByTimeAsync(0));
  expect(mocks.watch).toHaveBeenCalledWith(session, url, expect.any(Function));
  const saved = mocks.watch.mock.calls[0]?.[2] as (url: string) => void;
  saved(url);
  await act(async () => vi.advanceTimersByTimeAsync(100));
  expect(mocks.reconnect).toHaveBeenCalledTimes(1);
  cleanup();
  mocks.watch.mockClear();
  const demo = { ...session, mode: "demo" } as PodSession;
  renderHook(() => useDocument(demo, url));
  await act(async () => vi.advanceTimersByTimeAsync(0));
  expect(mocks.watch).not.toHaveBeenCalled();
});
