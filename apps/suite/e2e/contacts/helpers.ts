// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.6
import AxeBuilder from "@axe-core/playwright";
import { test as base, expect, type Page } from "@playwright/test";
import { fadedIn } from "../axe-results";
import { seedDemoSession } from "../demo-session";

// Each test gets Playwright's fresh browser storage and a remembered demo account.
export const test = base.extend({
  page: async ({ page }, use) => {
    await seedDemoSession(page);
    await use(page);
  },
});

export const contactRow = (page: Page, name: string) =>
  page.getByRole("row", { name, exact: true });
export const contactCount = (page: Page) => page.locator(".con-list-heading").getByRole("status");

/** `count` is the seed's size: the default demo seed holds 40 contacts, the others none. */
export async function openContacts(
  page: Page,
  seed?: "contacts-empty" | "contacts-no-book",
  count = seed ? 0 : 40,
) {
  await page.goto(`/contacts${seed ? `?seed=${seed}` : ""}`);
  await expect(page.getByRole("heading", { name: "All contacts", exact: true })).toBeVisible();
  await expect(page.getByRole("status", { name: "Loading contacts" })).toBeHidden();
  await expect(contactCount(page)).toHaveText(count === 1 ? "1 contact" : `${count} contacts`);
}

const isNarrow = (page: Page) => (page.viewportSize()?.width ?? 1280) < 1024;
/** The sidebar, opened first where it is a drawer. */
export async function openSidebar(page: Page) {
  if (!isNarrow(page))
    return page.getByRole("navigation", { name: "Contacts navigation", exact: true });
  await page.getByRole("button", { name: "Toggle sidebar", exact: true }).click();
  return page.getByRole("dialog", { name: "Contacts navigation", exact: true });
}

export async function navigateContacts(page: Page, name: RegExp) {
  const navigation = await openSidebar(page);
  await navigation.getByRole("link", { name }).click();
  if (isNarrow(page)) await expect(navigation).toBeHidden();
}

/** Chooses an item from the contact card's own menu. */
export async function cardAction(page: Page, name: "Export (.vcf)" | "Delete") {
  await page
    .getByRole("region", { name: "Contact details", exact: true })
    .getByRole("button", { name: /^More for / })
    .click();
  await page.getByRole("menuitem", { name, exact: true }).click();
}

const searchInput = (page: Page) =>
  page.getByRole("combobox", { name: "Search Contacts", exact: true });
/** The search box shows nothing. Phones have no box until it is opened. */
export async function expectNoSearch(page: Page) {
  if ((page.viewportSize()?.width ?? 1280) >= 768) await expect(searchInput(page)).toHaveValue("");
  await expect(page).not.toHaveURL(/[?&]q=/);
}
export async function searchContacts(page: Page, query: string) {
  // Phones have a button that opens the search.
  if ((page.viewportSize()?.width ?? 1280) < 768)
    await page.getByRole("button", { name: "Search Contacts", exact: true }).click();
  const input = searchInput(page);
  await input.fill(query);
  await input.press("Enter");
  // The list filters at once; reloading finds the same matches once the address has them.
  await expect(page).toHaveURL((url) => (url.searchParams.get("q") ?? "") === query.trim());
}

// Match Money's WCAG checks, including contrast, without rule exclusions.
// playwright.config.ts runs every spec at 375/768/1280 in light and dark.
export async function accessible(page: Page) {
  await expect(page).toHaveTitle(/^(.+ · )?Contacts · Solid Suite$/);
  await page.evaluate(() => document.fonts.ready);
  await fadedIn(page);
  const result = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
    .analyze();
  expect(result.violations).toEqual([]);
  const { scrollWidth, viewport } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    viewport: innerWidth,
  }));
  expect(scrollWidth, "the page scrolls horizontally").toBeLessThanOrEqual(viewport);
}
