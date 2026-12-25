// AUTHORED-BY GPT-6.3 Astra
import { type Page, test } from "@playwright/test";

/** Review the editor at each width and theme without writing into the spec directory. */
export async function capture(page: Page, name: string) {
  if (!process.env.SLIDES_SCREENSHOTS) return;
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  await page.screenshot({
    path: `../../artifacts/slides-check/${test.info().project.name}-${name}.png`,
    animations: "disabled",
  });
}
