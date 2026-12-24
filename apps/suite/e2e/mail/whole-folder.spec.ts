// AUTHORED-BY Claude Opus 5.6
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { importSampleMailbox, resetMailDemo } from "./helpers";

// A folder longer than its first page, matches while typing in the search box, and the signature.
test.use({ locale: "en" });
test.beforeEach(async ({ page }) => {
  await resetMailDemo(page);
});
const rows = (page: Page) => page.locator("tr[data-thread]");
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
async function accessible(page: Page) {
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}

test("marks, moves and deletes a whole folder, also what isn't on screen", async ({ page }) => {
  await page.goto("/mail/import");
  await page.getByLabel("Mailbox file", { exact: true }).setInputFiles({
    name: "mail.mbox",
    mimeType: "application/mbox",
    buffer: Buffer.from(
      Array.from({ length: 60 }, (_, index) =>
        [
          "From x@example.org Tue Mar 10 09:00:00 2026",
          "From: Rae Bell <rae@example.org>",
          "To: robin@example.com",
          `Subject: Note ${index}`,
          `Date: Tue, 10 Mar 2026 09:${String(index).padStart(2, "0")}:00 +0000`,
          `Message-ID: <note-${index}@example.org>`,
          "X-Gmail-Labels: Inbox,Unread",
          "",
          `Hello ${index}`,
          "",
        ].join("\r\n"),
      ).join("\r\n"),
    ),
  });
  await button(page, "Import mailbox").click();
  await page.getByRole("link", { name: "Open Inbox", exact: true }).click();
  await expect(rows(page)).toHaveCount(50);

  await button(page, "Mark all as read").click();
  await expect(page.getByText("60 conversations marked as read", { exact: true })).toBeVisible();
  await expect(page.locator('tr[data-unread="true"]')).toHaveCount(0);
  await expect(button(page, "Mark all as read")).toHaveCount(0);
  await button(page, "Undo").click();
  await expect(page.locator('tr[data-unread="true"]')).toHaveCount(50);

  const every = page.getByRole("checkbox", { name: "Select all conversations", exact: true });
  await every.check();
  await expect(page.getByText("The 50 conversations shown here are selected.")).toBeVisible();
  await accessible(page);
  await button(page, "Select all 60 in Inbox").click();
  await expect(page.getByText("60 conversations in Inbox are selected.")).toBeVisible();
  await expect(every).toBeFocused();
  await button(page, "Delete").click();
  await expect(page.getByText("60 conversations moved to Trash", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Your Inbox is empty" })).toBeVisible();
  await expect(page.getByText("Choose a conversation")).toHaveCount(0);
  await expect(page.getByRole("status", { name: "Mail save status", exact: true })).toHaveText("");

  await page.goto("/mail/trash");
  await expect(rows(page)).toHaveCount(50);
  await button(page, "Empty Trash").click();
  const question = page.getByRole("alertdialog", { name: "Empty Trash?", exact: true });
  await expect(question).toContainText("All 60 conversations in Trash");
  await question.getByRole("button", { name: "Empty Trash", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Nothing in Trash" })).toBeVisible();
  // Said once every message is gone from the pod; leaving earlier would stop half way.
  await expect(page.getByText("Trash emptied", { exact: true })).toBeVisible({ timeout: 20_000 });
  await page.reload();
  await expect(page.getByRole("heading", { name: "Nothing in Trash" })).toBeVisible();
});

test("lists matching conversations and people while someone types", async ({ page }) => {
  await importSampleMailbox(page);
  if ((page.viewportSize()?.width ?? 1280) < 768) await button(page, "Search mail").click();
  const search = page.getByRole("searchbox", { name: "Search mail", exact: true });
  await search.fill("dinner");
  const matches = page.getByRole("list", { name: "Matches in Mail", exact: true });
  await expect(matches.getByRole("link", { name: /Dinner on Friday\?/ })).toBeVisible();
  await accessible(page);
  await search.fill("lila");
  await expect(matches.getByRole("link", { name: /All mail from them/ }).first()).toBeVisible();
  await search.press("ArrowDown");
  await expect(matches.getByRole("link").first()).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/mail\/search\?q=from/);
  await expect(rows(page).first()).toBeVisible();
});

test("puts the signature under a new message, with the cursor above it", async ({ page }) => {
  await page.goto("/mail/settings");
  await page.getByRole("textbox", { name: "Signature", exact: true }).fill("Robin, plot 12");
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  await accessible(page);
  await page.goto("/mail/compose?to=bob@example.org");
  const message = page.getByLabel("Message", { exact: true });
  await expect(message).toBeFocused();
  await page.keyboard.type("See you there.");
  await expect(message).toHaveValue("See you there.\n\n-- \nRobin, plot 12");
});
