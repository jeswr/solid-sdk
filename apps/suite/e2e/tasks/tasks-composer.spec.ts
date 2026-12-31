// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY GPT-6.3 Astra

import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { DataFactory, parse } from "../../src/apps/tasks/lib/model/rdf";
import { TaskStore } from "../../src/apps/tasks/lib/model/store";
import { TaskItem } from "../../src/apps/tasks/lib/model/task";
import { TaskTracker } from "../../src/apps/tasks/lib/model/tracker";
import { DEMO_WEBID } from "../../src/lib/demo-pod/constants";
import { encodeRef } from "../../src/lib/refs";
import { seedDemoSession } from "../demo-session";
import { editSavedPod, savedPod } from "../demo-storage";
import { historySettled } from "../history";
import { importSampleMailbox, openThread } from "../mail/helpers";

const root = "https://alice.demo.pod/";
const inbox = `${root}tasks/projects/inbox.ttl`;
const home = `${root}tasks/projects/home.ttl`;
const placeholder = "Add a task… e.g. Pay rent Friday 5pm p2";
test.use({ locale: "en-GB", timezoneId: "Europe/London" });
test.beforeEach(async ({ page }) => {
  await page.route("**/__composer-reset", (route) =>
    route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Reset</title>" }),
  );
  await page.goto("/__composer-reset");
  await page.evaluate(async () => {
    localStorage.clear();
    sessionStorage.clear();
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.deleteDatabase("solid-suite-demo");
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error("Demo database deletion blocked"));
    });
  });
  await page.unroute("**/__composer-reset");
  // Tasks sits behind the session guard: start with the demo account remembered.
  await seedDemoSession(page);
});
async function accessible(page: Page) {
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(
    violations.filter(
      (violation) => violation.impact === "serious" || violation.impact === "critical",
    ),
  ).toEqual([]);
  expect(await page.locator("body").evaluate((body) => body.scrollWidth <= innerWidth)).toBe(true);
}
async function readTasks(page: Page, project = inbox) {
  const pod = await savedPod(page);
  const container = project.replace(/\.ttl$/, "/");
  const resources = pod
    .snapshot()
    .resources.filter(([url]) => url.startsWith(container) && url.endsWith(".ttl"));
  return Promise.all(
    resources.map(async ([url]) => {
      const response = await pod.fetch(url);
      expect(response.ok).toBe(true);
      return new TaskItem(`${url}#it`, await parse(url, await response.text()), DataFactory);
    }),
  );
}
async function openInbox(page: Page) {
  await page.goto("/tasks/inbox");
  await expect(
    page.getByRole("heading", { name: "Your Inbox is empty", exact: true }),
  ).toBeVisible();
  await page.keyboard.press("q");
  const input = page.getByPlaceholder(placeholder, { exact: true });
  await expect(input).toBeFocused();
  await expect(page.locator(".tsk-project-empty")).toBeHidden();
  if ((page.viewportSize()?.width ?? 1280) < 768)
    await expect(page.locator('[data-slot="sheet-content"]')).toBeVisible();
  return input;
}

test("a second Mail suggestion keeps my first task edits when tab storage is full", async ({
  page,
}) => {
  await importSampleMailbox(page);
  const garden = await page
    .locator("tr[data-thread]")
    .filter({ hasText: "Saturday at the garden" })
    .getAttribute("data-thread");
  if (!garden) throw new Error("Missing second message");
  const title = page.getByPlaceholder(placeholder, { exact: true });
  const description = page.getByRole("textbox", { name: "Description", exact: true });
  const suggest = async () => {
    await page.getByRole("button", { name: "More about this message", exact: true }).last().click();
    await page.getByRole("menuitem", { name: "Add to Tasks", exact: true }).click();
    await expect(page).toHaveURL(/\/tasks\/inbox$/);
    await expect(description).toHaveValue(/^From this email:/);
  };
  await openThread(page, "Dinner on Friday?");
  await suggest();
  await title.fill("Confirm dinner plans");
  await description.fill("Ask Jo about the train");
  await expect
    .poll(() => page.evaluate(() => Object.values(sessionStorage).join(" ")))
    .toContain("Ask Jo about the train");

  // Quota failures still allow reads and removals. Mail can hand over its
  // one-use reference, but Tasks cannot move an earlier draft to another key.
  await page.addInitScript(() => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (this === sessionStorage && key.startsWith("suite.tasks.draft."))
        throw new DOMException("Storage full", "QuotaExceededError");
      write.call(this, key, value);
    };
  });
  await page.goto(`/mail/t/${encodeRef(garden)}`);
  await suggest();
  await expect(title).toHaveValue(/Saturday at the garden/);
  await title.press("Escape");
  await page.getByRole("alertdialog").getByRole("button", { name: "Discard", exact: true }).click();
  await expect(title).toBeHidden();
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Your Inbox is empty", exact: true }),
  ).toBeVisible();
  await page.keyboard.press("q");
  await expect(title).toHaveValue("Confirm dinner plans");
  await expect(description).toHaveValue("Ask Jo about the train");
  await title.press("Enter");
  await expect(title).toHaveValue("");
  await expect
    .poll(async () => (await readTasks(page)).map((task) => [task.title, task.description]))
    .toEqual([["Confirm dinner plans", "Ask Jo about the train"]]);
});

