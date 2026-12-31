// AUTHORED-BY GPT-6.3 Astra
import type { Page } from "@playwright/test";
import { expect, type SignedIn, settled, shareBoard, signedIn, test } from "./people";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const canvas = (page: Page) => page.getByRole("application", { name: "Whiteboard canvas" });
const saved = (page: Page) => expect(page.locator(".wb-save")).toHaveText("Saved");
const rectangle = (page: Page) => page.getByRole("button", { name: /rectangle at/ });

async function add(page: Page, key: string) {
  await page.bringToFront();
  await canvas(page).focus();
  await page.keyboard.press(key);
  await page.keyboard.press("Enter");
}

async function invite(page: Page, guest: SignedIn, role: "Editor" | "Commenter", title: string) {
  await page.goto("/whiteboard");
  await button(page, "New board").first().click();
  await page.getByLabel("Board name", { exact: true }).fill(title);
  await button(page, "Create board").click();
  await add(page, "r");
  await expect(rectangle(page)).toHaveCount(1);
  await saved(page);
  await shareBoard(page);
  const dialog = page.getByRole("dialog");
  const picker = dialog.getByRole("combobox", { name: "Add people", exact: true });
  await picker.fill(guest.person.webId);
  await picker.press("Enter");
  await dialog.getByRole("radio", { name: role, exact: true }).check();
  await dialog.getByRole("button", { name: "Share", exact: true }).click();
  const row = dialog
    .getByRole("region", { name: "People with access" })
    .getByRole("listitem")
    .filter({ hasText: guest.person.name });
  await expect(row.getByRole("combobox")).toContainText(role);
  await dialog.getByRole("button", { name: "Copy link", exact: true }).click();
  await expect(dialog.getByText("Link copied", { exact: true })).toBeVisible();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  await button(page, "All boards").click();
  await expect(canvas(page)).toHaveCount(0);
  const other = await guest.context.newPage();
  await other.goto(link);
  const prompt = other.getByRole("region", { name: "Open with your account" });
  await expect(prompt.getByRole("listitem")).toHaveCount(4);
  await expect(prompt.getByText(/\.versions\/$/)).toBeVisible();
  await button(other, "All boards").press("Tab");
  await expect(button(other, "Open with your account")).toBeFocused();
  await other.keyboard.press("Enter");
  await expect(rectangle(other)).toHaveCount(1);
  return { other, link };
}

test("an editor working alone keeps the earlier drawing for the owner", async ({
  browser,
  page,
}) => {
  const guest = await signedIn(browser, "Bob");
  try {
    const { other, link } = await invite(page, guest, "Editor", "Early draft");
    await expect(button(other, "Board menu")).toBeVisible();
    const versions: string[] = [];
    other.on("response", (response) => {
      if (response.ok() && response.url().endsWith(".versions/"))
        versions.push(response.request().method());
    });
    await add(other, "o");
    const ellipse = (on: Page) => on.getByRole("button", { name: /ellipse at/ });
    await expect(ellipse(other)).toHaveCount(1);
    await saved(other);
    await settled(other);
    expect(versions).toEqual(["POST"]);
    await button(other, "Board menu").click();
    await expect(other.getByRole("menuitem", { name: "Version history…" })).toHaveCount(0);
    await other.close();
    await page.bringToFront();
    await page.goto(link);
    await expect(ellipse(page)).toHaveCount(1);
    await button(page, "Board menu").click();
    await page.getByRole("menuitem", { name: "Version history…" }).click();
    const history = page.getByRole("dialog", { name: "Version history" });
    await history.getByRole("button", { name: /Saved by an editor/ }).click();
    await history.getByRole("button", { name: "Restore this version" }).click();
    await expect(history).toHaveCount(0);
    await expect(ellipse(page)).toHaveCount(0);
    await expect(rectangle(page)).toHaveCount(1);
    await saved(page);
    await page.reload();
    await expect(rectangle(page)).toHaveCount(1);
    await expect(ellipse(page)).toHaveCount(0);
  } finally {
    await guest.close();
  }
});
