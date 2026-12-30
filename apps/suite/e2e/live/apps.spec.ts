// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
// Every app that keeps something of yours (Ask and Agent are in assistant.spec.ts; Home and Insights do not), starting from an empty pod on a real server: create something through the screens,
// reload, and find it again. The demo pod hides most of what a real server does differently, so
// these are the tests that say an app works for a person with their own pod.

import type { Page } from "@playwright/test";
import { strToU8, zipSync } from "fflate";
import { PLAIN_SAMPLES } from "../../../../packages/pod-connectors/test/export-samples";
import { powerPointFile, zip } from "../../test/slides/pptx-fixtures";
import { historySettled } from "../history";
import { markKnownGap } from "./known-gaps";
import {
  expect,
  newContext,
  onWrite,
  openWith,
  PHONE,
  podTrouble,
  searchFor,
  sendMessage,
  settled,
  sheetCsv,
  showCalendars,
  sidebar,
  signIn,
  test,
  withinBudget,
} from "./people";

test.beforeEach(() => markKnownGap(test.info()));

const main = (page: Page) => page.getByRole("main");
const button = (page: Page, name: string | RegExp) =>
  page.getByRole("button", { name, exact: true }).first();
/** Once the change is saved, load the page afresh so that it can only come from the pod. */
async function reload(page: Page, path?: string) {
  await settled(page);
  await (path ? page.goto(path) : page.reload());
}

test("Tasks keeps a task in the Inbox", async ({ page }) => {
  await page.goto("/tasks/inbox");
  await expect(page.getByText("Your Inbox is empty")).toBeVisible({ timeout: 20_000 });
  await page.keyboard.press("q");
  const input = page.getByPlaceholder(/^Add a task…/);
  await input.fill("Water the tomatoes");
  await input.press("Enter");
  await input.press("Escape");
  await expect(main(page).getByText("Water the tomatoes").first()).toBeVisible();
  await reload(page);
  await expect(main(page).getByText("Water the tomatoes").first()).toBeVisible();
  // Everything is in place now, so this is what every save after the first costs.
  await withinBudget(page, { chain: 4, requests: 6 }, async () => {
    await page.keyboard.press("q");
    await input.fill("Tie up the beans");
    await input.press("Enter");
    await expect(main(page).getByText("Tie up the beans").first()).toBeVisible();
  });
});

// The project's page has a temporary address until the pod has the project. The move to its lasting
// one used to close the box a task was being typed in, before the task was saved.
test("Tasks keeps a task typed into a project that is still being created", async ({ page }) => {
  await page.goto("/tasks/inbox");
  // The Inbox may hold an earlier test's task, so wait for the lists, not for an empty page.
  await expect(page.getByLabel("New task", { exact: true })).toBeAttached({ timeout: 20_000 });
  let create = () => {};
  const held = new Promise<void>((resolve) => {
    create = resolve;
  });
  await onWrite(page, async ({ method, url }) => {
    if (method === "PUT" && /\/greenhouse\.ttl$/.test(url)) await held;
    return "send" as const;
  });
  const drawer = page.getByRole("button", { name: "Toggle sidebar", exact: true });
  if (PHONE) await drawer.click();
  await button(page, "New project").click();
  await page.getByLabel("New project name", { exact: true }).fill("Greenhouse");
  await page.getByLabel("New project name", { exact: true }).press("Enter");
  await page
    .getByRole("link", { name: /Greenhouse/ })
    .first()
    .click();
  await expect(page.getByRole("heading", { level: 1, name: "Greenhouse" })).toBeVisible();
  const temporary = page.url();
  if (PHONE) await button(page, "New task").click();
  else await page.keyboard.press("q");
  const input = page.getByPlaceholder(/^Add a task…/);
  await input.fill("Clean the glass");
  create();
  await expect(page).not.toHaveURL(temporary);
  await expect(input).toHaveValue("Clean the glass");
  await input.press("Enter");
  await expect(input).toHaveValue("");
  await input.press("Escape");
  await expect(main(page).getByText("Clean the glass").first()).toBeVisible();
  await reload(page);
  await expect(page.getByRole("heading", { level: 1, name: "Greenhouse" })).toBeVisible();
  await expect(main(page).getByText("Clean the glass").first()).toBeVisible();
});

test("Notes keeps a note", async ({ page }) => {
  await page.goto("/notes");
  await button(page, "Create a note").click();
  await page.getByRole("textbox", { name: "Note title", exact: true }).fill("Seed order");
  await page.getByRole("textbox", { name: "Note text", exact: true }).fill("Two packets of kale");
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await expect(main(page).getByText("Seed order").first()).toBeVisible();
  await reload(page, "/notes");
  await expect(main(page).getByText("Seed order").first()).toBeVisible();
});

test("Notes keeps one change after another to a note just written, and moves it", async ({
  page,
}) => {
  await page.goto("/notes");
  await page.getByRole("textbox", { name: "Take a note", exact: true }).click();
  await page.getByRole("textbox", { name: "Note title", exact: true }).fill("Compost");
  await page.getByRole("textbox", { name: "Note text", exact: true }).fill("Turn it");
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await settled(page);
  const card = page.getByRole("article", { name: "Compost", exact: true });
  await card.getByRole("button", { name: "Compost" }).click();
  const dialog = page.getByRole("dialog", { name: "Edit note", exact: true });
  const body = dialog.getByRole("textbox", { name: "Note body", exact: true });
  // This server answers a write without a version, and then refused every later change.
  for (const words of [" on Monday", " and Friday"]) {
    await body.press("ControlOrMeta+End");
    await body.pressSequentially(words);
    await expect(dialog.getByRole("status")).toHaveText("Saved");
    await settled(page);
  }
  await dialog.getByRole("button", { name: "Archive note", exact: true }).click();
  await expect(dialog).toBeHidden();
  await reload(page, "/notes/archive");
  await expect(card).toContainText("Turn it on Monday and Friday");
});

