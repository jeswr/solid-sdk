// AUTHORED-BY Claude Opus 5.6
import type { Locator, Page } from "@playwright/test";

/** Choose from one of the editor's lists. */
export async function choose(page: Page, select: Locator, option: string) {
  await select.click();
  await page.getByRole("option", { name: option, exact: true }).click();
}
export const editingMode = (page: Page) =>
  page.getByRole("combobox", { name: "Editing mode", exact: true });
/** Beside Link on the formatting bar, or by the selected text where the bar has no room for it. */
export const addComment = (page: Page) =>
  page
    .getByRole("toolbar", { name: "Formatting", exact: true })
    .getByRole("button", { name: "Add comment", exact: true })
    .or(
      page
        .getByRole("toolbar", { name: "Selection formatting", exact: true })
        .getByRole("button", { name: "Comment", exact: true }),
    )
    .first();
