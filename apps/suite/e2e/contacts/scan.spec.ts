// AUTHORED-BY Claude Opus 5.6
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
