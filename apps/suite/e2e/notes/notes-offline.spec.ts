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
  await expect(card(page, "Offline idea")).not.toContainText("Saved on this device");
  await expect(card(page, "Offline idea")).toHaveAttribute("aria-busy", "false");
  await expect(page.getByText("1 note is saved on this device")).toHaveCount(0);
  await page.reload();
  await expect(card(page, "Offline idea")).toContainText("Written on the train");
});