test("Notes shows the same pins, colours and order in the person's other browser", async ({
  page,
  me,
  browser,
}) => {
  await page.goto("/notes");
  const list = (on: Page) => on.getByRole("article").filter({ hasText: "To sow" });
  const card = (on: Page, name: string) => on.getByRole("article", { name, exact: true });
  for (const title of ["Radish", "Parsnip", "Leek"]) {
    await page.getByRole("textbox", { name: "Take a note", exact: true }).click();
    await page.getByRole("textbox", { name: "Note title", exact: true }).fill(title);
    await page.getByRole("textbox", { name: "Note text", exact: true }).fill("To sow");
    await page.getByRole("button", { name: "Close", exact: true }).click();
    await expect(card(page, title)).toHaveAttribute("aria-busy", "false");
  }
  await expect(list(page).getByRole("heading")).toHaveText(["Leek", "Parsnip", "Radish"]);
  // A touch screen has no hover bar. The same buttons are in the open note.
  const actions = async (on: Page, name: string) => {
    const note = card(on, name);
    if (PHONE) {
      await note.getByRole("button", { name }).tap();
      return on.getByRole("dialog", { name: "Edit note", exact: true });
    }
    await note.hover();
    return note;
  };
  const closeNote = async (on: Page) => {
    if (!PHONE) return;
    const dialog = on.getByRole("dialog", { name: "Edit note", exact: true });
    await dialog.getByRole("button", { name: "Close", exact: true }).click();
    await expect(dialog).toBeHidden();
    await historySettled(on);
  };
  const paint = async (on: Page, name: string, colour: string) => {
    const note = await actions(on, name);
    await note.getByRole("button", { name: "Note colour", exact: true }).click();
    await on.getByTitle(colour, { exact: true }).click();
    await on.keyboard.press("Escape");
    await expect(on.getByTitle(colour, { exact: true })).toHaveCount(0);
    await closeNote(on);
    await expect(card(on, name)).toHaveAttribute("data-note-colour", colour.toLowerCase());
  };
  const pin = async (on: Page, name: string) => {
    const note = await actions(on, name);
    await note.getByRole("button", { name: "Pin note", exact: true }).click();
    await expect(note.getByRole("button", { name: "Unpin note", exact: true })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await closeNote(on);
  };
  const pinned = async (on: Page, name: string) => {
    const note = await actions(on, name);
    const unpin = note.getByRole("button", { name: "Unpin note", exact: true });
    await expect(unpin).toBeAttached();
    await expect(unpin).toHaveAttribute("aria-pressed", "true");
    await closeNote(on);
  };
  await pin(page, "Radish");
  await paint(page, "Parsnip", "Teal");
  // The colours give the keyboard back to their button as they close.
  await expect(page.getByTitle("Teal", { exact: true })).toHaveCount(0);
  await card(page, "Leek").locator(".notes-card-body").press("Shift+J");
  await expect(list(page).getByRole("heading")).toHaveText(["Radish", "Parsnip", "Leek"]);
  await settled(page);

  const context = await newContext(browser);
  const other = await context.newPage();
  await signIn(other, me.person);
  await other.goto("/notes");
  await expect(list(other).getByRole("heading")).toHaveText(["Radish", "Parsnip", "Leek"]);
  await expect(card(other, "Parsnip")).toHaveAttribute("data-note-colour", "teal");
  await pinned(other, "Radish");

  // Both browsers change something before either looks again; neither loses its change.
  await paint(other, "Leek", "Pink");
  await pin(page, "Parsnip");
  await settled(other);
  await settled(page);
  for (const on of [page, other]) {
    await reload(on);
    await expect(card(on, "Leek")).toHaveAttribute("data-note-colour", "pink");
    await pinned(on, "Parsnip");
  }
  await context.close();
});

test("Notes sends a note queued offline to the storage it was written for, and no other", async ({
  page,
  me,
}) => {
  const written: string[] = [];
  await onWrite(page, ({ method, url }) => {
    if (method === "PUT") written.push(url);
    return "send";
  });
  await page.goto("/notes");
  const capture = async (title: string, text: string) => {
    await page.getByRole("textbox", { name: "Take a note", exact: true }).click();
    await page.getByRole("textbox", { name: "Note title", exact: true }).fill(title);
    await page.getByRole("textbox", { name: "Note text", exact: true }).fill(text);
    await page.getByRole("button", { name: "Close", exact: true }).click();
  };
  await expect(page.getByRole("textbox", { name: "Take a note", exact: true })).toBeVisible();
  await settled(page);
  await page.context().setOffline(true);
  await capture("Bulbs", "Plant them in October");
  await capture("Hedge", "Cut it in August");
  const card = (title: string) => page.getByRole("article", { name: title, exact: true });
  await expect(card("Hedge")).toContainText("Saved on this device");
  // The second note is from when this account kept its data in another storage.
  const storages = await page.evaluate(() => {
    const found: Record<string, string> = {};
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith("suite.notes.capture-queue.v1")) continue;
      const entry = JSON.parse(localStorage.getItem(key) ?? "");
      found[entry.input.title] = entry.podRoot;
      if (entry.input.title === "Hedge")
        localStorage.setItem(
          key,
          JSON.stringify({ ...entry, podRoot: "https://previous-storage.example/" }),
        );
    }
    return found;
  });
  expect(storages).toEqual({ Bulbs: me.person.storage, Hedge: me.person.storage });
  await page.context().setOffline(false);
  await expect(card("Bulbs")).not.toContainText("Saved on this device", { timeout: 30_000 });
  await reload(page, "/notes");
  await expect(card("Bulbs")).toContainText("Plant them in October");
  const waiting = page.getByRole("region", { name: "Kept for another storage", exact: true });
  await expect(waiting).toContainText("Hedge");
  await expect(card("Hedge")).toHaveCount(0);
  expect(written.filter((url) => /hedge/i.test(url))).toEqual([]);
  await waiting.getByRole("button", { name: "Save here: Hedge", exact: true }).click();
  await expect(waiting).toHaveCount(0);
  await reload(page, "/notes");
  await expect(card("Hedge")).toContainText("Cut it in August");
  expect(written.filter((url) => url.includes("previous-storage"))).toEqual([]);
});