test("scenario 1: parses quick add, creates Home and its label before saving, then restores the Inbox context", async ({
  page,
}) => {
  const input = await openInbox(page);
  await input.fill("Pay rent tomorrow 5pm #Home @bills p2");
  const chips = page.getByRole("group", { name: "Task properties" });
  for (const label of ["Due Tomorrow 17:00", "@bills", "P2"])
    await expect(chips.getByText(label, { exact: true })).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Project", exact: true })).toContainText(
    "Create project 'Home'",
  );
  // The words it understood are marked in the title itself.
  await expect(page.locator(".tsk-title-highlight mark")).toHaveText([
    "tomorrow 5pm",
    "#Home",
    "@bills",
    "p2",
  ]);
  await accessible(page);
  await input.press("Enter");
  await expect(input).toHaveValue("");
  await expect(input).toBeFocused();
  await expect(
    page.locator("[data-sonner-toast]").filter({ hasText: "Added to Home" }),
  ).toBeVisible();
  await expect.poll(async () => (await readTasks(page, home)).length).toBe(1);
  const [task] = await readTasks(page, home);
  expect(task?.title).toBe("Pay rent");
  expect(task?.priority).toBe("medium");
  expect(task?.project).toBe(`${home}#this`);
  expect(task?.allDay).toBeUndefined();
  expect(task?.dueDate?.getUTCHours()).toBe(17);
  const pod = await savedPod(page);
  const response = await pod.fetch(home);
  const tracker = new TaskTracker(
    `${home}#this`,
    await parse(home, await response.text()),
    DataFactory,
  );
  const label = tracker.labels.find((label) => label.name === "bills");
  expect(label?.id).toBe(`${home}#label-bills`);
  expect(task?.types.has(label?.id ?? "missing")).toBe(true);
  expect(await readTasks(page)).toHaveLength(0);
  // The desktop sidebar stays beside the composer; on a phone it is a closed drawer.
  if ((page.viewportSize()?.width ?? 1280) >= 1024) {
    const side = page.locator(".suite-sidebar-slot");
    // An empty list shows no number.
    await expect(side.locator('a[href="/tasks/inbox"]')).toHaveText("Inbox");
    await expect(side.locator(`a[href="/tasks/p/${encodeRef(home)}"]`)).toContainText("1");
  }
  await input.fill("Buy milk today p1");
  await input.press("Enter");
  await expect(input).toHaveValue("");
  expect(await readTasks(page, home)).toHaveLength(1);
  const [next] = await readTasks(page);
  expect(next?.title).toBe("Buy milk");
  expect(next?.priority).toBe("high");
  expect(next?.project).toBe(`${inbox}#this`);
  expect(next?.types.has(`${inbox}#label-bills`)).toBe(false);
  await input.press("Escape");
  await historySettled(page);
  await page.goto(`/tasks/p/${encodeRef(home)}`);
  await expect(page.getByRole("link", { name: "Pay rent", exact: true })).toBeVisible();
  await accessible(page);
});

