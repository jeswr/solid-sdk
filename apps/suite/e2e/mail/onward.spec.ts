// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
import { expect, type Page, test } from "@playwright/test";
import { encodeRef } from "../../src/lib/refs";
import { importSampleMailbox, resetMailDemo } from "./helpers";

// What a message leads to: an answer in its conversation, a task, an event, the person who wrote it.
test.use({ locale: "en" });
test.beforeEach(async ({ page }) => {
  await resetMailDemo(page);
  await importSampleMailbox(page);
});
async function openGarden(page: Page) {
  const row = page.locator("tr[data-thread]").filter({ hasText: "Saturday at the garden" });
  const thread = (await row.getAttribute("data-thread")) as string;
  await page.goto(`/mail/t/${encodeRef(thread)}`);
  await expect(page.getByRole("link", { name: "Reply", exact: true }).last()).toBeVisible();
  return thread;
}
const menu = (page: Page) =>
  page.getByRole("button", { name: "More about this message", exact: true }).last().click();

test("answers without a click into the message, and returns to the conversation", async ({
  page,
}) => {
  await openGarden(page);
  const conversation = new URL(page.url()).pathname;
  await page.getByRole("link", { name: "Reply", exact: true }).last().click();
  const message = page.getByLabel("Message", { exact: true });
  await expect(message).toBeFocused();
  await page.keyboard.type("I'll bring the trowels.");
  await expect(message).toHaveValue(/^I'll bring the trowels\./);
  const width = page.viewportSize()?.width ?? 0;
  const send = page.getByRole("button", { name: "Send", exact: true });
  if (width < 640) {
    // A phone with its keyboard open.
    await page.setViewportSize({ width, height: 400 });
    const tabs = page.locator(".suite-bottom-tabs");
    await expect(tabs).toHaveCount(1);
    await expect(tabs).toBeHidden();
    await page.setViewportSize({ width: 390, height: 400 });
    await expect(tabs).toBeHidden();
    await expect(send).toBeInViewport({ ratio: 1 });
    const height = 420;
    await page.setViewportSize({ width, height });
    await expect(send).toBeInViewport({ ratio: 1 });
    await expect
      .poll(async () => (await message.boundingBox())?.y ?? height)
      .toBeLessThan(height / 3);
  }
  await send.click();
  await expect(page).toHaveURL((url) => url.pathname === conversation);
  await expect(page.getByText("I'll bring the trowels.").last()).toBeVisible();
});

test("fills in a new task or event from a message, with the way back to it", async ({ page }) => {
  const thread = await openGarden(page);
  const back = new URL(`/mail/t/${encodeRef(thread)}`, page.url()).href;
  for (const [item, path] of [
    ["Add to Tasks", "/tasks/inbox"],
    ["Create event", "/calendar/e/new"],
  ] as const) {
    await page.goto(back);
    await menu(page);
    await page.getByRole("menuitem", { name: item, exact: true }).click();
    await expect(page).toHaveURL((url) => url.pathname === path);
    const title = page.getByRole("textbox", { name: /^(?:Task title|Title)/ }).first();
    await expect(title).toHaveValue(/aturday at the garden/);
    if (item === "Create event") {
      await expect(title).toHaveValue("Saturday at the garden");
      const email = page.getByRole("link", { name: "Open the email", exact: true });
      await expect(email).toHaveAttribute("href", back);
      await expect(page.getByLabel("Email text", { exact: true })).toHaveValue(/The east gate/);
      await expect(page.getByLabel("Guests", { exact: true })).toHaveValue("noel@example.org");
      expect(decodeURIComponent(page.url())).not.toMatch(/noel@example|The east gate/i);
      await page.getByText("Edit email link", { exact: true }).click();
    }
    await expect(page.getByRole("textbox", { name: /^Description/ })).toHaveValue(
      `From this email: ${back}`,
    );
  }
});

test("opens a sender who is in Contacts, and offers to add one who isn't", async ({ page }) => {
  await openGarden(page);
  const conversation = page.url();
  await menu(page);
  await page.getByRole("menuitem", { name: "Add sender to Contacts", exact: true }).click();
  await expect(page).toHaveURL(/\/contacts\/new/);
  await expect(page.getByRole("textbox", { name: /^(?:Full )?name/i }).first()).toHaveValue(
    "Noel Hart",
  );
  await page.getByRole("button", { name: "Save contact", exact: true }).click();
  await expect(page).not.toHaveURL(/\/contacts\/new/);
  await page.goto(conversation);
  await menu(page);
  await page.getByRole("menuitem", { name: "Open sender in Contacts", exact: true }).click();
  await expect(page).toHaveURL(/\/contacts\/c\//);
  await expect(page.getByText("noel@example.org").first()).toBeVisible();
});
