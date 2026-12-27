// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Fable 5.2

import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { DataFactory, parse } from "../../src/apps/tasks/lib/model/rdf";
import { type StoredProject, TaskStore } from "../../src/apps/tasks/lib/model/store";
import { TaskItem } from "../../src/apps/tasks/lib/model/task";
import { createDemoPod } from "../../src/lib/demo-pod/pod";
import { buildDemoSeed, DEMO_ROOT, DEMO_WEBID } from "../../src/lib/demo-pod/seed";
import { seedDemoSession } from "../demo-session";
import { savedPod } from "../demo-storage";

const now = new Date("2026-11-02T10:00:00Z");
test.use({ locale: "en-GB", timezoneId: "Europe/London" });
test.beforeEach(async ({ page }) => {
  await page.clock.install({ time: now });
  await page.clock.setFixedTime(now);
  await page.route("**/__views-reset", (route) =>
    route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Reset</title>" }),
  );
  await page.goto("/__views-reset");
  await page.evaluate(async () => {
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem("suite.tasks.prefs", JSON.stringify({ weekStart: "monday" }));
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.deleteDatabase("solid-suite-demo");
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error("Demo database deletion blocked"));
    });
  });
  await page.unroute("**/__views-reset");
  // Tasks sits behind the session guard: start with the demo account remembered.
  await seedDemoSession(page);
});
async function seed(
  page: Page,
  arrange: (store: TaskStore, inbox: StoredProject) => Promise<void>,
) {
  const pod = createDemoPod({
    root: DEMO_ROOT,
    seed: await buildDemoSeed(now.getTime(), { calendar: false }),
    now: () => now.getTime(),
  });
  const store = new TaskStore({
    storage: DEMO_ROOT,
    webId: DEMO_WEBID,
    fetch: pod.fetch,
    now: () => now,
    typeIndex: false,
    ensurePrivateTasksAccess: async () => true,
  });
  await arrange(store, await store.bootstrapInbox());
  const snapshot = pod.snapshot();
  await page.evaluate(
    async ({ root, data }) => {
      await new Promise<void>((resolve, reject) => {
        const request = indexedDB.open("solid-suite-demo", 1);
        request.onupgradeneeded = () => request.result.createObjectStore("pods");
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const transaction = db.transaction("pods", "readwrite");
          transaction.objectStore("pods").put(
            {
              revision: crypto.randomUUID(),
              snapshot: {
                ...data,
                resources: data.resources.map(([url, resource]) => [
                  url,
                  { ...resource, body: new Uint8Array(resource.body) },
                ]),
              },
            },
            root,
          );
          transaction.oncomplete = () => {
            db.close();
            resolve();
          };
          transaction.onerror = () => {
            db.close();
            reject(transaction.error);
          };
        };
      });
    },
    {
      root: DEMO_ROOT,
      data: {
        ...snapshot,
        resources: snapshot.resources.map(
          ([url, resource]) => [url, { ...resource, body: Array.from(resource.body) }] as const,
        ),
      },
    },
  );
}
async function readTask(page: Page, url: string) {
  const pod = await savedPod(page);
  const response = await pod.fetch(url);
  expect(response.ok).toBe(true);
  return new TaskItem(`${url}#it`, await parse(url, await response.text()), DataFactory);
}
async function accessible(page: Page) {
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(
    violations.filter(
      (violation) => violation.impact === "serious" || violation.impact === "critical",
    ),
  ).toEqual([]);
  expect(await page.locator("body").evaluate((body) => body.scrollWidth <= innerWidth)).toBe(true);
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollHeight <= innerHeight))
    .toBe(true);
  await expect(page.locator("h1")).toHaveCount(1);
}

const rowFor = (page: Page, title: string) =>
  page
    .locator("[data-tsk-row]")
    .filter({ has: page.getByRole("link", { name: title, exact: true }) });
/** A toast still on screen: a dismissed one keeps its node while it animates out. */
const undoToast = (page: Page, message: string) =>
  page.locator('[data-sonner-toast]:not([data-removed="true"])').filter({ hasText: message });

