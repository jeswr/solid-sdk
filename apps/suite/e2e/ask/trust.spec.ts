// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";

// Questions that Ask used to answer as if it had understood all of them.
test.use({ storageState: { cookies: [], origins: [] }, locale: "en-GB" });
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

test("a daily total can't tell how many steps were taken at night", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-12-23T12:00:00Z"));
  await page.goto("/ask");
  await ask(page, "How many steps did I take last night?");
  await expect(answer(page)).toContainText("Tuesday 22 December");
  await expect(answer(page)).toContainText("only by the day");
  await ask(page, "Is my blood pressure ok?");
  await expect(answer(page)).toContainText("couldn't take “ok” into account");
  await expect(answer(page)).not.toContainText("Yes.");
});

test("a question Ask can't answer goes to Chat only as a draft", async ({ page }) => {
  await page.goto("/ask");
  const question = "How much is the boiler?";
  await ask(page, question);
  await expect(answer(page)).toContainText("Nothing in your pod says so directly.");
  await expect(
    page.getByText("Only your question opens in Chat. You choose whether to send it."),
  ).toBeVisible();
  const link = page.getByRole("link", { name: "Ask your agent instead" });
  await expect(link).toHaveAttribute("href", `/agent/chat#q=${encodeURIComponent(question)}`);
  await link.click();
  await expect(page.getByRole("textbox", { name: "Message your agent" })).toHaveValue(question);
  await expect(page.getByRole("log")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Send message", exact: true })).toBeEnabled();
});