test("correcting a pasted list keeps the task I was writing", async ({ page }) => {
  const input = await openInbox(page);
  const description = page.getByRole("textbox", { name: "Description", exact: true });
  const list = page.getByRole("textbox", { name: "Pasted tasks", exact: true });
  await input.fill("Ring Jo tomorrow p1");
  await description.fill("About the train");
  await input.evaluate((element) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", "Pack\n  tomorrow\nLeave");
    element.dispatchEvent(
      new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData }),
    );
  });
  await expect(list).toHaveValue("Pack\n  tomorrow\nLeave");
  await expect(input).toHaveValue("Ring Jo tomorrow p1");
  await expect(page.getByText(/Every task needs a title/)).toBeVisible();
  await list.fill("Pack\n  Shirts p1\nLeave");
  await page.getByRole("button", { name: "Add pasted tasks" }).click();
  await expect(list).toHaveCount(0);
  await expect(input).toHaveValue("Ring Jo tomorrow p1");
  await expect(description).toHaveValue("About the train");
  await input.press("Enter");
  await expect(input).toHaveValue("");
  await expect.poll(async () => (await readTasks(page)).length).toBe(4);
  const tasks = await readTasks(page);
  expect(tasks.find((task) => task.title === "Ring Jo")?.description).toBe("About the train");
  const pack = tasks.find((task) => task.title === "Pack");
  expect(pack?.id).toBeTruthy();
  expect(tasks.find((task) => task.title === "Shirts")?.parent).toBe(pack?.id);
  await accessible(page);
});

test("one notice for a pasted list of assignments", async ({ page }) => {
  await page.goto("/tasks/inbox");
  await expect(page.getByRole("heading", { name: "Your Inbox is empty" })).toBeVisible();
  const pod = await savedPod(page);
  const store = new TaskStore({
    webId: DEMO_WEBID,
    storage: root,
    fetch: pod.fetch,
    typeIndex: false,
  });
  const bob = "https://bob.example/profile#me";
  await store.updateProject(await store.readProject(inbox), (tracker) =>
    tracker.setGroupMembers([DEMO_WEBID, bob]),
  );
  await editSavedPod(page, () => pod.snapshot());
  const input = await openInbox(page);
  await input.evaluate((element) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", "Dig +bob.example\nPlant +bob.example\nWater +bob.example");
    element.dispatchEvent(
      new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData }),
    );
  });
  const notices = page.locator("[data-sonner-toast]").filter({ hasText: "bob.example" });
  await expect(notices).toHaveText(["bob.example will see these tasks when they open Inbox"]);
  await expect
    .poll(async () => (await readTasks(page)).map(({ assignee }) => assignee))
    .toEqual([bob, bob, bob]);
  await expect(input).toBeFocused();
});

test("scenario 13: confirms seven tasks including two children and writes parent links in order", async ({
  page,
}) => {
  const input = await openInbox(page);
  await input.evaluate((element) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData(
      "text/plain",
      "Parent tomorrow\n  Child one p1\n\tChild two @bills\nTask four\nTask five\nTask six\nTask seven",
    );
    element.dispatchEvent(
      new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData }),
    );
  });
  const confirmation = page.getByRole("alertdialog", { name: "Add 7 tasks?", exact: true });
  await expect(confirmation).toBeVisible();
  expect(await readTasks(page)).toHaveLength(0);
  await accessible(page);
  await confirmation.getByRole("button", { name: "Add tasks", exact: true }).click();
  await expect.poll(async () => (await readTasks(page)).length).toBe(7);
  const tasks = await readTasks(page);
  const parent = tasks.find((task) => task.title === "Parent");
  expect(
    tasks
      .filter((task) => task.parent === parent?.id)
      .map((task) => task.title)
      .sort(),
  ).toEqual(["Child one", "Child two"]);
  expect(tasks.find((task) => task.title === "Child one")?.priority).toBe("high");
  expect(tasks.find((task) => task.title === "Child two")?.types.has(`${inbox}#label-bills`)).toBe(
    true,
  );
  await expect(input).toBeFocused();
  await input.press("Escape");
  await expect(page.getByRole("link", { name: "Child one", exact: true })).toBeVisible();
  await accessible(page);
});