test("scenario 3: complete, Undo clears endedAt, then complete for the Completed view", async ({
  page,
}) => {
  let url = "";
  await seed(page, async (store, inbox) => {
    url = (await store.createTask(inbox, { title: "Pay rent", state: "open" })).url;
  });
  await page.goto("/tasks/inbox");
  const row = rowFor(page, "Pay rent");
  await expect(row).toBeVisible();
  // Every configured project runs with reduced motion.
  expect(
    await row.evaluate((element) => ({
      transform: getComputedStyle(element).transform,
      checkTransform: getComputedStyle(element.querySelector("input") ?? element).transform,
    })),
  ).toEqual({ transform: "none", checkTransform: "none" });
  await row.getByRole("checkbox", { name: "Complete 'Pay rent'", exact: true }).click();
  await expect(row).toBeHidden();
  const completed = undoToast(page, "Completed 'Pay rent'");
  await completed.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(row).toBeVisible();
  await expect(completed).toBeHidden();
  await expect
    .poll(async () => {
      const task = await readTask(page, url);
      return { state: task.state, endedAt: task.endedAt };
    })
    .toEqual({ state: "open", endedAt: undefined });
  await row.getByRole("checkbox", { name: "Complete 'Pay rent'", exact: true }).click();
  await expect(completed).toBeVisible();
  await page.clock.fastForward(8500);
  await expect(completed).toBeHidden();
  await page.goto("/tasks/completed");
  await expect(rowFor(page, "Pay rent").getByRole("checkbox")).toBeChecked();
  await accessible(page);
});

test("scenario 4: recurring completion advances in place, Undo removes its copy, complete forever closes the original", async ({
  page,
}) => {
  let url = "";
  let stateStore = "";
  await seed(page, async (store, inbox) => {
    stateStore = inbox.tracker.stateStore as string;
    url = (
      await store.createTask(inbox, {
        title: "Water plants",
        state: "open",
        allDay: "2026-11-02",
        dueDate: new Date("2026-11-02T00:00:00Z"),
        recurrence: { frequency: "DAILY", interval: 2 },
      })
    ).url;
  });
  await page.goto("/tasks/inbox");
  const row = rowFor(page, "Water plants");
  await row.getByRole("checkbox", { name: "Complete 'Water plants'", exact: true }).click();
  await expect(undoToast(page, "Completed · next: Wed 4 Nov")).toBeVisible();
  await expect.poll(async () => (await readTask(page, url)).allDay).toBe("2026-11-04");
  const occurrence = async () => {
    const pod = await savedPod(page);
    const store = new TaskStore({
      storage: DEMO_ROOT,
      webId: DEMO_WEBID,
      fetch: pod.fetch,
      typeIndex: false,
    });
    return (await store.listTasks(stateStore)).find((item) => item.task.clonedFrom === `${url}#it`);
  };
  await expect.poll(async () => (await occurrence())?.task.state).toBe("closed");
  const copy = await occurrence();
  if (!copy) throw new Error("Missing completed occurrence");
  await undoToast(page, "Completed · next: Wed 4 Nov")
    .getByRole("button", { name: "Undo", exact: true })
    .click();
  await expect.poll(async () => (await readTask(page, url)).allDay).toBe("2026-11-02");
  await expect.poll(async () => (await (await savedPod(page)).fetch(copy.url)).status).toBe(404);
  await row.focus();
  await row.press("Shift+F10");
  await page.getByRole("menuitem", { name: "Complete forever", exact: true }).click();
  const confirm = page.getByRole("alertdialog", {
    name: "Stop repeating and complete?",
    exact: true,
  });
  await expect(confirm.getByRole("button", { name: "Cancel", exact: true })).toBeVisible();
  await accessible(page);
  await confirm.getByRole("button", { name: "Complete forever", exact: true }).click();
  await expect.poll(async () => (await readTask(page, url)).state).toBe("closed");
  await expect(row).toBeHidden();
  await accessible(page);
});

