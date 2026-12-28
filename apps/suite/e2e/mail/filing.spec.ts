// AUTHORED-BY Claude Opus 5.6
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { importSampleMailbox, openThread, resetMailDemo } from "./helpers";

// Trash and Spam, formatted mail, and drafts that save themselves.
test.use({ locale: "en" });
test.beforeEach(async ({ page }) => {
  await resetMailDemo(page);
});
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const rows = (page: Page) => page.locator("tr[data-thread]");
async function accessible(page: Page) {
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}

test("deletes with Undo, reports spam, and empties Trash only after asking", async ({ page }) => {
  await importSampleMailbox(page);
  const dinner = rows(page).filter({ hasText: "Dinner on Friday?" });
  await dinner.getByRole("checkbox").check();
  await accessible(page);
  await button(page, "Delete").click();
  await expect(dinner).toHaveCount(0);
  await expect(page.getByText("Moved to Trash", { exact: true })).toBeVisible();
  await button(page, "Undo").click();
  await expect(dinner).toHaveCount(1);
  // The list is drawn again once that is saved, which would take the focus from a row.
  await expect(page.getByRole("status", { name: "Mail save status", exact: true })).toHaveText("");

  await openThread(page, "Dinner on Friday?");
  await button(page, "Delete").click();
  // Beside its list the next conversation opens; a page of its own goes back to the list.
  if ((page.viewportSize()?.width ?? 1280) >= 1024) {
    await expect(page).toHaveURL(/\/mail\/inbox\?t=/);
    await page.keyboard.press("u");
  }
  await expect(page).toHaveURL(/\/mail\/inbox$/);
  await expect(dinner).toHaveCount(0);
  const invoice = rows(page).filter({ hasText: "Bicycle service invoice" });
  await invoice.getByRole("checkbox").check();
  await button(page, "Report spam").click();
  await expect(invoice).toHaveCount(0);
  await expect(page.getByRole("status", { name: "Mail save status", exact: true })).toHaveText("");

  await page.goto("/mail/spam");
  await expect(invoice).toHaveCount(1);
  await invoice.getByRole("checkbox").check();
  await button(page, "Not spam").click();
  await expect(invoice).toHaveCount(0);
  await expect(page.getByRole("status", { name: "Mail save status", exact: true })).toHaveText("");
  await page.goto("/mail/inbox");
  await expect(invoice).toHaveCount(1);

  await page.goto("/mail/trash");
  await expect(dinner).toHaveCount(1);
  await accessible(page);
  await button(page, "Empty Trash").click();
  const question = page.getByRole("alertdialog", { name: "Empty Trash?", exact: true });
  await question.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(dinner).toHaveCount(1);
  await button(page, "Empty Trash").click();
  await question.getByRole("button", { name: "Empty Trash", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Nothing in Trash" })).toBeVisible();
});

test("files many conversations at once, with Undo while they are still being saved", async ({
  page,
}) => {
  await importSampleMailbox(page);
  const all = await rows(page).count();
  for (let i = 0; i < all; i++) await rows(page).nth(i).getByRole("checkbox").check();
  await button(page, "Archive").click();
  // The rows go and Undo is offered at once; they used to go one by one as each was saved.
  await expect(rows(page)).toHaveCount(0);
  await button(page, "Undo").click();
  await expect(rows(page)).toHaveCount(all);
  await expect(page.getByRole("status", { name: "Mail save status", exact: true })).toHaveText("");
  await page.reload();
  await expect(rows(page)).toHaveCount(all);
});

test("renames a label, then deletes it and keeps its mail", async ({ page }) => {
  await importSampleMailbox(page);
  if ((page.viewportSize()?.width ?? 1280) < 1024) await button(page, "Toggle sidebar").click();
  await page.getByRole("button", { name: "New label" }).filter({ visible: true }).click();
  await page.getByLabel("Label name", { exact: true }).fill("Errands");
  await button(page, "Create label").click();
  await expect(page.getByRole("dialog", { name: "New label" })).toHaveCount(0);
  await page.goto("/mail/label%3AErrands");
  await button(page, "Label options").click();
  await page.getByRole("menuitem", { name: "Rename label" }).click();
  await page.getByLabel("Label name", { exact: true }).fill("Jobs");
  await accessible(page);
  await button(page, "Save name").click();
  await expect(page.getByRole("heading", { name: "Jobs", exact: true, level: 1 })).toBeVisible();
  await button(page, "Label options").click();
  await page.getByRole("menuitem", { name: "Delete label" }).click();
  await button(page, "Delete label").click();
  await expect(page).toHaveURL(/\/mail\/inbox$/);
  await expect(page.getByRole("link", { name: "Jobs" })).toHaveCount(0);
});

test("shows formatted mail at its full height with links that open in a new tab", async ({
  page,
}) => {
  const lines = Array.from({ length: 60 }, (_, index) => `<p>Line ${index}</p>`).join("");
  await page.goto("/mail/import");
  await page.getByLabel("Mailbox file", { exact: true }).setInputFiles({
    name: "newsletter.mbox",
    mimeType: "application/mbox",
    buffer: Buffer.from(
      [
        "From news@example.org Tue Mar 10 09:00:00 2026",
        "From: News <news@example.org>",
        "To: robin@example.com",
        "Subject: Spring news",
        "Date: Tue, 10 Mar 2026 09:00:00 +0000",
        "Message-ID: <spring@example.org>",
        "MIME-Version: 1.0",
        "Content-Type: text/html; charset=utf-8",
        "",
        `<style>body{display:none}</style><script>parent.document.title='owned'</script><p><a href="https://example.org/spring">Read it</a> <a href="mailto:hello@example.org?subject=Hi">Write</a> <img src="https://tracker.example/p.png" onerror="parent.document.title='owned'"></p>${lines}`,
        "",
      ].join("\r\n"),
    ),
  });
  const requests: string[] = [];
  page.on("request", (request) => requests.push(request.url()));
  await button(page, "Import mailbox").click();
  await page.getByRole("link", { name: "Open Inbox", exact: true }).click();
  await openThread(page, "Spring news");
  const element = page.locator("iframe.mail-html");
  const frame = element.contentFrame();
  await expect(frame.getByText("Line 59", { exact: true })).toBeVisible();
  // The whole message shows; it used to scroll inside a 480 pixel box.
  await expect.poll(async () => (await element.boundingBox())?.height ?? 0).toBeGreaterThan(1200);
  await expect(page.getByText("Images from the web aren't shown.")).toBeVisible();
  await expect(page).toHaveTitle(/^(.+ · )?Mail · Solid Suite$/);
  expect(requests.filter((url) => url.includes("tracker.example"))).toEqual([]);
  // Links in formatted mail used to do nothing.
  await page
    .context()
    .route("https://example.org/**", (route) =>
      route.fulfill({ contentType: "text/html", body: "<title>Spring</title>" }),
    );
  const popup = page.waitForEvent("popup");
  await frame.getByRole("link", { name: "Read it" }).click();
  const opened = await popup;
  await expect(opened).toHaveURL("https://example.org/spring");
  expect(await opened.evaluate(() => [window.opener, document.referrer])).toEqual([null, ""]);
  await opened.close();
  await frame.getByRole("link", { name: "Write" }).click();
  await expect(page.getByLabel("To", { exact: true })).toHaveValue("hello@example.org");
  await expect(page.getByLabel("Subject", { exact: true })).toHaveValue("Hi");
});

test("saves a draft while it is typed and keeps the last words when leaving", async ({ page }) => {
  await page.goto("/mail/compose");
  const message = page.getByLabel("Message", { exact: true });
  await message.pressSequentially("Meet at the gate");
  await expect(page).toHaveURL(/\/mail\/compose\?draft=/);
  // The caret stays where it was when the draft gets its own address.
  await expect(message).toBeFocused();
  await message.pressSequentially(" at noon");
  await expect(message).toHaveValue("Meet at the gate at noon");
  const draft = page.url();
  if ((page.viewportSize()?.width ?? 1280) < 1024) await button(page, "Toggle sidebar").click();
  await page
    .getByRole("link", { name: /^Drafts/ })
    .filter({ visible: true })
    .click();
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page)).toContainText("at noon");
  await page.goto(draft);
  await expect(message).toHaveValue("Meet at the gate at noon");
});

test("answers with the keyboard, and phones have a button for a new message", async ({ page }) => {
  await importSampleMailbox(page);
  if ((page.viewportSize()?.width ?? 1280) < 768) {
    await page.getByRole("link", { name: "New message", exact: true }).click();
    await expect(page).toHaveURL(/\/mail\/compose$/);
    await page.goBack();
  }
  await openThread(page, "Dinner on Friday?");
  await page.getByRole("heading", { name: "Dinner on Friday?", exact: true }).click();
  await page.keyboard.press("r");
  await expect(page.getByLabel("To", { exact: true })).toHaveValue("lila@example.net");
  // The cursor is above the quoted text.
  const message = page.getByLabel("Message", { exact: true });
  await expect(message).toBeFocused();
  await page.keyboard.type("Seven works.");
  await expect(message).toHaveValue(/^Seven works\./);
});
