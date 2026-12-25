// AUTHORED-BY Claude Opus 5.6
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { backToList, createRoom, resetChatDemo, send } from "./helpers";

// Matches while typing in Chat's search box, and the way to a new conversation on a phone.
test.use({ locale: "en" });
test.beforeEach(async ({ page }) => {
  await resetChatDemo(page);
});
const width = (page: Page) => page.viewportSize()?.width ?? 1280;
async function accessible(page: Page) {
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}

test("lists conversations and messages while someone types", async ({ page }) => {
  await createRoom(page, "Allotment plans");
  await send(page, "The beans are ready to pick");
  if (width(page) < 768) await backToList(page);
  if (width(page) < 768)
    await page.getByRole("button", { name: "Search messages", exact: true }).click();
  const search = page.getByRole("combobox", { name: "Search messages", exact: true });
  const matches = page.getByRole("group", { name: "Matches in Chat", exact: true });
  await search.fill("allot");
  await expect(matches.getByRole("option").first()).toContainText("Allotment plans");
  await accessible(page);
  await search.fill("beans");
  const message = matches.getByRole("option", { name: /The beans are ready to pick/ });
  await expect(message).toBeVisible();
  await search.press("ArrowDown");
  await expect(message).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("article").filter({ hasText: "The beans are ready to pick" }),
  ).toBeVisible();
});

test("starts a conversation from the round button on a phone", async ({ page }) => {
  test.skip(width(page) >= 768, "Wider windows have the button with its name");
  const start = page.getByRole("main").getByRole("link", { name: "New conversation", exact: true });
  await expect(start).toHaveCount(1);
  const box = await start.boundingBox();
  // Round, and within reach of a thumb.
  expect(Math.abs((box?.width ?? 0) - (box?.height ?? 100))).toBeLessThan(2);
  expect(box?.y ?? 0).toBeGreaterThan((page.viewportSize()?.height ?? 800) / 2);
  await start.click();
  await expect(page.getByRole("dialog", { name: "New conversation", exact: true })).toBeVisible();
});