test("removing a chip preserves literal text, and Escape asks before discarding", async ({
  page,
}) => {
  const input = await openInbox(page);
  await input.fill("Call tomorrow p1");
  await page.getByRole("button", { name: "Remove Due Tomorrow", exact: true }).click();
  await expect(page.getByRole("button", { name: "Remove Due Tomorrow", exact: true })).toBeHidden();
  await expect(input).toHaveValue("Call tomorrow p1");
  await input.press("End");
  await input.press("!");
  await input.press("Backspace");
  await expect(page.getByRole("button", { name: "Remove Due Tomorrow", exact: true })).toBeHidden();
  await input.press("Enter");
  await expect(input).toHaveValue("");
  expect((await readTasks(page))[0]?.title).toBe("Call tomorrow");
  expect((await readTasks(page))[0]?.dueDate).toBeUndefined();
  await input.fill("Unsaved task");
  await input.press("Escape");
  const discard = page.getByRole("alertdialog", { name: "Discard task?", exact: true });
  await expect(discard).toBeVisible();
  await accessible(page);
  await discard.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(input).toHaveValue("Unsaved task");
  await input.press("Escape");
  await discard.getByRole("button", { name: "Discard", exact: true }).click();
  await expect(input).toBeHidden();
});

test("date presets, priority and reminders mirror chips; Today opens a responsive Inbox composer", async ({
  page,
}) => {
  await page.goto("/tasks/today");
  await expect(page.getByRole("heading", { name: "Nothing due today", exact: true })).toBeVisible();
  await page.keyboard.press("q");
  const dialog = page.getByRole("dialog", { name: "Add task", exact: true });
  await expect(dialog).toBeVisible();
  await expect(page.getByRole("button", { name: "Remove Due Today", exact: true })).toBeVisible();
  const input = page.getByPlaceholder(placeholder);
  await input.fill("Today task");
  await page.getByRole("button", { name: "Due Today", exact: true }).click();
  await page.getByRole("button", { name: "Tomorrow", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Remove Due Tomorrow", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Priority P4", exact: true }).click();
  await page.getByRole("menuitemradio", { name: "P2", exact: true }).click();
  await page.getByRole("button", { name: "Reminder", exact: true }).click();
  await page.getByRole("menuitemradio", { name: "On the day at 09:00", exact: true }).click();
  await accessible(page);
  await input.press("Enter");
  await expect(input).toHaveValue("");
  const [task] = await readTasks(page);
  expect(task?.priority).toBe("medium");
  expect(task?.allDay).toBeTruthy();
  expect(task?.reminders[0]?.offset).toBe("PT9H");
  await input.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL("/tasks/today");
  await accessible(page);
});

test("sidebar and shell create keep the current view; a small paste saves without confirmation", async ({
  page,
}) => {
  await page.goto("/tasks/completed");
  await expect(
    page.getByRole("heading", { name: "Nothing completed yet", exact: true }),
  ).toBeVisible();
  if ((page.viewportSize()?.width ?? 1280) < 1024)
    await page.getByRole("button", { name: "Toggle sidebar", exact: true }).click();
  const nav = page.getByRole("navigation", { name: "Tasks", exact: true });
  await nav.getByRole("button", { name: "New task", exact: true }).click();
  const input = page.getByPlaceholder(placeholder);
  await expect(input).toBeFocused();
  await expect(page).toHaveURL("/tasks/completed");
  // On a phone the drawer closes as the composer opens.
  if ((page.viewportSize()?.width ?? 1280) < 1024) await expect(nav).toBeHidden();
  await input.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.keyboard.press("c");
  await expect(input).toBeFocused();
  await input.fill("Manual labels");
  await page.getByRole("button", { name: "Labels", exact: true }).click();
  await page.getByRole("textbox", { name: "New label", exact: true }).fill("shopping");
  await page.getByRole("button", { name: "Create label", exact: true }).click();
  // At 375 the bottom-sheet composer flips the popover above its trigger, over the input, so
  // dismiss it from the keyboard rather than by clicking through it.
  await page.keyboard.press("Escape");
  await expect(page.getByRole("textbox", { name: "New label", exact: true })).toBeHidden();
  await expect(page.getByRole("dialog", { name: "Add task", exact: true })).toBeVisible();
  await input.click();
  await expect(page.getByRole("button", { name: "Remove @shopping", exact: true })).toBeVisible();
  await input.press("Enter");
  await expect(input).toHaveValue("");
  expect((await readTasks(page))[0]?.types.has(`${inbox}#label-shopping`)).toBe(true);
  await input.evaluate((element) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", "Second\n  Third");
    element.dispatchEvent(
      new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData }),
    );
  });
  await expect(page.getByRole("alertdialog")).toBeHidden();
  await expect.poll(async () => (await readTasks(page)).length).toBe(3);
  await expect(input).toBeFocused();
  await input.press("Escape");
  await accessible(page);
});
