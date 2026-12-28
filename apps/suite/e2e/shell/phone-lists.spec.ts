// AUTHORED-BY Codex GPT-6
import { openJournal } from "@jeswr/solid-journal";
import { expect, type Page, test } from "@playwright/test";
import { DEMO_ROOT, DEMO_WEBID } from "../../src/lib/demo-pod/constants";
import { seedDemoSession } from "../demo-session";
import { savedPod } from "../demo-storage";
import { noSidewaysScroll } from "../fixtures/notes";
import { searchFor } from "../header-search";
import { historySettled } from "../history";

test.use({ hasTouch: true, isMobile: true, actionTimeout: 20_000 });
test.beforeEach(({ page }) => seedDemoSession(page));
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const deletion = (page: Page) => page.getByRole("menuitem", { name: "Delete", exact: true });

test("Tasks keeps the filter after a rename, a deletion and Undo", async ({ page }) => {
  await page.goto("/tasks/inbox");
  await expect(page.getByRole("heading", { name: "Your Inbox is empty" })).toBeVisible();
  await page.keyboard.press("q");
  const input = page.getByRole("textbox", { name: "Task title", exact: true });
  for (const title of ["Bring maps", "Buy groceries"]) {
    await input.fill(title);
    await input.press("Enter");
    await expect(input).toHaveValue("");
  }
  await input.press("Escape");
  await expect(input).toBeHidden();
  const rows = page.locator("[data-tsk-row]");
  await expect(rows).toHaveCount(2);
  await button(page, "Filter tasks (f)").tap();
  const filter = page.getByRole("searchbox", { name: "Filter tasks" });
  await filter.fill("maps");
  await expect(rows).toHaveCount(1);
  await rows.getByRole("link", { name: "Bring maps", exact: true }).tap();
  const task = page.locator(".tsk-detail");
  const title = task.getByRole("textbox", { name: "Task title", exact: true });
  await title.fill("Bring paper maps");
  await title.press("Enter");
  await expect(title).toHaveValue("Bring paper maps");
  await task.getByRole("button", { name: "Task actions" }).tap();
  await deletion(page).tap();
  await expect(task).toBeHidden();
  await expect(rows).toHaveCount(0);
  await page.getByText("Deleted 'Bring paper maps'", { exact: true }).waitFor();
  await button(page, "Undo").tap();
  await expect(rows).toHaveCount(1);
  await expect(filter).toHaveValue("maps");
  await expect(rows).toContainText("Bring paper maps");
  await noSidewaysScroll(page, "Restored task");
  await historySettled(page);
  await page.reload();
  await expect(rows.filter({ hasText: "Bring paper maps" })).toHaveCount(1);
});

test("Journal keeps the edited words and a private search through Delete and Undo", async ({
  page,
}) => {
  await page.goto("/journal");
  await expect(page.locator(".jn-entry").first()).toBeVisible();
  const title = "Crossing the river";
  const result = button(page, title);
  const words = page.getByLabel("Your words", { exact: true });
  await button(page, "New entry").tap();
  await words.fill("Waiting on the towpath");
  await page.getByLabel("Title (optional)").fill(title);
  await button(page, "Save entry").tap();
  await expect(result).toBeVisible();
  await expect(page.locator(".jn-saving")).toHaveText("");
  await historySettled(page);
  await searchFor(page, "Search your journal", "towpath");
  await expect(page.locator(".jn-entry")).toHaveCount(1);
  await result.tap();
  await button(page, "Edit entry").tap();
  await words.fill("Two swans by the towpath");
  await button(page, "Save entry").tap();
  await expect(page.locator(".jn-saving")).toHaveText("");
  await expect(page.locator(".jn-entry")).toContainText("Two swans");
  await historySettled(page);
  await result.tap();
  const reader = page.getByRole("dialog", { name: title });
  await expect(reader).toContainText("Two swans");
  await expect(page).not.toHaveURL(/swans|towpath|Crossing/);
  await reader.getByRole("button", { name: "Delete", exact: true }).tap();
  await expect(result).toHaveCount(0);
  await button(page, "Undo").tap();
  await expect(result).toHaveCount(1);
  await expect(page.locator(".jn-entry")).toHaveCount(1);
  await expect(page).toHaveURL(/\/journal$/);
  await noSidewaysScroll(page, "Restored journal entry");
  await historySettled(page);
  const pod = await savedPod(page);
  const journal = await openJournal(pod.fetch, DEMO_ROOT, DEMO_WEBID, { solidFixture: true });
  expect((await journal.list()).filter((item) => item.title === title)).toMatchObject([
    { text: "Two swans by the towpath" },
  ]);
  await page.reload();
  await expect(page.locator(".jn-entry").filter({ has: result })).toContainText("Two swans");
  await result.tap();
  await expect(reader).toContainText("Two swans by the towpath");
});

test("Home can edit a contact, find it again, delete it and put it back", async ({ page }) => {
  await page.goto("/home/socials");
  await page.getByRole("link", { name: "Pax Orchard", exact: true }).tap();
  await button(page, "Edit").tap();
  const name = "Pax Meadow";
  await page.getByLabel("Name (required)", { exact: true }).fill(name);
  await button(page, "Save").tap();
  const heading = page.getByRole("heading", { name, level: 1 });
  await expect(heading).toBeVisible();
  await button(page, "More item actions").tap();
  await deletion(page).tap();
  await expect(page).toHaveURL(/\/home\/socials$/);
  const pax = page.getByRole("link", { name, exact: true });
  await expect(page.getByText(`Deleted ${name}`, { exact: true })).toBeVisible();
  await expect(pax).toHaveCount(0);
  await button(page, "Undo").tap();
  await pax.tap();
  await expect(heading).toBeVisible();
  await expect(page.getByRole("main")).toContainText("legacy0@example.org");
  await noSidewaysScroll(page, "Home contact");
  await page.goto("/home");
  await searchFor(page, "Search", name);
  await expect(page.getByRole("main")).toContainText(name);
});
