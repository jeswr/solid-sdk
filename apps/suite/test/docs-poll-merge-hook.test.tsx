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
  follow: vi.fn<() => Promise<void>>(),
  wrote: vi.fn<(url: string) => boolean>(),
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
    follow = mocks.follow;
    wrote = mocks.wrote;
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
  mocks.follow.mockReset().mockResolvedValue(undefined);
  mocks.wrote.mockReset().mockReturnValue(false);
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
  expect(mocks.follow).toHaveBeenCalledTimes(1);
  // A pod that only says that the log has changed is taken at its word.
  saved(log);
  await act(async () => vi.advanceTimersByTimeAsync(100));
  expect(mocks.follow).toHaveBeenCalledTimes(2);
  // What comes while the last changes are still being read is read after them, once.
  let finish!: () => void;
  mocks.follow.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
  for (let change = 3; change < 6; change++) {
    saved(`${log}${change}`);
    await act(async () => vi.advanceTimersByTimeAsync(100));
  }
  expect(mocks.follow).toHaveBeenCalledTimes(3);
  finish();
  await act(async () => vi.advanceTimersByTimeAsync(100));
  expect(mocks.follow).toHaveBeenCalledTimes(4);
  // The live channel brings the changes by itself.
  collaboration.shouldPoll = false;
  saved(`${log}2`);
  await act(async () => vi.advanceTimersByTimeAsync(100));
  expect(mocks.follow).toHaveBeenCalledTimes(4);
  expect(mocks.reconnect).not.toHaveBeenCalled();
  hook.unmount();
  expect(mocks.stopWatch).toHaveBeenCalledTimes(1);
});
// Each letter came back as a change, and the whole document was then saved over and over.
it("takes no notice of the letters that this page added to the log itself", async () => {
  const log = "https://pod.example/docs/plan/updates/";
  mocks.shape = { collaboration: { shouldPoll: true, store: { container: log } } };
  mocks.wrote.mockImplementation((url) => url.startsWith(`${log}mine`));
  renderHook(() => useDocument(session, "https://pod.example/docs/plan.ttl"));
  await act(async () => vi.advanceTimersByTimeAsync(0));
  const saved = mocks.watch.mock.calls[0]?.[2] as (url: string) => void;
  for (const url of [log, `${log}mine1`, `${log}mine2`]) saved(url);
  await act(async () => vi.advanceTimersByTimeAsync(100));
  expect(mocks.follow).not.toHaveBeenCalled();
  for (const url of [log, `${log}mine3`, `${log}theirs`]) saved(url);
  await act(async () => vi.advanceTimersByTimeAsync(100));
  expect(mocks.follow).toHaveBeenCalledTimes(1);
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

it("rechecks the document after a quiet interval even with a notification subscription", async () => {
  const log = "https://pod.example/docs/plan/updates/";
  mocks.shape = { collaboration: { shouldPoll: false, store: { container: log } } };
  renderHook(() => useDocument(session, "https://pod.example/docs/plan.ttl"));
  await act(async () => vi.advanceTimersByTimeAsync(0));
  expect(mocks.watch).not.toHaveBeenCalled();
  await act(async () => vi.advanceTimersByTimeAsync(30_000));
  expect(mocks.reconnect).toHaveBeenCalledOnce();
  visibility = "hidden";
  await act(async () => vi.advanceTimersByTimeAsync(30_000));
  expect(mocks.reconnect).toHaveBeenCalledOnce();
  visibility = "visible";
  await act(async () => document.dispatchEvent(new Event("visibilitychange")));
  expect(mocks.reconnect).toHaveBeenCalledTimes(2);
});

it("stops periodic reads as soon as this account signs out", async () => {
  let signedIn = true;
  const account = { ...session, active: () => signedIn };
  renderHook(() => useDocument(account, "https://pod.example/docs/plan.ttl"));
  await act(async () => vi.advanceTimersByTimeAsync(30_000));
  expect(mocks.reconnect).toHaveBeenCalledOnce();
  signedIn = false;
  await act(async () => vi.advanceTimersByTimeAsync(60_000));
  expect(mocks.reconnect).toHaveBeenCalledOnce();
});
