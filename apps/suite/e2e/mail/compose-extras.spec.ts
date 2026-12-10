// AUTHORED-BY Claude Opus 5.5
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { zipSync } from "fflate";
import { importSampleMailbox, openThread, resetMailDemo } from "./helpers";

// Takeout ZIP import, recipient suggestions, draft files and own addresses (lane 9 follow-ups).
const sample = fileURLToPath(new URL("../../public/samples/sample-mailbox.mbox", import.meta.url));
test.use({ locale: "en" });
test.beforeEach(async ({ page }) => {
  await resetMailDemo(page);
});
async function accessible(page: Page) {
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}

test("imports a Google Takeout ZIP without unzipping it first", async ({ page }) => {
  const mbox = new Uint8Array(await readFile(sample));
  const archive = zipSync({
    "Takeout/archive_browser.html": new TextEncoder().encode("<!doctype html>"),
    "Takeout/Mail/All mail Including Spam and Trash.mbox": mbox,
  });
  await page.goto("/mail/import");
  await page.getByLabel("Mailbox file", { exact: true }).setInputFiles({
    name: "takeout-20260310.zip",
    mimeType: "application/zip",
    buffer: Buffer.from(archive),
  });
  await expect(page.getByText("takeout-20260310.zip")).toBeVisible();
  await page.getByRole("button", { name: "Import mailbox", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Import complete", exact: true })).toBeVisible();
  await expect(
    page.getByText("18 messages imported · 2 attachments · 0 failed", { exact: true }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Open Inbox", exact: true }).click();
  await expect(page.locator("tr[data-thread]")).toHaveCount(11);
});

test("suggests people from imported mail as the To address is typed", async ({ page }) => {
  await importSampleMailbox(page);
  await page.goto("/mail/compose");
  const to = page.getByRole("combobox", { name: "To", exact: true });
  await to.fill("lil");
  const suggestions = page.getByRole("listbox");
  await expect(suggestions.getByRole("option")).toHaveCount(1);
  await expect(suggestions.getByRole("option")).toHaveText("Lila Vale lila@example.net");
  await expect(to).toHaveAttribute("aria-expanded", "true");
  await accessible(page);
  await to.press("Enter");
  await expect(to).toHaveValue("lila@example.net, ");
  await expect(to).toHaveAttribute("aria-expanded", "false");
  // A second address: Escape closes the list and keeps what was typed.
  await to.pressSequentially("noe");
  await expect(suggestions.getByRole("option")).toHaveText("Noel Hart noel@example.org");
  await to.press("Escape");
  await expect(to).toHaveAttribute("aria-expanded", "false");
  await expect(to).toHaveValue("lila@example.net, noe");
  // A click picks a suggestion too.
  await to.pressSequentially("l");
  await suggestions.getByRole("option", { name: /Noel Hart/ }).click();
  await expect(to).toHaveValue("lila@example.net, noel@example.org, ");
});

test("attaches a file to a new message, keeps it on reload and removes it", async ({ page }) => {
  await page.goto("/mail/compose");
  await page.getByLabel("To", { exact: true }).fill("bob@example.org");
  await page.getByLabel("Subject", { exact: true }).fill("Seed list");
  await page.getByLabel("Files to attach", { exact: true }).setInputFiles({
    name: "seeds.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("beans, peas, chard"),
  });
  // Files live with a saved draft, so attaching saves the message first.
  await expect(page).toHaveURL(/\/mail\/compose\?draft=/);
  const files = page.getByRole("region", { name: "Attachments", exact: true });
  await expect(files.getByRole("listitem")).toHaveText(/^seeds\.txt · 18 B/);
  await accessible(page);
  await page.reload();
  await expect(page.getByLabel("Subject", { exact: true })).toHaveValue("Seed list");
  await expect(files.getByRole("listitem")).toHaveText(/^seeds\.txt · 18 B/);
  await files.getByRole("button", { name: "Remove seeds.txt", exact: true }).click();
  await expect(files.getByRole("listitem")).toHaveCount(0);
  await page.reload();
  await expect(page.getByLabel("Subject", { exact: true })).toHaveValue("Seed list");
  await expect(files.getByRole("listitem")).toHaveCount(0);
});

test("an address added in Mail settings shows as me, and removing it restores the name", async ({
  page,
}) => {
  await importSampleMailbox(page);
  await page.goto("/mail/settings");
  await expect(
    page.getByRole("heading", { name: "Mail settings", exact: true, level: 2 }),
  ).toBeVisible();
  await expect(page.getByText("No addresses yet.", { exact: true })).toBeVisible();
  await accessible(page);
  const field = page.getByLabel("Add an address", { exact: true });
  await field.fill("not an address");
  await page.getByRole("button", { name: "Add address", exact: true }).click();
  // Scoped to the form: Next's route announcer is an alert too.
  await expect(page.locator(".mail-settings form").getByRole("alert")).toHaveText(
    "Enter an email address like name@example.org, not “not an address”",
  );
  await field.fill("Mira@Example.org");
  await page.getByRole("button", { name: "Add address", exact: true }).click();
  await expect(page.getByRole("listitem").filter({ hasText: "mira@example.org" })).toBeVisible();
  await expect(field).toHaveValue("");
  await page.goto("/mail/inbox");
  await openThread(page, "Watering rota for March");
  await expect(page.locator(".mail-message-person").last()).toContainText("To: me");
  await page.goto("/mail/settings");
  await page.getByRole("button", { name: "Remove mira@example.org", exact: true }).click();
  await expect(page.getByText("No addresses yet.", { exact: true })).toBeVisible();
  await page.goto("/mail/inbox");
  await openThread(page, "Watering rota for March");
  await expect(page.locator(".mail-message-person").last()).toContainText(
    "To: Mira Vale <mira@example.org>",
  );
});
