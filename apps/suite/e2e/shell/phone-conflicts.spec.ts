// AUTHORED-BY Codex GPT-6
import { serializeEntry } from "@jeswr/solid-journal";
import { expect, type Page, test } from "@playwright/test";
import { createNotesStore } from "../../src/apps/notes/lib/model/store";
import { DataFactory, parse, serialize } from "../../src/apps/tasks/lib/model/rdf";
import { TaskItem } from "../../src/apps/tasks/lib/model/task";
import { DEMO_ROOT, DEMO_WEBID } from "../../src/lib/demo-pod/constants";
import { seedDemoSession } from "../demo-session";
import { editSavedPod, savedPod } from "../demo-storage";
import { audit, capture, card, openNote } from "../fixtures/notes";
import { historySettled } from "../history";

test.use({ hasTouch: true, isMobile: true });
test.beforeEach(({ page }) => seedDemoSession(page));

/** A write by a second client while the person here is still typing. */
async function changeElsewhere(page: Page, url: string, body: string) {
  await page.evaluate(
    async ({ url, body }) => {
      const pod = window.__suiteDemoPod;
      const etag = pod?.snapshot().resources.find(([key]) => key === url)?.[1].etag;
      if (!pod || !etag) throw new Error("Missing pod version");
      const response = await pod.fetch(url, {
        method: "PUT",
        headers: { "Content-Type": "text/turtle", "If-Match": etag },
        body,
      });
      if (!response.ok) throw new Error(`Second client received ${response.status}`);
    },
    { url, body },
  );
}
const compare = (page: Page) =>
  page.getByRole("dialog", { name: "This item changed somewhere else" });

test("Notes keeps an offline edit for review and only replaces the version shown", async ({
  page,
  context,
}) => {
  await page.goto("/notes");
  await capture(page, "Which train", "Departure information");
  const url = await card(page, "Which train").getAttribute("data-note-url");
  if (!url) throw new Error("Missing saved note");
  const pod = await savedPod(page);
  const remote = createNotesStore({ fetch: pod.fetch, webId: DEMO_WEBID, podRoot: DEMO_ROOT });
  const first = await remote.read(url);
  if (!first) throw new Error("Missing first version");
  const next = await remote.save(first, { title: "The early train" }, first.etag);
  const editor = await openNote(page, "Which train");
  await context.setOffline(true);
  const mine = "The late train";
  const title = editor.getByLabel("Note title", { exact: true });
  await title.fill(mine);
  await expect(editor.getByText("Waiting to sync", { exact: true })).toBeVisible();
  // The offline page cannot send for the other writer. Commit the typed store's
  // revision to the shared demo backing store like a separate device.
  const remoteState = pod.snapshot();
  const updated = remoteState.resources.find(([key]) => key === url);
  if (!updated) throw new Error("Missing second version");
  await editSavedPod(page, (snapshot) => {
    expect(snapshot.resources.find(([key]) => key === url)?.[1].etag).toBe(first.etag);
    return {
      ...snapshot,
      etagSeq: Math.max(snapshot.etagSeq, remoteState.etagSeq),
      resources: snapshot.resources.map((row) => (row[0] === url ? updated : row)),
    };
  });
  await page.goBack();
  await expect(editor).toBeHidden();
  await context.setOffline(false);
  await expect(card(page, mine)).toContainText("Open to review changes");
  await openNote(page, mine);
  await expect(editor.getByRole("alert")).toContainText("This note changed somewhere else");
  await editor.getByRole("button", { name: "Review later" }).tap();
  await expect(editor).toBeHidden();
  await historySettled(page);
  await page.reload();
  await openNote(page, mine);
  await expect(title).toHaveValue(mine);
  await editor.getByText("Version in your pod", { exact: true }).tap();
  await expect(editor.getByText("The early train", { exact: true })).toBeVisible();
  await audit(page, "Note versions");
  await remote.save(next, { title: "The morning train", body: "<p>Platform two</p>" }, next.etag);
  await changeElsewhere(page, url, await (await pod.fetch(url)).text());
  const keep = editor.getByRole("button", { name: "Keep mine" });
  await keep.tap();
  await expect(editor.getByRole("alert")).toContainText("This note changed again");
  await expect(title).toHaveValue(mine);
  await expect(editor.getByText("The morning train", { exact: true })).toBeVisible();
  await keep.tap();
  await expect(editor.getByRole("status")).toHaveText("Saved");
  await expect(editor.getByLabel("Note body")).toContainText("Platform two");
  await page.goBack();
  await expect(editor).toBeHidden();
  await historySettled(page);
  await page.reload();
  await expect(card(page, mine)).toContainText("Platform two");
  await expect(page.locator(".suite-offline-pill")).toHaveCount(0);
});

async function startJournalEdit(page: Page) {
  await page.goto("/journal");
  await expect(page.locator(".jn-entry").first()).toBeVisible();
  const title = "All the way across";
  const words = page.getByLabel("Your words", { exact: true });
  const save = page.getByRole("button", { name: "Save entry", exact: true });
  await page.getByRole("button", { name: "New entry", exact: true }).tap();
  await words.fill("Original");
  await page.getByLabel("Title (optional)").fill(title);
  await save.tap();
  await expect(page.locator(".jn-saving")).toHaveText("");
  await historySettled(page);
  await page.getByRole("button", { name: title, exact: true }).tap();
  await expect(page).toHaveURL(/entry=.*\.ttl/);
  const url = `${DEMO_ROOT}journal/${new URL(page.url()).searchParams.get("entry")}`;
  await page.getByRole("button", { name: "Edit entry", exact: true }).tap();
  await words.fill("My account of the crossing");
  return { url, title, save };
}