test("Notes keeps what was imported from Google Keep", async ({ page }) => {
  await page.goto("/notes");
  await sidebar(page);
  await page
    .getByRole("navigation", { name: "Notes folders" })
    .getByRole("button", { name: "More", exact: true })
    .click();
  await page.getByRole("menuitem", { name: "Import from Keep", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Import from Google Keep", exact: true });
  const note = (value: object) =>
    strToU8(JSON.stringify({ isTrashed: false, isPinned: false, isArchived: false, ...value }));
  await dialog.getByLabel("Takeout ZIP or note files", { exact: true }).setInputFiles({
    name: "takeout.zip",
    mimeType: "application/zip",
    buffer: Buffer.from(
      zipSync({
        "Takeout/Keep/Walk.json": note({
          title: "Walk",
          textContent: "Read the guide first",
          textContentHtml:
            '<p>Read <a href="https://example.org/guide">the guide</a> <b>first</b></p>',
        }),
        "Takeout/Keep/Bag.json": note({
          title: "Bag",
          listContent: [
            { text: "Map", isChecked: true },
            { text: "Water", isChecked: false },
          ],
          labels: [{ name: "Hiking" }],
        }),
      }),
    ),
  });
  await dialog.getByRole("button", { name: "Import 2 notes", exact: true }).click();
  await expect(dialog.getByRole("status")).toHaveText("Imported 2 notes.");
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  await expect(dialog).toBeHidden();
  if (PHONE) {
    await page
      .getByRole("navigation", { name: "Notes folders" })
      .getByRole("link", { name: "Notes", exact: true })
      .click();
    await historySettled(page);
  }
  await reload(page, "/notes");
  const bag = page.getByRole("article", { name: "Bag", exact: true });
  await expect(bag.getByRole("checkbox", { name: "Map", exact: true })).toBeChecked();
  await expect(bag.getByRole("checkbox", { name: "Water", exact: true })).not.toBeChecked();
  await expect(bag).toContainText("Hiking");
  await page
    .getByRole("article", { name: "Walk", exact: true })
    .getByRole("button", { name: "Walk" })
    .click();
  const body = page.getByRole("textbox", { name: "Note body", exact: true });
  await expect(body.getByRole("link", { name: "the guide" })).toBeVisible();
  await expect(body.locator("strong")).toHaveText("first");
});

test("Docs keeps a document", async ({ page }) => {
  await page.goto("/docs/new");
  await page.getByRole("textbox", { name: "Document title", exact: true }).fill("Trellis plan");
  await page.getByRole("textbox", { name: "Document body" }).fill("Cedar posts, two metres apart");
  await expect(page.getByText(/^Saved/).first()).toBeVisible();
  await reload(page);
  // Until its details are read, the page is headed by the document's first words.
  const body = page.getByRole("textbox", { name: "Document body" });
  await expect(body.getByText("Cedar posts, two metres apart")).toBeVisible();
  await page.goto("/docs");
  await expect(main(page).getByText("Trellis plan").first()).toBeVisible();
  // Search reads the document from the server; the list knows only the name.
  await searchFor(page, "cedar");
  const found = page.getByRole("option", { name: /Trellis plan/ }).first();
  await expect(found).toContainText("Cedar", { timeout: 20_000 });
});

test("Docs keeps two documents with the same name apart", async ({ page }) => {
  for (const words of ["The first list", "The second list"]) {
    await page.goto("/docs/new");
    await page.getByRole("textbox", { name: "Document title", exact: true }).fill("Shopping");
    await page.getByRole("textbox", { name: "Document body" }).fill(words);
    await expect(page.getByText(/^Saved/).first()).toBeVisible();
    await reload(page);
    // The first line is the document's heading for screen readers too.
    await expect(page.getByRole("textbox", { name: "Document body" })).toContainText(words);
  }
});

// The second time, the folder of an earlier deletion is in the way of nothing.
test("Docs brings a deleted document back, and lets it be deleted again", async ({ page }) => {
  // Drive checks privacy as it moves the folders file by file. Undo waits for both trips,
  // over four minutes on a busy WebKit runner. Drive's own tests count the requests.
  test.setTimeout(900_000);
  await page.goto("/docs/new");
  await page.getByRole("textbox", { name: "Document title", exact: true }).fill("Bulb order");
  await page.getByRole("textbox", { name: "Document body" }).fill("Forty tulips");
  await expect(page.getByText(/^Saved/).first()).toBeVisible();
  await settled(page);
  await page.goto("/docs");
  const row = main(page).getByRole("link", { name: "Bulb order", exact: true });
  const remove = async () => {
    await button(page, "Actions for Bulb order").click();
    await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
    await expect(row).toBeHidden();
  };
  await remove();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(row).toBeVisible({ timeout: 360_000 });
  await settled(page);
  await row.click();
  await expect(page.getByRole("textbox", { name: "Document body" })).toContainText("Forty tulips");
  await page.goto("/docs");
  await remove();
  // Said once the server has moved all of it, which can take a while the first time.
  await expect(page.getByText("Deleted “Bulb order”")).toBeVisible({ timeout: 240_000 });
  await reload(page, "/docs");
  await expect(button(page, "Refresh documents")).toBeEnabled();
  await settled(page);
  await expect(row).toBeHidden();
});

test("Sheets keeps a spreadsheet, and search finds its cells", async ({ page }) => {
  await page.goto("/sheets/new");
  const canvas = page.locator('canvas[id^="univer-sheet-main-canvas"]');
  await canvas.click({ position: { x: 80, y: 32 } });
  await page.keyboard.type("Compost");
  await page.keyboard.press("Enter");
  await expect(page.getByText(/^Saved/).first()).toBeVisible();
  await reload(page);
  expect(await sheetCsv(page)).toBe("Compost");
  await page.goto("/sheets");
  await expect(main(page).getByText("Untitled spreadsheet").first()).toBeVisible();
  // Search reads the cells from the server; the list knows only the name.
  await searchFor(page, "compost");
  const found = page.getByRole("option", { name: /Untitled spreadsheet/ }).first();
  await expect(found).toContainText("Compost", { timeout: 20_000 });
});

test("Slides keeps a presentation", async ({ page }) => {
  await page.goto("/slides");
  await button(page, "Blank").click();
  const title = page.getByRole("textbox", { name: "Slide title", exact: true });
  await title.click();
  await page.keyboard.type("Orchard update");
  await button(page, "New slide").click();
  await page.keyboard.type("What grew");
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  await reload(page, "/slides");
  await button(page, "Orchard update").click();
  await expect(title).toHaveText("Orchard update");
  await page.getByRole("navigation", { name: "Slides" }).getByRole("button").nth(1).click();
  await expect(title).toHaveText("What grew");
});

test("Slides opens a PowerPoint file from Drive", async ({ page }) => {
  await page.goto("/drive");
  await page.getByTestId("drive-upload-input").setInputFiles({
    name: "Harbour map.pptx",
    mimeType: "",
    buffer: Buffer.from(zip(powerPointFile())),
  });
  // The row is there before its contents are.
  await expect(page.getByRole("heading", { name: "1 upload complete" })).toBeVisible();
  const file = page.getByRole("row", { name: /Harbour map\.pptx/ }).first();
  await openWith(file, /^Slides/);
  const name = page.getByLabel("Presentation name", { exact: true });
  await expect(name).toHaveValue("Harbour map");
  await reload(page, "/slides");
  await button(page, "Harbour map").click();
  await expect(name).toHaveValue("Harbour map");
  // The file it was made from is still there.
  await page.goto("/drive");
  await expect(file).toBeVisible();
});

test("Slides brings a deleted presentation back from Trash", async ({ page }) => {
  test.setTimeout(240_000);
  await page.goto("/slides");
  await button(page, "Blank").click();
  const name = page.getByLabel("Presentation name", { exact: true });
  await name.fill("Seed list");
  await name.press("Enter");
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  await reload(page, "/slides");
  await button(page, "Options for Seed list").click();
  await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
  // It moves to Trash once it can no longer be undone.
  await expect(page.getByText("Deleted “Seed list”")).toBeVisible();
  await expect(page.getByText("Deleted “Seed list”")).toBeHidden({ timeout: 15_000 });
  await settled(page);
  await page.goto("/drive/trash");
  await button(page, "Restore: Seed list").click();
  // Said once the server has moved it back: about as long as deleting took, 20 to 40 seconds.
  await expect(page.getByText("Restored Seed list")).toBeVisible({ timeout: 120_000 });
  await reload(page, "/slides");
  await button(page, "Seed list").click();
  await expect(name).toHaveValue("Seed list");
});

test("Whiteboard keeps a board", async ({ page }) => {
  await page.goto("/whiteboard");
  await button(page, "New board").click();
  await page.getByLabel("Board name", { exact: true }).fill("Bed layout");
  await page.getByRole("button", { name: "Create board", exact: true }).click();
  await page.getByRole("button", { name: "Rectangle (R)", exact: true }).click();
  const shapes = page.locator(".wb-svg > g > *:not(.wb-selection, .wb-marks)");
  await expect(shapes).toHaveCount(0);
  const canvas = await page.locator(".wb-svg").boundingBox();
  if (!canvas) throw new Error("The board has no canvas");
  // The middle: the panel of styles opens over its left side.
  const middle = canvas.x + canvas.width / 2;
  await page.mouse.move(middle, canvas.y + 200);
  await page.mouse.down();
  await page.mouse.move(middle + 85, canvas.y + 300, { steps: 4 });
  await page.mouse.up();
  await expect(shapes).toHaveCount(1);
  await expect(page.getByText("Saved", { exact: true }).first()).toBeVisible();
  await reload(page, "/whiteboard");
  await button(page, "Open Bed layout").click();
  await expect(shapes).toHaveCount(1);
});

test("Drive keeps an uploaded file", async ({ page }) => {
  await page.goto("/drive");
  await page.getByTestId("drive-upload-input").setInputFiles({
    name: "soil-report.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("pH 6.5"),
  });
  const file = page.getByRole("row", { name: /soil-report\.txt/ }).first();
  await expect(file).toBeVisible();
  await reload(page);
  await expect(file).toBeVisible();
});

test("Photos keeps an uploaded photo", async ({ page }) => {
  await page.goto("/photos");
  await page.getByRole("button", { name: "Upload", exact: true }).first().waitFor();
  const png = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 64;
    const context = canvas.getContext("2d") as CanvasRenderingContext2D;
    context.fillStyle = "seagreen";
    context.fillRect(0, 0, 64, 64);
    return canvas.toDataURL("image/png").split(",")[1] as string;
  });
  await page.getByLabel("Upload photos and videos", { exact: true }).setInputFiles({
    name: "leaf.png",
    mimeType: "image/png",
    buffer: Buffer.from(png, "base64"),
  });
  // The picture itself: its placeholder, shown when it cannot be read, is an image to a screen reader.
  const photo = main(page).locator("img").first();
  // On ACP the save reads the rules of every folder above, several times over.
  await expect(photo).toBeVisible({ timeout: 45_000 });
  await reload(page, "/photos");
  await expect(photo).toBeVisible();
});

test("Calendar keeps an event", async ({ page }) => {
  await page.goto("/calendar/month?d=2027-01-01");
  await main(page).getByRole("link", { name: "New event", exact: true }).click();
  // A phone opens the form as a page.
  const popover = PHONE ? main(page) : page.getByRole("dialog");
  await popover.getByLabel("Title", { exact: true }).fill("Plant sale");
  // A new account has no calendar: the event's is made with it.
  await expect(popover.getByRole("combobox", { name: "Calendar" })).toContainText("My calendar");
  await popover.getByRole("button", { name: "Save", exact: true }).click();
  // A phone's month shows dots; the chosen day lists what is on it.
  const event = main(page).getByText("Plant sale").filter({ visible: true }).first();
  await expect(event).toBeVisible();
  await reload(page);
  await expect(event).toBeVisible();
});

