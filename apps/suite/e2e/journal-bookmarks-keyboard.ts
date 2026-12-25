// AUTHORED-BY GPT-6.3 Astra
import { expect, type Locator, type Page } from "@playwright/test";

/** Exercise both keyboard behaviours. The browser covers the lower half of the page, or the
 * app resizes to the space left. Check before clicking so Playwright cannot scroll Save into view. */
export async function saveInReach(page: Page, field: Locator, save: Locator) {
  const size = page.viewportSize();
  if (!size) throw new Error("Expected a viewport");
  const height = 410;
  const visibleHeight = (pixels: number) =>
    page.evaluate((value) => {
      const view = window.visualViewport as VisualViewport;
      Object.defineProperty(view, "height", { configurable: true, get: () => value });
      view.dispatchEvent(new Event("resize"));
    }, pixels);
  const check = async () => {
    await expect(field).toBeFocused();
    await expect(async () => {
      const box = await save.boundingBox();
      expect(box?.y).toBeGreaterThanOrEqual(0);
      expect(box && box.y + box.height).toBeLessThanOrEqual(height);
      expect(box?.x).toBeGreaterThanOrEqual(0);
      expect(box && box.x + box.width).toBeLessThanOrEqual(size.width);
      expect(
        await save.evaluate((element) => {
          const rect = element.getBoundingClientRect();
          return element.contains(
            document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2),
          );
        }),
      ).toBe(true);
    }).toPass({ timeout: 5000 });
  };
  await field.focus();
  if (size.width < 768) {
    await visibleHeight(height);
    await expect(page.locator("html")).toHaveAttribute("data-phone-keyboard", "");
    await check();
    await visibleHeight(size.height);
  }
  await page.setViewportSize({ width: size.width, height });
  await check();
  await page.setViewportSize(size);
}
