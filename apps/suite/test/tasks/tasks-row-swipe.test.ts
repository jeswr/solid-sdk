// AUTHORED-BY Claude Opus 5.6
import { createElement, useRef } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useRowSwipe } from "../../src/apps/tasks/components/use-row-swipe";
import { act, mount } from "../drive-ui-dom";

const onSwipe = vi.fn();
let enabled = true;
function Row() {
  const ref = useRef<HTMLDivElement>(null);
  const swipe = useRowSwipe(ref, enabled ? onSwipe : undefined);
  return createElement("div", {
    ref,
    id: "row",
    onTouchStart: swipe.start,
    onTouchMove: swipe.move,
    onTouchEnd: swipe.end,
    onTouchCancel: swipe.cancel,
  });
}
const row = () => document.querySelector("#row") as HTMLElement;
async function touch(type: string, ...points: [number, number][]) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.assign(event, { touches: points.map(([clientX, clientY]) => ({ clientX, clientY })) });
  await act(async () => {
    row().dispatchEvent(event);
  });
  return event;
}
beforeEach(async () => {
  enabled = true;
  onSwipe.mockReset();
  await mount(createElement(Row));
});
afterEach(() => vi.restoreAllMocks());

it("completes to the right and reschedules to the left, following the finger", async () => {
  await touch("touchstart", [100, 100]);
  await touch("touchmove", [105, 100]);
  expect(row().dataset.swipe).toBeUndefined();
  await touch("touchmove", [150, 104]);
  expect(row().dataset).toMatchObject({ swipe: "complete" });
  expect(row().dataset.swipeArmed).toBeUndefined();
  await touch("touchmove", [400, 104]);
  expect(row().dataset.swipeArmed).toBe("");
  expect(row().style.getPropertyValue("--tsk-swipe")).toBe("112px");
  // The click that may follow must not open the task.
  expect((await touch("touchend")).defaultPrevented).toBe(true);
  expect(onSwipe).toHaveBeenLastCalledWith("complete");
  expect(row().dataset.swipe).toBeUndefined();
  await touch("touchstart", [300, 100]);
  await touch("touchmove", [220, 100]);
  await touch("touchend");
  expect(onSwipe).toHaveBeenLastCalledWith("reschedule");
  expect(onSwipe).toHaveBeenCalledTimes(2);
});
it("does nothing for a tap, a scroll, a short pull, a pinch, a drag or a cancelled touch", async () => {
  await touch("touchstart", [100, 100]);
  expect((await touch("touchend")).defaultPrevented).toBe(false);
  await touch("touchstart", [100, 100]);
  await touch("touchmove", [110, 130]);
  await touch("touchmove", [250, 130]);
  await touch("touchend");
  await touch("touchstart", [100, 100]);
  await touch("touchmove", [200, 100]);
  await touch("touchmove", [130, 100]);
  await touch("touchend");
  await touch("touchstart", [100, 100], [200, 100]);
  await touch("touchmove", [200, 100]);
  await touch("touchstart", [100, 100]);
  await touch("touchmove", [200, 100], [10, 10]);
  await touch("touchend");
  row().dataset.dragging = "true";
  await touch("touchstart", [100, 100]);
  await touch("touchmove", [200, 100]);
  await touch("touchend");
  delete row().dataset.dragging;
  await touch("touchstart", [100, 100]);
  await touch("touchmove", [200, 100]);
  await touch("touchcancel");
  await touch("touchend");
  expect(onSwipe).not.toHaveBeenCalled();
});
it("stays still on a row that cannot be changed", async () => {
  enabled = false;
  document.body.replaceChildren();
  await mount(createElement(Row));
  await touch("touchstart", [100, 100]);
  await touch("touchmove", [200, 100]);
  await touch("touchend");
  expect(row().dataset.swipe).toBeUndefined();
  expect(onSwipe).not.toHaveBeenCalled();
});
