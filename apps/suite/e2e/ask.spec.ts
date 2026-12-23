// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.5
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { seedDemoSession } from "./demo-session";

test.beforeEach(({ page }) => seedDemoSession(page));
test("asks the demo pod, follows citations and handles scoped empty retrieval accessibly", async ({
  page,
}) => {
  const calls: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === "/api/ask") calls.push(request.url());
  });
  await page.goto("/ask");
  const question = page.getByRole("textbox", { name: "Your question", exact: true });
  await expect(question).toBeVisible({ timeout: 45000 });
  // No model is configured: there is no AI switch, only the extract-only notice.
  await expect(
    page.getByText("Answers are extracts from your pod. Nothing leaves your browser.", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(page.getByRole("switch")).toHaveCount(0);
  await question.fill("When does my passport expire?");
  await question.press("Enter");
  const answer = page.getByRole("region", { name: "Answer", exact: true });
  await expect(answer).toContainText("18 September 2028");
  const citation = answer.getByRole("link", { name: /Source \d+: Passport renewal/ });
  await expect(citation).toHaveAttribute("href", /^\/notes\/n\//);
  await page.getByText("Which data was used", { exact: true }).click();
  await expect(page.getByText("Nothing left your browser.", { exact: false })).toBeVisible();
  await expect(
    page.getByRole("link", { name: /Open raw resource\s*: Passport renewal/ }),
  ).toHaveAttribute("href", /ask-sample-passport\.ttl#it$/);
  await expect(
    page
      .getByRole("group", { name: "Search scope" })
      .getByRole("button", { name: "Notes", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("group", { name: "Search scope" })
    .getByRole("button", { name: "Notes", exact: true })
    .click();
  // Changing the scope re-asks the question that is on screen.
  await expect(answer).toContainText("18 September 2028");
  await expect(
    page
      .getByRole("region", { name: /^Sources/ })
      .getByText("Notes", { exact: true })
      .first(),
  ).toBeVisible();
  await question.fill("What did I agree with Dana about the garden?");
  await question.press("Enter");
  await expect(answer).toContainText("lavender");
  await question.fill("unicorn astrophysics");
  await question.press("Enter");
  await expect(
    page.getByRole("heading", { name: "Nothing in your pod matches; try other words" }),
  ).toBeVisible();
  await page
    .getByRole("group", { name: "Search scope" })
    .getByRole("button", { name: "All apps" })
    .click();
  await question.fill("passport");
  await question.press("Enter");
  await expect(answer).toContainText("2028");
  const audit = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
    .analyze();
  expect(audit.violations).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(calls).toEqual([]);
  const destination = await citation.getAttribute("href");
  expect(destination).toBeTruthy();
  await citation.click();
  await expect(page.getByRole("textbox", { name: "Note title", exact: true })).toHaveValue(
    "Passport renewal",
  );
  await expect(page).toHaveURL(
    new RegExp((destination as string).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
  );
});