test("Calendar's settings, names and deletions are kept in the pod", async ({ page }) => {
  await page.goto("/calendar/settings");
  const section = page.getByRole("region", { name: "Calendar settings", exact: true });
  const weekStart = section.getByLabel("Week starts on", { exact: true });
  const saved = page.waitForResponse(
    (answer) =>
      answer.url().endsWith("/settings/suite/calendar.json") && answer.request().method() === "PUT",
  );
  await weekStart.selectOption("Saturday");
  expect((await saved).ok()).toBe(true);
  // A new device: nothing of Calendar's is kept there.
  await page.evaluate(() => {
    for (const key of Object.keys(localStorage))
      if (key.startsWith("suite:calendar:")) localStorage.removeItem(key);
  });
  await reload(page);
  await expect(weekStart).toHaveValue("6");
  await expect(section).toContainText("kept in your pod");

  await page.goto("/calendar/week?d=2027-01-06");
  await showCalendars(page);
  await page.getByRole("button", { name: "Create calendar", exact: true }).first().click();
  const create = page.getByRole("dialog", { name: "Create calendar", exact: true });
  await create.getByLabel("Name", { exact: true }).fill("Allotment");
  await create.getByRole("button", { name: "Create", exact: true }).click();
  const box = (name: string) => page.getByRole("checkbox", { name: `Show ${name} calendar` });
  await expect(box("Allotment")).toBeVisible();
  const choose = async (name: string, item: string) => {
    await showCalendars(page);
    await page.getByRole("button", { name: `${name} calendar menu`, exact: true }).click();
    await page.getByRole("menuitem", { name: item, exact: true }).click();
  };
  await choose("Allotment", "Name and colour…");
  const edit = page.getByRole("dialog", { name: "Edit calendar", exact: true });
  await edit.getByLabel("Name", { exact: true }).fill("Garden");
  await edit.getByRole("button", { name: "Save", exact: true }).click();
  await expect(box("Garden")).toBeVisible();
  await reload(page);
  await choose("Garden", "Delete…");
  const ask = page.getByRole("alertdialog");
  await expect(ask).toContainText("It has no events.");
  await ask.getByRole("button", { name: "Delete calendar", exact: true }).click();
  await expect(ask).toBeHidden();
  await reload(page);
  // The list has loaded: another journey may have left a calendar in this account.
  // On a phone it is in the sidebar, so there the page's own words say that it has.
  await expect(
    page
      .getByRole("heading", { name: "Your calendar starts here", exact: true })
      .or(
        PHONE
          ? page.getByText(/events loaded/)
          : page.getByRole("checkbox", { name: /^Show .* calendar$/ }),
      )
      .first(),
  ).toBeAttached();
  await showCalendars(page);
  await expect(box("Garden")).toHaveCount(0);
});

// The server describes its storage above each pod, and the check for a private folder used to
// refuse to read that, so nothing at all could be imported here.
test("Connect puts a Google Takeout calendar where Calendar shows it", async ({ page }) => {
  const calendar = [
    "BEGIN:VCALENDAR",
    "BEGIN:VEVENT",
    "UID:barn-dance",
    "SUMMARY:Barn dance",
    "DTSTART:20270115T190000Z",
    "DTEND:20270115T210000Z",
    "END:VEVENT",
    "END:VCALENDAR",
    "",
  ].join("\r\n");
  await page.goto("/connect/google-takeout");
  await page.getByLabel(/Drop your .*file here/).setInputFiles({
    name: "takeout.zip",
    mimeType: "application/zip",
    buffer: Buffer.from(zipSync({ "Takeout/Calendar/Village hall.ics": strToU8(calendar) })),
  });
  // Several documents, each checked to be private before and after its write.
  await expect(page.getByRole("heading", { name: "Added 1 item to Calendar" })).toBeVisible({
    timeout: 45_000,
  });
  await reload(page, PHONE ? "/calendar/agenda?d=2027-01-15" : "/calendar/month?d=2027-01-01");
  await sidebar(page);
  await expect(page.getByRole("checkbox", { name: "Show Village hall calendar" })).toBeVisible();
  if (PHONE) await page.keyboard.press("Escape");
  await main(page)
    .getByRole("button", { name: /^Barn dance,/ })
    .first()
    .click();
  await expect(page.getByText(/^Imported from Google\./)).toBeVisible();
});

const dropped = async (page: Page, name: string, text: string) => {
  await page.goto("/connect");
  await page
    .getByLabel(/Drop a file you downloaded from another service/)
    .setInputFiles({ name, mimeType: "text/csv", buffer: Buffer.from(text) });
  await button(page, "Add to my pod").click();
};

test("Connect adds a bank statement to Money, once", async ({ page }) => {
  // Money opens an account on this month.
  const today = new Date().toLocaleDateString("en-GB");
  const statement = `Transaction ID,Date,Time,Type,Name,Emoji,Category,Amount,Currency,Local amount,Local currency
tx-1,${today},12:00:00,Card payment,Seed merchant,,Shopping,-5.25,GBP,-5.25,GBP
`;
  await dropped(page, "statement.csv", statement);
  await button(page, "Add 1 transaction").click();
  await expect(page.getByRole("heading", { name: "Added 1 item to Money" })).toBeVisible();
  await reload(page, "/money/accounts");
  await main(page).getByRole("link", { name: /Monzo/ }).first().click();
  await expect(main(page).getByText("Seed merchant").first()).toBeVisible();
  await dropped(page, "statement.csv", statement);
  await button(page, "Add 1 transaction").click();
  await expect(page.getByRole("heading", { name: "You already have all of this" })).toBeVisible();
});

test("Connect turns saved links into bookmarks", async ({ page }) => {
  await dropped(
    page,
    "pocket.csv",
    "title,url,time_added,tags,status\nGrowing leeks,https://example.org/leeks,1767225600,,unread\n",
  );
  await expect(page.getByRole("heading", { name: "Added 1 item to Bookmarks" })).toBeVisible();
  await reload(page, "/bookmarks");
  await expect(main(page).getByText("Growing leeks").first()).toBeVisible();
});

// Files that import without a complaint can still end up where no page shows them, so each row
// follows the link that the result offers. One person adds them all, as somebody would.
test("Connect puts each service's file where its result says, once", async ({ page }) => {
  test.slow();
  const services = [
    ["Netflix", "Added 2 items to Media", "Open Media", "Paper Lanterns"],
    ["Apple Health", "Added 1 item to Body & Health", "See in Body & Health", "30 min 30 sec"],
    ["ChatGPT", "Added 1 item to Documents", "See in Documents", "Planning a garden"],
    ["Uber", "Added 2 items to Mobility and Financial", "See in Mobility", "UberX in Exampleton"],
  ] as const;
  const result = (name: string) => page.getByRole("heading", { name, exact: true });
  const add = async (label: string) => {
    const sample = PLAIN_SAMPLES.find((one) => one.label === label);
    if (!sample) throw new Error(`No sample file for ${label}`);
    await dropped(page, sample.name, String(sample.content));
  };
  for (const [label, added, link, shown] of services)
    await test.step(label, async () => {
      await add(label);
      await expect(result(added)).toBeVisible({ timeout: 45_000 });
      await main(page).getByRole("link", { name: link, exact: true }).click();
      await expect(main(page).getByText(shown).first()).toBeVisible();
    });
  await test.step("the same file again", async () => {
    await add("Netflix");
    await expect(result("You already have all of this")).toBeVisible({ timeout: 45_000 });
  });
});

// A new person had to press "Create address book" first. Seconds after sign-up, while Home was
// setting up the same documents, that ended in "Contacts changed elsewhere" and "Finish setup".
test("Contacts keeps a new person's first contact, with a label, and Ask answers from it", async ({
  page,
}) => {
  await page.goto("/contacts");
  await expect(page.getByRole("heading", { name: "No contacts yet", exact: true })).toBeVisible({
    timeout: 20_000,
  });
  await expect(button(page, /address book/i)).toHaveCount(0);
  await page.getByRole("link", { name: "New contact", exact: true }).first().click();
  const box = (name: string) => page.getByRole("textbox", { name, exact: true });
  await expect(box("Full name")).toBeFocused();
  await page.keyboard.type("Hazel Fenn");
  await box("Email 1").fill("hazel@example.org");
  await page.getByRole("combobox", { name: "Email 1 Label", exact: true }).selectOption("Home");
  await box("Phone 1").fill("+44 20 7946 0018");
  await page.getByRole("combobox", { name: "Phone 1 Label", exact: true }).selectOption("Work");
  await box("Job title").fill("Gardener");
  await button(page, "Add website").click();
  await box("Website 1").fill("https://hazel.example/garden");
  await box("Day").fill("14");
  await page.getByRole("combobox", { name: "Month", exact: true }).selectOption("March");
  await box("New label").fill("Allotment");
  await box("New label").press("Enter");
  await button(page, "Save contact").click();
  const card = page.getByRole("region", { name: "Contact details", exact: true });
  await expect(card.getByRole("heading", { name: "Hazel Fenn", exact: true })).toBeVisible();
  await settled(page);
  await expect(page.getByText(/changed elsewhere|unfinished|Finish setup/)).toHaveCount(0);
  await reload(page);
  await expect(card.getByRole("heading", { name: "Hazel Fenn", exact: true })).toBeVisible();
  await expect(card).toContainText("Allotment");
  await expect(
    card.getByRole("link", { name: "Call Hazel Fenn: +44 20 7946 0018 (work)", exact: true }),
  ).toBeVisible();
  await expect(
    card.getByRole("link", { name: "Email Hazel Fenn: hazel@example.org (home)", exact: true }),
  ).toBeVisible();
  await expect(card.getByText("Gardener", { exact: true })).toBeVisible();
  await expect(card).toContainText("hazel.example/garden");
  await expect(card.getByText(/^(14 March|March 14)$/)).toBeVisible();
  await reload(page, "/contacts");
  await expect(page.locator(".con-list-heading").getByRole("status")).toHaveText("1 contact");
  await expect(page.getByText("Hazel Fenn").first()).toBeVisible();
  await expect(page.getByText(/changed elsewhere|unfinished|Finish setup/)).toHaveCount(0);
  await page.goto("/ask");
  const question = page.getByRole("textbox", { name: "Your question", exact: true });
  await question.fill("What is Hazel's email address?");
  await question.press("Enter");
  await expect(page.getByRole("region", { name: "Answer", exact: true })).toContainText(
    "hazel@example.org",
    { timeout: 45_000 },
  );
});

