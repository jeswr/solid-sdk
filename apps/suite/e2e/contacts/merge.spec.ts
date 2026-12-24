// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.6
import { expect, type Page } from "@playwright/test";
import { accessible, openSidebar, contactRow as row, searchContacts, test } from "./helpers";

const group = (page: Page, name: string) => page.getByRole("region", { name, exact: true });

async function openDuplicates(page: Page) {
  await page.goto("/contacts");
  await expect(page.locator(".con-list-heading").getByRole("status")).toHaveText("40 contacts");
  const host = await openSidebar(page);
  await host.getByRole("link", { name: "Merge duplicates 3", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Merge duplicates", exact: true })).toBeVisible();
  await expect(page.locator(".con-dup-count")).toHaveText("3 groups");
}

test("merges two contacts with chosen fields, unioning labels and emails, and survives reload", async ({
  page,
}) => {
  await openDuplicates(page);
  await expect(page.locator(".con-dup-group h2")).toHaveText([
    "Lena Frost and L. Frost",
    "Omar Pine and Omar Pine",
    "Theodore Sage and Theo Sage",
  ]);
  const sage = group(page, "Theodore Sage and Theo Sage");
  await expect(sage.getByText("Same email theo.sage@example.org", { exact: true })).toBeVisible();
  await expect(group(page, "Lena Frost and L. Frost")).toContainText("Same phone +1 202 555 0117");
  await accessible(page);

  await sage.getByRole("button", { name: "Merge", exact: true }).click();
  await expect(sage.getByRole("heading", { name: "Choose what to keep" })).toBeFocused();
  const keep = sage.getByRole("radiogroup", { name: "Keep contact", exact: true });
  await expect(keep.getByRole("radio", { name: /^Theodore Sage/ })).toBeChecked();
  await keep.getByRole("radio", { name: /^Theo Sage/ }).click();
  const name = sage.getByRole("radiogroup", { name: "Name", exact: true });
  await expect(name.getByRole("radio", { name: "Theo Sage", exact: true })).toBeChecked();
  await name.getByRole("radio", { name: "Theodore Sage", exact: true }).click();
  await expect(name.getByRole("radio", { name: "Theodore Sage", exact: true })).toBeChecked();
  const summary = sage.locator(".con-dup-summary");
  await expect(summary).toContainText("Fictional Observatory");
  await expect(summary.getByRole("listitem")).toHaveText([
    "theo.sage@example.org",
    "theodore.sage@example.org",
    "+1 202 555 0132",
    "+1 202 555 0127",
    "Family",
    "Book club",
  ]);
  await accessible(page);

  await sage.getByRole("button", { name: "Merge contacts", exact: true }).click();
  const dialog = page.getByRole("alertdialog", { name: "Merge 2 contacts into Theodore Sage?" });
  await expect(dialog).toContainText(
    "Keeps Theo Sage (renamed to Theodore Sage) and moves Theodore Sage to Trash, after adding",
  );
  await accessible(page);
  await dialog.getByRole("button", { name: "Merge", exact: true }).click();

  await expect(sage).toBeHidden();
  await expect(page.getByRole("heading", { name: "Omar Pine and Omar Pine" })).toBeFocused();
  // Success is announced once, by the toast, after the write finishes.
  await expect(
    page.getByText("Merged 2 contacts into Theodore Sage", { exact: true }),
  ).toBeVisible();
  await expect(page.locator(".con-duplicates [role='status']")).toHaveText("");
  await expect(page.locator(".con-dup-count")).toHaveText("2 groups");
  await expect(page.locator(".con-save")).toHaveText("");

  await page.reload();
  await expect(page.locator(".con-dup-count")).toHaveText("2 groups");
  await expect(page.locator(".con-dup-group h2")).toHaveText([
    "Lena Frost and L. Frost",
    "Omar Pine and Omar Pine",
  ]);
  await page.goto("/contacts");
  await expect(page.locator(".con-list-heading").getByRole("status")).toHaveText("39 contacts");
  await searchContacts(page, "Sage");
  await expect(page.locator(".con-list-heading").getByRole("status")).toHaveText(
    "1 contact matching “Sage”",
  );
  await row(page, "Theodore Sage").press("Enter");
  const detail = page.getByRole("region", { name: "Contact details", exact: true });
  await expect(detail.getByRole("heading", { name: "Theodore Sage", exact: true })).toBeVisible();
  await expect(detail.getByRole("link", { name: /^Email Theodore Sage: / })).toHaveText([
    "theo.sage@example.org",
    "theodore.sage@example.org",
  ]);
  await expect(detail.getByRole("link", { name: /^Call Theodore Sage: / })).toHaveCount(2);
  await expect(detail.getByText("Fictional Observatory", { exact: true })).toBeVisible();
  await expect(
    detail.getByRole("button", { name: "Remove label Book club", exact: true }),
  ).toBeVisible();
  await expect(
    detail.getByRole("button", { name: "Remove label Family", exact: true }),
  ).toBeVisible();
  await accessible(page);
});

test("Not duplicates is remembered after reload and the last group leaves an empty state", async ({
  page,
}) => {
  await openDuplicates(page);
  const lena = group(page, "Lena Frost and L. Frost");
  await lena.getByRole("button", { name: "Not duplicates", exact: true }).click();
  await expect(lena).toBeHidden();
  await expect(page.getByRole("heading", { name: "Omar Pine and Omar Pine" })).toBeFocused();
  await expect(page.locator(".con-duplicates [role='status']")).toHaveText(
    "Lena Frost and L. Frost are kept as separate contacts.",
  );
  await page.reload();
  await expect(page.locator(".con-dup-count")).toHaveText("2 groups");
  await expect(lena).toBeHidden();

  for (const name of ["Omar Pine and Omar Pine", "Theodore Sage and Theo Sage"]) {
    await group(page, name).getByRole("button", { name: "Not duplicates", exact: true }).click();
  }
  const empty = page.getByRole("heading", { name: "No duplicates", exact: true });
  await expect(empty).toBeFocused();
  await expect(page.locator(".con-dup-count")).toHaveText("0 groups");
  await accessible(page);
  await page.reload();
  await expect(empty).toBeVisible();
  // Both copies remain contacts; only the suggestion is dismissed.
  await page.goto("/contacts");
  await expect(page.locator(".con-list-heading").getByRole("status")).toHaveText("40 contacts");
});

test("merges selected contacts, keeping both notes, and writes to the rest", async ({ page }) => {
  for (const [name, note] of [
    ["Rowan Halewood", "Met at the fair"],
    ["R. Halewood", "Likes tea"],
  ] as const) {
    await page.goto("/contacts/new");
    await page.getByRole("textbox", { name: "Full name", exact: true }).fill(name);
    await page.getByRole("textbox", { name: "Note", exact: true }).fill(note);
    await page.getByRole("button", { name: "Save contact", exact: true }).click();
    await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
  }
  await page.goto("/contacts?q=Halewood");
  // Phones show the tick boxes once asked.
  if ((page.viewportSize()?.width ?? 1280) < 640)
    await page.getByRole("button", { name: "Select", exact: true }).click();
  for (const name of ["Rowan Halewood", "R. Halewood"])
    await row(page, name).getByRole("checkbox").check();
  const bar = page.getByRole("group", { name: "Selected contacts", exact: true });
  await expect(bar).toContainText("No email addresses");
  await bar.getByRole("button", { name: "Merge", exact: true }).click();
  const review = page.getByRole("dialog", { name: "Merge 2 contacts", exact: true });
  await expect(review.getByRole("radio", { name: /^Keep both/ })).toBeChecked();
  await accessible(page);
  await review.getByRole("button", { name: "Merge contacts", exact: true }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Merge", exact: true }).click();
  await expect(page.getByText(/^Merged 2 contacts into /)).toBeVisible();
  await expect(page.locator(".con-list-heading").getByRole("status")).toContainText("1 contact");
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.locator(".con-list-heading").getByRole("status")).toContainText("2 contacts");
});

test("emails everyone with a label", async ({ page }) => {
  await page.goto("/contacts");
  const host = await openSidebar(page);
  await host.getByRole("button", { name: "Manage Book club", exact: true }).click();
  await expect(page.getByRole("menuitem", { name: /^Email everyone/ })).toHaveAttribute(
    "href",
    /^\/mail\/compose\?to=.+%2C/,
  );
});
