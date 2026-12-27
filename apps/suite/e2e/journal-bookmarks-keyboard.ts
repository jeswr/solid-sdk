// AUTHORED-BY GPT-6.3 Astra
import { expect, type Locator, type Page } from "@playwright/test";
import { hideKeyboard, keyboardOverlay, panKeyboard } from "./touch";

/** Check both a resized page and an overlay, including a browser which pans up to the
 * focused field. Tap the measured centre before dismissal, without locator auto-scroll. */
export async function saveInReach(page: Page, fields: Locator[], save: Locator) {
  const size = page.viewportSize();
  if (!size) throw new Error("Expected a viewport");
  const height = 410;
  const phone = size.width < 768;
  const check = async (top: number) => {
    for (const field of fields) {
      await field.focus();
      await expect(field).toBeFocused();
      await expect(async () => {
        const box = await save.boundingBox();
        if (!box) throw new Error("Save is hidden");
        expect(box.y).toBeGreaterThanOrEqual(top);
        expect(box.y + box.height).toBeLessThanOrEqual(top + height);
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(size.width);
        expect(
          await save.evaluate((element) => {
            const rect = element.getBoundingClientRect();
            return element.contains(
              document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2),
            );
          }),
        ).toBe(true);
      }).toPass({ timeout: 5000 });
    }
  };
  try {
    await page.setViewportSize({ width: size.width, height });
    await check(0);
    if (phone) {
      await page.setViewportSize(size);
      await keyboardOverlay(page, height);
      await check(0);
      const top = 120;
      await panKeyboard(page, top);
      await check(top);
      await expect(page.locator("html")).toHaveAttribute("data-phone-keyboard", "");
    }
    const box = await save.boundingBox();
    if (!box) throw new Error("Save is hidden");
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  } finally {
    if (phone) await hideKeyboard(page);
    await page.setViewportSize(size);
  }
}
