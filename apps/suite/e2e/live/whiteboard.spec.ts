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

const conversation = (page: Page) => page.getByRole("region", { name: "Comment", exact: true });
const pin = (page: Page) => page.getByRole("button", { name: /^Comment by / });

test("a commenter can correct a post after reloading and remove it while keeping replies", async ({
  browser,
  page,
}) => {
  const guest = await signedIn(browser, "Bob");
  try {
    const { other, link } = await invite(page, guest, "Commenter", "Timing");
    const changes: string[] = [];
    other.on("request", (request) => {
      if (
        /\.(?:excalidraw|comments\/.*)$/.test(request.url()) &&
        ["PUT", "POST", "PATCH", "DELETE"].includes(request.method()) &&
        request.postData()
      )
        changes.push(request.method());
    });
    const role = other.locator(".wb-save");
    await expect(role).toHaveText("Can comment");
    expect(await role.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await add(other, "c");
    const text = other.getByRole("textbox", { name: "Write a comment" });
    await text.fill("Before lunch");
    await text.press("Control+Enter");
    const edit = button(other, "Edit comment");
    await expect(edit).toBeEnabled();
    await settled(other);
    await other.reload();
    await button(other, "Open with your account").click();
    await pin(other).press("Enter");
    await edit.press("Enter");
    const field = conversation(other).getByRole("textbox", { name: "Edit your comment" });
    await expect(field).toBeFocused();
    await field.fill("After lunch");
    await field.press("Control+Enter");
    await expect(conversation(other).getByText("After lunch")).toBeVisible();
    await expect(edit).toBeEnabled();
    await settled(other);
    await page.bringToFront();
    await page.goto(link);
    await expect(pin(page)).toHaveAccessibleName(/After lunch/);
    await pin(page).click();
    const answer = conversation(page).getByRole("textbox", { name: "Reply" });
    await answer.fill("That works");
    await answer.press("Control+Enter");
    await expect(conversation(page).getByRole("listitem")).toHaveCount(2);
    await saved(page);
    await settled(page);
    await other.bringToFront();
    const card = conversation(other);
    await expect(card.getByText("That works")).toBeVisible({ timeout: 20000 });
    await expect(button(other, "Delete comment")).toHaveCount(1);
    await button(other, "Delete comment").press("Enter");
    await expect(card.getByRole("listitem")).toHaveCount(1);
    await expect(card.getByText("That works")).toBeVisible();
    await settled(other);
    expect(changes).toEqual(["POST", "POST", "POST"]);
    await page.bringToFront();
    await expect(conversation(page).getByRole("listitem")).toHaveCount(1, { timeout: 20000 });
    await expect(conversation(page).getByText("That works")).toBeVisible();
    await saved(page);
    await page.reload();
    await expect(pin(page)).toHaveAccessibleName(/That works$/);
  } finally {
    await guest.close();
  }
});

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
