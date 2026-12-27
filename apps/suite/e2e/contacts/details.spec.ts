// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import { readFile } from "node:fs/promises";
import { expect, type Page } from "@playwright/test";
import {
  accessible,
  cardAction,
  contactCount,
  contactRow,
  openContacts,
  searchContacts,
  test,
} from "./helpers";

const card = (page: Page) => page.getByRole("region", { name: "Contact details", exact: true });
const box = (page: Page, name: string) => page.getByRole("textbox", { name, exact: true });
const choice = (page: Page, name: string) => page.getByRole("combobox", { name, exact: true });
const press = (page: Page, name: string) => page.getByRole("button", { name, exact: true }).click();
const width = (page: Page) => page.viewportSize()?.width ?? 1280;

test("a contact keeps what each number is for, a job title, a website and a birthday without a year", async ({
  page,
}) => {
  await page.goto("/contacts/new");
  await box(page, "Full name").fill("Petra Lane");
  await box(page, "Organisation").fill("Harbour Clinic");
  await box(page, "Job title").fill("Nurse");
  await box(page, "Email 1").fill("petra@example.org");
  await choice(page, "Email 1 Label").selectOption("Work");
  await box(page, "Phone 1").fill("(202) 555-0147");
  await choice(page, "Phone 1 Label").selectOption("Mobile");
  await press(page, "Add phone");
  await box(page, "Phone 2").fill("+1 202 555 0148 ext. 12");
  await choice(page, "Phone 2 Label").selectOption("Work");
  await press(page, "Add website");
  await box(page, "Website 1").fill("petra.example/about");
  const birthday = page.getByRole("group", { name: "Birthday", exact: true });
  await birthday.getByRole("textbox", { name: "Day", exact: true }).fill("29");
  await birthday.getByRole("combobox", { name: "Month", exact: true }).selectOption("February");
  await accessible(page);
  await press(page, "Save contact");

  const detail = card(page);
  const shown = async () => {
    await expect(detail.getByRole("heading", { name: "Petra Lane", exact: true })).toBeVisible();
    await expect(detail.getByText("Nurse, Harbour Clinic", { exact: true })).toBeVisible();
    await expect(
      detail.getByRole("link", { name: "Email Petra Lane: petra@example.org (work)", exact: true }),
    ).toContainText("Work");
    await expect(
      detail.getByRole("link", { name: "Call Petra Lane: +1 202 555 0147 (mobile)", exact: true }),
    ).toContainText("Mobile");
    await expect(
      detail.getByRole("link", { name: /^Call Petra Lane: \+1 202 555 0148 ext\. 12 \(work\)$/ }),
    ).toHaveAttribute("href", "tel:+12025550148;ext=12");
    await expect(
      detail.getByRole("link", { name: /^Website of Petra Lane: petra\.example\/about/ }),
    ).toHaveAttribute("href", "https://petra.example/about");
    await expect(detail.getByText(/^(29 February|February 29)$/)).toBeVisible();
  };
  await shown();
  await accessible(page);
  await page.reload();
  await shown();

  // The form shows them again, and changing one leaves the rest.
  await detail.getByRole("link", { name: "Edit", exact: true }).click();
  await expect(choice(page, "Phone 2 Label")).toHaveValue("work");
  await choice(page, "Phone 2 Label").selectOption("Work fax");
  await page.getByRole("button", { name: "Clear birthday", exact: true }).click();
  await press(page, "Save contact");
  await expect(detail.getByRole("link", { name: /ext\. 12 \(work fax\)$/ })).toBeVisible();
  await expect(detail.getByText("Birthday", { exact: true })).toHaveCount(0);

  // They are found by them, and leave with them.
  await page.goto("/contacts");
  await searchContacts(page, "nurse");
  const match = contactRow(page, "Petra Lane").locator(".con-match");
  await expect(match).toBeVisible();
  await expect(match).toHaveText("Job title: Nurse");
  await expect(match.locator("mark")).toHaveText("Nurse");
  const work = contactRow(page, "Petra Lane").locator(".con-work");
  const size = page.viewportSize();
  const narrow =
    (await page.locator(".suite-table-viewport").evaluate((el) => el.clientWidth)) < 810;
  if (narrow) {
    await expect(work).toHaveCount(0);
    await page.setViewportSize({ width: 1280, height: size?.height ?? 844 });
  }
  await expect(work).toBeVisible();
  await expect(work).toHaveText("Nurse, Harbour Clinic");
  await expect(work).toHaveAttribute("title", "Nurse, Harbour Clinic");
  await expect(work.locator("mark")).toHaveText("Nurse");
  if (narrow && size) {
    await page.setViewportSize(size);
    await expect(work).toHaveCount(0);
  }
  await contactRow(page, "Petra Lane").press("Enter");
  const download = page.waitForEvent("download");
  await cardAction(page, "Export (.vcf)");
  const text = await readFile(await (await download).path(), "utf8");
  expect(text).toContain("TITLE:Nurse");
  expect(text).toMatch(/TEL;VALUE=uri;TYPE=work,fax:tel:\+12025550148;ext=12/);
  expect(text).toContain("URL:https://petra.example/about");
});

