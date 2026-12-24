// AUTHORED-BY Claude Opus 5.6
// Changes made without a connection, and what happens to them when someone else was faster.
import { type BrowserContext, expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";

test.use({ locale: "en-GB" });

/** One tab whose connection the test can drop, leaving the other tabs of the browser alone. */
async function tab(context: BrowserContext) {
  const page = await context.newPage();
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "onLine", {
      get: () => sessionStorage.getItem("tasks-offline") !== "1",
    });
  });
  await seedDemoSession(page);
  return page;
}
const connect = (page: Page, online: boolean) =>
  page.evaluate((online) => {
    if (online) sessionStorage.removeItem("tasks-offline");
    else sessionStorage.setItem("tasks-offline", "1");
    dispatchEvent(new Event(online ? "online" : "offline"));
  }, online);
const task = (page: Page, title: string) =>
  page.getByRole("main").getByRole("link", { name: title, exact: true });
async function openInbox(page: Page) {
  await page.goto("/tasks/inbox");
  await expect(page.getByRole("heading", { level: 1, name: "Inbox" })).toBeVisible();
}
async function add(page: Page, title: string) {
  await page.keyboard.press("q");
  const input = page.getByRole("textbox", { name: "Task title", exact: true });
  await input.fill(title);
  await input.press("Enter");
  await expect(input).toHaveValue("");
  await input.press("Escape");
  await expect(task(page, title)).toBeVisible();
}
const details = (page: Page) => page.locator(".tsk-detail");
async function rename(page: Page, from: string, to: string) {
  await task(page, from).click();
  const title = details(page).getByRole("textbox", { name: "Task title", exact: true });
  await title.fill(to);
  await title.press("Enter");
  await expect(task(page, to)).toBeVisible();
}
const waiting = (page: Page) => page.getByText(/changes? waiting/).first();

test("a task added and one completed offline reach the pod on reconnecting", async ({
  context,
}) => {
  const page = await tab(context);
  await openInbox(page);
  await add(page, "Water the beans");
  await connect(page, false);
  await add(page, "Order seed trays");
  await page.getByRole("checkbox", { name: "Complete 'Water the beans'" }).click();
  await expect(task(page, "Water the beans")).toHaveCount(0);
  // Closing the app offline must not lose either change.
  const elsewhere = await tab(context);
  await openInbox(elsewhere);
  await expect(task(elsewhere, "Water the beans")).toBeVisible();
  await expect(task(elsewhere, "Order seed trays")).toHaveCount(0);
  await connect(page, true);
  await expect(waiting(page)).toHaveCount(0);
  await elsewhere.reload();
  await expect(task(elsewhere, "Order seed trays")).toBeVisible();
  await expect(task(elsewhere, "Water the beans")).toHaveCount(0);
});

for (const [choice, kept] of [
  ["Keep mine", ["Book the big van"]],
  ["Keep theirs", ["Book two vans"]],
  ["Keep both", ["Book the big van (copy)", "Book two vans"]],
] as const)
  test(`an offline rename that meets someone else's asks which to keep: ${choice}`, async ({
    context,
  }) => {
    const page = await tab(context);
    await openInbox(page);
    await add(page, "Book the van");
    const elsewhere = await tab(context);
    await openInbox(elsewhere);
    await expect(task(elsewhere, "Book the van")).toBeVisible();
    await connect(page, false);
    await rename(page, "Book the van", "Book the big van");
    await rename(elsewhere, "Book the van", "Book two vans");
    await connect(page, true);
    const dialog = page.getByRole("dialog", { name: "This item changed somewhere else" });
    // Both versions are there to read before choosing.
    await expect(dialog).toContainText("Mine: 'Book the big van'. Theirs: 'Book two vans'.");
    await dialog.getByRole("button", { name: choice, exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(waiting(page)).toHaveCount(0);
    for (const at of [page, elsewhere]) {
      await openInbox(at);
      for (const title of kept) await expect(task(at, title)).toBeVisible();
      await expect(at.getByRole("main").getByRole("link", { name: /^Book / })).toHaveCount(
        kept.length,
      );
    }
  });

test("offline edits to different parts of a task and someone else's are both kept", async ({
  context,
}) => {
  const page = await tab(context);
  await openInbox(page);
  await add(page, "Prune the pear");
  const elsewhere = await tab(context);
  await openInbox(elsewhere);
  await task(elsewhere, "Prune the pear").click();
  await connect(page, false);
  await rename(page, "Prune the pear", "Prune the pear tree");
  const notes = details(elsewhere).getByRole("textbox", { name: "Description", exact: true });
  await notes.fill("Use the long ladder");
  await notes.blur();
  await expect(elsewhere.getByText(/Saving/)).toHaveCount(0);
  await connect(page, true);
  await expect(waiting(page)).toHaveCount(0);
  await openInbox(page);
  await task(page, "Prune the pear tree").click();
  await expect(
    details(page).getByRole("textbox", { name: "Description", exact: true }),
  ).toHaveValue("Use the long ladder");
});