test("Mail keeps an imported mailbox", async ({ page, browser }) => {
  await page.goto("/mail/inbox");
  await expect(page.getByRole("heading", { name: "Can't reach your storage" })).toHaveCount(0);
  await page.goto("/mail/import");
  await page.getByLabel("Mailbox file", { exact: true }).setInputFiles({
    name: "post.mbox",
    mimeType: "application/mbox",
    buffer: Buffer.from(
      [
        "From hazel@example.org Tue Dec 01 09:00:00 2026",
        "From: Hazel Fenn <hazel@example.org>",
        "To: robin@example.com",
        "Subject: Spare seedlings",
        "Date: Tue, 1 Dec 2026 09:00:00 +0000",
        "Message-ID: <seedlings@example.org>",
        "",
        "Would you like some?",
        "",
      ].join("\r\n"),
    ),
  });
  await page.getByRole("button", { name: "Import mailbox", exact: true }).click();
  await page.getByRole("link", { name: "Open Inbox", exact: true }).click();
  await expect(main(page).getByText("Spare seedlings").first()).toBeVisible();
  await reload(page);
  await expect(main(page).getByText("Spare seedlings").first()).toBeVisible();

  await page.goto("/mail/settings");
  const signature = page.getByRole("textbox", { name: "Signature", exact: true });
  const saveSignature = async (text: string) => {
    const [written] = await Promise.all([
      page.waitForResponse(
        (response) =>
          response.request().method() === "PUT" &&
          response.url().endsWith("/settings.ttl") &&
          new URL(response.url()).pathname.includes("/mail/"),
      ),
      signature.fill(text),
    ]);
    expect(written.ok()).toBe(true);
    await expect(page.getByText("Saved", { exact: true })).toBeVisible();
    return written;
  };
  const settings = await saveSignature("Robin, plot 12");
  expect(settings.request().headers()["if-none-match"]).toBe("*");
  // Use the live browser's host mapping with a separate, signed-out context.
  const visitor = await browser.newPage({ ignoreHTTPSErrors: true });
  try {
    expect([401, 403, 404]).toContain((await visitor.goto(settings.url()))?.status());
  } finally {
    await visitor.close();
  }
  await page.evaluate(() => {
    for (const key of Object.keys(localStorage))
      if (key.startsWith("suite.mail.signature.copy.")) localStorage.removeItem(key);
  });
  await reload(page);
  await expect(signature).toHaveValue("Robin, plot 12");
  const changed = await saveSignature("Robin, plot 12\nGarden club");
  expect(changed.url()).toBe(settings.url());
  expect(changed.request().headers()["if-match"]).toBeTruthy();
  await reload(page, "/mail/inbox");
  const row = page.locator("tr[data-thread]").filter({ hasText: "Spare seedlings" });
  const saved = () =>
    expect(page.getByRole("status", { name: "Mail save status", exact: true })).toHaveText("");
  await row.getByRole("checkbox").check();
  await button(page, "Snooze").click();
  const [snooze] = await Promise.all([
    page.waitForResponse(
      (response) =>
        response.request().method() === "PUT" &&
        new URL(response.url()).pathname.includes("/messages/") &&
        response.url().endsWith(".ttl"),
    ),
    page
      .getByRole("dialog")
      .getByRole("button", { name: /^Tomorrow/ })
      .click(),
  ]);
  expect(snooze.ok()).toBe(true);
  expect(snooze.request().headers()["if-match"]).toBeTruthy();
  await expect(row).toHaveCount(0);
  await saved();
  await reload(page, "/mail/snoozed");
  await expect(row).toContainText("Snoozed until");
  await row.getByRole("checkbox").check();
  await button(page, "Change snooze time").click();
  await button(page, "Unsnooze").click();
  await expect(row).toHaveCount(0);
  await saved();
  await reload(page, "/mail/inbox");
  await expect(row).toBeVisible();
  // Deleting moves it to Trash, on the server too; from there it can come back or go for good.
  await row.getByRole("checkbox").check();
  await button(page, "Delete").click();
  await expect(row).toHaveCount(0);
  await saved();
  await reload(page, "/mail/trash");
  await expect(row).toHaveCount(1);
  await row.getByRole("checkbox").check();
  await button(page, "Move to Inbox").click();
  await saved();
  await reload(page, "/mail/inbox");
  await expect(row).toHaveCount(1);
  await row.getByRole("checkbox").check();
  await button(page, "Delete").click();
  await saved();
  await reload(page, "/mail/trash");
  await expect(row).toHaveCount(1);
  await button(page, "Empty Trash").click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Empty Trash" }).click();
  await expect(page.getByText("Trash emptied", { exact: true })).toBeVisible();
  await reload(page, "/mail/trash");
  await expect(page.getByRole("heading", { name: "Nothing in Trash" })).toBeVisible();
});

test("Mail keeps a draft as it is typed, and files it once the email app has sent it", async ({
  page,
}) => {
  await page.goto("/mail/compose");
  await page.getByLabel("To", { exact: true }).fill("hazel@example.org");
  await page.getByLabel("Subject", { exact: true }).fill("Yes to seedlings");
  await page.getByLabel("Message", { exact: true }).fill("Two trays");
  await expect(page).toHaveURL(/\/mail\/compose\?draft=/);
  await page.getByLabel("Message", { exact: true }).fill("Two trays, please.");
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  await reload(page);
  await expect(page.getByLabel("Message", { exact: true })).toHaveValue("Two trays, please.");
  await button(page, "Send").click();
  await expect(page.getByRole("link", { name: "Open email app", exact: true })).toHaveAttribute(
    "href",
    /^mailto:hazel%40example\.org\?subject=Yes%20to%20seedlings&body=Two%20trays/,
  );
  await button(page, "Mark as sent").click();
  await expect(page).toHaveURL(/\/mail\/sent$/);
  await reload(page);
  await expect(main(page).getByText("Yes to seedlings").first()).toBeVisible();
});

test("Chat keeps a room and its messages", async ({ page }) => {
  await page.goto("/chat/new");
  await page.getByRole("button", { name: /^Make it a room/ }).click();
  await page.getByRole("textbox", { name: "Room name", exact: true }).fill("Allotment");
  await page.getByRole("button", { name: "Create room", exact: true }).click();
  const composer = page.getByRole("textbox", { name: /^Message/ });
  await composer.fill("Gate code changed");
  await sendMessage(page, composer);
  // In the conversation, not in the box where it was typed.
  const log = page.getByRole("log", { name: "Messages" });
  await expect(log).toContainText("Gate code changed");
  await expect(page.getByText(/^Sending/)).toHaveCount(0);
  await reload(page);
  await expect(log).toContainText("Gate code changed");
  // A second room may have the same name, and starts empty.
  await page.goto("/chat/new");
  await page.getByRole("button", { name: /^Make it a room/ }).click();
  await page.getByRole("textbox", { name: "Room name", exact: true }).fill("Allotment");
  await page.getByRole("button", { name: "Create room", exact: true }).click();
  await expect(composer).toBeVisible();
  await expect(main(page).getByText("Gate code changed")).toHaveCount(0);
});

