// AUTHORED-BY Claude Opus 5.6
import { expect, test } from "@playwright/test";
import { resetChatDemo } from "./helpers";

test.beforeEach(async ({ page }) => resetChatDemo(page));

test("an address where nothing is found is said to be so before a conversation is started", async ({
  page,
}) => {
  await page.goto("/chat/new");
  const dialog = page.getByRole("dialog", { name: "New conversation", exact: true });
  await expect(dialog).toContainText("Type a name from your contacts");
  const start = dialog.getByRole("button", { name: "Start direct message", exact: true });
  await expect(start).toBeDisabled();
  await dialog
    .getByRole("combobox", { name: "To", exact: true })
    .fill("https://bob.example.org/profile/card#me");
  // The address still in the box is the person meant.
  await start.click();
  await expect(dialog).toContainText("Chat couldn't find a Solid account at");
  await start.click();
  await expect(page.getByRole("button", { name: "Copy invite link", exact: true })).toBeVisible();
});

test("an email nobody in Contacts has gets an explanation and a way to write to it", async ({
  page,
}) => {
  await page.goto("/chat/new");
  const dialog = page.getByRole("dialog", { name: "New conversation", exact: true });
  await dialog.getByRole("combobox", { name: "To", exact: true }).fill("someone@example.org");
  await expect(dialog).toContainText("Nobody in your contacts has this email");
  await expect(dialog.getByRole("link", { name: /^Email / })).toHaveAttribute(
    "href",
    "/mail/compose?to=someone%40example.org",
  );
});