test("Journal shows the versions and asks again if the pod changes during review", async ({
  page,
  context,
}) => {
  const { url, title, save } = await startJournalEdit(page);
  const created = new Date();
  const elsewhere = async (text: string) =>
    changeElsewhere(page, url, await serializeEntry(url, { text, title, created }));
  await elsewhere("Their first edit");
  await context.setOffline(true);
  await save.tap();
  await expect(page.locator(".jn-entry").filter({ hasText: title })).toContainText(
    "Waiting to sync",
  );
  await context.setOffline(false);
  await page.getByRole("button", { name: "Review versions" }).tap();
  const dialog = compare(page);
  await expect(dialog).toContainText("My account of the crossing");
  await expect(dialog).toContainText("Their first edit");
  await audit(page, "Journal conflict");
  await elsewhere("Their second edit");
  await dialog.getByRole("button", { name: "Keep mine" }).tap();
  await expect(dialog.getByRole("alert")).toContainText("Couldn't save your choice");
  await dialog.getByRole("button", { name: "Check again" }).tap();
  await expect(dialog).toContainText("Their second edit");
  await dialog.getByRole("button", { name: "Keep both" }).tap();
  await expect(dialog).toBeHidden();
  await expect(page.locator(".suite-offline-pill")).toHaveCount(0);
  await historySettled(page);
  await page.reload();
  const entries = page.locator(".jn-entry").filter({ hasText: title });
  await expect(entries).toHaveCount(2);
  await expect(entries.filter({ hasText: "My account of the crossing" })).toHaveCount(1);
  await expect(entries.filter({ hasText: "Their second edit" })).toHaveCount(1);
});

test("Journal can keep the words of a missing entry without putting it back at the old address", async ({
  page,
  context,
}) => {
  const { url, title, save } = await startJournalEdit(page);
  await page.evaluate(async (url) => {
    const pod = window.__suiteDemoPod;
    const etag = pod?.snapshot().resources.find(([key]) => key === url)?.[1].etag;
    if (!pod || !etag) throw new Error("Missing pod version");
    const removed = await pod.fetch(url, { method: "DELETE", headers: { "If-Match": etag } });
    if (!removed.ok) throw new Error(`Second client received ${removed.status}`);
  }, url);
  await context.setOffline(true);
  await save.tap();
  await expect(page.locator(".jn-entry").filter({ hasText: title })).toContainText(
    "Waiting to sync",
  );
  await context.setOffline(false);
  await page.getByRole("button", { name: "Review versions" }).tap();
  const dialog = compare(page);
  await expect(dialog).toContainText("My account of the crossing");
  await expect(dialog).toContainText("It may have moved or been deleted");
  await dialog.getByRole("button", { name: "Discard my change" }).tap();
  const question = page.getByRole("alertdialog", { name: "Discard this change?" });
  const cancel = question.getByRole("button", { name: "Keep my change" });
  await expect(cancel).toBeFocused();
  await cancel.tap();
  await expect(question).toBeHidden();
  await expect(dialog).toContainText("My account of the crossing");
  await dialog.getByRole("button", { name: "Save a copy" }).tap();
  await expect(dialog).toBeHidden();
  await expect(page.locator(".suite-offline-pill")).toHaveCount(0);
  await historySettled(page);
  await page.reload();
  const entries = page.locator(".jn-entry").filter({ hasText: title });
  await expect(entries).toHaveCount(1);
  await expect(entries).toContainText("My account of the crossing");
  const pod = await savedPod(page);
  expect((await pod.fetch(url)).status).toBe(404);
});

test("Tasks keeps the pod version and the offline rename when asked to keep both", async ({
  page,
  context,
}) => {
  await page.goto("/tasks/inbox");
  await expect(page.getByRole("heading", { name: "Your Inbox is empty" })).toBeVisible();
  await page.keyboard.press("q");
  const title = page.getByRole("textbox", { name: "Task title", exact: true });
  await title.fill("Meet by the bridge");
  await title.press("Enter");
  await expect(title).toHaveValue("");
  await title.press("Escape");
  await historySettled(page);
  const pod = await savedPod(page);
  const url = pod
    .snapshot()
    .resources.find(
      ([key]) => key.startsWith(`${DEMO_ROOT}tasks/projects/inbox/`) && key.endsWith(".ttl"),
    )?.[0];
  if (!url) throw new Error("Missing task");
  const dataset = await parse(url, await (await pod.fetch(url)).text());
  new TaskItem(`${url}#it`, dataset, DataFactory).title = "Meet by the ferry";
  await page.locator("[data-tsk-row]").filter({ hasText: "Meet by the bridge" }).press("F2");
  await title.fill("Meet by the quay");
  await changeElsewhere(page, url, await serialize(dataset));
  await context.setOffline(true);
  await title.press("Enter");
  await expect(
    page.locator("[data-tsk-row]").filter({ hasText: "Meet by the quay" }),
  ).toContainText("Waiting to sync");
  await context.setOffline(false);
  const dialog = compare(page);
  await expect(dialog).toContainText("Meet by the ferry");
  await expect(dialog).toContainText("Meet by the quay");
  await dialog.getByRole("button", { name: "Keep both" }).press("Enter");
  await expect(dialog).toBeHidden();
  await expect(page.locator(".suite-offline-pill")).toHaveCount(0);
  await historySettled(page);
  await page.reload();
  const rows = page.locator("[data-tsk-row]");
  await expect(rows.filter({ hasText: "Meet by the ferry" })).toHaveCount(1);
  await expect(rows.filter({ hasText: "Meet by the quay (copy)" })).toHaveCount(1);
});
