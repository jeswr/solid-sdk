// AUTHORED-BY Claude Opus 5.6
// Someone who has never used Contacts: there is no address book, and nothing says so. The first
// thing they save makes it.
import { expect, type Page } from "@playwright/test";
import { DEMO_ROOT } from "../../src/lib/demo-pod/constants";
import { editSavedPod, savedSnapshot, savedText } from "../demo-storage";
import {
  accessible,
  cardAction,
  contactCount,
  contactRow,
  navigateContacts,
  openContacts,
  openSidebar,
  test,
} from "./helpers";

const card = (page: Page) => page.getByRole("region", { name: "Contact details", exact: true });
const box = (page: Page, name: string) => page.getByRole("textbox", { name, exact: true });
const width = (page: Page) => page.viewportSize()?.width ?? 1280;
const BOOK = `${DEMO_ROOT}contacts/book.ttl`;
const INDEX = `${DEMO_ROOT}settings/privateTypeIndex.ttl`;

async function openNew(page: Page) {
  await openContacts(page, "contacts-no-book");
  await expect(page.getByRole("heading", { name: "No contacts yet", exact: true })).toBeVisible();
}
/** The address books in the pod, by their document. */
async function books(page: Page) {
  const { resources } = await savedSnapshot(page);
  return resources
    .filter(
      ([url, { body }]) =>
        /\/book\.ttl$/.test(url) && /AddressBook/.test(new TextDecoder().decode(body)),
    )
    .map(([url]) => url);
}

test("the empty list has everything at once, with nothing to set up", async ({ page }) => {
  await openNew(page);
  await expect(page.locator("main").getByText(/address book/i)).toHaveCount(0);
  const empty = page.locator(".suite-async-state");
  await expect(empty.getByRole("link", { name: "New contact", exact: true })).toBeVisible();
  await expect(empty.getByRole("link", { name: "Import", exact: true })).toBeVisible();
  const add = page.locator(".con-list-heading").getByRole("link", { name: "New contact" });
  if (width(page) < 640) {
    await expect(add).toBeInViewport({ ratio: 1 });
    await accessible(page);
    await add.click();
    await expect(box(page, "Full name")).toBeVisible();
  } else {
    await expect(add).toBeHidden();
    await accessible(page);
  }
});

test("a first contact is made with the keyboard alone, and is there after a reload", async ({
  page,
}) => {
  await openNew(page);
  await page.keyboard.press("c");
  await expect(box(page, "Full name")).toBeFocused();
  await page.keyboard.type("Hazel Fenn");
  await box(page, "Email 1").focus();
  await page.keyboard.type("hazel@example.org");
  await box(page, "Phone 1").focus();
  await page.keyboard.type("+44 20 7946 0018");
  await box(page, "New label").focus();
  await page.keyboard.type("Allotment");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("checkbox", { name: "Allotment", exact: true })).toBeChecked();
  await accessible(page);
  await box(page, "Phone 1").press("Enter");
  await expect(card(page).getByRole("heading", { name: "Hazel Fenn", exact: true })).toBeVisible();
  await expect(card(page)).toContainText("Allotment");
  await expect(page.locator(".con-save")).toHaveText("");
  await page.reload();
  await expect(card(page).getByRole("heading", { name: "Hazel Fenn", exact: true })).toBeVisible();
  await page.goto("/contacts");
  await expect(contactCount(page)).toHaveText("1 contact");
  await navigateContacts(page, /^Allotment/);
  await expect(contactRow(page, "Hazel Fenn")).toBeVisible();
  expect(await books(page)).toEqual([BOOK]);
  // Other apps find it where they look.
  await expect.poll(() => savedText(page, INDEX)).toContain("contacts/book.ttl");
});

test("a first import or label needs nothing set up either", async ({ page }) => {
  await openNew(page);
  const nav = await openSidebar(page);
  await nav.getByRole("button", { name: "New label", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "New label", exact: true });
  await box(page, "Label name").fill("Choir");
  await box(page, "Label name").press("Enter");
  await expect(dialog).toBeHidden();
  await page.goto("/contacts/import");
  await page.getByLabel("Choose files", { exact: true }).setInputFiles({
    name: "contacts.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("First Name,Last Name\nAda,First\nBram,Second\n"),
  });
  await page.getByRole("button", { name: "Import 2 contacts", exact: true }).click();
  await expect(page.getByText("2 contacts imported. 0 failed.", { exact: true })).toBeVisible();
  await page.goto("/contacts");
  await expect(contactCount(page)).toHaveText("2 contacts");
  await expect(contactRow(page, "Ada First")).toBeVisible();
  expect(await books(page)).toEqual([BOOK]);
});