test("a birthday asks for what is missing, and says so", async ({ page }) => {
  await page.goto("/contacts/new");
  await box(page, "Full name").fill("Petra Lane");
  const birthday = page.getByRole("group", { name: "Birthday", exact: true });
  await birthday.getByRole("textbox", { name: "Day", exact: true }).fill("31");
  await birthday.getByRole("combobox", { name: "Month", exact: true }).selectOption("April");
  await press(page, "Save contact");
  await expect(birthday.getByRole("alert")).toHaveText(
    "Choose a day and a month that exist. The year can be left out.",
  );
  await expect(birthday.getByRole("textbox", { name: "Day", exact: true })).toBeFocused();
  await accessible(page);
});

test("the list can go by last name, and stays that way", async ({ page }) => {
  await openContacts(page);
  const first = page.locator("[data-contact-id]").first();
  await expect(first).toContainText("Ada Fern");
  await press(page, "Sort");
  await page.getByRole("menuitemradio", { name: "Last name", exact: true }).click();
  await expect(first).toContainText("Kai Ash");
  await expect(contactCount(page)).toHaveText("40 contacts");
  await accessible(page);
  await page.reload();
  await expect(first).toContainText("Kai Ash");
  await press(page, "Sort");
  await expect(page.getByRole("menuitemradio", { name: "Last name", exact: true })).toBeChecked();
  await page.getByRole("menuitemradio", { name: "First name", exact: true }).click();
  await expect(first).toContainText("Ada Fern");
});

test("the list filters as you type, and going back and reloading keep it", async ({ page }) => {
  test.skip(width(page) < 768, "Phones search in a sheet that lists its own matches.");
  await openContacts(page);
  const search = page.getByRole("combobox", { name: "Search Contacts", exact: true });
  await search.pressSequentially("fro");
  await expect(contactCount(page)).toHaveText("2 contacts matching “fro”");
  await expect(search).toBeFocused();
  await expect(page).toHaveURL(/\?q=fro$/);
  // What is typed while the address changes is not lost.
  await search.pressSequentially("st, le", { delay: 90 });
  await expect(search).toHaveValue("frost, le");
  await search.fill("frost");
  await expect(page).toHaveURL(/\?q=frost$/);
  await contactRow(page, "Lena Frost").click();
  await expect(card(page).getByRole("heading", { name: "Lena Frost" })).toBeVisible();
  await expect(search).toHaveValue("frost");
  await card(page).getByRole("button", { name: "Back to contacts", exact: true }).click();
  await expect(page).toHaveURL(/\/contacts\?q=frost$/);
  await expect(contactCount(page)).toHaveText("2 contacts matching “frost”");
  await page.reload();
  await expect(contactCount(page)).toHaveText("2 contacts matching “frost”");
  await search.fill("");
  await expect(contactCount(page)).toHaveText("40 contacts");
  await expect(page).toHaveURL(/\/contacts$/);
  // Enter keeps to the matches, and Enter again opens the best one.
  await search.fill("zoe");
  await search.press("Enter");
  await expect(contactCount(page)).toHaveText("1 contact matching “zoe”");
  await expect(card(page)).toHaveCount(0);
  await search.press("Enter");
  await expect(card(page).getByRole("heading", { name: "Zoe River" })).toBeVisible();
});

