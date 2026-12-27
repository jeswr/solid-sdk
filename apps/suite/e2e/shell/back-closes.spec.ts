// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
// Back on a phone closes what is open on top. Only a real browser shows this: jsdom has no
// Navigation API, and runs the `popstate` listeners of `window` in another order.
import { devices, expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";
import { historySettled } from "../history";

const { isMobile, hasTouch } = devices["Pixel 7"];
test.use({ isMobile, hasTouch });
test.beforeEach(({ page }, info) => {
  test.skip(info.project.name !== "375-light", "One phone width is enough");
  return seedDemoSession(page);
});

const button = (page: Page, name: string | RegExp) =>
  page.getByRole("button", { name }).filter({ visible: true }).first();
/** Everything that is open over the page. */
const open = (page: Page) =>
  page.locator(
    ':is([role="dialog"], [role="alertdialog"], [role="menu"]):not([data-state="closed"]):visible',
  );
/** Opens `path` with another page of the suite behind it. */
async function visit(page: Page, path: string) {
  await page.goto("/connect");
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
  await page.goto(path);
}

const CASES: [string, string, (page: Page) => Promise<void>][] = [
  ["Media's form", "/media", (page) => button(page, /^Add/).tap()],
  ["Drive's New menu", "/drive", (page) => button(page, /^New$/).tap()],
  ["a new recipe", "/recipes", (page) => button(page, "New recipe").tap()],
  ["a new trip", "/trips", (page) => button(page, "New trip").tap()],
  ["a new visit", "/places", (page) => button(page, "New visit").tap()],
  ["a new event", "/events", (page) => button(page, "New event").tap()],
  ["Journal's editor", "/journal", (page) => button(page, "New entry").tap()],
  ["Health's form", "/health", (page) => button(page, /^Add/).tap()],
  [
    "Calendar's date picker",
    "/calendar",
    (page) => page.locator('button[aria-haspopup="dialog"]:visible').first().tap(),
  ],
  [
    "a task's menu",
    "/tasks/inbox",
    (page) => page.locator('main [aria-haspopup="menu"]:visible').nth(1).tap(),
  ],
  ["the account menu", "/home", (page) => button(page, /account/i).tap()],
  ["the app launcher", "/home", (page) => button(page, "More").tap()],
  ["Home's add menu", "/home", (page) => button(page, "Add").tap()],
  ["search", "/home", (page) => button(page, /^Search/).tap()],
];
for (const [what, path, press] of CASES)
  test(`Back closes ${what} and stays on the page`, async ({ page }) => {
    await visit(page, path);
    await press(page);
    await expect(open(page).first()).toBeVisible();
    await page.evaluate(() => history.back());
    await expect(open(page)).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp(`${path}(/|$)`));
    // Closed in another way it leaves nothing behind: Back leaves the page at once.
    await press(page);
    await expect(open(page).first()).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(open(page)).toHaveCount(0);
    await page.goBack();
    await expect(page).toHaveURL(/\/connect$/);
  });

test("Back closes a new list in Notes and keeps it", async ({ page }) => {
  await visit(page, "/notes");
  await button(page, "New list").tap();
  await page.getByRole("textbox", { name: "List item 1", exact: true }).fill("Oat milk");
  await page.evaluate(() => history.back());
  await expect(page.getByRole("textbox", { name: "List item 1", exact: true })).toBeHidden();
  await expect(page.getByText("Oat milk", { exact: true }).first()).toBeVisible();
  await expect(page).toHaveURL(/\/notes$/);
});

test("Back asks before typed text is lost, and a second Back keeps it", async ({ page }) => {
  await visit(page, "/media");
  await button(page, /^Add/).tap();
  const title = page.getByLabel("Title", { exact: true });
  await title.fill("Winter Kitchen");
  const question = page.getByRole("alert").filter({ hasText: "Discard what you entered?" });
  await page.evaluate(() => history.back());
  await expect(question).toBeVisible();
  await page.evaluate(() => history.back());
  await expect(question).toBeHidden();
  await expect(title).toHaveValue("Winter Kitchen");
  await page.evaluate(() => history.back());
  await question.getByRole("button", { name: "Discard" }).tap();
  await expect(open(page)).toHaveCount(0);
  await expect(page).toHaveURL(/\/media$/);
});

test("Back from Home's expense asks about a typed amount and keeps it until discarded", async ({
  page,
}) => {
  const native: string[] = [];
  page.on("dialog", async (dialog) => {
    native.push(dialog.type());
    await dialog.dismiss();
  });
  await visit(page, "/home");
  const amount = page
    .getByRole("dialog", { name: "Add transaction" })
    .getByLabel("Amount (GBP)", { exact: true });
  const add = async () => {
    await button(page, /^Add$/).tap();
    await page.getByRole("menuitem", { name: "Expense" }).tap();
    await expect(amount).toBeFocused();
  };
  // With no changes the shortcut takes one step back to Home.
  await add();
  await page.evaluate(() => history.back());
  await expect(page).toHaveURL(/\/home$/);
  await historySettled(page);
  await add();
  await amount.fill("12.34");
  const question = page.getByRole("alertdialog", { name: "Discard this transaction?" });
  await page.evaluate(() => history.back());
  await expect(question).toBeVisible();
  await page.evaluate(() => history.back());
  await expect(question).toBeHidden();
  await expect(amount).toHaveValue("12.34");
  await page.evaluate(() => history.back());
  await question.getByRole("button", { name: "Discard", exact: true }).tap();
  await expect(open(page)).toHaveCount(0);
  await historySettled(page);
  await page.goBack();
  await expect(page).toHaveURL(/\/home$/);
  expect(native).toEqual([]);
});

test("a link inside a menu leaves one step back to the page", async ({ page }) => {
  await visit(page, "/home");
  await button(page, /account/i).tap();
  await page
    .getByRole("dialog")
    .getByRole("link", { name: /settings/i })
    .first()
    .tap();
  await expect(page).toHaveURL(/\/settings/);
  await page.goBack();
  await expect(page).toHaveURL(/\/home$/);
  await expect(open(page)).toHaveCount(0);
  await page.goBack();
  await expect(page).toHaveURL(/\/connect$/);
});
