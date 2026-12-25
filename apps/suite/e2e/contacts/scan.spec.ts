// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
// Adding someone from the code on their phone or badge. The pictures are real QR codes, read by
// the real reader.
import { expect, type Page } from "@playwright/test";
import encodeQR from "qr";
import { accessible, test } from "./helpers";

const box = (page: Page, name: string) => page.getByRole("textbox", { name, exact: true });
const choose = (page: Page, text: string) =>
  page.getByLabel("From a photo", { exact: true }).setInputFiles({
    name: "code.gif",
    mimeType: "image/gif",
    buffer: Buffer.from(encodeQR(text, "gif", { ecc: "medium", border: 4, scale: 8 })),
  });
const vcard = (...lines: string[]) =>
  ["BEGIN:VCARD", "VERSION:3.0", ...lines, "END:VCARD", ""].join("\r\n");

async function openScan(page: Page) {
  await page.goto("/contacts/scan");
  await expect(page.getByRole("heading", { name: "Scan a code", exact: true })).toBeVisible();
}

test("a picture of someone's code fills in a new contact", async ({ page }) => {
  await page.goto("/contacts");
  await expect(page.getByRole("heading", { name: "All contacts", exact: true })).toBeVisible();
  await openScan(page);
  await accessible(page);
  await choose(
    page,
    vcard("FN:Wren Scanwell", "EMAIL:wren@example.org", "TEL;TYPE=CELL:+442079460991"),
  );
  await expect(page).toHaveURL(/\/contacts\/new$/);
  await expect(box(page, "Full name")).toHaveValue("Wren Scanwell");
  await expect(box(page, "Email 1")).toHaveValue("wren@example.org");
  // Back goes to where the scan was opened from, not to the camera.
  await page.goBack();
  await expect(page).toHaveURL(/\/contacts$/);
});

test("a code that isn't a person says what it holds, and another can be tried", async ({
  page,
}) => {
  await openScan(page);
  await choose(page, "https://shop.example/menu");
  await expect(page.getByRole("alert").filter({ hasText: "shop.example" })).toContainText(
    "This code holds a web address, not a person: shop.example.",
  );
  await expect(page).toHaveURL(/\/contacts\/scan$/);
  await accessible(page);
  await choose(page, "MECARD:N:Scanwell,Robin;EMAIL:robin@example.org;;");
  await expect(page).toHaveURL(/\/contacts\/new$/);
  await expect(box(page, "Full name")).toHaveValue("Robin Scanwell");
});

test("a refused camera names Contacts and a photo keeps the words in the code", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        getUserMedia: async () => {
          throw new DOMException("Blocked", "NotAllowedError");
        },
      },
    });
  });
  await openScan(page);
  await page.getByRole("button", { name: "Scan with the camera" }).click();
  const warning = page.getByRole("alert").filter({ hasText: "camera" });
  await expect(warning).toContainText("Contacts isn't allowed to use the camera.");
  await expect(warning).not.toContainText("Wallet");
  await expect(page.getByRole("button", { name: "Scan again" })).toBeVisible();
  await accessible(page);
  await choose(page, "Collect your Wallet at the desk");
  await expect(page.getByRole("alert").filter({ hasText: "This code holds text" })).toContainText(
    "“Collect your Wallet at the desk”",
  );
  await expect(page).toHaveURL(/\/contacts\/scan$/);
});

test("a code for an existing contact lets you check the card or add a separate one", async ({
  page,
}) => {
  await openScan(page);
  const code = vcard("FN:Ada at work", "EMAIL:ada.fern@example.org");
  await choose(page, code);
  const match = page.getByRole("link", { name: "Ada Fern", exact: true });
  await expect(match).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "You may already have this person" }),
  ).toBeVisible();
  await accessible(page);
  await match.click();
  await expect(page.getByRole("heading", { name: "Ada Fern", exact: true })).toBeVisible();
  await openScan(page);
  await choose(page, code);
  await page.getByRole("button", { name: "Add anyway" }).click();
  await expect(box(page, "Full name")).toHaveValue("Ada at work");
  await expect(box(page, "Email 1")).toHaveValue("ada.fern@example.org");
});
