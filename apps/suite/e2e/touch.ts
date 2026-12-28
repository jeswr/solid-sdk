// AUTHORED-BY GPT-6.3 Astra
import { expect, type Page } from "@playwright/test";

export type Point = [x: number, y: number];

/** A real touch sequence, so Chromium decides when a drag becomes a scroll. */
export async function finger(page: Page) {
  const session = await page.context().newCDPSession(page);
  const point = (type: "touchStart" | "touchMove" | "touchEnd", at?: Point) =>
    session.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: at ? [{ x: at[0], y: at[1] }] : [],
    });
  return {
    down: (at: Point) => point("touchStart", at),
    move: (at: Point) => point("touchMove", at),
    up: () => point("touchEnd"),
  };
}

/** Simulate a keyboard covering the layout viewport, leaving the shell to measure it. */
export async function keyboardOverlay(page: Page, size: number | { covered: number } = 380) {
  const dimensions = await page.evaluate((size) => {
    const view = window.visualViewport;
    if (!view) throw new Error("Missing visual viewport");
    const layout = window.innerHeight;
    const height = typeof size === "number" ? size : layout - size.covered;
    Object.defineProperty(view, "height", { configurable: true, value: height });
    view.dispatchEvent(new Event("resize"));
    return { layout, visible: view.height };
  }, size);
  await expect(page.locator("html")).toHaveAttribute("data-phone-keyboard", "");
  return dimensions;
}

export async function panKeyboard(page: Page, top: number) {
  await page.evaluate((top) => {
    const view = window.visualViewport as VisualViewport;
    Object.defineProperty(view, "offsetTop", { configurable: true, value: top });
    view.dispatchEvent(new Event("scroll"));
  }, top);
  await expect(page.locator("html")).toHaveAttribute("data-phone-keyboard", "");
}

export async function hideKeyboard(page: Page) {
  await page.evaluate(() => {
    const view = window.visualViewport as VisualViewport;
    Reflect.deleteProperty(view, "height");
    Reflect.deleteProperty(view, "offsetTop");
    view.dispatchEvent(new Event("resize"));
  });
}
