// AUTHORED-BY Claude Opus 5.6
import { expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";

// Questions that Ask used to answer as if it had understood all of them.
test.use({ storageState: { cookies: [], origins: [] } });
test.beforeEach(({ page }) => seedDemoSession(page, { story: true }));

const answer = (page: Page) => page.getByRole("region", { name: "Answer", exact: true });
async function ask(page: Page, question: string) {
  const box = page.getByRole("textbox", { name: "Your question", exact: true });
  await box.fill(question);
  await box.press("Enter");
  await expect(answer(page).getByText(question, { exact: true })).toBeAttached({ timeout: 45_000 });
}

test("says which words of a question it did not take into account", async ({ page }) => {
  await page.goto("/ask");
  await ask(page, "Is my flight to Lisbon on time?");
  await expect(answer(page)).toContainText("I couldn't take “on time” into account");
  await expect(answer(page)).not.toContainText("Yes.");
  await ask(page, "Who isn't coming to Lisbon?");
  await expect(answer(page)).toContainText("I couldn't take “isn't” into account");
  await ask(page, "What is Bob Marley's phone number?");
  await expect(answer(page)).toContainText("Nothing in your pod mentions “Bob Marley”.");
});

test("speaks only for the days and the messages that it looked at", async ({ page }) => {
  await page.goto("/ask");
  await ask(page, "Am I free on 3 March 2030?");
  await expect(answer(page)).toContainText("You have nothing in your calendar");
  await expect(answer(page)).toContainText("Repeating events were only read up to");
  await ask(page, "How many emails have I received?");
  await expect(answer(page)).toContainText(/You received \d+ emails\./);
  await ask(page, "Which tasks are not overdue?");
  await expect(answer(page)).toContainText("still to do and not overdue");
});
