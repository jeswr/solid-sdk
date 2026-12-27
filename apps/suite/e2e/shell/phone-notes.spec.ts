// AUTHORED-BY Codex GPT-6
import { fileURLToPath } from "node:url";
import type { Page } from "@playwright/test";
import {
  audit,
  capture,
  card,
  expect,
  navigate,
  noSidewaysScroll,
  openNote,
  test,
} from "../fixtures/notes";
import { searchFor } from "../header-search";
import { historySettled } from "../history";

test.use({ hasTouch: true, isMobile: true, actionTimeout: 20_000 });
const picture = fileURLToPath(new URL("../fixtures/notes-image.svg", import.meta.url));
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

test("a tap opens the device's pictures in a new note and an existing one", async ({ page }) => {
  await page.goto("/notes");
  await page.getByRole("textbox", { name: "Take a note", exact: true }).tap();
  const title = "Winter garden";
  await page.getByLabel("Note title", { exact: true }).fill(title);
  const words = page.getByLabel("Note text", { exact: true });
  await words.fill("Plant the bulbs");
  const library = "Add from Photos or Drive";
  await button(page, library).tap();
  const picker = page.getByRole("dialog", { name: "Add pictures", exact: true });
  await expect(picker.getByRole("tab", { name: "Drive" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(picker).toBeHidden();
  await expect(words).toHaveValue("Plant the bulbs");
  const first = page.waitForEvent("filechooser");
  await button(page, "Add image").tap();
  const files = await first;
  expect(files.isMultiple()).toBe(true);
  await files.setFiles(picture);
  await page.getByLabel("Description of image 1").fill("A new flower bed");
  await expect(words).toHaveValue("Plant the bulbs");
  await noSidewaysScroll(page, "Picture in a new note");
  await button(page, "Close").tap();
  const garden = card(page, title);
  await expect(garden).toHaveAttribute("aria-busy", "false");
  await historySettled(page);
  const editor = await openNote(page, title);
  await expect(editor.getByRole("img", { name: "A new flower bed" })).toBeVisible();
  const body = editor.getByRole("textbox", { name: "Note body" });
  await body.press("ControlOrMeta+End");
  const second = page.waitForEvent("filechooser");
  await editor.getByRole("button", { name: "Add image", exact: true }).tap();
  const file = await second;
  expect(file.isMultiple()).toBe(false);
  await file.setFiles(picture);
  await page
    .getByRole("textbox", { name: "Describe this image for people who can't see it" })
    .fill("New shoots");
  await button(page, "Insert image").tap();
  await expect(editor.getByRole("img", { name: "New shoots" })).toBeVisible();
  await expect(editor.getByRole("status")).toHaveText("Saved");
  if ((page.viewportSize()?.width ?? 0) < 640) {
    await button(page, "More formatting").tap();
    await page.getByRole("menuitem", { name: library }).tap();
  } else await button(page, library).tap();
  const single = page.getByRole("dialog", { name: "Add a picture", exact: true });
  await expect(single.getByRole("tab", { name: "Photos" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(single).toBeHidden();
  // The picker removes its history entry asynchronously. Back should now leave the note.
  await historySettled(page);
  await page.goBack();
  await expect(editor).toBeHidden();
  await historySettled(page);
  await page.reload();
  await openNote(page, title);
  await expect(body).toContainText("Plant the bulbs");
  for (const name of ["A new flower bed", "New shoots"])
    await expect(editor.getByRole("img", { name })).toBeVisible();
  await audit(page, "Two described pictures");
});

test("Notes edits from search, deletes and restores the right result", async ({ page }) => {
  await page.goto("/notes");
  await capture(page, "Seaside", "Lunch on the pier");
  await capture(page, "On the hill", "Hiking boots");
  await searchFor(page, "Search notes", "pier");
  await expect(card(page, "On the hill")).toHaveCount(0);
  const note = await openNote(page, "Seaside");
  const body = note.getByRole("textbox", { name: "Note body", exact: true });
  await body.press("ControlOrMeta+End");
  await page.keyboard.type(" near the lighthouse");
  await expect(note.getByRole("status")).toHaveText("Saved");
  await page.goBack();
  await expect(note).toBeHidden();
  const result = card(page, "Seaside");
  await expect(result).toContainText("near the lighthouse");
  await historySettled(page);
  await openNote(page, "Seaside");
  await note.getByRole("button", { name: "Delete", exact: true }).tap();
  await expect(note).toBeHidden();
  await expect(result).toHaveCount(0);
  await button(page, "Undo").tap();
  await expect(result).toHaveAttribute("aria-busy", "false");
  await historySettled(page);
  await page.reload();
  await expect(result).toContainText("near the lighthouse");
  await expect(card(page, "On the hill")).toHaveCount(0);
  await noSidewaysScroll(page, "Restored note");
});

test("Notes keeps the person typed while sharing is offline and preserves the private policy", async ({
  page,
  context,
}) => {
  await page.goto("/notes");
  const title = "Only for me";
  await capture(page, title, "A message to remember");
  const url = await card(page, title).getAttribute("data-note-url");
  if (!url) throw new Error("Missing saved note");
  const policy = () =>
    page.evaluate(
      (url) =>
        window.__suiteDemoPod?.snapshot().resources.find(([key]) => key === `${url}.acl`)?.[1].etag,
      url,
    );
  const editor = await openNote(page, title);
  const depth = () => page.evaluate(() => history.state?.suiteLayer?.depth ?? 0);
  const editing = await depth();
  await editor.getByRole("button", { name: "Share note" }).tap();
  const share = page.getByRole("dialog", { name: `Share ${title}`, exact: true });
  const picker = share.getByRole("combobox", { name: "Add people", exact: true });
  await expect(picker).toBeEnabled();
  const before = await policy();
  expect(before).toBeTruthy();
  await picker.fill("Ada");
  await context.setOffline(true);
  await expect(picker).toBeDisabled();
  await expect(share.getByText("Reconnect to change sharing")).toBeVisible();
  expect(await policy()).toBe(before);
  await context.setOffline(false);
  await expect(picker).toBeEnabled();
  await expect(picker).toHaveValue("Ada");
  await picker.fill("");
  await share.getByRole("button", { name: "Close", exact: true }).tap();
  await expect(share).toBeHidden();
  // Let Back return to the editor before the delete action changes the route.
  await expect.poll(depth).toBe(editing);
  await expect(editor.getByRole("textbox", { name: "Note title" })).toHaveValue(title);
  await expect(editor.getByRole("status")).toHaveText("Saved");
  // This demo folder also grants NoteNest read access. The note's own policy is
  // narrower. Removing it to move the note would give someone else access.
  await editor.getByRole("button", { name: "Delete", exact: true }).tap();
  await expect(
    page.getByText("Stop sharing this note before archiving or deleting it."),
  ).toBeVisible();
  expect(await policy()).toBe(before);
  await expect(editor).toContainText("A message to remember");
  await editor.getByRole("button", { name: "Close", exact: true }).tap();
  await expect(editor).toBeHidden();
  await expect(card(page, title)).toHaveAttribute("data-note-url", url);
});

test("Notes refuses permanent deletion if the connection drops during confirmation", async ({
  page,
  context,
}) => {
  await page.goto("/notes");
  const title = "Remember this";
  await capture(page, title, "A message to remember");
  const editor = await openNote(page, title);
  await editor.getByRole("button", { name: "Delete", exact: true }).tap();
  await expect(page.getByText(`Deleted '${title}'`, { exact: true })).toBeVisible();
  await expect(editor).toBeHidden();
  await expect(card(page, title)).toHaveCount(0);
  await historySettled(page);
  await navigate(page, "Trash");
  await expect(card(page, title)).toHaveAttribute("aria-busy", "false");
  await openNote(page, title);
  const remove = editor.getByRole("button", { name: "Delete forever" });
  await remove.tap();
  const question = page.getByRole("dialog", { name: "Delete forever", exact: true });
  const proceed = question.getByRole("button", { name: "Delete forever", exact: true });
  const cancel = question.getByRole("button", { name: "Cancel" });
  await expect(cancel).toBeFocused();
  await expect(proceed).toBeEnabled();
  await context.setOffline(true);
  await expect(proceed).toBeDisabled();
  await expect(question.getByRole("status")).toHaveText("Reconnect to delete notes forever.");
  await cancel.tap();
  await expect(question).toBeHidden();
  await expect(remove).toBeDisabled();
  await expect(editor).toContainText("A message to remember");
  await context.setOffline(false);
  await expect(remove).toBeEnabled();
  await historySettled(page);
  await page.reload();
  await expect(editor).toContainText("A message to remember");
});

test("Back leaves a scrolled list of notes at the same position", async ({ page }) => {
  await page.goto("/notes");
  for (let i = 0; i < 10; i++)
    await capture(
      page,
      `Trip ${i}`,
      "Go to the station\nPick up tickets\nFind the right platform\nGet a coffee\nMeet Allan",
    );
  await button(page, "List view").tap();
  await expect(button(page, "Grid view")).toBeVisible();
  const scroller = await page
    .locator(".notes-grid")
    .first()
    .evaluateHandle((grid) => {
      let parent = grid.parentElement;
      while (parent) {
        if (
          /auto|scroll/.test(getComputedStyle(parent).overflowY) &&
          parent.scrollHeight > parent.clientHeight
        )
          return parent;
        parent = parent.parentElement;
      }
      return document.documentElement;
    });
  for (const position of [600, 900]) {
    await scroller.evaluate((element, top) => {
      element.scrollTop = top;
    }, position);
    const top = () => scroller.evaluate((element) => element.scrollTop);
    await expect.poll(top).toBe(position);
    const current = page.locator(".notes-card-body").filter({ hasText: "Get a coffee" });
    const index = await current.evaluateAll((rows) =>
      rows.findIndex((row) => {
        const rect = row.getBoundingClientRect();
        return rect.top >= 120 && rect.bottom < window.innerHeight - 120;
      }),
    );
    expect(index).toBeGreaterThanOrEqual(0);
    await current.nth(index).tap();
    const editor = page.getByRole("dialog", { name: "Edit note", exact: true });
    await expect(editor.getByRole("textbox", { name: "Note body" })).toBeVisible();
    await page.goBack();
    await expect(editor).toBeHidden();
    await historySettled(page);
    await expect.poll(top).toBe(position);
  }
});
