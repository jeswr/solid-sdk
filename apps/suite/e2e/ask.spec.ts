// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { storyDates } from "../src/lib/demo-pod/story/facts";
import { seedDemoSession } from "./demo-session";

// Ask answers from the story that the demo pod tells, so it needs all of it.
// Dates in an answer follow the reader's language, so the reader here is British.
test.use({ storageState: { cookies: [], origins: [] }, locale: "en-GB" });
test.beforeEach(({ page }) => seedDemoSession(page, { story: true }));

/** The day of the flight in the story, which the demo dates from the day it is opened. */
const flightDay = (options: Intl.DateTimeFormatOptions, locale = "en-GB") =>
  new Date(`${storyDates(Date.now()).lisbon.start}T12:00:00Z`)
    .toLocaleDateString(locale, { timeZone: "UTC", ...options })
    .replace(locale === "en-GB" ? "," : "", "");
/** The name of the month that many months ago. */
const monthName = (ago: number) => {
  const today = new Date();
  return new Date(Date.UTC(today.getFullYear(), today.getMonth() - ago, 15)).toLocaleDateString(
    "en-GB",
    { month: "long", timeZone: "UTC" },
  );
};
const inFull = { weekday: "long", day: "numeric", month: "long" } as const;

const box = (page: Page) => page.getByRole("textbox", { name: "Your question", exact: true });
const answer = (page: Page) => page.getByRole("region", { name: "Answer", exact: true });
async function ask(page: Page, question: string) {
  await box(page).fill(question);
  await box(page).press("Enter");
  await expect(answer(page).getByText(question, { exact: true })).toBeVisible({ timeout: 45_000 });
}
async function accessible(page: Page) {
  const audit = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
    .analyze();
  expect(audit.violations).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}

