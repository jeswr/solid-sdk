// AUTHORED-BY Claude Opus 5.6
// Browser Back with unsaved work. Only a real browser shows this: Chromium runs the `popstate`
// listeners of `window` in the order they were added, while jsdom runs capturing ones first.
import { expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "./demo-session";

test.beforeEach(({ page }) => seedDemoSession(page));

/** Opens an item from its list, so that Back has a page of the suite to return to. */
async function openItem(page: Page) {
  await page.goto("/home/socials");
  await page.getByRole("link", { name: "Pax Orchard", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Pax Orchard" })).toBeVisible();
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const name = page.getByLabel("Name (required)", { exact: true });
  await expect(name).toBeVisible();
  const questions: string[] = [];
  const answers: boolean[] = [];
  page.on("dialog", async (dialog) => {
    questions.push(dialog.message());
    if (answers.shift()) await dialog.accept();
    else await dialog.dismiss();
  });
  return { name, questions, answers, address: page.url() };
}
const list = (page: Page) => page.getByRole("link", { name: "Pax Orchard", exact: true });

test("Back asks while an edit is unsaved: staying keeps the text, leaving goes back", async ({
  page,
}) => {
  const { name, questions, answers, address } = await openItem(page);
  await name.fill("Pax Meadow");
  answers.push(false, false, true);
  for (const asked of [1, 2]) {
    await page.goBack();
    await expect.poll(() => questions.length).toBe(asked);
    await expect(page).toHaveURL(address);
    await expect(name).toHaveValue("Pax Meadow");
  }
  expect(questions[0]).toBe("Leave without saving your changes?");
  // The page still works after staying.
  await name.fill("Pax Meadows");
  await page.goBack();
  await expect(page).toHaveURL(/\/home\/socials$/);
  await expect(list(page)).toBeVisible();
  expect(questions).toHaveLength(3);
});

/** With one page of the suite behind this one, the second Back would leave the site. */
for (const behind of [1, 2])
  test(`two quick Backs answered with stay keep the address and the text (${behind} behind)`, async ({
    page,
  }) => {
    if (behind === 2) {
      await page.goto("/home");
      await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
    }
    const { name, questions, address } = await openItem(page);
    await name.fill("Pax Meadow");
    await page.evaluate(() => {
      history.back();
      history.back();
    });
    await expect.poll(() => questions.length).toBeGreaterThan(0);
    await expect(page).toHaveURL(address);
    // And it stays there: a late event does not move the address again.
    await page.waitForTimeout(1_200);
    expect(page.url()).toBe(address);
    await expect(name).toHaveValue("Pax Meadow");
  });

test("Back and Forward ask nothing while nothing is unsaved", async ({ page }) => {
  const { name, questions, address } = await openItem(page);
  await name.fill("Pax Meadow");
  await name.fill("Pax Orchard");
  await page.goBack();
  await expect(list(page)).toBeVisible();
  await page.goForward();
  await expect(page).toHaveURL(address);
  await expect(page.getByRole("heading", { level: 1, name: "Pax Orchard" })).toBeVisible();
  expect(questions).toEqual([]);
});

test("a move within the page asks nothing and keeps the edit", async ({ page }) => {
  const { name, questions, address } = await openItem(page);
  await name.fill("Pax Meadow");
  await page.evaluate(() => {
    window.location.hash = "details";
  });
  await expect(page).toHaveURL(`${address}#details`);
  await page.goBack();
  await expect(page).toHaveURL(address);
  await expect(name).toHaveValue("Pax Meadow");
  expect(questions).toEqual([]);
});
