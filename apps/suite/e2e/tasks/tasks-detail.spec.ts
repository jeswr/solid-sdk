// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY GPT-6.3 Astra

import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { Parser, Store } from "n3";
import { NS, SCHED, SCHEMA } from "../../src/apps/tasks/lib/model/rdf";
import { encodeRef } from "../../src/lib/refs";
import { seedDemoSession } from "../demo-session";
import { savedSnapshot } from "../demo-storage";
import { hideKeyboard, keyboardOverlay } from "../touch";

test.use({ locale: "en-GB" });
test.beforeEach(async ({ page }) => {
  await page.route("**/__tasks-test-reset", (route) =>
    route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Reset</title>" }),
  );
  await page.goto("/__tasks-test-reset");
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
  await page.unroute("**/__tasks-test-reset");
  // Tasks sits behind the session guard: start with the demo account remembered.
  await seedDemoSession(page);
});

/** The Tasks documents in the durable demo pod. */
async function resources(page: Page) {
  const { resources } = await savedSnapshot(page);
  return resources
    .filter(([url]) => url.includes("/tasks/"))
    .map(([url, resource]) => ({ url, text: new TextDecoder().decode(resource.body) }));
}
async function taskData(page: Page, url: string) {
  const resource = (await resources(page)).find((item) => item.url === url);
  return new Store(new Parser({ baseIRI: url }).parse(resource?.text ?? ""));
}
async function addTask(page: Page, title: string) {
  await page.goto("/tasks/inbox");
  await expect(
    page.getByRole("heading", { name: "Your Inbox is empty", exact: true }),
  ).toBeVisible();
  await page.keyboard.press("q");
  const input = page.getByRole("textbox", { name: "Task title", exact: true });
  await input.fill(title);
  await input.press("Enter");
  await input.press("Escape");
  const row = page.locator("[data-task-url]").filter({ hasText: title });
  await expect(row).toBeVisible();
  const url = await row.getAttribute("data-task-url");
  if (!url) throw new Error("Missing task URL");
  return { row, url };
}
async function setDue(page: Page, text: string) {
  await page
    .locator(".tsk-detail")
    .getByRole("button", { name: /^Due date, / })
    .click();
  const field = page.getByRole("textbox", { name: "Type a date", exact: true });
  await field.fill(text);
  await field.press("Enter");
  await expect(field).toBeHidden();
}
async function closeDetails(page: Page) {
  if ((page.viewportSize()?.width ?? 1280) < 768)
    await page.getByRole("button", { name: "Back", exact: true }).click();
  else await page.getByRole("button", { name: "Close task details", exact: true }).click();
}
async function accessible(page: Page) {
  const result = await new AxeBuilder({ page }).analyze();
  expect(
    result.violations.filter((item) => item.impact === "serious" || item.impact === "critical"),
  ).toEqual([]);
  expect(await page.locator("body").evaluate((body) => body.scrollWidth <= innerWidth)).toBe(true);
}

test.describe("Comment drafts", () => {
  test.use({ hasTouch: true });
  test("replies stay with their threads and a comment edit survives closing the task", async ({
    page,
  }) => {
    const { row } = await addTask(page, "Plan trip");
    const open = () => row.getByRole("link", { name: "Plan trip", exact: true }).click();
    await open();
    const comments = page.getByRole("region", { name: "Comments", exact: true });
    const comment = comments.getByRole("textbox", { name: "Comment", exact: true });
    const reply = comments.getByRole("textbox", { name: "Reply", exact: true });
    const edit = comments.getByRole("textbox", { name: "Edit comment", exact: true });
    const thread = (text: string) => comments.locator(":scope > ol > li").filter({ hasText: text });
    for (const question of ["Who is driving?", "Where shall we meet?"]) {
      await comment.fill(question);
      await comment.press("Control+Enter");
      await expect(thread(question)).toBeVisible();
      await expect(comment).toHaveValue("");
    }
    const first = thread("Who is driving?");
    const second = thread("Where shall we meet?");
    await first.getByRole("button", { name: "Reply" }).click();
    await reply.fill("I can drive");
    await second.getByRole("button", { name: "Reply" }).click();
    await expect(reply).toHaveValue("");
    await reply.fill("Meet at the station");
    await first.getByRole("button", { name: "Edit", exact: true }).click();
    const change = `${"Please bring your ticket.\n".repeat(20)}Who can drive?`;
    await edit.fill(change);
    await closeDetails(page);
    await expect(comments).toBeHidden();
    await open();
    await first.getByRole("button", { name: "Edit", exact: true }).click();
    await expect(edit).toHaveValue("Who is driving?");
    await comments.getByRole("button", { name: "Use my draft" }).click();
    await expect(edit).toHaveValue(change);
    const save = comments.getByRole("button", { name: "Save", exact: true });
    const phone = (page.viewportSize()?.width ?? 1280) < 768;
    if (phone) {
      await edit.focus();
      const { visible } = await keyboardOverlay(page, 350);
      await expect(async () => {
        const field = await edit.boundingBox();
        const action = await save.boundingBox();
        if (!field || !action) throw new Error("Missing comment editor");
        expect(field.y).toBeGreaterThanOrEqual(0);
        expect(field.y + field.height).toBeLessThanOrEqual(action.y);
        expect(action.y + action.height).toBeLessThanOrEqual(visible);
      }).toPass({ timeout: 5_000 });
    }
    await save.click();
    await expect(edit).toHaveCount(0);
    if (phone) await hideKeyboard(page);
    const changed = thread("Who can drive?");
    await changed.getByRole("button", { name: "Reply" }).click();
    await expect(reply).toHaveValue("I can drive");
    await reply.press("Control+Enter");
    await expect(changed.getByText("I can drive", { exact: true })).toBeVisible();
    await second.getByRole("button", { name: "Reply" }).click();
    await expect(reply).toHaveValue("Meet at the station");
    await reply.press("Control+Enter");
    await expect(second.getByText("Meet at the station", { exact: true })).toBeVisible();
    await accessible(page);
  });
});

