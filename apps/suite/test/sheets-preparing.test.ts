// AUTHORED-BY Claude Opus 5.6
import "./drive-ui-dom";
import { expect, it, vi } from "vitest";
import { Preparing } from "../src/apps/sheets/components/preparing";
import { act, h, mount } from "./drive-ui-dom";

vi.stubGlobal("PointerEvent", window.PointerEvent);

// The sheet used to stand still, wheel and finger alike, until its comments had arrived.
it("scrolls the cells under it with a wheel and a finger, and nothing else", async () => {
  const scroll = vi.fn();
  const ui = await mount(h(Preparing, { scroll }));
  const cover = document.querySelector('[role="status"]') as HTMLElement;
  const wheel = new window.WheelEvent("wheel", { deltaY: 40, bubbles: true, cancelable: true });
  cover.dispatchEvent(wheel);
  expect(wheel.defaultPrevented).toBe(true);
  expect(scroll).toHaveBeenLastCalledWith(expect.objectContaining({ deltaY: 40 }));
  const pointer = (type: string, clientY: number, pointerType = "touch") =>
    act(() => {
      cover.dispatchEvent(
        new PointerEvent(type, { pointerType, clientX: 5, clientY, bubbles: true }),
      );
    });
  await pointer("pointerdown", 100);
  await pointer("pointermove", 70);
  await pointer("pointermove", 60);
  expect(scroll.mock.calls.slice(1).map(([by]) => by.deltaY)).toEqual([30, 10]);
  for (const end of ["pointerup", "pointercancel"]) {
    await pointer(end, 60);
    await pointer("pointermove", 10);
    await pointer("pointerdown", 0);
  }
  await pointer("pointerup", 0);
  await pointer("pointerdown", 0, "mouse");
  await pointer("pointermove", 50, "mouse");
  expect(scroll).toHaveBeenCalledTimes(3);
  await ui.unmount();
  cover.dispatchEvent(new window.WheelEvent("wheel", { deltaY: 1 }));
  expect(scroll).toHaveBeenCalledTimes(3);
});
