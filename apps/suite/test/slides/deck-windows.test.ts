// AUTHORED-BY GPT-6.3 Astra
import { afterEach, expect, it, vi } from "vitest";
import { useDeckRefresh } from "../../src/apps/slides/components/use-deck-refresh";
import type { SlidesStore } from "../../src/apps/slides/state/slides-store";
import type { PodSession } from "../../src/lib/session/pod-session";
import { h, mount } from "../drive-ui-dom";

const url = "https://pod.test/slides/deck.ttl";
const openChannel = vi.fn();
const send = vi.fn();
const close = vi.fn();
let channel: { onmessage?: () => void };
class OtherWindows {
  constructor(name: string) {
    openChannel(name);
    channel = this;
  }
  onmessage?: () => void;
  postMessage = send;
  close = close;
}
afterEach(() => {
  vi.clearAllMocks();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function watch(mode: "demo" | "solid", refresh = vi.fn(async (_url: string) => {})) {
  vi.stubGlobal("BroadcastChannel", OtherWindows);
  vi.useFakeTimers();
  const visible = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  let signal!: (changed: string) => void;
  let saved!: (changed: string) => void;
  const stop = vi.fn(),
    off = vi.fn();
  const session = {
    webId: "web",
    storageUrl: "https://pod.test/",
    mode,
    subscribe(callback: typeof signal) {
      signal = callback;
      return stop;
    },
  } as unknown as PodSession;
  const store = {
    refresh,
    onSaved(callback: typeof saved) {
      saved = callback;
      return off;
    },
  } as unknown as SlidesStore;
  function Reader() {
    useDeckRefresh(store, session, url);
    return null;
  }
  const view = await mount(h(Reader));
  return { ...view, signal, saved, visible, refresh, stop, off };
}
it("announces only the current saved address and reads that file on a tab hint", async () => {
  const { saved, refresh, unmount, stop, off } = await watch("solid");
  expect(JSON.parse(openChannel.mock.calls[0]?.[0])).toEqual([
    "slides:saved",
    "web",
    "https://pod.test/",
    url,
  ]);
  expect(refresh).toHaveBeenCalledWith(url);
  saved("elsewhere");
  expect(send).not.toHaveBeenCalled();
  saved(url);
  expect(send.mock.calls).toEqual([["saved"]]);
  channel.onmessage?.();
  await vi.advanceTimersByTimeAsync(0);
  expect(refresh).toHaveBeenCalledTimes(2);
  await unmount();
  expect(stop).toHaveBeenCalledOnce();
  expect(off).toHaveBeenCalledOnce();
  expect(close).toHaveBeenCalledOnce();
  channel.onmessage?.();
  await vi.advanceTimersByTimeAsync(15000);
  expect(refresh).toHaveBeenCalledTimes(2);
});
it("keeps a successful save when the tab channel has closed", async () => {
  const { saved } = await watch("solid");
  send.mockImplementationOnce(() => {
    throw new Error("closed");
  });
  expect(() => saved(url)).not.toThrow();
});
it("uses focus, visibility and periodic checks if a browser blocks messaging", async () => {
  openChannel.mockImplementationOnce(() => {
    throw new Error("blocked");
  });
  const { saved, refresh, visible } = await watch("solid");
  saved(url);
  visible.mockReturnValue("hidden");
  window.dispatchEvent(new Event("focus"));
  await vi.advanceTimersByTimeAsync(20000);
  expect(refresh).toHaveBeenCalledTimes(1);
  visible.mockReturnValue("visible");
  document.dispatchEvent(new Event("visibilitychange"));
  await vi.advanceTimersByTimeAsync(10000);
  expect(refresh).toHaveBeenCalledTimes(3);
  expect(send).not.toHaveBeenCalled();
});
it("a burst of changes during a read only asks once more, for the same presentation", async () => {
  const pending = Promise.withResolvers<void>();
  const refresh = vi.fn(async (_url: string) => {}).mockReturnValueOnce(pending.promise);
  const { signal } = await watch("demo", refresh);
  expect(openChannel).not.toHaveBeenCalled();
  signal("other");
  signal(url);
  signal(url);
  window.dispatchEvent(new Event("focus"));
  expect(refresh).toHaveBeenCalledTimes(1);
  pending.reject(new Error("offline"));
  await vi.advanceTimersByTimeAsync(0);
  signal("other");
  expect(refresh.mock.calls).toEqual([[url], [url]]);
});
