// AUTHORED-BY Claude Opus 5.6
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { createRoom, resetChatDemo, send } from "./helpers";

test.use({ locale: "en" });
test.beforeEach(async ({ page }) => {
  await resetChatDemo(page);
});

test("a message of a few emoji is large, and one with words is not", async ({ page }) => {
  await createRoom(page, "Large emoji");
  const size = async (text: string) => {
    const words = (await send(page, text)).locator(".chat-message-text");
    return words.evaluate((node) => Number.parseFloat(getComputedStyle(node).fontSize));
  };
  const words = await size("Hello 🎉");
  expect(await size("🥳")).toBeGreaterThan(words * 2);
  expect(await size("🌱🌱🌱")).toBeGreaterThan(words * 1.5);
});

test("a long message is cut after about 20 lines, and opens and closes", async ({ page }) => {
  await createRoom(page, "Long messages");
  const lines = Array.from({ length: 60 }, (_, line) => `Line ${line} of it`).join("\n");
  await page.getByRole("textbox", { name: "Message", exact: true }).fill(lines);
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  const message = page.getByRole("article").filter({ hasText: "Line 0 of it" });
  const height = () => message.evaluate((node) => node.getBoundingClientRect().height);
  const more = message.getByRole("button", { name: "Read more", exact: true });
  await expect(more).toBeVisible();
  const cut = await height();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await more.click();
  const less = message.getByRole("button", { name: "Show less", exact: true });
  await expect(less).toBeFocused();
  expect(await height()).toBeGreaterThan(cut * 2);
  await less.click();
  await expect(more).toBeInViewport();
  expect(await height()).toBeLessThan(cut * 1.1);
});

test("a block of code is copied as it was written", async ({ page }) => {
  await createRoom(page, "Code");
  await page
    .getByRole("textbox", { name: "Message", exact: true })
    .fill("```\nconst beans = 3;\n  plant(beans);\n```");
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  const message = page.getByRole("article").filter({ hasText: "const beans" });
  await message.hover();
  await message.getByRole("button", { name: "Copy code", exact: true }).click();
  await expect(page.getByText("Code copied", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.getItem("chat-test-clipboard"))).toBe(
    "const beans = 3;\n  plant(beans);",
  );
});

// Between the clock and the tick there was a moment with neither: the message moved sideways, and
// a press on its button just then did nothing.
test("a message stays in its place while it goes from being sent to sent", async ({ page }) => {
  await createRoom(page, "Code");
  await page.evaluate(() => {
    const places = new Set<number>();
    Object.assign(window, { places });
    new MutationObserver(() => {
      const button = document.querySelector('[aria-label="Copy code"]');
      if (button) places.add(Math.round(button.getBoundingClientRect().x));
    }).observe(document.body, { childList: true, subtree: true, characterData: true });
  });
  await page
    .getByRole("textbox", { name: "Message", exact: true })
    .fill("```\nconst beans = 3;\n```");
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  const message = page.getByRole("article").filter({ hasText: "const beans" });
  await expect(message.locator(".chat-ticks")).toHaveText("Sent");
  // The read that follows replaces the copy written here, and brings the message's own menu.
  await expect(message.getByRole("button", { name: "Message actions" })).toBeAttached();
  await page.waitForTimeout(500);
  const places = await page.evaluate(() => [
    ...(window as unknown as { places: Set<number> }).places,
  ]);
  expect(places).toHaveLength(1);
});