test("monthly ordinal editing, row skip and detail skip preserve history and support Undo", async ({
  page,
}) => {
  let url = "";
  let stateStore = "";
  await seed(page, async (store, inbox) => {
    stateStore = inbox.tracker.stateStore as string;
    url = (
      await store.createTask(inbox, {
        title: "Monthly review",
        state: "open",
        allDay: "2026-11-20",
        dueDate: new Date("2026-11-20T00:00:00Z"),
        recurrence: { frequency: "MONTHLY", byDay: ["Friday"], bySetPos: 3, count: 3 },
      })
    ).url;
  });
  await page.goto("/tasks/inbox");
  const row = rowFor(page, "Monthly review");
  await row.focus();
  await row.press("Shift+F10");
  await page.getByRole("menuitem", { name: "Skip this occurrence", exact: true }).click();
  const skipped = undoToast(page, "Skipped to Fri 18 Dec");
  await expect(skipped).toBeVisible();
  await expect.poll(async () => (await readTask(page, url)).allDay).toBe("2026-12-18");
  await skipped.getByRole("button", { name: "Undo", exact: true }).click();
  await expect.poll(async () => (await readTask(page, url)).allDay).toBe("2026-11-20");
  // Undo returns focus to the row, and clicking a focused row's title renames it inline;
  // the row's Edit link opens the details. A phone keeps Edit in the row's menu.
  if ((page.viewportSize()?.width ?? 1280) >= 768) {
    await row.getByRole("link", { name: "Edit 'Monthly review'", exact: true }).click();
  } else {
    await row.getByRole("button", { name: "Actions for 'Monthly review'", exact: true }).click();
    await page.getByRole("menuitem", { name: "Edit", exact: true }).click();
  }
  const detail = page.locator(".tsk-detail");
  await detail.getByRole("button", { name: "Repeat", exact: true }).click();
  await page.getByRole("combobox", { name: "Which week", exact: true }).selectOption("-1");
  await page.getByRole("combobox", { name: "Weekday", exact: true }).selectOption("Monday");
  await page.keyboard.press("Escape");
  await expect(detail).toContainText("Every month on the last Monday");
  await detail.getByRole("button", { name: "Task actions", exact: true }).click();
  await page.getByRole("menuitem", { name: "Skip this occurrence", exact: true }).click();
  await expect.poll(async () => (await readTask(page, url)).allDay).toBe("2026-11-30");
  expect((await readTask(page, url)).recurrence?.count).toBe(3);
  const pod = await savedPod(page);
  const store = new TaskStore({
    storage: DEMO_ROOT,
    webId: DEMO_WEBID,
    fetch: pod.fetch,
    typeIndex: false,
  });
  expect(
    (await store.listTasks(stateStore)).filter((item) => item.task.clonedFrom === `${url}#it`),
  ).toHaveLength(0);
  await accessible(page);
});

