// AUTHORED-BY GPT-6.3 Astra
import { readFile } from "node:fs/promises";
import { expect, type Page } from "@playwright/test";
import { parseVCards } from "../../src/apps/contacts/lib/vcard";
import { ContactsOutbox, contactsOutboxKey } from "../../src/apps/contacts/state/outbox";
import { DEMO_ROOT, DEMO_WEBID } from "../../src/lib/demo-pod/constants";
import { hideKeyboard, keyboardOverlay } from "../touch";
import { accessible, cardAction, contactCount, contactRow, openContacts, test } from "./helpers";

const card = (page: Page) => page.getByRole("region", { name: "Contact details", exact: true });
const box = (page: Page, name: string) => page.getByRole("textbox", { name, exact: true });
const save = (page: Page) => page.getByRole("button", { name: "Save contact", exact: true });
const changes = (page: Page) =>
  page.getByRole("alertdialog", { name: "This contact was changed elsewhere" });
const ada = `${DEMO_ROOT}contacts/people/00000000-0000-4000-8000-000000000001.ttl`;

async function reopenWithDraft(page: Page, queue: ContactsOutbox) {
  await page.evaluate(({ key, entries }) => localStorage.setItem(key, JSON.stringify(entries)), {
    key: queue.key,
    entries: queue.list(),
  });
  await page.reload();
}

async function editTogether(page: Page) {
  await openContacts(page);
  await contactRow(page, "Ada Fern").press("Enter");
  await card(page).getByRole("link", { name: "Edit", exact: true }).click();
  await expect(box(page, "Job title")).toHaveValue("Astronomer");
  const other = await page.context().newPage();
  await other.goto(page.url());
  await expect(box(other, "Job title")).toHaveValue("Astronomer");
  return other;
}

async function saved(page: Page) {
  await expect(card(page).getByRole("heading", { name: "Ada Fern", exact: true })).toBeVisible();
  await expect(page.locator(".con-save")).toHaveText("");
}

test("two tabs keep changes to different details after a reload", async ({ page }) => {
  const other = await editTogether(page);
  await box(page, "Note").fill("Visit on Thursdays");
  await box(other, "Organisation").fill("Hill Observatory");
  await save(other).click();
  await saved(other);
  await page.bringToFront();
  await expect(box(page, "Note")).toHaveValue("Visit on Thursdays");
  await save(page).click();
  await saved(page);
  await page.reload();
  await expect(card(page)).toContainText("Visit on Thursdays");
  await expect(card(page)).toContainText("Hill Observatory");
});

test("choose a version for each clash and keep unrelated changes", async ({ page }) => {
  const other = await editTogether(page);
  await box(page, "Job title").fill("Guide");
  await box(page, "Note").fill("Use the side door");
  await box(page, "Organisation").fill("West Hill");
  await box(other, "Note").fill("Meet at the gate");
  await box(other, "Job title").fill("Director");
  await save(other).click();
  await saved(other);
  await page.bringToFront();
  await save(page).click();
  const dialog = changes(page);
  await expect(dialog).toBeVisible();
  await accessible(page);
  await dialog.getByRole("button", { name: "Keep editing" }).click();
  await expect(box(page, "Note")).toHaveValue("Use the side door");
  await save(page).click();
  const job = dialog.getByRole("group", { name: "Job title" });
  await job.getByRole("radio", { name: "Changed elsewhere: Director" }).check();
  const confirm = dialog.getByRole("button", { name: "Save choices" });
  await expect(confirm).toBeDisabled();
  await dialog.getByRole("radio", { name: "Yours: Use the side door" }).press("Space");
  await expect(confirm).toBeEnabled();
  await confirm.click();
  await saved(page);
  await page.reload();
  await expect(card(page)).toContainText("Director");
  await expect(card(page)).toContainText("Use the side door");
  await expect(card(page)).toContainText("West Hill");
  await expect(card(page)).not.toContainText("Meet at the gate");
});

test("review a note cleared offline after another tab changes it", async ({ page }) => {
  const other = await editTogether(page);
  // The demo pod checks this flag per tab. Keep the app itself and the other editor online.
  await page.evaluate(() => {
    Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
    window.dispatchEvent(new Event("offline"));
  });
  await box(page, "Note").fill("");
  await box(page, "Job title").fill("Guide");
  await box(other, "Note").fill("Meet by the gate");
  await box(other, "Organisation").fill("High Moor");
  await save(other).click();
  await saved(other);
  await other.close();
  await page.bringToFront();
  await save(page).click();
  await saved(page);
  const waiting = page.getByRole("region", { name: "Changes on this device" });
  await expect(waiting).toContainText("will be saved when you're back online");
  await page.evaluate(() => {
    Reflect.deleteProperty(navigator, "onLine");
    window.dispatchEvent(new Event("online"));
  });
  await page.getByRole("button", { name: "Review changes", exact: true }).click();
  await expect(changes(page)).toContainText("Yours: (empty)");
  await expect(changes(page)).toContainText("Changed elsewhere: Meet by the gate");
  await changes(page).getByRole("button", { name: "Save mine", exact: true }).click();
  await expect(waiting).toBeHidden();
  await saved(page);
  await page.reload();
  await expect(card(page)).toContainText("High Moor");
  await expect(card(page)).toContainText("Guide");
  await expect(card(page)).not.toContainText("Meet by the gate");
  await card(page).getByRole("link", { name: "Edit", exact: true }).click();
  await expect(box(page, "Note")).toHaveValue("");
});

