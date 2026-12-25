// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.5
// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  render,
  screen,
} from "../../../packages/suite-ui/node_modules/@testing-library/react";
import { CollabNotice, SaveIndicator } from "../src/apps/docs/components/save-indicator";
import {
  collabHint,
  POLL_MERGE_INTERVAL,
  startPollMerge,
} from "../src/apps/docs/lib/editor/poll-merge";

let visible = true;
let online = true;
let wake: (() => void) | undefined;
const unsubscribe = vi.fn();
const options = (extra: object = {}) => ({
  visible: () => visible,
  online: () => online,
  onVisible: (listener: () => void) => {
    wake = listener;
    return unsubscribe;
  },
  ...extra,
});
beforeEach(() => {
  vi.useFakeTimers();
  visible = true;
  online = true;
  wake = undefined;
  unsubscribe.mockClear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("merges every 30 seconds and never overlaps a slow run", async () => {
  let finish!: () => void;
  const sync = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  const tick = vi.fn();
  const stop = startPollMerge(sync, options({ tick }));
  expect(POLL_MERGE_INTERVAL).toBe(30_000);
  await vi.advanceTimersByTimeAsync(29_999);
  expect(sync).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(sync).toHaveBeenCalledTimes(1);
  expect(tick).toHaveBeenCalledTimes(1);
  // The first run is still in flight: neither time nor a visibility change starts another.
  await vi.advanceTimersByTimeAsync(59_999);
  wake?.();
  expect(sync).toHaveBeenCalledTimes(1);
  finish();
  await vi.advanceTimersByTimeAsync(30_000);
  expect(sync).toHaveBeenCalledTimes(2);
  stop();
  finish();
  await vi.advanceTimersByTimeAsync(120_000);
  expect(sync).toHaveBeenCalledTimes(2);
  expect(unsubscribe).toHaveBeenCalledOnce();
});

it("keeps ticking and polling when a run never settles (L1)", async () => {
  const sync = vi.fn(() => new Promise<void>(() => {}));
  const tick = vi.fn();
  const stop = startPollMerge(sync, options({ tick }));
  await vi.advanceTimersByTimeAsync(30_000);
  expect(sync).toHaveBeenCalledTimes(1);
  // The status tick has its own timer, so it keeps time while the run hangs.
  await vi.advanceTimersByTimeAsync(59_999);
  expect(tick).toHaveBeenCalledTimes(2);
  expect(sync).toHaveBeenCalledTimes(1);
  // At twice the interval the hung run stops holding the loop; the next cycle follows.
  await vi.advanceTimersByTimeAsync(1);
  expect(tick).toHaveBeenCalledTimes(3);
  await vi.advanceTimersByTimeAsync(30_000);
  expect(sync).toHaveBeenCalledTimes(2);
  stop();
  await vi.advanceTimersByTimeAsync(300_000);
  expect(sync).toHaveBeenCalledTimes(2);
  expect(tick).toHaveBeenCalledTimes(4);
  // A custom timeout applies too.
  const quick = vi.fn(() => new Promise<void>(() => {}));
  const stopQuick = startPollMerge(quick, options({ interval: 1000, timeout: 500 }));
  await vi.advanceTimersByTimeAsync(2500);
  expect(quick).toHaveBeenCalledTimes(2);
  stopQuick();
});

it("pauses while hidden or offline and merges at once on returning to the page", async () => {
  const sync = vi.fn().mockResolvedValue(undefined);
  const tick = vi.fn();
  const stop = startPollMerge(sync, options({ interval: 1000, tick }));
  visible = false;
  await vi.advanceTimersByTimeAsync(3000);
  expect(sync).not.toHaveBeenCalled();
  expect(tick).toHaveBeenCalledTimes(3);
  visible = true;
  wake?.();
  await vi.advanceTimersByTimeAsync(0);
  expect(sync).toHaveBeenCalledTimes(1);
  // Nothing was skipped since, so a second visibility change does not merge again.
  wake?.();
  await vi.advanceTimersByTimeAsync(0);
  expect(sync).toHaveBeenCalledTimes(1);
  online = false;
  await vi.advanceTimersByTimeAsync(2000);
  expect(sync).toHaveBeenCalledTimes(1);
  online = true;
  await vi.advanceTimersByTimeAsync(1000);
  expect(sync).toHaveBeenCalledTimes(2);
  stop();
  visible = false;
  wake?.();
  await vi.advanceTimersByTimeAsync(5000);
  expect(sync).toHaveBeenCalledTimes(2);
});

it("keeps polling after a failed merge and tears down mid-run without rescheduling", async () => {
  const sync = vi
    .fn<() => Promise<void>>()
    .mockRejectedValueOnce(new Error("network"))
    .mockImplementationOnce(() => {
      throw new Error("sync threw");
    });
  const stop = startPollMerge(sync, options({ interval: 1000 }));
  await vi.advanceTimersByTimeAsync(2000);
  expect(sync).toHaveBeenCalledTimes(2);
  let finish!: () => void;
  sync.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  await vi.advanceTimersByTimeAsync(1000);
  expect(sync).toHaveBeenCalledTimes(3);
  stop();
  finish();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(sync).toHaveBeenCalledTimes(3);
  expect(vi.getTimerCount()).toBe(0);
});

it("keeps quiet about collaboration until a live connection drops", () => {
  const view = render(<CollabNotice />);
  for (const mode of ["poll", "updates", "live"] as const) {
    view.rerender(<CollabNotice mode={mode} />);
    expect(view.container.textContent).toBe("");
  }
  view.rerender(<CollabNotice mode="reconnecting" />);
  expect(screen.getByRole("status").textContent).toBe("Reconnecting…");
  // How others' changes arrive is a hover away on the save status, for whoever wonders.
  view.rerender(<SaveIndicator state="saved" status="Saved" detail={collabHint("poll")} />);
  expect(screen.getByRole("status").title).toBe(
    "Saved. Other people's changes appear within a few seconds.",
  );
  expect(new Set((["live", "reconnecting", "updates", "poll"] as const).map(collabHint)).size).toBe(
    3,
  );
});

it("speaks of saving only when it stops and when it is well again", () => {
  const at = (props: Omit<Parameters<typeof SaveIndicator>[0], "status"> & { status?: string }) => (
    <SaveIndicator status="Saved to your pod · just now" {...props} />
  );
  const view = render(at({ state: "saved" }));
  const news = () => view.container.querySelector("[aria-live=polite]")?.textContent;
  expect(screen.getByRole("status").getAttribute("aria-live")).toBe("off");
  for (const state of ["saving", "saved", "saving", "saved"] as const) {
    view.rerender(at({ state }));
    expect(news()).toBe("");
  }
  view.rerender(at({ state: "retrying", status: "Couldn't save. Trying again" }));
  expect(news()).toBe("Couldn't save. Trying again");
  view.rerender(at({ state: "saving", status: "Saving…" }));
  expect(news()).toBe("Couldn't save. Trying again");
  view.rerender(at({ state: "saved" }));
  expect(news()).toBe("Saved to your pod");
  view.rerender(at({ state: "saved", offline: true, status: "Offline. Saved on this device" }));
  expect(news()).toBe("You're offline");
  view.rerender(at({ state: "saving", status: "Saving…" }));
  expect(news()).toBe("You're offline");
  view.rerender(at({ state: "saved" }));
  expect(news()).toBe("Back online. Saved to your pod");
  // The first save after "online" may come before the connection does.
  const retrying = { state: "retrying", status: "Couldn't save. Trying again" } as const;
  view.rerender(at({ state: "saved", offline: true, status: "Offline. Saved on this device" }));
  view.rerender(at(retrying));
  act(() => vi.advanceTimersByTime(4000));
  expect(news()).toBe("You're offline");
  view.rerender(at({ state: "saved" }));
  act(() => vi.advanceTimersByTime(4000));
  expect(news()).toBe("Back online. Saved to your pod");
  // One that lasts is told.
  view.rerender(at({ state: "saved", offline: true, status: "Offline. Saved on this device" }));
  view.rerender(at(retrying));
  act(() => vi.advanceTimersByTime(4000));
  view.rerender(at({ state: "saving", status: "Saving…" }));
  view.rerender(at(retrying));
  expect(news()).toBe("You're offline");
  act(() => vi.advanceTimersByTime(1000));
  expect(news()).toBe("Couldn't save. Trying again");
  view.rerender(at({ state: "saved" }));
  expect(news()).toBe("Saved to your pod");
});
