// @vitest-environment jsdom
// AUTHORED-BY Claude Opus 5.6
import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const { store, stop, watchLive } = vi.hoisted(() => {
  const stop = vi.fn();
  return {
    stop,
    store: { isSaved: vi.fn(() => true), refresh: vi.fn(async () => {}) },
    watchLive: vi.fn((_session: unknown, _url: string, _changed: () => void) => stop),
  };
});
vi.mock("../../src/apps/slides/state/slides-context", () => ({
  useSlides: () => ({ store, session: "session" }),
}));
vi.mock("../../src/lib/session/watch-live", () => ({ watchLive }));

import { useLiveDeck } from "../../src/apps/slides/state/use-live-deck";

const url = "https://pod.example/slides/one.ttl";
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

it("looks for others' changes when the pod tells of one, and on coming back to the page", () => {
  const { unmount } = renderHook(() => useLiveDeck(url, true));
  store.refresh.mockRejectedValueOnce(new Error("offline"));
  watchLive.mock.calls[0]?.[2]();
  window.dispatchEvent(new Event("online"));
  window.dispatchEvent(new Event("focus"));
  document.dispatchEvent(new Event("visibilitychange"));
  expect(store.refresh).toHaveBeenCalledTimes(4);
  expect(store.refresh).toHaveBeenCalledWith(url);
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  document.dispatchEvent(new Event("visibilitychange"));
  expect(store.refresh).toHaveBeenCalledTimes(4);
  unmount();
  expect(stop).toHaveBeenCalledTimes(1);
  window.dispatchEvent(new Event("focus"));
  expect(store.refresh).toHaveBeenCalledTimes(4);
});
it("waits for a presentation that isn't open yet, or not on the pod yet", () => {
  renderHook(() => useLiveDeck(url, false));
  store.isSaved.mockReturnValueOnce(false);
  renderHook(() => useLiveDeck(url, true));
  expect(watchLive).not.toHaveBeenCalled();
});