test("going somewhere right after typing in the search stays there", async ({ page }) => {
  test.skip(width(page) < 768, "Phones search in a sheet that lists its own matches.");
  await openContacts(page);
  const search = page.getByRole("combobox", { name: "Search Contacts", exact: true });
  // The address follows the typing a moment later. That used to take people back to the list.
  await search.fill("zoe");
  await page.getByRole("link", { name: "New contact", exact: true }).first().click();
  await expect(box(page, "Full name")).toBeVisible();
  await page.waitForTimeout(700);
  await expect(page).toHaveURL(/\/contacts\/new$/);
  await expect(box(page, "Full name")).toBeVisible();

  await openContacts(page);
  await contactRow(page, "Ada Fern").click();
  await expect(card(page)).toBeVisible();
  await search.fill("bob");
  await search.press("Escape");
  await card(page).getByRole("button", { name: "Back to contacts", exact: true }).click();
  await expect(card(page)).toHaveCount(0);
  await page.waitForTimeout(700);
  await expect(card(page)).toHaveCount(0);
  await expect(contactCount(page)).toHaveText("1 contact matching “bob”");
  // Escape closes the suggestions, then the card.
  await contactRow(page, "Bob Meadow").click();
  await expect(card(page)).toBeVisible();
  await search.fill("bo");
  await search.press("Escape");
  await search.press("Escape");
  await expect(card(page)).toHaveCount(0);
  await page.waitForTimeout(700);
  await expect(card(page)).toHaveCount(0);
  // Another search: Enter keeps to its matches, even for words that were searched before.
  await search.press("Enter");
  await search.fill("");
  await search.fill("bob");
  await search.press("Enter");
  await expect(contactCount(page)).toHaveText("1 contact matching “bob”");
  await expect(card(page)).toHaveCount(0);
});

test("deleting never says the contact can't be found, and focus stays on the page", async ({
  page,
}) => {
  await openContacts(page);
  await contactRow(page, "Amir Vale").press("Enter");
  await expect(card(page).getByRole("heading", { name: "Amir Vale" })).toBeVisible();
  // It used to flash, and be read out, while the card closed.
  await page.evaluate(() => {
    const seen = window as unknown as { lost: boolean };
    new MutationObserver(() => {
      if (document.body.textContent?.includes("Contact not found")) seen.lost = true;
    }).observe(document.body, { childList: true, subtree: true, characterData: true });
  });
  await cardAction(page, "Delete");
  await expect(contactCount(page)).toHaveText("39 contacts");
  await expect(card(page)).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { lost?: boolean }).lost)).toBeFalsy();

  if (width(page) < 640) await press(page, "Select");
  for (const name of ["Ada Fern", "Bea Linden"])
    await contactRow(page, name).getByRole("checkbox").click();
  const bar = page.getByRole("group", { name: "Selected contacts", exact: true });
  await bar.getByRole("button", { name: "Delete", exact: true }).click();
  await page.getByRole("button", { name: "Delete 2 contacts", exact: true }).click();
  await expect(contactCount(page)).toHaveText("37 contacts");
  // The Delete button went away with the selection, and used to take the focus with it.
  await expect(page.getByRole("heading", { name: "All contacts", exact: true })).toBeFocused();
});

// Only Permissions could answer "what do I share with Bob?", and his contact page didn't say so.
test("a contact's page leads to what is shared with them", async ({ page }) => {
  await openContacts(page);
  await contactRow(page, "Bob Meadow").click();
  const sharing = card(page).getByRole("region", { name: "Sharing", exact: true });
  const show = sharing.getByRole("button", { name: "Show shared items" });
  await expect(show).toHaveAttribute("aria-expanded", "false");
  await show.click();
  await expect(sharing.getByRole("listitem").filter({ hasText: "Work" }).first()).toContainText(
    "Can see",
  );
  await expect(sharing).not.toContainText("sunset.png");
  await accessible(page);
  await sharing.getByRole("button", { name: "Hide shared items" }).click();
  await expect(sharing.getByRole("listitem")).toHaveCount(0);
  await card(page)
    .getByRole("link", { name: /^What you share with Bob Meadow/ })
    .click();
  await expect(page).toHaveURL(/\/permissions\/a\//);
  await expect(
    page.getByRole("heading", { level: 1, name: "Bob Meadow", exact: true }),
  ).toBeVisible();
  // Someone without a Solid account can't be given access.
  await openContacts(page);
  await contactRow(page, "Ada Fern").click();
  await expect(card(page).getByRole("heading", { name: "Ada Fern", exact: true })).toBeVisible();
  await expect(card(page).getByRole("link", { name: /^What you share/ })).toHaveCount(0);
  await expect(card(page).getByRole("button", { name: "Show shared items" })).toHaveCount(0);
});
