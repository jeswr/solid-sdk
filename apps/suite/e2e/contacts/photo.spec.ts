// AUTHORED-BY Claude Opus 5.6
import { Buffer } from "node:buffer";
import { expect } from "@playwright/test";
import { accessible, contactRow, searchContacts, test } from "./helpers";

const PIXEL = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

for (const width of [390, 1280])
  test(`choose, place, show and remove a contact's photo at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto("/contacts/new");
    await page.getByRole("textbox", { name: "Full name", exact: true }).fill("Photo Person");
    await page
      .getByLabel("Choose a photo", { exact: true })
      .setInputFiles({ name: "me.png", mimeType: "image/png", buffer: PIXEL });
    const place = page.getByRole("dialog", { name: "Position the photo", exact: true });
    await place.getByRole("img", { name: /^The part of the photo that shows/ }).press("ArrowLeft");
    await place.getByRole("slider", { name: "Zoom", exact: true }).press("ArrowRight");
    await accessible(page);
    await place.getByRole("button", { name: "Use photo", exact: true }).click();
    await expect(page.locator(".con-photo img")).toHaveAttribute("src", /^blob:/);
    await page.getByRole("button", { name: "Save contact", exact: true }).click();

    // The card and the list show it by themselves: it is in the person's own storage.
    const detail = page.getByRole("region", { name: "Contact details", exact: true });
    await expect(detail.locator(".con-detail-header img")).toHaveAttribute("src", /^blob:/);
    await expect(detail.getByRole("button", { name: "Show photo", exact: true })).toHaveCount(0);
    await page.goto("/contacts");
    await searchContacts(page, "Photo Person");
    await expect(contactRow(page, "Photo Person").locator("img")).toHaveAttribute("src", /^blob:/);

    await contactRow(page, "Photo Person").click();
    await detail.getByRole("link", { name: "Edit", exact: true }).click();
    await page.getByRole("button", { name: "Remove photo", exact: true }).click();
    await page.getByRole("button", { name: "Save contact", exact: true }).click();
    await expect(detail.getByRole("heading", { name: "Photo Person", exact: true })).toBeVisible();
    await expect(detail.locator(".con-detail-header img")).toHaveCount(0);
  });