test("sub-task progress, properties, exact RDF and focus return", async ({ page }) => {
  const { row, url } = await addTask(page, "Water plants");
  await row.getByRole("link", { name: "Water plants", exact: true }).click();
  const detail = page.getByRole("region", { name: "Task details: Water plants", exact: true });
  await expect(detail.getByRole("textbox", { name: "Task title", exact: true })).toBeFocused();
  // Each property is one compact line: its name beside its control, at every width.
  await expect
    .poll(() =>
      detail.locator(".tsk-detail-property").evaluateAll(
        (rows) =>
          rows.length > 0 &&
          rows.every((row) => {
            const label = row.firstElementChild?.getBoundingClientRect();
            const control = row.lastElementChild?.getBoundingClientRect();
            return Boolean(label && control && control.left >= label.right);
          }),
      ),
    )
    .toBe(true);
  await detail.getByRole("button", { name: "Add sub-task", exact: true }).click();
  const subtask = page.getByRole("textbox", { name: "Sub-task title", exact: true });
  await subtask.fill("Buy soil");
  await subtask.press("Enter");
  await expect(subtask).toHaveValue("");
  // On a phone the form is a sheet over the details.
  await subtask.press("Escape");
  await expect(detail).toBeVisible();
  await expect(detail.getByRole("heading", { name: /Sub-tasks/ })).toContainText("0/1");
  await expect(detail.getByRole("button", { name: "Add sub-task", exact: true })).toBeFocused();
  await detail.getByRole("checkbox", { name: "Complete 'Buy soil'", exact: true }).click();
  await expect(detail.getByRole("heading", { name: /Sub-tasks/ })).toContainText("1/1");
  await expect(
    detail.getByRole("checkbox", { name: "Complete 'Water plants'", exact: true }),
  ).not.toBeChecked();
  await detail.getByRole("radio", { name: "P1", exact: true }).click();
  await setDue(page, "3 November 2027 5pm");
  const labels = detail.getByRole("combobox", { name: "Labels", exact: true });
  await labels.fill("garden");
  await labels.press("Enter");
  await expect(detail.getByRole("button", { name: "Remove garden", exact: true })).toBeVisible();
  await detail.getByRole("button", { name: "Add reminder", exact: true }).click();
  await page.getByRole("button", { name: "1 hour before", exact: true }).click();
  await page.keyboard.press("Escape");
  const description = detail.getByRole("textbox", { name: "Description", exact: true });
  await description.fill(
    "Care: https://example.org/plants <script>alert(1)</script> javascript:alert(1)",
  );
  await description.press("Tab");
  await expect(
    detail.getByRole("link", { name: "https://example.org/plants", exact: true }),
  ).toHaveAttribute("rel", "noopener noreferrer");
  await expect(detail.locator("script")).toHaveCount(0);
  await expect
    .poll(async () => {
      const data = await taskData(page, url);
      const subject = `${url}#it`;
      return {
        priority: data.getObjects(subject, `${SCHEMA}priority`, null).map((term) => term.value),
        due: data.getObjects(subject, `${NS.WF}dateDue`, null).map((term) => term.value),
        labels: data
          .getObjects(subject, `${NS.RDF}type`, null)
          .map((term) => term.value)
          .filter((value) => value.endsWith("#label-garden")),
        reminders: data
          .getQuads(null, `${SCHED}triggerOffset`, null, null)
          .map((quad) => quad.object.value),
        descriptions: [`${NS.WF}description`, `${NS.DCT}description`].map(
          (predicate) => data.getObjects(subject, predicate, null)[0]?.value,
        ),
      };
    })
    .toEqual({
      priority: ["high"],
      due: ["2027-11-03T17:00:00.000Z"],
      labels: ["https://alice.demo.pod/tasks/projects/inbox.ttl#label-garden"],
      reminders: ["-PT1H"],
      descriptions: [
        "Care: https://example.org/plants <script>alert(1)</script> javascript:alert(1)",
        "Care: https://example.org/plants <script>alert(1)</script> javascript:alert(1)",
      ],
    });
  const child = (await resources(page)).find((item) => item.text.includes('"Buy soil"'));
  expect(child).toBeTruthy();
  const childData = new Store(new Parser({ baseIRI: child?.url }).parse(child?.text ?? ""));
  expect(childData.getObjects(null, `${NS.DCT}isPartOf`, null).map((term) => term.value)).toEqual([
    `${url}#it`,
  ]);
  expect(childData.getQuads(null, `${NS.RDF}type`, `${NS.WF}Closed`, null)).toHaveLength(1);
  await accessible(page);
  await closeDetails(page);
  await expect(page).not.toHaveURL(/\?task=/);
  await expect(row).toBeFocused();
  await row.focus();
  await row.press("Enter");
  await expect(detail).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(row).toBeFocused();
});

