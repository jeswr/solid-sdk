// AUTHORED-BY Claude Opus 5.5
import { card, expect, test } from "../fixtures/notes";

test("a note captured offline waits on this device and is added on reconnect", async ({
  page,
  context,
}) => {
  await page.goto("/notes");
  await expect(page.getByRole("heading", { name: "Notes you add appear here" })).toBeVisible();
  await context.setOffline(true);
  await page.getByRole("textbox", { name: "Take a note", exact: true }).focus();
  await page.getByRole("textbox", { name: "Note title", exact: true }).fill("Offline idea");
  await page.getByRole("textbox", { name: "Note text", exact: true }).fill("Written on the train");
  await page.getByRole("button", { name: "Close", exact: true }).click();
  const waiting = card(page, "Offline idea");
  await expect(waiting).toContainText("Saved on this device");
  await expect(waiting).toHaveAttribute("aria-busy", "true");
  await expect(
    page.getByRole("status").filter({ hasText: "1 note is saved on this device" }),
  ).toBeVisible();
  await context.setOffline(false);
  // Wait for the queued card to go before matching by name, so one card is ever matched.
  await expect(page.locator(".notes-device-chip")).toHaveCount(0);
  await expect(page.getByRole("article", { name: "Offline idea", exact: true })).toHaveCount(1);
  await expect(card(page, "Offline idea")).not.toContainText("Saved on this device");
  await expect(card(page, "Offline idea")).toHaveAttribute("aria-busy", "false");
  await expect(page.getByText("1 note is saved on this device")).toHaveCount(0);
  await page.reload();
  await expect(card(page, "Offline idea")).toContainText("Written on the train");
});

test("a note archived offline waits on this device and is archived on reconnect", async ({
  page,
  context,
}) => {
  await page.goto("/notes");
  await page.getByRole("textbox", { name: "Take a note", exact: true }).focus();
  await page.getByRole("textbox", { name: "Note title", exact: true }).fill("Old plan");
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await expect(card(page, "Old plan")).toHaveAttribute("aria-busy", "false");
  await context.setOffline(true);
  await page.getByRole("checkbox", { name: "Select Old plan", exact: true }).check();
  await page
    .getByRole("toolbar", { name: "Selected notes" })
    .getByRole("button", { name: "Archive", exact: true })
    .click();
  await expect(page.getByRole("article", { name: "Old plan", exact: true })).toHaveCount(0);
  await expect(
    page.getByRole("status").filter({ hasText: "Changes to 1 note are saved on this device" }),
  ).toBeVisible();
  await context.setOffline(false);
  await expect(page.getByText("Changes to 1 note are saved on this device")).toHaveCount(0);
  await page.goto("/notes/archive");
  await expect(card(page, "Old plan")).toBeVisible();
  await expect(card(page, "Old plan")).not.toContainText("Change waiting");
});
