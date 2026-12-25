// AUTHORED-BY Claude Opus 5.6
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { createRoom, resetChatDemo } from "./helpers";

test.use({ locale: "en", storageState: { cookies: [], origins: [] } });
test.beforeEach(async ({ page }) => {
  await resetChatDemo(page);
  await createRoom(page);
});

const poll = (page: Page, question: string) => page.getByRole("region", { name: question });
const answer = (page: Page, name: string) =>
  page.getByRole("button", { name: new RegExp(`^${name}, `) });
async function ask(page: Page, question: string, answers: string[], several = false) {
  await page.getByRole("button", { name: "Create poll", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Create poll", exact: true });
  await dialog.getByRole("textbox", { name: "Question", exact: true }).fill(question);
  for (const [index, text] of answers.entries()) {
    if (index > 1) await dialog.getByRole("button", { name: "Add answer", exact: true }).click();
    await dialog.getByRole("textbox", { name: `Answer ${index + 1}`, exact: true }).fill(text);
  }
  if (several) await dialog.getByRole("switch", { name: "Allow several answers" }).click();
  await dialog.getByRole("button", { name: "Create", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(poll(page, question)).toBeVisible();
}

test("a poll is asked, voted in, changed and closed, and is still there after a reload", async ({
  page,
}) => {
  await ask(page, "Where do we meet?", ["Library", "Café", "Park"]);
  await expect(poll(page, "Where do we meet?")).toContainText("Choose one");
  await answer(page, "Library").click();
  await expect(answer(page, "Library")).toHaveAccessibleName("Library, 1 vote, including yours");
  await answer(page, "Park").click();
  await expect(answer(page, "Library")).toHaveAccessibleName("Library, 0 votes");
  await expect(answer(page, "Park")).toHaveAttribute("aria-pressed", "true");

  await page.getByRole("button", { name: "View votes", exact: true }).click();
  const votes = page.getByRole("dialog", { name: "Votes", exact: true });
  await expect(votes.getByRole("region", { name: /^Park/ }).getByRole("listitem")).toHaveText([
    /You$/,
  ]);
  await page.keyboard.press("Escape");
  await expect(votes).toBeHidden();

  await expect
    .poll(async () => {
      await page.reload();
      await expect(answer(page, "Park")).toBeVisible({ timeout: 15_000 });
      return answer(page, "Park").getAttribute("aria-pressed");
    })
    .toBe("true");
  // The same answer again takes the vote back.
  await answer(page, "Park").click();
  await expect(poll(page, "Where do we meet?")).toContainText("No votes yet");

  await page.getByRole("button", { name: "Close poll", exact: true }).click();
  await expect(poll(page, "Where do we meet?")).toContainText("Poll closed");
  await expect(answer(page, "Park")).toBeDisabled();
});

test("several answers can be chosen where the poll allows it", async ({ page }) => {
  await ask(page, "What do you bring?", ["Bread", "Cheese"], true);
  await answer(page, "Bread").click();
  await answer(page, "Cheese").click();
  await expect(answer(page, "Bread")).toHaveAttribute("aria-pressed", "true");
  await expect(answer(page, "Cheese")).toHaveAttribute("aria-pressed", "true");
  await expect(poll(page, "What do you bring?")).toContainText("1 person voted");
});

test("a poll that is not complete says what is missing, and keeps what was written", async ({
  page,
}) => {
  const words = page.getByRole("textbox", { name: "Message", exact: true });
  await page.getByRole("button", { name: "Create poll", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Create poll", exact: true });
  await dialog.getByRole("textbox", { name: "Question", exact: true }).fill("Tea?");
  await dialog.getByRole("textbox", { name: "Answer 1", exact: true }).fill("Yes");
  await page.keyboard.press("Enter");
  await expect(dialog.getByRole("alert")).toHaveText("Give at least two answers.");
  const { violations } = await new AxeBuilder({ page }).include('[role="dialog"]').analyze();
  expect(violations).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(words).toHaveValue("");
  await page.getByRole("button", { name: "Create poll", exact: true }).click();
  await expect(dialog.getByRole("textbox", { name: "Question", exact: true })).toHaveValue("Tea?");
});

test("a poll has no Edit, can be deleted, and passes the accessibility checks", async ({
  page,
}) => {
  await ask(page, "Red or blue?", ["Red", "Blue"]);
  await answer(page, "Red").click();
  const { violations } = await new AxeBuilder({ page }).include(".chat-poll").analyze();
  expect(violations).toEqual([]);
  const article = page.getByRole("article").filter({ has: poll(page, "Red or blue?") });
  await article.hover();
  await article.getByRole("button", { name: "Message actions", exact: true }).click();
  await expect(page.getByRole("menuitem", { name: "Edit", exact: true })).toHaveCount(0);
  await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: /^Delete/ })
    .click();
  await expect(page.getByText("Message deleted", { exact: true })).toBeVisible();
  await expect(poll(page, "Red or blue?")).toHaveCount(0);
});