test("an offline edit waits for review across a reload", async ({ page }) => {
  await openContacts(page);
  // Reopen with an edit made against an older copy of this card on this device.
  const key = contactsOutboxKey(DEMO_WEBID, DEMO_ROOT);
  const queue = new ContactsOutbox(null, key);
  queue.queueUpdate(
    ada,
    { jobTitle: "Writer", organization: "Fell Press" },
    { name: "Ada Fern", jobTitle: "Editor", organization: "Fictional Observatory" },
  );
  await reopenWithDraft(page, queue);
  const review = page.getByRole("button", { name: "Review changes", exact: true });
  await review.click();
  await expect(changes(page)).toContainText("Yours: Writer");
  await expect(changes(page)).toContainText("Changed elsewhere: Astronomer");
  await changes(page).getByRole("button", { name: "Decide later" }).click();
  await page.reload();
  await review.click();
  await changes(page).getByRole("button", { name: "Use the other version" }).click();
  await expect(page.getByRole("region", { name: "Changes on this device" })).toBeHidden();
  await contactRow(page, "Ada Fern").press("Enter");
  await saved(page);
  await page.reload();
  await expect(card(page)).toContainText("Astronomer");
  await expect(card(page)).toContainText("Fell Press");
});

test("save a refused draft as a file before trying again", async ({ page }) => {
  await openContacts(page);
  const queue = new ContactsOutbox(null, contactsOutboxKey(DEMO_WEBID, DEMO_ROOT));
  queue.queueUpdate(
    ada,
    { jobTitle: "Writer" },
    { name: "Ada Fern", jobTitle: "Astronomer" },
    [],
    "editor",
  );
  queue.pause(queue.list()[0]?.id as string, "access");
  await reopenWithDraft(page, queue);
  const draft = page.getByRole("region", { name: "Unsaved changes to Ada Fern" });
  await expect(draft).toContainText("You don't have access");
  await accessible(page);
  const file = page.waitForEvent("download");
  await draft.getByRole("button", { name: "Save changes as a file" }).click();
  const cards = parseVCards(await readFile(await (await file).path(), "utf8"));
  expect(cards).toMatchObject([{ fn: "Ada Fern", title: "Writer", emails: [] }]);
  await expect(draft).toBeVisible();
  await draft.getByRole("button", { name: "Try saving again" }).click();
  await expect(page.getByRole("region", { name: "Changes on this device" })).toBeHidden();
  await page.reload();
  await contactRow(page, "Ada Fern").press("Enter");
  await expect(card(page)).toContainText("Writer");
});

test("save a new card when the original goes to Trash during editing", async ({ page }) => {
  await openContacts(page);
  await contactRow(page, "Ada Fern").press("Enter");
  const edit = card(page).getByRole("link", { name: "Edit", exact: true });
  await expect(edit).toBeVisible();
  const original = page.url();
  await edit.click();
  await box(page, "Note").fill("Keep these directions");
  const other = await page.context().newPage();
  await other.goto(original);
  await cardAction(other, "Delete");
  await expect(contactCount(other)).toHaveText("39 contacts");
  await expect(other.locator(".con-save")).toHaveText("");
  await page.bringToFront();
  const copy = page.getByRole("button", { name: "Save as new contact" });
  await expect(copy).toBeVisible();
  await expect(box(page, "Note")).toHaveValue("Keep these directions");
  const phone = (page.viewportSize()?.width ?? 1280) < 640;
  if (phone) {
    await box(page, "Note").focus();
    const { visible } = await keyboardOverlay(page, { covered: 320 });
    await expect
      .poll(() => copy.evaluate((el) => el.getBoundingClientRect().bottom))
      .toBeLessThanOrEqual(visible);
  }
  await copy.click();
  if (phone) await hideKeyboard(page);
  await saved(page);
  await expect(page).not.toHaveURL(original);
  await page.reload();
  await expect(card(page)).toContainText("Keep these directions");
  await expect(card(page)).toContainText("Family");
  await other.goto("/contacts/trash");
  await expect(other.getByRole("heading", { name: "Ada Fern", exact: true })).toBeVisible();
});
