// AUTHORED-BY Claude Opus 5.6
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { createRoom, resetChatDemo, send } from "./helpers";

// Choosing emoji, reacting with any of them, and seeing who did.
test.use({ locale: "en" });
test.beforeEach(async ({ page }) => {
  await resetChatDemo(page);
});
async function openStory(page: Page, name: string) {
  await resetChatDemo(page, { story: true });
  await page
    .getByRole("navigation", { name: "Conversations", exact: true })
    .locator(".chat-room-link")
    .filter({ hasText: name })
    .click();
  await expect(page.getByRole("heading", { name, level: 1, exact: true })).toBeVisible();
}

test("an emoji is found by typing, chosen from the keyboard and offered first next time", async ({
  page,
}) => {
  await createRoom(page, "Emoji words");
  const composer = page.getByRole("textbox", { name: "Message", exact: true });
  await composer.fill("Dinner? ");
  const button = page.getByRole("button", { name: "Insert emoji", exact: true });
  await button.click();
  const picker = page.getByRole("dialog", { name: "Insert emoji", exact: true });
  const search = picker.getByRole("combobox", { name: "Search emoji", exact: true });
  await expect(search).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await search.fill("pizza");
  await expect(picker.getByRole("gridcell").first()).toHaveText("🍕");
  await search.press("Enter");
  await expect(picker).toBeHidden();
  await expect(composer).toHaveValue("Dinner? 🍕");
  await expect(composer).toBeFocused();
  await button.click();
  await expect(picker.getByRole("gridcell").first()).toHaveText("🍕");
  await search.press("Escape");
  await expect(picker).toBeHidden();
  await expect(button).toBeFocused();
});

test("any emoji can be a reaction, from the plus beside the quick ones", async ({ page }) => {
  await createRoom(page, "Reactions");
  const message = await send(page, "We got the allotment");
  await message.hover();
  await message.getByRole("button", { name: "Add reaction", exact: true }).click();
  await page.getByRole("menuitem", { name: "More emoji", exact: true }).click();
  const picker = page.getByRole("dialog", { name: "Add reaction", exact: true });
  await picker.getByRole("combobox", { name: "Search emoji", exact: true }).fill("tractor");
  await picker.getByRole("gridcell").first().click();
  const chip = message.getByRole("button", { name: "🚜 1 reaction, including you", exact: true });
  await expect(chip).toBeVisible();
  await page.reload();
  await expect(chip).toBeVisible();
});

test("a reaction says who chose it, and the list has everyone", async ({ page }) => {
  await openStory(page, "Lisbon weekend");
  const message = page.getByRole("article").filter({ hasText: "tile museum be non-negotiable" });
  const chip = message.getByRole("button", { name: "👍 1 reaction, including you", exact: true });
  // The explanation is for the keyboard: focus alone, without a key pressed, does not show it.
  await page.keyboard.press("Tab");
  // Scrolling closes an explanation, so the message is in view before the focus goes there.
  await chip.scrollIntoViewIfNeeded();
  // That was far enough up to ask for the earlier messages, whose arrival scrolls once more.
  await expect(page.getByRole("button", { name: /^Load(ing)? earlier messages/ })).toHaveCount(0);
  await chip.scrollIntoViewIfNeeded();
  await expect(chip).toBeInViewport({ ratio: 1 });
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  );
  await chip.focus();
  await expect(page.getByRole("tooltip")).toHaveText("You reacted with 👍");
  await page.keyboard.press("Escape");
  await message.getByRole("button", { name: "Message actions", exact: true }).click();
  await page.getByRole("menuitem", { name: "Who reacted", exact: true }).click();
  const list = page.getByRole("dialog", { name: "Who reacted", exact: true });
  await expect(list.getByRole("region", { name: "👍 1" }).getByRole("listitem")).toContainText(
    "You",
  );
  await expect(list.getByRole("region", { name: "😂 1" }).getByRole("listitem")).toContainText(
    "Maya",
  );
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await list.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(list).toBeHidden();
  await expect(chip).toBeHidden();
});
