// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "./demo-session";

const pdf = {
  name: "Boarding pass.pdf",
  mimeType: "application/pdf",
  buffer: readFileSync("public/samples/drive/flight-ex4q8r.pdf"),
};
const picture = {
  name: "Platform code.png",
  mimeType: "image/png",
  buffer: Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
    "base64",
  ),
};
const dialog = (page: Page) => page.getByRole("dialog");
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const edit = async (page: Page) => {
  await button(page, "Actions for Flight to Lisbon").click();
  await page.getByRole("menuitem", { name: "Edit", exact: true }).click();
};
const save = async (page: Page) => {
  await button(page, "Save changes").click();
  await expect(dialog(page)).toBeHidden();
  await expect(page.getByText("Saving to your pod…", { exact: true })).toBeHidden();
};
test.beforeEach(async ({ page }) => {
  await seedDemoSession(page);
  await page.goto("/trips");
  await page.getByRole("link", { name: "A long weekend in Lisbon", exact: true }).click();
  await expect(page.getByRole("article", { name: "Flight to Lisbon", exact: true })).toBeVisible();
});

test("adds two tickets, opens the right files by keyboard and removes one after reloading", async ({
  page,
}) => {
  await edit(page);
  await button(page, "Add a ticket").press("Enter");
  const picker = page.getByRole("dialog", { name: "Add files", exact: true });
  const device = picker.getByRole("button", { name: "This device", exact: true });
  await expect(device).toBeFocused();
  const picking = page.waitForEvent("filechooser");
  await device.press("Enter");
  await (await picking).setFiles([pdf, picture]);
  await expect(button(page, "Remove Platform code")).toBeEnabled();
  await expect(dialog(page)).toContainText("Only you can open tickets");
  await save(page);
  const menu = button(page, "2 tickets for Flight to Lisbon");
  await expect(menu).toBeVisible();
  await page.reload();
  await menu.press("Enter");
  await page.getByRole("menuitem", { name: "Platform code" }).press("Enter");
  const image = dialog(page).getByRole("img", { name: "Ticket: Platform code" });
  await expect(image).toBeVisible();
  // Use the browser's light paper colour, including when the page is in dark mode.
  const paper = await page.evaluate(() => {
    const sample = document.createElement("span");
    sample.style.colorScheme = "only light";
    sample.style.backgroundColor = "Canvas";
    document.body.append(sample);
    const colour = getComputedStyle(sample).backgroundColor;
    sample.remove();
    return colour;
  });
  await expect(image).toHaveCSS("color-scheme", /light/);
  await expect(image).toHaveCSS("background-color", paper);
  await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(1);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(menu).toBeFocused();
  await menu.press("Enter");
  await page.getByRole("menuitem", { name: "Boarding pass" }).press("Enter");
  const pdfLink = dialog(page).getByRole("link", { name: "Open PDF in a new tab" });
  await expect(pdfLink).toHaveAttribute("href", /^blob:/);
  await expect(pdfLink).toHaveAttribute("rel", /noopener/);
  expect(
    await pdfLink.evaluate(
      async (link: HTMLAnchorElement) => (await (await fetch(link.href)).blob()).size,
    ),
  ).toBe(pdf.buffer.length);
  await page.keyboard.press("Escape");
  await edit(page);
  await button(page, "Remove Boarding pass").press("Enter");
  await expect(button(page, "Add a ticket")).toBeFocused();
  await save(page);
  const single = button(page, "Ticket for Flight to Lisbon");
  await expect(single).toBeVisible();
  await page.reload();
  await single.click();
  await expect(image).toBeVisible();
});

test("keeps the confirmation number through a refused file and lets the person cancel", async ({
  page,
}) => {
  await edit(page);
  const number = dialog(page).getByLabel("Confirmation number", { exact: true });
  const before = await number.inputValue();
  await number.fill("TYPED");
  const input = dialog(page).locator("input[type=file]");
  await input.setInputFiles({ ...pdf, buffer: Buffer.from("wrong type") });
  await expect(dialog(page).getByRole("alert")).toContainText("PDF or a PNG");
  await expect(number).toHaveValue("TYPED");
  await input.setInputFiles(pdf);
  await expect(button(page, "Remove Boarding pass")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("alertdialog").getByRole("button", { name: "Keep editing" }).press("Enter");
  await expect(number).toHaveValue("TYPED");
  await dialog(page).getByRole("button", { name: "Close", exact: true }).press("Enter");
  await page.getByRole("alertdialog").getByRole("button", { name: "Discard" }).press("Enter");
  await expect(dialog(page)).toBeHidden();
  await expect(button(page, "Ticket for Flight to Lisbon")).toBeHidden();
  await edit(page);
  await expect(number).toHaveValue(before);
  await expect(button(page, "Remove Boarding pass")).toHaveCount(0);
});