test("Bookmarks keeps a link", async ({ page }) => {
  await page.goto("/bookmarks");
  await page.getByLabel("Link to save", { exact: true }).fill("https://example.org/pruning-guide");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(main(page).getByText("Pruning guide").first()).toBeVisible();
  await reload(page);
  await expect(main(page).getByText("Pruning guide").first()).toBeVisible();
});

test("Journal keeps an entry", async ({ page }) => {
  await page.goto("/journal");
  await button(page, "New entry").click();
  const editor = page.getByRole("dialog");
  await editor.getByLabel("Title (optional)").fill("First frost");
  await editor.getByLabel("Your words").fill("The dahlias went overnight.");
  await editor.getByRole("button", { name: "Save entry", exact: true }).click();
  await expect(main(page).getByText("First frost").first()).toBeVisible();
  await reload(page);
  await expect(main(page).getByText("First frost").first()).toBeVisible();
});

test("Recipes keeps an imported recipe", async ({ page }) => {
  await page.goto("/recipes");
  await button(page, "Import").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Or paste the recipe").fill(
    JSON.stringify({
      "@context": "https://schema.org",
      "@type": "Recipe",
      name: "Leek soup",
      recipeIngredient: ["3 leeks", "1 potato"],
      recipeInstructions: [{ "@type": "HowToStep", text: "Simmer until soft." }],
    }),
  );
  await dialog.getByRole("button", { name: "Review recipe" }).click();
  await page.getByRole("button", { name: "Save recipe" }).click();
  await expect(main(page).getByText("Leek soup").first()).toBeVisible();
  await reload(page, "/recipes");
  await expect(main(page).getByText("Leek soup").first()).toBeVisible();
});

