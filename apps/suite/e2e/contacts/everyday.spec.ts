// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import { expect, type Page, test as story } from "@playwright/test";
import { seedDemoSession } from "../demo-session";
import {
  accessible,
  contactCount,
  contactRow,
  navigateContacts,
  openContacts,
  searchContacts,
  test,
} from "./helpers";

const card = (page: Page) => page.getByRole("region", { name: "Contact details", exact: true });
const box = (page: Page, name: string) => page.getByRole("textbox", { name, exact: true });
const width = (page: Page) => page.viewportSize()?.width ?? 1280;
/** On a phone the boxes appear after Select. */
async function select(page: Page, names: string[]) {
  if (width(page) < 640) await page.getByRole("button", { name: "Select", exact: true }).click();
  for (const name of names) await contactRow(page, name).getByRole("checkbox").click();
  await expect(bar(page)).toContainText(`${names.length} selected`);
}
const bar = (page: Page) => page.getByRole("group", { name: "Selected contacts", exact: true });

test("a link opens New contact filled in, and saves", async ({ page }) => {
  await page.goto(
    "/contacts/new?name=Bram%20Example&email=bram.new%40example.org&webid=https%3A%2F%2Fbram.example%2Fprofile%2Fcard%23me",
  );
  await expect(box(page, "Full name")).toHaveValue("Bram Example");
  await expect(box(page, "Email 1")).toHaveValue("bram.new@example.org");
  await expect(box(page, "Solid account")).toHaveValue("https://bram.example/profile/card#me");
  await box(page, "Phone 1").fill("(202) 555-0147");
  await expect(page.getByText("Will be saved as +1 202 555 0147", { exact: true })).toBeVisible();
  await accessible(page);
  await page.getByRole("button", { name: "Save contact", exact: true }).click();
  const detail = card(page);
  await expect(detail.getByRole("heading", { name: "Bram Example", exact: true })).toBeVisible();
  await expect(
    detail.getByRole("link", { name: "Email Bram Example", exact: true }),
  ).toHaveAttribute("href", "/mail/compose?to=bram.new%40example.org");
  await expect(
    detail.getByRole("link", { name: "Message Bram Example", exact: true }),
  ).toHaveAttribute("href", "/chat/new?with=https%3A%2F%2Fbram.example%2Fprofile%2Fcard%23me");
  await expect(
    detail.getByRole("link", { name: "Call Bram Example", exact: true }),
  ).toHaveAttribute("href", "tel:+12025550147");
});

test("Edit has no empty rows for details the person doesn't have", async ({ page }) => {
  await openContacts(page);
  await contactRow(page, "Ada Fern").press("Enter");
  await card(page).getByRole("link", { name: "Edit", exact: true }).click();
  await expect(box(page, "Email 1")).toHaveValue("ada.fern@example.org");
  await expect(box(page, "Phone 1")).toHaveCount(0);
  await page.getByRole("button", { name: "Add phone", exact: true }).click();
  await expect(box(page, "Phone 1")).toBeFocused();
});

test("several contacts are labelled and deleted at once, and each can be undone", async ({
  page,
}) => {
  await openContacts(page);
  await select(page, ["Ada Fern", "Amir Vale"]);
  await accessible(page);
  const labels = bar(page).getByRole("button", { name: "Label", exact: true });
  const club = page.getByRole("menuitemcheckbox", { name: "Book club", exact: true });
  await labels.click();
  await expect(club).toHaveAttribute("aria-checked", "false");
  await club.click();
  // The menu reports membership for both people, including on a phone without a Labels column.
  await expect(club).toBeHidden();
  await labels.click();
  await expect(club).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await labels.click();
  await expect(club).toHaveAttribute("aria-checked", "false");
  await page.keyboard.press("Escape");
  await expect(page.locator(".con-save")).toHaveText("");

  await bar(page).getByRole("button", { name: "Delete", exact: true }).click();
  await page
    .getByRole("alertdialog", { name: "Delete 2 contacts?", exact: true })
    .getByRole("button", { name: "Delete 2 contacts", exact: true })
    .click();
  await expect(contactCount(page)).toHaveText("38 contacts");
  await expect(page.locator(".con-save")).toHaveText("");
  await page.getByRole("button", { name: "Undo", exact: true }).last().click();
  await expect(contactCount(page)).toHaveText("40 contacts");
  await expect(page.locator(".con-save")).toHaveText("");
  await page.reload();
  await expect(contactCount(page)).toHaveText("40 contacts");
  await expect(contactRow(page, "Amir Vale")).toContainText("Amir Vale");
});

test("jumping to a letter scrolls to it and focuses its first contact", async ({ page }) => {
  await openContacts(page);
  await page.getByRole("button", { name: "A–Z: jump to a letter", exact: true }).click();
  await accessible(page);
  await page.getByRole("button", { name: "M", exact: true }).click();
  await expect(contactRow(page, "Mira Quill")).toBeInViewport();
});

test("New is on the list itself where the sidebar is behind a menu", async ({ page }) => {
  await openContacts(page);
  const add = page.locator(".con-list-heading").getByRole("link", { name: "New contact" });
  if (width(page) >= 1024) return expect(add).toBeHidden();
  await add.click();
  await expect(box(page, "Full name")).toBeVisible();
});

test("a merge shows what it will hold, and Undo brings both contacts back", async ({ page }) => {
  await openContacts(page);
  await navigateContacts(page, /^Merge duplicates/);
  const group = page.getByRole("region", { name: "Lena Frost and L. Frost", exact: true });
  await group.getByRole("button", { name: "Merge", exact: true }).click();
  const result = group.getByRole("region", { name: "The merged contact", exact: true });
  await expect(result).toContainText("lena.frost@example.org");
  await expect(result).toContainText("l.frost@example.org");
  await accessible(page);
  await group.getByRole("button", { name: "Merge contacts", exact: true }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Merge", exact: true }).click();
  await expect(group).toBeHidden();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(group).toBeVisible();
  await expect(page.locator(".con-save")).toHaveText("");
  await page.goto("/contacts");
  await expect(contactCount(page)).toHaveText("40 contacts");
  await searchContacts(page, "Frost");
  await expect(contactRow(page, "L. Frost")).toBeVisible();
  await expect(contactRow(page, "Lena Frost")).toBeVisible();
});

// The full demo has mail and chat from the same people.
story.describe("with the demo's story", () => {
  story.use({ storageState: { cookies: [], origins: [] } });

  story("the card shows recent mail and chat with the person, linked to each", async ({ page }) => {
    await seedDemoSession(page, { story: true });
    await page.goto("/contacts?q=Carol");
    await contactRow(page, "Carol Wilder").press("Enter");
    const recent = card(page).getByRole("region", { name: "Recent", exact: true });
    await expect(recent.getByRole("link", { name: /Chat with Carol Wilder/ })).toHaveAttribute(
      "href",
      /^\/chat\//,
    );
    const search = recent.getByRole("link", { name: "Search Mail for Carol Wilder", exact: true });
    const link = new URL((await search.getAttribute("href")) as string, page.url());
    expect(link.pathname).toBe("/mail/search");
    expect(link.searchParams.get("q")).toContain('from:"carol.wilder@example.org"');
    expect(link.searchParams.get("q")).toContain('to:"carol.wilder@example.org"');
    const mail = recent.getByRole("link", { name: /waffle/ });
    await expect(mail).toHaveAttribute("href", /^\/mail\//);
    await accessible(page);
    await mail.click();
    await expect(page).toHaveURL(/\/mail\//);
    await expect(page.getByRole("heading", { name: /waffle/i }).first()).toBeVisible();
  });
});
