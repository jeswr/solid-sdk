// AUTHORED-BY GPT-6.3 Astra
import { expect, type Page } from "@playwright/test";

/** Review the same workbook and selection at both colour settings. */
export async function reviewReader(page: Page, name: string) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const directory = process.env.SHEETS_REVIEW_DIR;
  if (!directory) return;
  const width = page.viewportSize()?.width;
  try {
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      await page.waitForFunction(
        (scheme) => document.documentElement.classList.contains(scheme),
        colorScheme,
      );
      await page.evaluate(
        () =>
          new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
          ),
      );
      await page.screenshot({
        path: `${directory}/${width}-${colorScheme}-${name}.png`,
        animations: "disabled",
      });
    }
  } finally {
    await page.emulateMedia({ colorScheme: "light" });
  }
}
