// AUTHORED-BY Claude Opus 5.6
import { expect, type Page } from "@playwright/test";

/** An app's search box in the header, which a phone keeps behind its Search button. */
export async function searchBox(page: Page, label: string) {
  const box = page.getByRole("searchbox", { name: label, exact: true });
  const opener = page.getByRole("button", { name: label, exact: true });
  await expect(box.or(opener).filter({ visible: true }).first()).toBeVisible();
  if (!(await box.isVisible())) await opener.click();
  return box;
}
export async function searchFor(page: Page, label: string, words: string) {
  const box = await searchBox(page, label);
  await box.fill(words);
  await box.press("Enter");
}
