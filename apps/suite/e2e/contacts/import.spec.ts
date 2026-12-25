// AUTHORED-BY Claude Opus 5.6
import { expect, type Page } from "@playwright/test";
import {
  accessible,
  contactCount,
  contactRow,
  navigateContacts,
  openContacts,
  test,
} from "./helpers";

const PIXEL =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const file = (name: string, text: string) => ({
  name,
  mimeType: "application/octet-stream",
  buffer: Buffer.from(text),
});
const card = (version: string, ...lines: string[]) =>
  ["BEGIN:VCARD", `VERSION:${version}`, ...lines, "END:VCARD", ""].join("\r\n");
/** An iPhone, an Android phone and Outlook, each with a detail that is easy to lose. */
const FILES = [
  file(
    "iphone.vcf",
    card(
      "3.0",
      "FN:Import Aster",
      "UID:aster",
      "EMAIL:aster.import@example.org",
      "TEL:+12025550181",
      "BDAY;X-APPLE-OMIT-YEAR=1604:1604-01-02",
      `PHOTO;ENCODING=b;TYPE=PNG:${PIXEL}`,
    ) + card("4.0", "KIND:group", "FN:Import walkers", "MEMBER:urn:uuid:aster"),
  ),
  file("android.vcf", card("2.1", "N:Birch;Import;;;", "TEL;CELL:+12025550181")),
  file("outlook.csv", "First Name,Last Name,Job Title\nImport,Clover,Baker\n"),
];

async function openImport(page: Page) {
  await openContacts(page);
  await navigateContacts(page, /^Import$/);
  await expect(page.getByRole("heading", { name: "Choose a source", exact: true })).toBeVisible();
}
const noSidewaysScroll = (page: Page) =>
  expect
    .poll(() =>
      page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    )
    .toBeLessThanOrEqual(0);

test("files from a phone and Outlook keep every detail, their groups and their photos", async ({
  page,
}) => {
  await openImport(page);
  await page.getByText("How to export from Google, iPhone or iCloud, Outlook, Android").click();
  await expect(page.getByRole("heading", { name: "Outlook", exact: true })).toBeVisible();
  await accessible(page);
  await page.getByLabel("Choose files", { exact: true }).setInputFiles(FILES);
  await expect(page.getByRole("heading", { name: "Preview contacts", exact: true })).toBeFocused();
  // Nothing is left over for the notes.
  await expect(page.getByText("3 ready, 1 photo.", { exact: true })).toBeVisible();
  // Two people with one phone number are still two people.
  for (const name of ["Import Aster", "Import Birch", "Import Clover"])
    await expect(
      page.getByRole("checkbox", { name: `Include ${name}`, exact: true }),
    ).toBeChecked();
  await expect(page.getByText(/^Same phone number as Import Aster/)).toBeVisible();
  await expect(page.getByText("Also add the labels in the file: Import walkers")).toBeVisible();
  await noSidewaysScroll(page);
  await accessible(page);
  await page.getByRole("button", { name: "Import 3 contacts", exact: true }).click();
  await expect(page.getByText("3 contacts imported.", { exact: true })).toBeVisible();
  await expect(page.getByText(/without the photo/)).toBeHidden();
  await accessible(page);
  await page.getByRole("link", { name: "Done", exact: true }).click();
  await expect(contactCount(page)).toHaveText("3 contacts");
  await contactRow(page, "Import Aster").press("Enter");
  const detail = page.getByRole("region", { name: "Contact details", exact: true });
  await expect(detail.getByText(/^(2 January|January 2)$/)).toBeVisible();
  await detail.getByRole("button", { name: "Back to contacts", exact: true }).click();
  // Back puts the keyboard on the row it came from, a frame or two later.
  await expect(contactRow(page, "Import Aster")).toBeFocused();
  await contactRow(page, "Import Clover").press("Enter");
  await expect(detail.getByText("Baker", { exact: true })).toBeVisible();
  await page.goto("/contacts");
  await navigateContacts(page, /^Import walkers/);
  await expect(contactCount(page)).toHaveText("1 contact");
});

test("the preview is a list on a phone and a table on a wide screen", async ({ page }) => {
  await openImport(page);
  await page.getByLabel("Choose files", { exact: true }).setInputFiles(FILES);
  await expect(page.getByRole("heading", { name: "Preview contacts", exact: true })).toBeVisible();
  const table = page.getByRole("table", { name: "Contacts to import", exact: true });
  if ((page.viewportSize()?.width ?? 1280) > 640) await expect(table).toBeVisible();
  else {
    await expect(page.getByRole("region", { name: "Ready (3)", exact: true })).toBeVisible();
    await expect(table).toBeHidden();
  }
});

test("files can be dropped anywhere on the page, and a file without contacts is named", async ({
  page,
}) => {
  await openImport(page);
  const drop = async (name: string, text: string) => {
    const dataTransfer = await page.evaluateHandle(
      ([name, text]) => {
        const data = new DataTransfer();
        data.items.add(new File([text as string], name as string));
        return data;
      },
      [name, text],
    );
    await page
      .getByRole("heading", { name: "Import contacts", exact: true })
      .dispatchEvent("drop", { dataTransfer });
  };
  await drop("letter.pdf", "%PDF");
  await expect(page.getByText(/^No contacts were found in letter\.pdf\./)).toBeVisible();
  await drop("one.vcf", card("3.0", "FN:Import Dropped"));
  await expect(
    page.getByRole("checkbox", { name: "Include Import Dropped", exact: true }),
  ).toBeChecked();
});