test("Trips keeps a trip and its booking, and Undo brings a deleted one back", async ({ page }) => {
  await page.goto("/trips");
  await button(page, "New trip").click();
  await page.getByLabel("Trip name", { exact: true }).fill("Garden show");
  await page.getByLabel("First day", { exact: true }).fill("2027-05-25");
  await page.getByLabel("Last day", { exact: true }).fill("2027-05-28");
  await page.getByRole("button", { name: "Create trip", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Garden show" })).toBeVisible();
  await button(page, "Add bookings").click();
  await page.getByRole("menuitem", { name: "Enter the details", exact: true }).click();
  await page.getByLabel("Flight number", { exact: true }).fill("EX 9");
  await page.getByLabel("From", { exact: true }).fill("Lisbon");
  await page.getByLabel("To", { exact: true }).fill("Funchal");
  await page.getByLabel("Departs: time", { exact: true }).fill("18:05");
  await page.getByRole("button", { name: "Add booking", exact: true }).click();
  const flight = page.getByRole("article", { name: "Flight to Funchal", exact: true });
  await expect(flight).toBeVisible();
  await reload(page);
  await expect(flight).toBeVisible();
  await button(page, "Actions for Flight to Funchal").click();
  await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
  await expect(flight).toHaveCount(0);
  // Undo is offered for eight seconds, so press it as a person would, not once the pod is quiet.
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(flight).toBeVisible();
  // It is shown before it is saved. This is said once the pod has it.
  await expect(page.getByText("'Flight to Funchal' is back").first()).toBeVisible();
  await reload(page);
  await expect(flight).toBeVisible();
  // An idea without a date, with what it costs and a note, and then its day.
  await button(page, "Add bookings").click();
  await page.getByRole("menuitem", { name: "Something without a date", exact: true }).click();
  const form = page.getByRole("dialog", { name: "Add a booking", exact: true });
  await form.getByRole("textbox", { name: "Activity", exact: true }).fill("Orchid house");
  await form.getByText("Cost, notes and more", { exact: true }).click();
  await form.getByLabel("Cost", { exact: true }).fill("12.50");
  await form.getByLabel("Notes", { exact: true }).fill("Closed on Mondays");
  await form.getByRole("button", { name: "Add booking", exact: true }).click();
  const idea = page
    .getByRole("region", { name: "No date yet", exact: true })
    .getByRole("article", { name: "Orchid house" });
  await expect(idea).toBeVisible();
  await reload(page);
  await expect(idea).toContainText("Closed on Mondays");
  await expect(page.getByText(/^Cost so far .*12\.50/)).toBeVisible();
  await button(page, "Actions for Orchid house").click();
  await page.getByRole("menuitem", { name: "Edit", exact: true }).click();
  const edit = page.getByRole("dialog", { name: "Edit booking", exact: true });
  await edit.getByLabel("No date yet", { exact: true }).uncheck();
  await edit.getByLabel("Starts: date", { exact: true }).fill("2027-05-26");
  await edit.getByRole("button", { name: "Save changes", exact: true }).click();
  await reload(page);
  await expect(
    page
      .getByRole("region", { name: /26 May|May 26/ })
      .getByRole("article", { name: "Orchid house" }),
  ).toContainText("Closed on Mondays");
  await page.goto("/trips");
  await expect(main(page).getByText("Garden show").first()).toBeVisible();
});

test("Trips' changes that fail after moving to another app can be saved from there", async ({
  page,
}) => {
  await page.goto("/trips");
  await button(page, "New trip").click();
  await page.getByLabel("Trip name", { exact: true }).fill("Seed fair");
  await page.getByLabel("First day", { exact: true }).fill("2027-03-06");
  await page.getByLabel("Last day", { exact: true }).fill("2027-03-07");
  await page.getByRole("button", { name: "Create trip", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Seed fair" })).toBeVisible();
  await settled(page);
  // Nothing about the insides of a pod is asked of a new account.
  await expect(page.getByText(/Type Index/)).toHaveCount(0);
  // The connection drops just as the change is sent, once the person is in another app.
  const left = Promise.withResolvers<void>();
  let refused = 0;
  let connected = false;
  await onWrite(page, async ({ method, url }) => {
    if (connected || method !== "PUT" || !url.includes("/trips/")) return "send";
    await left.promise;
    refused++;
    return "refuse";
  });
  await button(page, "More actions for this trip").click();
  await page.getByRole("menuitem", { name: "Edit trip", exact: true }).click();
  await page.getByLabel("Trip name", { exact: true }).fill("Seed and plant fair");
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await page.getByRole("link", { name: "Home", exact: true }).first().click();
  await page.waitForURL(/\/home/);
  left.resolve();
  const notice = page.getByText("We couldn't save your trip Seed fair.");
  await expect(notice).toBeVisible();
  // Still no connection: the message comes back, and stays.
  const before = refused;
  await page.getByRole("button", { name: "Try again", exact: true }).click();
  await expect.poll(() => refused).toBeGreaterThan(before);
  await expect(page.getByText("Trying again to save your trip Seed fair")).toHaveCount(0);
  await expect(notice).toBeVisible();
  connected = true;
  await page.getByRole("button", { name: "Try again", exact: true }).click();
  await expect(page.getByText("Saved your trip Seed fair")).toBeVisible();
  await expect(notice).toHaveCount(0);
  await reload(page, "/trips");
  await expect(main(page).getByText("Seed and plant fair").first()).toBeVisible();
});

test("Events publishes an event that a visitor with the link can answer", async ({
  page,
  browser,
}) => {
  await page.goto("/events");
  await button(page, "New event").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name", { exact: true }).fill("Apple day");
  await dialog.getByLabel("Start date", { exact: true }).fill("2027-10-10");
  await dialog.getByLabel("Start time", { exact: true }).fill("11:00");
  await dialog.getByRole("radio", { name: /Anyone with the link/ }).check();
  await dialog.getByRole("button", { name: "Publish", exact: true }).click();
  // On ACP publishing reads the rules of every folder above, for each of its documents.
  await button(page, "Copy invite link").click({ timeout: 45_000 });
  const link = await page.evaluate(() => navigator.clipboard.readText());
  const visitor = await browser.newContext({ ignoreHTTPSErrors: true });
  const visit = await visitor.newPage();
  await visit.goto(link);
  await expect(visit.getByRole("heading", { name: "Apple day" })).toBeVisible();
  await visit.getByLabel("Your name", { exact: true }).fill("Tavi Moss");
  await visit.getByRole("button", { name: "Send reply", exact: true }).click();
  await expect(visit.getByRole("heading", { name: "You replied: Going" })).toBeVisible();
  await reload(page);
  await expect(page.getByRole("region", { name: "Replies" })).toContainText("Tavi Moss");
  await visitor.close();
});

test("Media keeps an item on a shelf", async ({ page }) => {
  await page.goto("/media");
  await button(page, "Add item").click();
  const editor = page.getByRole("dialog");
  await editor.getByLabel("Title", { exact: true }).fill("The Hidden Orchard");
  await editor.getByRole("button", { name: "Add", exact: true }).click();
  await expect(main(page).getByText("The Hidden Orchard").first()).toBeVisible();
  await reload(page);
  await expect(main(page).getByText("The Hidden Orchard").first()).toBeVisible();
});

test("Wallet keeps a card, and puts its renewal in Tasks", async ({ page }) => {
  const nextMonth = new Date(Date.now() + 40 * 86_400_000).toISOString().slice(0, 10);
  await page.goto("/wallet?view=new&type=insurance");
  const add = page.getByRole("dialog");
  await add.getByLabel("Name for this card", { exact: true }).fill("Allotment cover");
  await add.getByLabel("Expires", { exact: true }).fill(nextMonth);
  // The first save: Wallet makes its three folders and closes them to everyone else.
  // Checking what the folders above let others do takes longer where their rules add up (ACP).
  const acp = process.env.SUITE_CSS_ACCESS?.startsWith("acp");
  const budget = acp ? { chain: 16, requests: 48 } : { chain: 9, requests: 16 };
  await withinBudget(page, budget, async () => {
    await add.getByRole("button", { name: "Add to wallet", exact: true }).click();
    await expect(button(page, "Allotment cover")).toBeVisible();
  });
  await reload(page);
  await button(page, "Allotment cover").click();
  const card = page.getByRole("dialog", { name: "Allotment cover", exact: true });
  await card.getByRole("button", { name: "Remind me to renew" }).click();
  await card.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByText("“Renew Allotment cover” is in your Tasks")).toBeVisible({
    timeout: 30_000,
  });
  await page.goto("/tasks/inbox");
  await expect(main(page).getByText("Renew Allotment cover").first()).toBeVisible();
});

test("Wallet opens with its cards and codes where there is no signal", async ({ page, me }) => {
  await page.goto("/wallet?view=new&type=loyalty");
  const add = page.getByRole("dialog");
  await add.getByLabel("Name for this card", { exact: true }).fill("Seed merchant");
  await add.getByLabel("Card number", { exact: true }).fill("SEED-2041");
  await add.getByRole("button", { name: "Add to wallet", exact: true }).click();
  await expect(button(page, "Seed merchant")).toBeVisible();
  await reload(page, "/wallet");
  await expect(button(page, "Seed merchant")).toBeVisible();
  await settled(page);

  // The app is started again and the pod doesn't answer. The suite's own address still does: that
  // its pages open without it is for e2e/wallet.spec.ts, where the worker that keeps them runs.
  const { origin } = new URL(me.person.storage);
  const here = (url: string) => new URL(url).origin === origin;
  await page.addInitScript(() =>
    Object.defineProperty(Navigator.prototype, "onLine", {
      configurable: true,
      get: () => localStorage.getItem("e2e.no-signal") === null,
    }),
  );
  await podTrouble(page, ({ url }) => (here(url) ? 0 : undefined));
  await page.evaluate(() => localStorage.setItem("e2e.no-signal", "1"));
  await page.reload();
  const saved = page.getByText(/^You're offline\. These are the cards saved on this device/);
  await expect(saved).toBeVisible({ timeout: 30_000 });
  await expect(button(page, "New card")).toBeDisabled();
  await button(page, "Show the barcode for Seed merchant").click();
  const code = page.getByRole("dialog", { name: "Seed merchant", exact: true });
  await expect(code.getByRole("img", { name: "Barcode for SEED-2041" })).toBeVisible();
  await page.goBack();

  // Back in range it reads the pod by itself.
  await podTrouble(page);
  await page.evaluate(() => {
    localStorage.removeItem("e2e.no-signal");
    window.dispatchEvent(new Event("online"));
  });
  await expect(saved).toBeHidden({ timeout: 30_000 });
  await expect(page.getByRole(PHONE ? "button" : "link", { name: "New card" })).toBeEnabled();
  await expect(button(page, "Seed merchant")).toBeVisible();
});

test("Wallet keeps its cards on the screen when the pod stops answering", async ({ page, me }) => {
  await page.goto("/wallet?view=new&type=loyalty");
  const add = page.getByRole("dialog");
  await add.getByLabel("Name for this card", { exact: true }).fill("Seed library");
  await add.getByLabel("Card number", { exact: true }).fill("SEED-2042");
  await add.getByRole("button", { name: "Add to wallet", exact: true }).click();
  await expect(button(page, "Seed library")).toBeVisible();
  await reload(page, "/wallet");
  await expect(button(page, "Seed library")).toBeVisible();
  await settled(page);

  // The device thinks it is online: first the pod has only errors, then nothing gets through.
  const { origin } = new URL(me.person.storage);
  const here = (url: string) => new URL(url).origin === origin;
  const notice = page.getByText(/^Couldn't reach your pod\. These are the cards saved/);
  for (const status of [503, 0]) {
    await podTrouble(page, ({ url }) => (here(url) ? status : undefined));
    // Coming back to the window reads the cards again.
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(notice).toBeVisible({ timeout: 30_000 });
    await expect(button(page, "Seed library")).toBeVisible();
    await expect(button(page, "New card")).toBeDisabled();
    await podTrouble(page);
    await button(page, "Try again").click();
    await expect(notice).toBeHidden({ timeout: 30_000 });
    await expect(page.getByRole(PHONE ? "button" : "link", { name: "New card" })).toBeEnabled();
  }
});

test("Money keeps an account and what was spent, and undoes a delete", async ({ page }) => {
  await page.goto("/money/import");
  await page.getByRole("button", { name: "Create an account", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Account name", { exact: true }).fill("Seed fund");
  await dialog.getByLabel("Opening balance", { exact: true }).fill("120");
  await dialog.getByLabel("Opening date", { exact: true }).fill("2026-12-01");
  await dialog.getByRole("button", { name: "Add account", exact: true }).click();
  await expect(dialog).toBeHidden();
  await reload(page, "/money");
  await expect(page.getByText("Seed fund").first()).toBeVisible();
  await page.keyboard.press("n");
  await dialog.getByLabel(/^Amount/).fill("4.50");
  await dialog.getByLabel("Paid to", { exact: true }).fill("Runner beans");
  await dialog.getByRole("button", { name: "Add transaction", exact: true }).click();
  await expect(dialog).toBeHidden();
  await reload(page, "/money/transactions");
  const row = main(page)
    .getByRole("button", { name: /Runner beans/ })
    .first();
  await row.click();
  await dialog.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.getByText("Deleted “Runner beans”")).toBeVisible();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(row).toBeVisible();
  await reload(page);
  await expect(row).toBeVisible();
});

test("Publish makes a site that anyone can read", async ({ page, browser }) => {
  await page.goto("/publish");
  // "New site" once another journey has made this person one.
  await page
    .getByRole("button", { name: /^(Create|New) site$/ })
    .first()
    .click();
  const create = page.getByRole("dialog");
  await create.getByLabel("Site name", { exact: true }).fill("Plot notes");
  await create.getByLabel("Tagline", { exact: true }).fill("From the allotment.");
  await create.getByRole("button", { name: "Create site", exact: true }).click();
  await page.getByRole("button", { name: "New post", exact: true }).first().click();
  await page.getByRole("textbox", { name: "Title", exact: true }).fill("Mulch");
  await page.getByRole("textbox", { name: "Text", exact: true }).fill("Bark lasts longest.");
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  await page.getByRole("button", { name: "Publish now", exact: true }).click();
  const link = page.getByRole("link", { name: /\/mulch\// }).first();
  // Publishing writes the draft, the page, the index and their access, one after another.
  // On ACP each check also reads the rules of every folder above.
  await expect(link).toBeVisible({ timeout: 45_000 });
  const visitor = await browser.newContext({ ignoreHTTPSErrors: true });
  const visit = await visitor.newPage();
  await visit.goto((await link.getAttribute("href")) as string);
  await expect(visit.getByText("Mulch").first()).toBeVisible();
  await visitor.close();
});

test("Places keeps a place and its lists, brings a deleted one back, and keeps an imported visit", async ({
  page,
}) => {
  await page.goto("/places?view=places");
  await button(page, "New place").click();
  const dialog = page.getByRole("dialog");
  // Coordinates in the search field are read here, and not sent to the address search.
  await dialog.getByLabel("Search for a place or address").fill("51.5, -0.1");
  await dialog.getByLabel("Name", { exact: true }).fill("The orchard");
  await dialog.getByRole("button", { name: "Save place", exact: true }).click();
  const row = main(page).getByRole("button", { name: "The orchard", exact: true });
  const details = page.getByRole("region", { name: "Place details" });
  await expect(row.or(details).first()).toBeVisible();
  await reload(page, "/places?view=places");
  await row.click();
  await details.getByRole("button", { name: "Add to a list" }).click();
  await page.getByRole("menuitemcheckbox", { name: "Want to go" }).click();
  await page.getByRole("menuitem", { name: "New list" }).click();
  const naming = page.getByRole("dialog", { name: "New list" });
  await naming.getByLabel("Name").fill("Fruit picking");
  await naming.getByRole("button", { name: "Add to list" }).click();
  const lists = details.getByRole("list", { name: "In your lists" }).getByRole("button");
  await expect(lists).toHaveText(["Fruit picking", "Want to go"]);
  await reload(page, "/places?view=places&list=Fruit+picking");
  await expect(main(page).getByText("1 place in Fruit picking")).toBeVisible();
  await button(page, "Options for the list Fruit picking").click();
  await page.getByRole("menuitem", { name: "Rename list" }).click();
  const renaming = page.getByRole("dialog", { name: "Rename list" });
  await renaming.getByLabel("Name").fill("Orchards");
  await renaming.getByRole("button", { name: "Rename" }).click();
  await expect(main(page).getByText("1 place in Orchards")).toBeVisible();
  await reload(page, "/places?view=places&list=Orchards");
  await button(page, "Options for the list Orchards").click();
  await page.getByRole("menuitem", { name: "Delete list" }).click();
  await reload(page, "/places?view=places");
  // The list is gone, and the place and its other list are not.
  await row.click();
  await expect(lists).toHaveText(["Want to go"]);
  await details.getByRole("button", { name: "Delete place" }).click();
  await expect(row).toHaveCount(0);
  // Undo is offered for eight seconds, and waiting for a quiet pod can outlast that on a busy day.
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(row).toBeVisible();
  await settled(page);
  await page.goto("/places?view=import");
  await page.getByLabel("File to import").setInputFiles({
    name: "Timeline.json",
    mimeType: "application/json",
    buffer: Buffer.from(
      JSON.stringify({
        semanticSegments: [
          {
            startTime: "2026-12-01T09:00:00.000+00:00",
            endTime: "2026-12-01T10:00:00.000+00:00",
            visit: {
              topCandidate: {
                placeId: "heath",
                placeName: "The heath",
                semanticType: "UNKNOWN",
                placeLocation: { latLng: "51.6000°, -0.2000°" },
              },
            },
          },
        ],
      }),
    ),
  });
  await page.getByRole("button", { name: "Import", exact: true }).click();
  await expect(page.getByRole("button", { name: "Imported" })).toBeVisible();
  await reload(page, "/places?view=places");
  await expect(row).toBeVisible();
  await expect(main(page).getByRole("button", { name: "The heath", exact: true })).toBeVisible();
});

test("Music keeps a playlist", async ({ page }) => {
  await page.goto("/music/playlists");
  await button(page, "New playlist").click();
  const create = page.getByRole("dialog");
  await create.getByLabel("Name", { exact: true }).fill("Digging songs");
  await create.getByRole("button", { name: "Create playlist", exact: true }).click();
  await expect(page.getByText("Digging songs").first()).toBeVisible();
  await reload(page, "/music/playlists");
  await expect(page.getByText("Digging songs").first()).toBeVisible();
});

test("Health keeps a diary entry, a goal, a dose and a corrected reading, and Insights reads them", async ({
  page,
  me,
}) => {
  await page.goto("/health/diary");
  await button(page, "Log meal").click();
  const sheet = page.getByRole("dialog");
  await sheet.getByLabel(/^What you ate/).fill("Leek soup");
  await sheet.getByRole("button", { name: /^Save/ }).click();
  await expect(main(page).getByText("Leek soup").first()).toBeVisible();
  await reload(page);
  await expect(main(page).getByText("Leek soup").first()).toBeVisible();

  await page.goto("/health");
  await button(page, "Set goals").click();
  await sheet.getByLabel("Steps a day").fill("7,500");
  await sheet.getByRole("button", { name: "Save goals" }).click();
  await expect(sheet).toBeHidden();
  await page.goto("/health/medications");
  await button(page, "Add medicine").click();
  await sheet.getByLabel("Name", { exact: true }).fill("Vitamin C");
  // Due from the first minute of the day, so there is a dose to answer whenever this runs.
  await sheet.getByLabel("Dose time", { exact: true }).fill("00:00");
  await sheet.getByRole("button", { name: "Add another time" }).click();
  await expect(sheet.getByLabel("Dose time 2", { exact: true })).toHaveValue("12:00");
  await sheet.getByRole("button", { name: "Save record" }).click();
  await expect(sheet).toBeHidden();
  await button(page, /Vitamin C/).click();
  await expect(sheet.getByText(/Every day at .+ and .+/)).toBeVisible();
  await sheet
    .getByRole("button", { name: /as taken/ })
    .last()
    .click();
  await expect(sheet.getByText(/^Taken/).first()).toBeVisible();
  await reload(page);
  await button(page, /Vitamin C/).click();
  await expect(sheet.getByText(/^Taken/).first()).toBeVisible();
  await expect(sheet.getByText(/Every day at .+ and .+/)).toBeVisible();

  await page.goto("/health/m/weight");
  await button(page, "Add weight").click();
  await sheet.getByLabel("Value", { exact: true }).fill("71");
  await sheet.getByRole("button", { name: "Save measurement" }).click();
  await expect(sheet).toBeHidden();
  await button(page, /^Actions for 71 (?:kg|lb)/).click();
  await page.getByRole("menuitem", { name: "Edit" }).click();
  await sheet.getByLabel("Value", { exact: true }).fill("72.5");
  await sheet.getByRole("button", { name: "Save measurement" }).click();
  await expect(sheet).toBeHidden();
  await reload(page);
  await expect(button(page, /^Actions for 72.5 (?:kg|lb)/)).toBeVisible();
  await expect(button(page, /^Actions for 71 (?:kg|lb)/)).toHaveCount(0);

  const writes: string[] = [];
  await onWrite(page, ({ method, url }) => {
    if (url.startsWith(me.person.storage)) writes.push(`${method} ${new URL(url).pathname}`);
    return "send";
  });
  await page.goto("/insights/sources");
  await expect(page.getByRole("heading", { name: "Journal", exact: true })).toBeVisible();
  await expect(main(page).getByText("Couldn't read this")).toHaveCount(0);
  expect(writes).toEqual([]);
});

test("a save still on its way when you leave an app is finished", async ({ page, me }) => {
  await page.goto("/notes");
  // Not "Create a note": this person may already have one, and only an empty Notes offers that.
  await page.getByRole("textbox", { name: "Take a note", exact: true }).click();
  await page.getByRole("textbox", { name: "Note title", exact: true }).fill("Left in a hurry");
  await settled(page);
  // From here every write of a note takes two seconds to reach the pod.
  await onWrite(page, async ({ method, url }) => {
    if (method === "PUT" && url.startsWith(me.person.storage) && url.includes("/notes/"))
      await new Promise((done) => setTimeout(done, 2_000));
    return "send" as const;
  });
  await page.getByRole("textbox", { name: "Note text", exact: true }).fill("Shut the cold frame");
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await page.getByRole("link", { name: "Tasks", exact: true }).first().click();
  await page.waitForURL(/\/tasks/);
  await settled(page);
  await page.goto("/notes");
  await expect(main(page).getByText("Shut the cold frame").first()).toBeVisible();
});
