// AUTHORED-BY Claude Opus 5.6
import { expect, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";
import { agentScreenshot } from "./helpers";

// The demo's own agent answers here. The other agent specs play the agent themselves.
test.use({ storageState: { cookies: [], origins: [] }, locale: "en-GB" });
test.beforeEach(async ({ page }) => {
  await seedDemoSession(page, { story: true });
});

test("a question can repeat at a set time, be changed, and be stopped with Undo", async ({
  page,
}, info) => {
  await page.goto("/agent/chat?new=1");
  const box = page.getByRole("textbox", { name: "Message your agent" });
  await box.fill("What can you do?");
  await box.press("Enter");
  const log = page.getByRole("log");
  await expect(log.getByRole("button", { name: "Copy message" })).toHaveCount(2);

  // Only the owner's own message has it.
  const repeat = log.getByRole("button", { name: "Repeat this question" });
  await expect(repeat).toHaveCount(1);
  await repeat.click();
  const dialog = page.getByRole("dialog", { name: "Repeat this question" });
  for (const day of ["Tuesday", "Wednesday", "Thursday"])
    await dialog.getByRole("button", { name: day }).click();
  await dialog.getByLabel("Time").fill("07:15");
  await agentScreenshot(page, info, "chat-repeat");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toBeHidden();

  const strip = page.getByRole("region", { name: "Repeating question" });
  await expect(strip).toContainText("every Monday and Friday at 07:15");
  await page.reload();
  await expect(strip).toContainText("every Monday and Friday at 07:15");
  await strip.getByRole("button", { name: "Change" }).click();
  await dialog.getByLabel("Time").fill("18:00");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(strip).toContainText("at 18:00");
  await agentScreenshot(page, info, "chat-repeats");

  await strip.getByRole("button", { name: "Stop repeating" }).click();
  await expect(strip).toBeHidden();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(strip).toContainText("at 18:00");
});