test("priority, selection, title editing, dates and Alt+Down persist through the model", async ({
  page,
}) => {
  let firstUrl = "";
  await seed(page, async (store, inbox) => {
    firstUrl = (
      await store.createTask(inbox, {
        title: "First",
        state: "open",
        rank: 1,
        dueDate: new Date("2026-11-02T17:00:00Z"),
      })
    ).url;
    await store.createTask(inbox, { title: "Second", state: "open", rank: 2 });
  });
  await page.goto("/tasks/inbox");
  const row = rowFor(page, "First");
  await row.focus();
  for (const [key, value] of [
    ["1", "high"],
    ["2", "medium"],
    ["3", "low"],
    ["4", undefined],
  ] as const) {
    await row.press(key);
    await expect.poll(async () => (await readTask(page, firstUrl)).priority).toBe(value);
  }
  await row.press("Space");
  await expect(row).toHaveAttribute("aria-selected", "true");
  await row.press("x");
  await expect(row).toHaveAttribute("aria-selected", "false");
  await row.press("F2");
  const title = page.getByRole("textbox", { name: "Task title", exact: true });
  await title.fill("Cancelled");
  await title.press("Escape");
  await expect(row).toBeFocused();
  await row.press("F2");
  await title.fill("Renamed");
  await title.press("Enter");
  const renamed = rowFor(page, "Renamed");
  await expect(renamed).toBeFocused();
  await expect.poll(async () => (await readTask(page, firstUrl)).title).toBe("Renamed");
  await renamed.press("m");
  await expect
    .poll(async () => (await readTask(page, firstUrl)).dueDate?.toISOString())
    .toBe("2026-11-03T17:00:00.000Z");
  await renamed.press("Alt+ArrowDown");
  await expect(page.locator(".tsk-task-title")).toHaveText(["Second", "Renamed"]);
  await expect.poll(async () => (await readTask(page, firstUrl)).rank).toBeGreaterThan(2);
  await renamed.press("d");
  await expect(page.getByRole("dialog", { name: "Reschedule", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(renamed).toBeFocused();
  await accessible(page);
});

test("delayed Delete supports Undo, expires after eight seconds, and flushes on pagehide", async ({
  page,
}) => {
  let url = "";
  let flushUrl = "";
  await seed(page, async (store, inbox) => {
    url = (await store.createTask(inbox, { title: "Remove me", state: "open" })).url;
    flushUrl = (await store.createTask(inbox, { title: "Flush me", state: "open" })).url;
  });
  await page.goto("/tasks/inbox");
  const row = rowFor(page, "Remove me");
  await row.focus();
  await row.press("Delete");
  await expect(row).toBeHidden();
  expect((await (await savedPod(page)).fetch(url)).status).toBe(200);
  await undoToast(page, "Deleted 'Remove me'")
    .getByRole("button", { name: "Undo", exact: true })
    .click();
  await expect(row).toBeVisible();
  // A pointer resting on the toaster pauses the countdown (next test), so leave it first.
  await page.mouse.move(0, 0);
  await row.focus();
  await row.press("Backspace");
  // The countdown starts when the new toast mounts; only then can the clock jump past it.
  await expect(undoToast(page, "Deleted 'Remove me'")).toHaveCount(1);
  await expect(undoToast(page, "Deleted 'Remove me'")).toBeVisible();
  await page.clock.fastForward(8100);
  await expect.poll(async () => (await (await savedPod(page)).fetch(url)).status).toBe(404);
  const flushing = rowFor(page, "Flush me");
  await flushing.focus();
  await flushing.press("Delete");
  await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
  await expect.poll(async () => (await (await savedPod(page)).fetch(flushUrl)).status).toBe(404);
  await accessible(page);
});

test("Delete completed tasks confirms, undoes the batch, and keeps open sub-tasks", async ({
  page,
}) => {
  let doneUrl = "";
  let childUrl = "";
  let keptUrl = "";
  await seed(page, async (store) => {
    const home = await store.createProject("Home");
    const kept = await store.createTask(home, {
      title: "Keep parent",
      state: "closed",
      endedAt: now,
    });
    keptUrl = kept.url;
    await store.createTask(home, { title: "Still open", state: "open", parent: kept.task.id });
    const done = await store.createTask(home, {
      title: "Done parent",
      state: "closed",
      endedAt: now,
    });
    doneUrl = done.url;
    childUrl = (
      await store.createTask(home, {
        title: "Done child",
        state: "closed",
        endedAt: now,
        parent: done.task.id,
      })
    ).url;
  });
  await page.goto("/tasks/completed");
  await page.getByLabel("Filter by project", { exact: true }).selectOption({ label: "Home" });
  const remove = page.getByRole("button", { name: "Delete completed tasks", exact: true });
  await remove.click();
  const confirm = page.getByRole("alertdialog", { name: "Delete 3 completed tasks?", exact: true });
  await expect(confirm).toContainText(
    "They'll be removed from Home. You can undo this for a few seconds.",
  );
  await accessible(page);
  await confirm.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(remove).toBeFocused();
  await remove.press("Enter");
  await confirm.getByRole("button", { name: "Delete", exact: true }).click();
  const notice = undoToast(page, "Deleted 2 tasks");
  await expect(notice).toContainText("Kept 1 open sub-task");
  await expect(rowFor(page, "Done parent")).toBeHidden();
  await expect(rowFor(page, "Done child")).toBeHidden();
  expect((await (await savedPod(page)).fetch(doneUrl)).status).toBe(200);
  await notice.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(rowFor(page, "Done parent")).toBeVisible();
  await expect(rowFor(page, "Done child")).toBeVisible();
  await remove.click();
  await confirm.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(notice).toBeVisible();
  await page.mouse.move(0, 0);
  await page.clock.fastForward(8100);
  await expect.poll(async () => (await (await savedPod(page)).fetch(doneUrl)).status).toBe(404);
  expect((await (await savedPod(page)).fetch(childUrl)).status).toBe(404);
  expect((await (await savedPod(page)).fetch(keptUrl)).status).toBe(200);
  await expect(rowFor(page, "Keep parent")).toBeVisible();
  await accessible(page);
});

test("a hovered delete toast keeps Undo usable beyond eight seconds", async ({ page }) => {
  let url = "";
  await seed(page, async (store, inbox) => {
    url = (await store.createTask(inbox, { title: "Paused delete", state: "open" })).url;
  });
  await page.goto("/tasks/inbox");
  const row = rowFor(page, "Paused delete");
  await row.focus();
  await row.press("Delete");
  const toast = undoToast(page, "Deleted 'Paused delete'");
  await expect(toast).toBeVisible();
  await toast.hover();
  await page.clock.fastForward(12_000);
  await expect(toast.getByRole("button", { name: "Undo", exact: true })).toBeVisible();
  expect((await (await savedPod(page)).fetch(url)).status).toBe(200);
  await toast.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(row).toBeVisible();
  expect((await readTask(page, url)).state).toBe("open");
});

test("cancelling a tab close keeps Undo available for a pending delete", async ({ page }) => {
  let url = "";
  await seed(page, async (store, inbox) => {
    url = (await store.createTask(inbox, { title: "Keep the ticket", state: "open" })).url;
  });
  await page.goto("/tasks/inbox");
  const row = rowFor(page, "Keep the ticket");
  await row.focus();
  await row.press("Delete");
  const undo = undoToast(page, "Deleted 'Keep the ticket'").getByRole("button", {
    name: "Undo",
    exact: true,
  });
  await expect(undo).toBeVisible();
  const asked = page.waitForEvent("dialog");
  const closing = page.close({ runBeforeUnload: true });
  const question = await asked;
  expect(question.type()).toBe("beforeunload");
  await question.dismiss();
  await closing;
  await undo.click();
  await expect(row).toBeVisible();
  await page.clock.fastForward(9_000);
  expect((await readTask(page, url)).title).toBe("Keep the ticket");
  expect(
    await page.evaluate(() =>
      window.dispatchEvent(new Event("beforeunload", { cancelable: true })),
    ),
  ).toBe(true);
});

test("navigating to Drive and closing the tab flushes a pending delete", async ({
  page,
  context,
}) => {
  let url = "";
  await seed(page, async (store, inbox) => {
    url = (await store.createTask(inbox, { title: "Delete on navigation", state: "open" })).url;
  });
  const observer = await context.newPage();
  await observer.route("**/__delete-observer", (route) =>
    route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Observer</title>" }),
  );
  await observer.goto("/__delete-observer");
  await page.goto("/tasks/inbox");
  const row = rowFor(page, "Delete on navigation");
  await row.focus();
  await row.press("Delete");
  await expect(undoToast(page, "Deleted 'Delete on navigation'")).toBeVisible();
  expect(
    await page.evaluate(() =>
      window.dispatchEvent(new Event("beforeunload", { cancelable: true })),
    ),
  ).toBe(false);
  expect((await (await savedPod(observer)).fetch(url)).status).toBe(200);
  await page.getByRole("link", { name: "Drive", exact: true }).first().click();
  await expect(page).toHaveURL(/\/drive(?:\/my)?$/);
  await expect(page.getByRole("heading", { name: "My Drive", exact: true })).toBeVisible();
  await page.close();
  await expect.poll(async () => (await (await savedPod(observer)).fetch(url)).status).toBe(404);
  // Closing midway through the final status write would leave an unrestorable copy.
  await observer.goto("/tasks/trash");
  const restore = observer.getByRole("button", {
    name: "Restore Delete on navigation",
    exact: true,
  });
  await expect(restore).toBeEnabled();
  await restore.click();
  await expect(restore).toHaveCount(0);
  await expect(
    observer
      .locator("[data-sonner-toast]")
      .filter({ hasText: "Restored 'Delete on navigation' to Inbox" }),
  ).toBeVisible();
  expect((await readTask(observer, url)).title).toBe("Delete on navigation");
  await observer.close();
});

test("a selection that leaves Today does not complete a hidden task", async ({ page }) => {
  let url = "";
  await seed(page, async (store, inbox) => {
    url = (
      await store.createTask(inbox, {
        title: "Selected today",
        state: "open",
        allDay: "2026-11-02",
        dueDate: new Date("2026-11-02T00:00:00Z"),
      })
    ).url;
    await store.createTask(inbox, {
      title: "Still today",
      state: "open",
      allDay: "2026-11-02",
      dueDate: new Date("2026-11-02T00:00:00Z"),
    });
  });
  await page.goto("/tasks/today");
  const selected = rowFor(page, "Selected today");
  await selected.focus();
  await selected.press("Space");
  await expect(selected).toHaveAttribute("aria-selected", "true");
  await selected.press("m");
  await expect(selected).toBeHidden();
  const remaining = rowFor(page, "Still today");
  await remaining.focus();
  await remaining.press("e");
  await expect(remaining).toBeHidden();
  // The hidden row was selected, but only the row in view is completed.
  expect((await readTask(page, url)).state).toBe("open");
});

test.describe("touch targets and selection", () => {
  test.use({ hasTouch: true });
  test("due buttons are at least 44 by 44 and the selected check stays inside the row", async ({
    page,
  }, testInfo) => {
    await seed(page, async (store, inbox) => {
      await store.createTask(inbox, {
        title: "Touch task",
        state: "open",
        allDay: "2026-11-02",
        dueDate: new Date("2026-11-02T00:00:00Z"),
      });
    });
    await page.goto("/tasks/inbox");
    expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches)).toBe(true);
    const row = rowFor(page, "Touch task");
    // The chip keeps its line height; on coarse pointers an invisible ::before hit area makes
    // the touch target 44 by 44 (tasks.css). Measure what a tap actually hits.
    const target = await row.locator("button.tsk-due").evaluate((button) => {
      const bounds = button.getBoundingClientRect();
      const x = bounds.left + bounds.width / 2;
      const y = bounds.top + bounds.height / 2;
      const hits = (dx: number, dy: number) =>
        button.contains(document.elementFromPoint(x + dx, y + dy));
      const edge = [-21.9, 21.9];
      return {
        width: edge.every((dx) => hits(dx, 0)),
        height: edge.every((dy) => hits(0, dy)),
        corners: edge.every((dx) => edge.every((dy) => hits(dx, dy))),
      };
    });
    expect(target).toEqual({ width: true, height: true, corners: true });
    await row.focus();
    await row.press("Space");
    await expect(row).toHaveAttribute("aria-selected", "true");
    const indicator = await row.locator(".tsk-check-target").boundingBox();
    const rowBounds = await row.boundingBox();
    if (!indicator || !rowBounds) throw new Error("Missing selected row");
    expect(indicator.x).toBeGreaterThanOrEqual(rowBounds.x);
    expect(indicator.x + indicator.width).toBeLessThanOrEqual(rowBounds.x + rowBounds.width);
    expect(await row.evaluate((element) => getComputedStyle(element, "::before").content)).toBe(
      "none",
    );
    // The tint reaches 8px past the row on both sides, in the row's own colour and nothing else.
    const tint = await row.evaluate((element) => {
      const { backgroundColor, boxShadow } = getComputedStyle(element);
      return { backgroundColor, boxShadow };
    });
    expect(tint.boxShadow).toBe(
      `${tint.backgroundColor} -8px 0px 0px 0px, ${tint.backgroundColor} 8px 0px 0px 0px`,
    );
    await row.screenshot({ path: testInfo.outputPath("selected-row.png") });
  });
});
