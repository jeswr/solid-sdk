// AUTHORED-BY Claude Opus 5.6
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { resetMailDemo } from "./helpers";

// What someone does with their mail each day, by keyboard and by touch, and what is said of it.
test.use({ locale: "en" });
test.beforeEach(async ({ page }) => {
  await resetMailDemo(page);
});
const rows = (page: Page) => page.locator("tr[data-thread]");
const row = (page: Page, subject: string) => rows(page).filter({ hasText: subject });
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const saved = (page: Page) =>
  expect(page.getByRole("status", { name: "Mail save status", exact: true })).toHaveText("", {
    timeout: 20_000,
  });
const wide = (page: Page) => (page.viewportSize()?.width ?? 1280) >= 1024;
async function importMail(page: Page, count: number, body = (n: number) => `Hello ${n}`) {
  await page.goto("/mail/import");
  await page.getByLabel("Mailbox file", { exact: true }).setInputFiles({
    name: "mail.mbox",
    mimeType: "application/mbox",
    buffer: Buffer.from(
      Array.from({ length: count }, (_, n) =>
        [
          "From x@example.org Tue Mar 10 09:00:00 2026",
          "From: Rae Bell <rae@example.org>",
          "To: robin@example.com",
          `Subject: Note ${n}`,
          `Date: Tue, 10 Mar 2026 09:${String(n).padStart(2, "0")}:00 +0000`,
          `Message-ID: <every-${n}@example.org>`,
          `X-Gmail-Labels: Inbox${n % 2 ? "" : ",Unread"}`,
          "",
          body(n),
          "",
        ].join("\r\n"),
      ).join("\r\n"),
    ),
  });
  await button(page, "Import mailbox").click();
  await page.getByRole("link", { name: "Open Inbox", exact: true }).click();
  await expect(rows(page)).toHaveCount(count, { timeout: 20_000 });
}

test("says which mail is unread, what is selected and what was done", async ({ page }) => {
  await importMail(page, 4);
  await expect(rows(page).first()).toHaveAccessibleName(/^Rae Bell, Note 3, /);
  await expect(rows(page).nth(1)).toHaveAccessibleName(/^Unread, Rae Bell, Note 2, /);
  await expect(button(page, "Star Note 3")).toBeVisible();
  const said = page.getByRole("toolbar", { name: "Mail actions" }).getByRole("status");
  const every = page.getByRole("checkbox", { name: "Select all conversations", exact: true });
  await every.click();
  await expect(said).toHaveText("4 selected");
  expect((await new AxeBuilder({ page }).exclude("iframe.mail-html").analyze()).violations).toEqual(
    [],
  );
  // The keys used to do nothing while the focus was on this checkbox.
  await page.keyboard.press("e");
  await expect(page.getByRole("heading", { name: "Your Inbox is empty" })).toBeVisible();
  await page.keyboard.press("Control+z");
  await expect(rows(page)).toHaveCount(4);
});

test("labels a selection, and takes a label off without losing the keyboard's place", async ({
  page,
}) => {
  await importMail(page, 3);
  if (!wide(page)) await button(page, "Toggle sidebar").click();
  await button(page, "New label").click();
  await page.getByRole("dialog").getByRole("textbox").fill("Trips");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("link", { name: /^Trips/ })).toBeVisible();
  if (!wide(page)) await page.keyboard.press("Escape");
  await row(page, "Note 2").getByRole("checkbox").check();
  await row(page, "Note 1").getByRole("checkbox").check();
  await button(page, "Add label").click();
  await page.getByRole("menuitem", { name: "Trips", exact: true }).click();
  await expect(page.getByText("2 conversations labelled “Trips”", { exact: true })).toBeVisible();
  await row(page, "Note 2").getByRole("link").click();
  const off = button(page, "Remove Trips label");
  await expect(off).toBeVisible();
  await off.focus();
  await page.keyboard.press("Enter");
  // The button goes with the label, and the focus moves on.
  await expect(off).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Note 2", exact: true })).toBeFocused();
});

test("shows mail in one place when the page closes half way through archiving", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await importMail(page, 40);
  await page.getByRole("checkbox", { name: "Select all conversations", exact: true }).click();
  page.on("dialog", (dialog) => void dialog.accept());
  await button(page, "Archive").click();
  await page.waitForTimeout(80);
  await page.reload();
  const count = async (folder: string) => {
    await page.goto(`/mail/${folder}`);
    await expect(
      rows(page)
        .first()
        .or(page.getByRole("heading", { name: /is empty|^Nothing in/ })),
    ).toBeVisible({ timeout: 20_000 });
    return rows(page).count();
  };
  // It used to stay in the Inbox as well, where the open conversation had no Archive.
  const [inbox, archive] = [await count("inbox"), await count("archive")];
  expect(inbox + archive).toBe(40);
  await saved(page);
});

test("a search shows the word that was found, in view", async ({ page }) => {
  await importMail(
    page,
    2,
    (n) => `${"Notes for the week. ".repeat(20)}The codeword is zebra${n}.`,
  );
  await page.goto("/mail/search?q=zebra1");
  await expect(rows(page)).toHaveCount(1);
  const snippet = rows(page).locator(".mail-row-snippet");
  await expect(snippet).toHaveText(/zebra1/);
  const text = (await snippet.textContent()) as string;
  expect(text.indexOf("zebra1")).toBeLessThan(26);
});