test("answers from the pod in a sentence, with sources that open in their apps", async ({
  page,
}) => {
  const asked: string[] = [];
  page.on("request", (request) => {
    const { pathname, search } = new URL(request.url());
    if (pathname === "/api/ask" || /lisbon/i.test(search)) asked.push(request.url());
  });
  await page.goto("/ask");
  await expect(box(page)).toBeVisible({ timeout: 45_000 });
  await expect(
    page.getByText("Your question stays on this device.", { exact: false }),
  ).toBeVisible();
  // No model is set up, so there is nothing to switch on.
  await expect(page.getByRole("switch")).toHaveCount(0);

  await ask(page, "When do we fly to Lisbon?");
  await expect(answer(page)).toContainText(
    new RegExp(`You fly .*to Lisbon on ${flightDay(inFull)}.* at 09:30`),
  );
  await expect(answer(page)).toContainText("EX4Q8R");
  await expect(answer(page)).toContainText("Understood as:");
  await accessible(page);

  await ask(page, "What is Dana's email address?");
  await expect(answer(page)).toContainText("dana.finch@example.org");
  await ask(page, "Where are we staying in Lisbon?");
  await expect(answer(page)).toContainText("Casa da Aurora");
  await ask(page, "When does my passport expire?");
  await expect(answer(page)).toContainText("18 September 2028");

  await ask(page, "What do I need to pack for Lisbon?");
  const source = page.getByRole("link", { name: /Packing for Lisbon/ });
  await expect(source).toHaveAttribute("href", /^\/notes\/n\//);
  await source.click();
  await expect(page.getByRole("textbox", { name: "Note title", exact: true })).toHaveValue(
    "Packing for Lisbon",
  );
  // Back brings the question and its answer again, and no server was told about either.
  await page.goBack();
  await expect(box(page)).toHaveValue("What do I need to pack for Lisbon?", { timeout: 45_000 });
  await expect(page.getByRole("link", { name: /Packing for Lisbon/ })).toBeVisible({
    timeout: 45_000,
  });
  expect(asked).toEqual([]);
});

test("offers questions about this pod, narrows by app, and says when nothing matches", async ({
  page,
}) => {
  await page.goto("/ask");
  const examples = page.getByRole("region", { name: "Questions to try" }).getByRole("button");
  await expect(examples.first()).toBeVisible({ timeout: 45_000 });
  const example = (await examples.first().textContent()) as string;
  await examples.first().click();
  await expect(answer(page).getByText(example, { exact: true })).toBeVisible();
  await expect(answer(page)).not.toContainText("Nothing in your pod");

  await ask(page, "Lisbon");
  const scopes = page.getByRole("group", { name: "Answer from" });
  await scopes.getByRole("button", { name: "Notes", exact: true }).click();
  await expect(scopes.getByRole("button", { name: "Notes", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(page.locator(".ask-source-app").first()).toHaveText("Notes");
  await expect(page.locator(".ask-source-app", { hasText: "Trips" })).toHaveCount(0);

  await ask(page, "unicorn astrophysics");
  await expect(answer(page)).toContainText("Nothing in your pod");
  await expect(page.locator(".ask-source")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Ask your agent instead" })).toHaveAttribute(
    "href",
    "/agent/chat#q=unicorn%20astrophysics",
  );
  await accessible(page);
});

test("fits a phone, with the question box in reach under a long answer", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 740 });
  await page.goto("/ask");
  await expect(box(page)).toBeInViewport({ timeout: 45_000 });
  await ask(page, "Lisbon");
  await expect(answer(page)).toContainText("Coming up");
  await page.getByRole("button", { name: /^Show all/ }).click();
  await page.getByText("How this works", { exact: true }).click();
  await expect(box(page)).toBeInViewport();
  await accessible(page);
});

test("answers about what Health has recorded, before Health was ever opened", async ({ page }) => {
  // Ask used to say that nothing in the pod mentions medication, while Health listed four.
  await page.goto("/ask");
  await expect(box(page)).toBeVisible({ timeout: 45_000 });
  await ask(page, "What medication do I take?");
  await expect(answer(page)).toContainText("Health has four current medications");
  await expect(answer(page)).toContainText("Iron, 1 tablet, every day at 19:00");
  await accessible(page);
  await ask(page, "What conditions do I have?");
  await expect(answer(page)).toContainText("Hay fever");
  await ask(page, "What was my last run?");
  await expect(answer(page)).toContainText(/Your last run was “.+”, .+ km in .+ minutes/);
  await ask(page, "What is my latest weight?");
  await expect(answer(page)).toContainText(/Your weight was [\d.]+ kg/);
  await page
    .getByRole("link", { name: /^Weight.* kg/ })
    .first()
    .click();
  await expect(page).toHaveURL(/\/health\/m\/weight/);
  await expect(page.getByRole("heading", { name: "Weight" }).first()).toBeVisible({
    timeout: 30_000,
  });
});

for (const [device, viewport] of [
  ["a computer", { width: 1280, height: 800 }],
  ["a phone", { width: 375, height: 740 }],
] as const)
  test(`goes on from one question to the next on ${device}`, async ({ page, context }) => {
    const last = monthName(1);
    const before = monthName(2);
    // Each question used to stand alone, so "And the month before?" had no answer.
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.setViewportSize(viewport);
    await page.goto("/ask");
    await expect(box(page)).toBeVisible({ timeout: 45_000 });
    await ask(page, "How much did I spend on groceries last month?");
    await expect(answer(page)).toContainText(
      new RegExp(`You spent £[\\d.]+ on groceries in ${last}`),
    );
    // The question is selected, so the next one is typed over it.
    await page.keyboard.type("And the month before?");
    await page.keyboard.press("Enter");
    const earlier = `How much did I spend on groceries in ${before}?`;
    await expect(answer(page).getByText(earlier, { exact: true })).toBeVisible();
    await expect(answer(page)).toContainText(
      new RegExp(`You spent £[\\d.]+ on groceries in ${before}`),
    );
    await page.getByRole("button", { name: "Copy the answer" }).click();
    await expect(page.getByText("Answer copied", { exact: true })).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(
      new RegExp(`^You spent £[\\d.]+ on groceries in ${before}`),
    );
    await accessible(page);

    await page.getByRole("button", { name: "Clear the question" }).click();
    await page.keyboard.type("What about eating out?");
    await page.keyboard.press("Enter");
    await expect(answer(page)).toContainText(new RegExp(`on eating out in ${before}`));
    // Back goes through the questions, and a reload keeps the one on the page.
    await page.goBack();
    await expect(box(page)).toHaveValue(earlier);
    await expect(answer(page)).toContainText(new RegExp(`on groceries in ${before}`));
    await page.reload();
    await expect(answer(page)).toContainText(new RegExp(`on groceries in ${before}`), {
      timeout: 45_000,
    });
    await page.goBack();
    await expect(answer(page)).toContainText(new RegExp(`on groceries in ${last}`));
    await page.goBack();
    await expect(page.getByRole("region", { name: "Questions to try" })).toBeVisible();
    await expect(box(page)).toHaveValue("");
  });

test.describe("a reader in the United States", () => {
  test.use({ locale: "en-US" });
  test("sees one style of date and time in the sentence and in the list", async ({ page }) => {
    // The sentence used to say 09:30 above a list that said 9:30 AM.
    await page.goto("/ask");
    await expect(box(page)).toBeVisible({ timeout: 45_000 });
    await ask(page, "When do we fly to Lisbon?");
    await expect(answer(page)).toContainText(
      new RegExp(`to Lisbon on ${flightDay(inFull, "en-US")}.* at 9:30\\sAM`),
    );
    await expect(
      page
        .getByText(
          new RegExp(`${flightDay({ day: "numeric", month: "short" }, "en-US")}, 9:30\\sAM`),
        )
        .first(),
    ).toBeVisible();
    await expect(page.getByText("09:30")).toHaveCount(0);
  });
});
