// AUTHORED-BY Codex GPT-6
import { expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";

/** Let the local web server deliver a cold page while the demo pod has no connection. */
async function connected(page: Page, online: boolean) {
  await page.evaluate((online) => {
    sessionStorage.setItem("phone-no-network", online ? "0" : "1");
    dispatchEvent(new Event(online ? "online" : "offline"));
  }, online);
}

test.beforeEach(async ({ page }) => {
  await seedDemoSession(page);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "onLine", {
      get: () => sessionStorage.getItem("phone-no-network") !== "1",
    });
  });
});

const waiting = (page: Page, count = 1) =>
  page.getByRole("button", {
    name: `Offline, ${count} ${count === 1 ? "change" : "changes"} waiting`,
    exact: true,
  });
const settled = async (page: Page) => {
  await connected(page, true);
  await expect(page.locator(".suite-offline-pill")).toHaveCount(0);
};

async function journalEntry(page: Page, title: string, words: string) {
  await page.getByRole("button", { name: "New entry", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "New entry", exact: true });
  await editor.getByLabel("Your words").fill(words);
  await editor.getByLabel("Title (optional)").fill(title);
  await editor.getByRole("button", { name: "Save entry", exact: true }).click();
  await expect(editor).toBeHidden();
  await expect(page.locator(".jn-saving")).toHaveText("");
}

test("a private journal entry survives a cold start and a second edit, then syncs once", async ({
  page,
}) => {
  await page.goto("/journal");
  await expect(page.locator(".jn-entry").first()).toBeVisible();
  await connected(page, false);
  const title = "Waiting for the ferry";
  const entry = page.getByRole("button", { name: title, exact: true });
  await journalEntry(page, title, "First words");
  await expect(waiting(page)).toBeVisible();
  await expect(page.locator(".jn-entry").filter({ has: entry })).toContainText("Waiting to sync");
  await page.reload();
  await entry.click();
  const reader = page.getByRole("dialog", { name: title });
  await expect(reader).toContainText("First words");
  await expect(reader.getByRole("button", { name: "Delete", exact: true })).toBeDisabled();
  await reader.getByRole("button", { name: "Edit entry" }).click();
  const editor = page.getByRole("dialog", { name: "Edit entry", exact: true });
  await editor.getByLabel("Your words").fill("Second thoughts over the water");
  await editor.getByRole("button", { name: "Save entry", exact: true }).click();
  await expect(waiting(page, 2)).toBeVisible();
  await waiting(page, 2).click();
  const sheet = page.getByRole("dialog", { name: "Sync status" });
  await expect(sheet.getByText("Journal entry", { exact: true })).toHaveCount(2);
  await expect(sheet).not.toContainText(title);
  await page.keyboard.press("Escape");
  await page.goto("/settings/offline");
  await expect(waiting(page, 2)).toBeVisible();
  await settled(page);
  await page.goto("/journal");
  await expect(entry).toHaveCount(1);
  await expect(page.locator(".jn-entry").filter({ has: entry })).toContainText(
    "Second thoughts over the water",
  );
  await expect(page.getByText("Waiting to sync", { exact: true })).toHaveCount(0);
});

test("Notes sends a saved capture on reconnect from a different app", async ({ page }) => {
  await page.goto("/notes");
  await expect(page.getByRole("heading", { name: "Notes you add appear here" })).toBeVisible();
  await connected(page, false);
  await page.getByRole("textbox", { name: "Take a note", exact: true }).click();
  await page.getByRole("textbox", { name: "Note title" }).fill("On the way home");
  await page.getByRole("textbox", { name: "Note text" }).fill("Remember the bread");
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await expect(waiting(page)).toBeVisible();
  await page.goto("/settings/offline");
  await expect(waiting(page)).toBeVisible();
  await settled(page);
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          Object.keys(localStorage).filter((key) => key.startsWith("suite.notes.capture-queue."))
            .length,
      ),
    )
    .toBe(0);
  await page.goto("/notes");
  const note = page.getByRole("article", { name: "On the way home", exact: true });
  await expect(note).toContainText("Remember the bread");
  await expect(note).toHaveAttribute("aria-busy", "false");
});

test("the first task can wait before this phone has ever opened the Inbox", async ({ page }) => {
  await page.goto("/settings/offline");
  await connected(page, false);
  await page.goto("/tasks/inbox");
  // It used to say "Your Inbox is empty", which nobody can know before the pod has answered.
  const unread = page.getByText("Can't reach your tasks");
  await expect(unread).toBeVisible();
  await page.keyboard.press("q");
  const title = page.getByRole("textbox", { name: "Task title", exact: true });
  await title.fill("Catch the first train");
  await title.press("Enter");
  await expect(title).toHaveValue("");
  await title.press("Escape");
  const train = page.locator("[data-tsk-row]").filter({ hasText: "Catch the first train" });
  await expect(train).toContainText("Waiting to sync");
  await expect(waiting(page)).toBeVisible();
  await page.reload();
  await expect(train).toContainText("Waiting to sync");
  await expect(unread).toBeVisible();
  await page.goto("/settings/offline");
  await expect(waiting(page)).toBeVisible();
  await settled(page);
  await page.goto("/tasks/inbox");
  await expect(train).toHaveCount(1);
  await expect(train).not.toContainText("Waiting to sync");
  await expect(unread).toBeHidden();
});

test("Tasks keeps a new task and a rename in order, and refuses permanent deletion offline", async ({
  page,
}) => {
  await page.goto("/tasks/inbox");
  await expect(page.getByRole("heading", { name: "Your Inbox is empty" })).toBeVisible();
  await connected(page, false);
  await page.keyboard.press("q");
  const title = page.getByRole("textbox", { name: "Task title", exact: true });
  await title.fill("Pack a lunch");
  await title.press("Enter");
  await expect(title).toHaveValue("");
  await title.press("Escape");
  const row = page.locator("[data-tsk-row]").filter({ hasText: "Pack a lunch" });
  await expect(row).toContainText("Waiting to sync");
  await row.press("F2");
  await title.fill("Pack a picnic");
  await title.press("Enter");
  const renamed = page.locator("[data-tsk-row]").filter({ hasText: "Pack a picnic" });
  await expect(waiting(page, 2)).toBeVisible();
  await renamed.press("Delete");
  await expect(page.getByText("Reconnect to delete tasks", { exact: true })).toBeVisible();
  await expect(renamed).toBeVisible();
  await page.reload();
  await expect(renamed).toContainText("Waiting to sync");
  await page.goto("/settings/offline");
  await expect(waiting(page, 2)).toBeVisible();
  await settled(page);
  await page.goto("/tasks/inbox");
  await expect(renamed).toBeVisible();
  await expect(renamed).not.toContainText("Waiting to sync");
  await expect(row).toHaveCount(0);
});

test("a signed-out person's queued entry stays on the device until they choose Discard", async ({
  page,
}) => {
  await page.goto("/journal");
  await expect(page.locator(".jn-entry").first()).toBeVisible();
  await connected(page, false);
  await journalEntry(page, "Private", "Keep this for me");
  await expect(waiting(page)).toBeVisible();
  await page.getByRole("button", { name: /^Account/ }).click();
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  const kept = page.getByText(/still waiting on this device/);
  await expect(kept).toBeVisible();
  const names = () =>
    page.evaluate(
      async () =>
        (await indexedDB.databases()).filter(({ name }) =>
          name?.startsWith("solid-offline-outbox:edits-"),
        ).length,
    );
  expect(await names()).toBe(1);
  await page.getByRole("button", { name: "Discard", exact: true }).click();
  await expect.poll(names).toBe(0);
});
