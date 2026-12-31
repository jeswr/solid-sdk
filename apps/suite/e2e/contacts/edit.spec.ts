// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { expect, type Page } from "@playwright/test";
import { parseVCards } from "../../src/apps/contacts/lib/vcard";
import { journalPrefix } from "../../src/apps/contacts/state/journal";
import { DEMO_ROOT, DEMO_WEBID } from "../../src/lib/demo-pod/constants";
import { keyboardOverlay } from "../touch";
import { accessible, cardAction, openSidebar, searchContacts, test } from "./helpers";

const fixture = fileURLToPath(new URL("./fixtures/three.vcf", import.meta.url));

async function open(page: Page) {
  await page.goto("/contacts");
  await expect(page.locator(".con-list-heading").getByRole("status")).toHaveText("40 contacts");
}
async function sidebar(page: Page, name: string) {
  const host = await openSidebar(page);
  const link = host.getByRole("link", { name, exact: true });
  if (await link.count()) await link.click();
  else await host.getByRole("button", { name, exact: true }).click();
}

test("create two emails and a phone, edit, and export a parseable address book", async ({
  page,
}) => {
  await open(page);
  await sidebar(page, "New contact");
  await page.getByRole("textbox", { name: "Full name", exact: true }).fill("Lane Contact");
  await page.getByRole("textbox", { name: "Email 1", exact: true }).fill("lane@example.org");
  await page.getByRole("button", { name: "Add email", exact: true }).click();
  await page.getByRole("textbox", { name: "Email 2", exact: true }).fill("lane.work@example.org");
  await page.getByRole("textbox", { name: "Phone 1", exact: true }).fill("+1 (202) 555-0193");
  await accessible(page);
  await page.getByRole("button", { name: "Save contact", exact: true }).click();
  const detail = page.getByRole("region", { name: "Contact details", exact: true });
  await expect(detail.getByRole("heading", { name: "Lane Contact", exact: true })).toBeVisible();
  await expect(
    detail.getByRole("link", { name: "Email Lane Contact: lane.work@example.org", exact: true }),
  ).toHaveAttribute("href", "/mail/compose?to=lane.work%40example.org");
  await expect(detail.locator('.con-contact-points a[href="tel:+12025550193"]')).toBeVisible();
  await expect(page.locator(".con-save")).toHaveText("");
  await detail.getByRole("link", { name: "Edit", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Email 2", exact: true })).toHaveValue(
    "lane.work@example.org",
  );
  await page.getByRole("textbox", { name: "Full name", exact: true }).fill("Lane Contact Edited");
  await page.getByRole("button", { name: "Save contact", exact: true }).click();
  await expect(
    detail.getByRole("heading", { name: "Lane Contact Edited", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".con-save")).toHaveText("");
  await page.reload();
  await expect(
    detail.getByRole("heading", { name: "Lane Contact Edited", exact: true }),
  ).toBeVisible();
  const singleDownload = page.waitForEvent("download");
  await cardAction(page, "Export (.vcf)");
  const singlePath = await (await singleDownload).path();
  expect(parseVCards(await readFile(singlePath as string, "utf8"))).toMatchObject([
    { fn: "Lane Contact Edited" },
  ]);
  await detail.getByRole("button", { name: "Back to contacts", exact: true }).click();
  await searchContacts(page, "Lane Contact Edited");
  await expect(page.getByRole("row", { name: "Lane Contact Edited", exact: true })).toBeVisible();
  const download = page.waitForEvent("download");
  await sidebar(page, "Export all (.vcf)");
  const path = await (await download).path();
  const cards = parseVCards(await readFile(path as string, "utf8"));
  expect(cards).toHaveLength(41);
  expect(cards.find((card) => card.fn === "Lane Contact Edited")?.emails).toHaveLength(2);
});

test("unticking a new label during a slow save leaves it off the contact and out of the book", async ({
  page,
}) => {
  await page.goto("/contacts/new");
  await page.getByRole("textbox", { name: "Full name", exact: true }).fill("Nina Bell");
  const lock = journalPrefix(DEMO_WEBID, `${DEMO_ROOT}contacts/book.ttl`);
  await page.evaluate(
    (name) =>
      new Promise<void>((entered) => {
        void navigator.locks.request(
          name,
          () =>
            new Promise<void>((release) => {
              window.addEventListener("save-contact", () => release(), { once: true });
              entered();
            }),
        );
      }),
    lock,
  );
  const wanted = "Saturday choir";
  const newLabel = page.getByRole("textbox", { name: "New label", exact: true });
  await newLabel.fill(wanted);
  await page.getByRole("button", { name: "Save contact", exact: true }).click();
  await expect
    .poll(() =>
      page.evaluate(
        async (name) =>
          (await navigator.locks.query()).pending?.some((entry) => entry.name === name),
        lock,
      ),
    )
    .toBe(true);
  const label = page.getByRole("checkbox", { name: wanted, exact: true });
  await expect(label).toBeChecked();
  await label.click();
  await expect(label).toHaveCount(0);
  await page.evaluate(() => window.dispatchEvent(new Event("save-contact")));
  const detail = page.getByRole("region", { name: "Contact details", exact: true });
  const saved = detail.getByRole("heading", { name: "Nina Bell", exact: true });
  await expect(saved).toBeVisible();
  await page.reload();
  await expect(saved).toBeVisible();
  await expect(detail).not.toContainText(wanted);
  await detail.getByRole("link", { name: "Edit", exact: true }).click();
  await expect(newLabel).toBeVisible();
  await expect(label).toHaveCount(0);
});

test.describe("On a touch screen", () => {
  test.use({ hasTouch: true });
  test("Save keeps the label being typed above the phone keyboard", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/contacts/new");
    await page.getByRole("textbox", { name: "Full name", exact: true }).fill("Nina Bell");
    const label = page.getByRole("textbox", { name: "New label", exact: true });
    await label.fill("Book club");
    const { visible } = await keyboardOverlay(page, { covered: 320 });
    const save = page.getByRole("button", { name: "Save contact", exact: true });
    await expect
      .poll(() => save.evaluate((el) => el.getBoundingClientRect().bottom))
      .toBeLessThanOrEqual(visible);
    await expect(label).toBeFocused();
    await save.tap();
    const detail = page.getByRole("region", { name: "Contact details", exact: true });
    await expect(detail.getByRole("heading", { name: "Nina Bell", exact: true })).toBeVisible();
    const chip = detail.getByRole("button", { name: "Remove label Book club", exact: true });
    await expect(chip).toBeVisible();
    await page.reload();
    await expect(chip).toBeVisible();
  });
  test("Save stays above the phone keyboard from the name to the note", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/contacts/new");
    const name = page.getByRole("textbox", { name: "Full name", exact: true });
    const note = page.getByRole("textbox", { name: "Note", exact: true });
    const save = page.getByRole("button", { name: "Save contact", exact: true });
    await name.fill("Robin Dale");
    const { visible } = await keyboardOverlay(page, { covered: 320 });
    const reachable = async () => {
      await expect(save).toBeInViewport({ ratio: 1 });
      await expect
        .poll(() => save.evaluate((el) => el.getBoundingClientRect().bottom))
        .toBeLessThanOrEqual(visible);
    };
    await reachable();
    await note.fill("Call on Friday");
    await expect(note).toBeFocused();
    await reachable();
    await expect(name).toHaveValue("Robin Dale");
    await save.click();
    const detail = page.getByRole("region", { name: "Contact details", exact: true });
    await expect(detail.getByRole("heading", { name: "Robin Dale", exact: true })).toBeVisible();
    await expect(detail.getByText("Call on Friday")).toBeVisible();
  });
});