test("a first contact works when no list of apps' folders exists yet", async ({ page }) => {
  await openNew(page);
  await editSavedPod(page, (snapshot) => ({
    ...snapshot,
    resources: snapshot.resources.filter(([url]) => url !== INDEX),
  }));
  await page.goto("/contacts/new");
  await box(page, "Full name").fill("Hazel Fenn");
  await page.getByRole("button", { name: "Save contact", exact: true }).click();
  await expect(card(page).getByRole("heading", { name: "Hazel Fenn", exact: true })).toBeVisible();
  await expect.poll(() => savedText(page, INDEX)).toContain("contacts/book.ttl");
  await expect(page.getByText(/changed elsewhere|unfinished/)).toHaveCount(0);
});

test("two tabs that each add a first contact end with one address book and both people", async ({
  page,
}) => {
  await openNew(page);
  const other = await page.context().newPage();
  await other.goto("/contacts/new");
  await page.goto("/contacts/new");
  await box(page, "Full name").fill("Hazel Fenn");
  await box(other, "Full name").fill("Rowan Pike");
  await Promise.all(
    [page, other].map((tab) =>
      tab.getByRole("button", { name: "Save contact", exact: true }).click(),
    ),
  );
  await expect(card(page).getByRole("heading", { name: "Hazel Fenn", exact: true })).toBeVisible();
  await expect(card(other).getByRole("heading", { name: "Rowan Pike", exact: true })).toBeVisible();
  for (const tab of [page, other]) await expect(tab.locator(".con-save")).toHaveText("");
  await page.goto("/contacts");
  await expect(contactCount(page)).toHaveText("2 contacts");
  expect(await books(page)).toEqual([BOOK]);
});

test("Back after saving or deleting doesn't return to the form or a deleted card", async ({
  page,
}) => {
  await openContacts(page);
  await navigateContacts(page, /^New contact$/);
  await box(page, "Full name").fill("Hazel Fenn");
  await page.getByRole("button", { name: "Save contact", exact: true }).click();
  await expect(card(page).getByRole("heading", { name: "Hazel Fenn", exact: true })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/contacts$/);
  await expect(contactCount(page)).toHaveText("41 contacts");
  await contactRow(page, "Ada Fern").press("Enter");
  await cardAction(page, "Delete");
  await expect(contactCount(page)).toHaveText("40 contacts");
  await page.goBack();
  await expect(page.getByRole("heading", { name: "Contact not found", exact: true })).toHaveCount(
    0,
  );
});

test("a selection starts a chat with those who have a Solid account", async ({ page }) => {
  await openContacts(page);
  if (width(page) < 640) await page.getByRole("button", { name: "Select", exact: true }).click();
  const bar = page.getByRole("group", { name: "Selected contacts", exact: true });
  await contactRow(page, "Ada Fern").getByRole("checkbox").click();
  await expect(bar).toContainText("No Solid accounts");
  await expect(bar.getByRole("button", { name: "Message", exact: true })).toBeDisabled();
  await contactRow(page, "Bob Meadow").getByRole("checkbox").click();
  await expect(bar).toContainText("2 selected");
  await expect(bar).toContainText("1 without a Solid account");
  await accessible(page);
  await expect(bar.getByRole("link", { name: "Message", exact: true })).toHaveAttribute(
    "href",
    "/chat/new?with=https%3A%2F%2Fbob.demo.pod%2Fprofile%2Fcard%23me",
  );
});

test("a group chat opens with everyone who was selected", async ({ page }) => {
  await page.goto(
    "/contacts/new?name=Bram%20Example&webid=https%3A%2F%2Fbram.example%2Fprofile%2Fcard%23me",
  );
  await page.getByRole("button", { name: "Save contact", exact: true }).click();
  await expect(
    card(page).getByRole("heading", { name: "Bram Example", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".con-save")).toHaveText("");
  await page.goto("/contacts");
  if (width(page) < 640) await page.getByRole("button", { name: "Select", exact: true }).click();
  for (const name of ["Bob Meadow", "Bram Example"])
    await contactRow(page, name).getByRole("checkbox").click();
  await page.getByRole("link", { name: "Start a group chat", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(
    dialog.getByRole("heading", { name: "New conversation", exact: true }),
  ).toBeVisible();
  await expect(dialog).toContainText("Bob Meadow");
  await expect(dialog).toContainText("Bram Example");
});

test("printing gives everyone in the list, or the open card", async ({ page }) => {
  await openContacts(page);
  await page.emulateMedia({ media: "print" });
  await page.evaluate(() => void window.dispatchEvent(new Event("beforeprint")));
  const sheet = page.locator(".con-print");
  await expect(sheet.getByRole("row")).toHaveCount(41);
  await expect(sheet).toBeVisible();
  await expect(sheet).toContainText("ada.fern@example.org");
  await page.evaluate(() => void window.dispatchEvent(new Event("afterprint")));
  await expect(sheet).toHaveCount(0);
});