// Words typed just before a reload used to be lost: only leaving the field saved them.
test("a description still being typed survives a reload", async ({ page }) => {
  const { row, url } = await addTask(page, "Water plants");
  await row.getByRole("link", { name: "Water plants", exact: true }).click();
  const detail = page.getByRole("region", { name: "Task details: Water plants", exact: true });
  const description = detail.getByRole("textbox", { name: "Description", exact: true });
  await description.fill("Twice a week");
  // The app may ask before leaving while there are unsaved words.
  page.on("dialog", (dialog) => void dialog.accept());
  await page.reload();
  await expect(description).toHaveValue("Twice a week");
  await description.focus();
  await description.press("Tab");
  await expect
    .poll(async () =>
      (await taskData(page, url))
        .getObjects(`${url}#it`, `${NS.DCT}description`, null)
        .map((term) => term.value),
    )
    .toEqual(["Twice a week"]);
});

test("unknown/invalid refs, row Edit link, title commit, recurrence clearing and duplicate", async ({
  page,
}) => {
  const { row, url } = await addTask(page, "Original");
  await row.hover();
  await row.getByRole("button", { name: "Actions for 'Original'", exact: true }).click();
  await page.getByRole("menuitem", { name: "Edit", exact: true }).click();
  const detail = page.locator(".tsk-detail");
  const title = detail.getByRole("textbox", { name: "Task title", exact: true });
  await title.fill("");
  await title.press("Enter");
  await expect(title).toHaveValue("Original");
  await title.fill("Renamed");
  await title.press("Enter");
  await setDue(page, "3 November 2027");
  await detail.getByRole("button", { name: "Repeat", exact: true }).click();
  await page.getByRole("combobox", { name: "Frequency", exact: true }).selectOption("DAILY");
  await page.keyboard.press("Escape");
  await expect(detail).toBeVisible();
  await expect(detail).toContainText("Every day");
  await detail.getByRole("button", { name: "Add reminder", exact: true }).click();
  // An all-day task has no due time, so its reminders are offered for the morning instead.
  await expect(page.getByRole("button", { name: "At due time", exact: true })).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "On the day at 09:00", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "The day before at 09:00", exact: true }).click();
  await page.keyboard.press("Escape");
  await detail.getByRole("button", { name: /^Due date, / }).click();
  await page.getByRole("dialog").getByRole("button", { name: "No due date", exact: true }).click();
  await expect
    .poll(
      async () =>
        (await taskData(page, url)).getQuads(null, `${SCHED}hasReminder`, null, null).length,
    )
    .toBe(0);
  expect((await taskData(page, url)).getQuads(null, `${SCHED}recurrence`, null, null)).toHaveLength(
    0,
  );
  await detail.getByRole("button", { name: "Task actions", exact: true }).click();
  await page.getByRole("menuitem", { name: "Duplicate", exact: true }).click();
  await closeDetails(page);
  await expect(page.getByRole("link", { name: "Renamed", exact: true })).toHaveCount(2);
  for (const ref of [
    "invalid!",
    encodeRef("https://alice.demo.pod/tasks/projects/inbox/missing.ttl"),
  ]) {
    await page.goto(`/tasks/inbox?task=${ref}`);
    await expect(page.locator('.tsk-detail [data-category="not-found"]')).toBeVisible();
    await page.getByRole("button", { name: "Close", exact: true }).click();
    await expect(page).toHaveURL("/tasks/inbox");
  }
  await accessible(page);
});
