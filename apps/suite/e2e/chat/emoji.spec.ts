// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { keyboardOverlay } from "../touch";
import { aboveKeyboard, createRoom, resetChatDemo, send } from "./helpers";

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

test("a colon and the start of a name suggest emoji, chosen without leaving the line", async ({
  page,
}) => {
  await createRoom(page, "Emoji names");
  const composer = page.getByRole("textbox", { name: "Message", exact: true });
  const list = page.getByRole("listbox", { name: "Emoji", exact: true });
  const marked = list.getByRole("option", { selected: true });
  await composer.pressSequentially("See you at 10:30 ");
  await expect(list).toBeHidden();
  await composer.pressSequentially(":smi");
  await expect(marked).toContainText(":smile:");
  await expect(composer).toBeFocused();
  // All of it is on screen, above the line being written.
  await expect(list).toBeInViewport({ ratio: 1 });
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await composer.press("ArrowDown");
  await expect(marked).toContainText(":smirk:");
  await composer.press("ArrowDown");
  await expect(marked).toContainText(":smiley:");
  await composer.press("Enter");
  await expect(list).toBeHidden();
  await expect(composer).toHaveValue("See you at 10:30 😃 ");
  // Enter chose the emoji and sent nothing.
  await expect(page.getByRole("article")).toHaveCount(0);
  // Any emoji, not only those with a short name.
  await composer.pressSequentially(":tractor");
  await expect(marked).toContainText("🚜");
  await composer.press("Tab");
  await expect(composer).toHaveValue("See you at 10:30 😃 🚜 ");
  await expect(composer).toBeFocused();
  await composer.pressSequentially(":piz");
  await list.getByRole("option", { name: /pizza/ }).click();
  await expect(composer).toHaveValue("See you at 10:30 😃 🚜 🍕 ");
  await expect(composer).toBeFocused();
  await page.locator(".chat-room").getByRole("button", { name: "Send message" }).click();
  await expect(page.getByRole("article")).toContainText("See you at 10:30 😃 🚜 🍕");
});

test("the :+1 suggestion uses the skin tone chosen in the emoji picker", async ({ page }) => {
  await createRoom(page, "Skin tone");
  await page.getByRole("button", { name: "Insert emoji", exact: true }).click();
  const picker = page.getByRole("dialog", { name: "Insert emoji", exact: true });
  const medium = picker.getByRole("radio", { name: "Medium", exact: true });
  await medium.check();
  await expect(medium).toBeChecked();
  await page.keyboard.press("Escape");
  await expect(picker).toBeHidden();
  const message = page.getByRole("textbox", { name: "Message", exact: true });
  await message.pressSequentially("Agreed :+1");
  const choice = page
    .getByRole("listbox", { name: "Emoji" })
    .getByRole("option", { selected: true });
  await expect(choice).toHaveText("👍🏽:+1:");
  await message.press("Enter");
  await expect(message).toHaveValue("Agreed 👍🏽 ");
  await expect(message).toBeFocused();
  await expect(page.getByRole("article")).toHaveCount(0);
});

test("Escape closes the suggestions and nothing else, in an edit and in a thread", async ({
  page,
}) => {
  await createRoom(page, "Emoji escape");
  const message = await send(page, "Plant the beans");
  const list = page.getByRole("listbox", { name: "Emoji", exact: true });
  await message.hover();
  await message.getByRole("button", { name: "Message actions", exact: true }).click();
  await page.getByRole("menuitem", { name: "Edit", exact: true }).click();
  const edit = page.getByRole("textbox", { name: "Edit message", exact: true });
  await expect(edit).toHaveValue("Plant the beans");
  await edit.press("End");
  await edit.pressSequentially(" :smi");
  await expect(list).toBeVisible();
  await edit.press("Escape");
  await expect(list).toBeHidden();
  await expect(edit).toHaveValue("Plant the beans :smi");
  await edit.press("Escape");
  await expect(edit).toBeHidden();

  await message.hover();
  await message.getByRole("button", { name: "Message actions", exact: true }).click();
  await page.getByRole("menuitem", { name: "Reply in thread", exact: true }).click();
  const thread = page.getByRole("complementary", { name: "Thread" });
  const reply = thread.getByRole("textbox", { name: "Reply", exact: true });
  await reply.pressSequentially("Done :tad");
  await expect(list).toBeInViewport({ ratio: 1 });
  await reply.press("Escape");
  await expect(list).toBeHidden();
  await expect(thread).toBeVisible();
  for (let letter = 0; letter < 4; letter++) await reply.press("Backspace");
  await reply.pressSequentially(":tad");
  await reply.press("Enter");
  await expect(reply).toHaveValue("Done 🎉 ");
});

test.describe("Phone keyboard", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  test("tapping a suggestion keeps the draft and keyboard in place", async ({ page }) => {
    await createRoom(page, "Phone emoji");
    const field = page.getByRole("textbox", { name: "Message", exact: true });
    await field.tap();
    await keyboardOverlay(page);
    await field.pressSequentially("Made it :smile");
    const list = page.getByRole("listbox", { name: "Emoji", exact: true });
    await aboveKeyboard(list);
    const choice = list.getByRole("option", { name: ":smile:", exact: true });
    await aboveKeyboard(choice);
    await choice.tap();
    await expect(list).toBeHidden();
    await expect(field).toBeFocused();
    await expect(field).toHaveValue("Made it 😄 ");
    await expect(page.locator("html")).toHaveAttribute("data-phone-keyboard", "");
    await aboveKeyboard(field);
    await expect(page.getByRole("article")).toHaveCount(0);
    const send = page.getByRole("button", { name: "Send message", exact: true });
    await aboveKeyboard(send);
    await send.tap();
    await expect(page.getByRole("article")).toContainText("Made it 😄");
    await expect(field).toHaveValue("");
    await expect(field).toBeFocused();
    await aboveKeyboard(field);
  });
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
