// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.5
// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
} from "../../../packages/suite-ui/node_modules/@testing-library/react";
import { CollabChip } from "../src/apps/docs/components/save-indicator";
import {
  COLLAB_CHIP_HINT,
  COLLAB_CHIP_TEXT,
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

it("shows the collaboration chip with the spec wording and a link to storage settings", async () => {
  vi.useRealTimers();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  render(<CollabChip />);
  const chip = screen.getByRole("link", { name: COLLAB_CHIP_TEXT });
  expect(chip.textContent).toBe("Editing alone — changes merge when others reconnect");
  expect(chip.getAttribute("href")).toBe("/settings/storage");
  expect(chip.getAttribute("aria-description")).toBe(COLLAB_CHIP_HINT);
  expect(screen.queryByRole("tooltip")).toBeNull();
  // Keyboard users reach the explanation: focusing the chip opens its tooltip (L7).
  fireEvent.focus(chip);
  const tooltip = await screen.findByRole("tooltip");
  expect(tooltip.textContent).toContain("Live co-editing isn't available");
});