test("announces validation, focuses the first error, hints duplicates and confirms discard", async ({
  page,
}) => {
  await open(page);
  await sidebar(page, "New contact");
  await page.getByRole("textbox", { name: "Full name", exact: true }).fill("Draft");
  await page.getByRole("textbox", { name: "Email 1", exact: true }).fill("broken");
  await page
    .getByRole("textbox", { name: "Solid account", exact: true })
    .fill("http://example.org/id#me");
  await page.getByRole("button", { name: "Save contact", exact: true }).click();
  await expect(page.locator(".con-form-summary")).toHaveText("2 fields need attention");
  await expect(
    page.getByRole("alert").filter({ hasText: "Enter a valid email address." }),
  ).toBeVisible();
  await expect(page.getByRole("alert").filter({ hasText: "whole account address" })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Solid account", exact: true })).toBeFocused();
  await accessible(page);
  await page.getByRole("textbox", { name: "Email 1", exact: true }).fill("mira.quill@example.org");
  await expect(
    page.getByRole("link", { name: "Mira Quill already uses this email", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toBeVisible();
  await accessible(page);
  await dialog.getByRole("button", { name: "Keep editing", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Full name", exact: true })).toHaveValue("Draft");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await dialog.getByRole("button", { name: "Discard changes", exact: true }).click();
  await expect(page).toHaveURL(/\/contacts$/);
});

test("checking a matching phone number protects an unfinished contact", async ({ page }) => {
  await page.goto("/contacts/new");
  const note = page.getByRole("textbox", { name: "Note", exact: true });
  await page.getByRole("textbox", { name: "Full name", exact: true }).fill("New person");
  await note.fill("Ask about the workshop");
  await page.getByRole("textbox", { name: "Phone 1", exact: true }).fill("+1 (202) 555-0101");
  const match = page.getByRole("link", { name: "Amir Vale already uses this phone number" });
  await match.press("Enter");
  const prompt = page.getByRole("alertdialog", { name: "Discard changes?" });
  await prompt.getByRole("button", { name: "Keep editing" }).click();
  await expect(note).toHaveValue("Ask about the workshop");
  await match.click();
  await prompt.getByRole("button", { name: "Discard changes" }).click();
  await expect(page.getByRole("region", { name: "Contact details" })).toContainText("Amir Vale");
});

test("the phone sidebar asks before leaving a draft", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/contacts/new");
  const name = page.getByRole("textbox", { name: "Full name", exact: true });
  await name.fill("Robin Dale");
  const menu = await openSidebar(page);
  const answer = page.waitForEvent("dialog").then(async (dialog) => {
    await dialog.dismiss();
    return dialog.message();
  });
  await menu.getByRole("link", { name: /^All contacts/ }).click();
  expect(await answer).toContain("Leave without saving");
  await expect(page).toHaveURL(/\/contacts\/new$/);
  if (await menu.isVisible()) await page.keyboard.press("Escape");
  await expect(name).toHaveValue("Robin Dale");
});

test("imports only the two nonduplicate vCards with accessible source, preview and results", async ({
  page,
}) => {
  await open(page);
  await sidebar(page, "Import");
  await expect(page.getByRole("heading", { name: "Choose a source", exact: true })).toBeVisible();
  await accessible(page);
  await page.getByLabel("Choose files", { exact: true }).setInputFiles(fixture);
  await expect(page.getByRole("heading", { name: "Preview contacts", exact: true })).toBeVisible();
  await expect(
    page.getByRole("checkbox", { name: "Include Mira Quill copy", exact: true }),
  ).not.toBeChecked();
  await expect(page.getByText("Possible duplicate: Mira Quill.", { exact: false })).toBeVisible();
  await expect(
    page.getByRole("checkbox", { name: "Include Import Cedar", exact: true }),
  ).toBeChecked();
  await accessible(page);
  await expect(page.getByText("2 ready, 1 to check.", { exact: true })).toBeVisible();
  await expect(page.getByText(/^1 person will be left out\./)).toBeVisible();
  await page.getByRole("button", { name: "Import 2 contacts", exact: true }).click();
  await expect(page.getByText("2 contacts imported.", { exact: true })).toBeVisible();
  await expect(page.getByText("1 person was left out.", { exact: true })).toBeVisible();
  await accessible(page);
  await page.getByRole("link", { name: "Done", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Imported contacts", exact: true })).toBeVisible();
  await expect(page.getByRole("row", { name: "Import Cedar", exact: true })).toBeVisible();
  await expect(page.getByRole("row", { name: "Import Willow", exact: true })).toBeVisible();
  await expect(page.locator(".con-list-heading").getByRole("status")).toHaveText("2 contacts");
  await page.goto("/contacts");
  await expect(page.locator(".con-list-heading").getByRole("status")).toHaveText("42 contacts");
});

test("CardDAV explains its offline requirement without disabling file import", async ({
  page,
  context,
}) => {
  await open(page);
  await sidebar(page, "Import");
  // Go offline only once the client navigation has loaded, or the route itself fails to load.
  await expect(page.getByRole("heading", { name: "Choose a source", exact: true })).toBeVisible();
  await context.setOffline(true);
  await expect(
    page.getByRole("button", { name: "From a CardDAV server", exact: true }),
  ).toBeDisabled();
  await expect(
    page.getByText("Reconnect to import from a CardDAV server.", { exact: false }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Upload files", exact: true })).toBeEnabled();
  await accessible(page);
  await context.setOffline(false);
});

test("closing the only Starred contact after unstarring focuses the empty-state action", async ({
  page,
}) => {
  await open(page);
  await page
    .getByRole("row", { name: "Ada Fern", exact: true })
    .getByRole("button", { name: "Star Ada Fern", exact: true })
    .click();
  const nav = await openSidebar(page);
  await nav.getByRole("link", { name: /^Starred/ }).click();
  // Not the same person's row in the list being left.
  await expect(page.getByRole("heading", { name: "Starred", exact: true })).toBeVisible();
  await page.getByRole("row", { name: "Ada Fern", exact: true }).press("Enter");
  const detail = page.getByRole("region", { name: "Contact details", exact: true });
  await detail.getByRole("button", { name: "Star Ada Fern", exact: true }).click();
  await detail.getByRole("button", { name: "Back to contacts", exact: true }).click();
  await expect(
    page.locator(".suite-async-state").getByRole("link", { name: "New contact", exact: true }),
  ).toBeFocused();
});
