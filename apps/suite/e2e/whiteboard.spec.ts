// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6

import { readFile } from "node:fs/promises";
import AxeBuilder from "@axe-core/playwright";
import {
  absolutePoints,
  arrow,
  createElement,
  DEFAULT_STYLE,
  emptyScene,
  rectangle,
  text,
} from "@jeswr/excalidraw-scene";
import { parseRdf } from "@jeswr/fetch-rdf";
import { serializeScene as describeScene } from "@jeswr/solid-drawing";
import { expect, type Locator, type Page, test } from "@playwright/test";
import {
  serializeTrashIndex,
  trashEntries,
  trashIndexFrom,
} from "../src/apps/drive/lib/operations/trash-index";
import { DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/constants";
import { seedDemoSession } from "./demo-session";
import { editSavedPod, savedPod, savedText } from "./demo-storage";

test.beforeEach(async ({ page }) => {
  await seedDemoSession(page);
});
const canvasOf = (page: Page) => page.getByRole("application", { name: "Whiteboard canvas" });
const shape = (page: Page, name: RegExp) => page.getByRole("button", { name });
/** The middle of what matches, on the page. */
async function middleOf(found: Locator): Promise<[number, number]> {
  const b = await found.boundingBox();
  if (!b) throw new Error("Not on the page");
  return [b.x + b.width / 2, b.y + b.height / 2];
}
async function drag(page: Page, from: [number, number], to: [number, number]) {
  await page.mouse.move(...from);
  await page.mouse.down();
  await page.mouse.move(...to, { steps: 8 });
  await page.mouse.up();
}
async function openBoard(page: Page, name: string) {
  await page.goto("/whiteboard");
  await page.getByRole("button", { name: `Open ${name}`, exact: true }).click();
  await expect(canvasOf(page)).toBeVisible();
}
/** Exports sit in their own menu, or in the board menu where the bar is narrow. */
async function exportAs(page: Page, format: string) {
  const own = page.getByRole("button", { name: "Export", exact: true });
  await ((await own.isVisible()) ? own : page.getByRole("button", { name: "Board menu" })).click();
  await page.getByRole("menuitem", { name: format }).click();
}
/** One of the actions in a board's menu on the list. */
async function boardAction(page: Page, board: string, action: string) {
  await page.getByRole("button", { name: `Actions for ${board}`, exact: true }).click();
  await page.getByRole("menuitem", { name: action, exact: true }).click();
}
async function createBoard(page: Page, name: string) {
  await page.getByRole("button", { name: "New board", exact: true }).click();
  await page.getByLabel("Board name", { exact: true }).fill(name);
  await page.getByRole("button", { name: "Create board", exact: true }).click();
  await expect(canvasOf(page)).toBeVisible();
}
test("demo boards, drawing, undo, exports and persistence are accessible", async ({ page }) => {
  await page.goto("/whiteboard");
  await expect(
    page.getByRole("article", { name: "Harbour Map sketch", exact: true }),
  ).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await createBoard(page, "Fictional launch plan");
  // Creation opens the local canvas immediately while the pod write settles.
  const canvas = page.getByRole("application", { name: "Whiteboard canvas" });
  await page.getByRole("button", { name: "Rectangle (R)", exact: true }).click();
  const b = await canvas.boundingBox();
  if (!b) throw new Error("Missing canvas");
  await page.mouse.move(b.x + b.width / 2 - 80, b.y + 160);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2 + 70, b.y + 250, { steps: 8 });
  await page.mouse.up();
  await expect(page.getByRole("button", { name: /1\. rectangle at/ })).toHaveCount(1);
  await canvas.focus();
  await page.keyboard.press("Control+z");
  await expect(page.getByRole("button", { name: /1\. rectangle at/ })).toHaveCount(0);
  await page.keyboard.press("Control+Shift+z");
  await expect(page.getByRole("button", { name: /1\. rectangle at/ })).toHaveCount(1);
  await page.getByRole("button", { name: "Text (T)", exact: true }).click();
  await canvas.click({ position: { x: b.width * 0.6, y: 300 } });
  await page.getByLabel("Text", { exact: true }).fill("A bright idea");
  await page.keyboard.press("Escape");
  await expect(page.locator(".wb-save")).toHaveText("Saved");
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  const svg = page.waitForEvent("download");
  await exportAs(page, "Drawing (SVG)");
  expect((await svg).suggestedFilename()).toBe("Fictional launch plan.svg");
  // The address holds the open board, so a reload comes back to it.
  await page.reload();
  await expect(page.getByRole("button", { name: /A bright idea at/ })).toHaveCount(1);
});
test("board copy, rename, delete with undo and mobile canvas", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 900 });
  await page.goto("/whiteboard");
  await boardAction(page, "Garden beds", "Make a copy");
  // A copy can be renamed once it has its address in the pod.
  await expect(page.getByRole("article", { name: "Copy of Garden beds" })).not.toContainText(
    "Saving new board",
  );
  await boardAction(page, "Copy of Garden beds", "Rename");
  await page.getByLabel("Board name", { exact: true }).fill("Garden copy");
  await page.getByRole("button", { name: "Save name", exact: true }).click();
  await boardAction(page, "Garden copy", "Delete");
  await expect(page.getByText("“Garden copy” moved to Trash")).toBeVisible();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.getByRole("article", { name: "Garden copy", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Open Garden copy", exact: true })).toBeFocused();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

test("the list lists its own shortcuts, and C makes a new board there", async ({ page }) => {
  await page.goto("/whiteboard");
  await expect(page.getByRole("article", { name: "Garden beds", exact: true })).toBeVisible();
  await page.keyboard.press("?");
  const help = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  await expect(help.getByRole("table", { name: "Whiteboard" })).toContainText("New board");
  await page.keyboard.press("Escape");
  await expect(help).toBeHidden();
  await page.keyboard.press("c");
  const name = page.getByLabel("Board name", { exact: true });
  await expect(name).toBeVisible();
  // Typed in a box, C is only a letter.
  await name.fill("");
  await name.press("c");
  await expect(name).toHaveValue("c");
});

test("Delete and Undo keep keyboard focus in the board list", async ({ page }) => {
  await page.goto("/whiteboard");
  const garden = page.getByRole("button", { name: "Open Garden beds", exact: true });
  await page.getByRole("button", { name: "Actions for Garden beds" }).press("Enter");
  const remove = page.getByRole("menuitem", { name: "Delete", exact: true });
  await expect(remove).toBeVisible();
  await page.keyboard.press("End");
  await expect(remove).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(garden).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Open Harbour Map sketch", exact: true }),
  ).toBeFocused();
  await page.getByRole("button", { name: "Undo", exact: true }).press("Enter");
  await expect(garden).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(canvasOf(page)).toBeVisible();
});

test("downloads and copies include a label saved after the list opened", async ({ page }) => {
  await boardWithBox(page, "Footpath");
  await expect(page.locator(".wb-save")).toHaveText("Saved");
  const list = await page.context().newPage();
  await list.goto("/whiteboard");
  const menu = list.getByRole("button", { name: "Actions for Footpath", exact: true });
  await expect(menu).toBeVisible();

  await canvasOf(page).press("Enter");
  await page.getByLabel("Label", { exact: true }).fill("Meeting point");
  await page.keyboard.press("Escape");
  await expect(shape(page, /rectangle “Meeting point”/)).toHaveCount(1);
  await expect(page.locator(".wb-save")).toHaveText("Saved");

  await menu.click();
  await list.getByRole("menuitem", { name: "Download", exact: true }).press("ArrowRight");
  const saved = list.waitForEvent("download");
  await list.getByRole("menuitem", { name: "Excalidraw file" }).click();
  expect(await readFile(await (await saved).path(), "utf8")).toContain("Meeting point");
  await boardAction(list, "Footpath", "Make a copy");
  await list.getByRole("button", { name: "Open Copy of Footpath", exact: true }).click();
  await expect(shape(list, /rectangle “Meeting point”/)).toHaveCount(1);
  await list.close();
});

test("a board's menu shares it, copies its link and downloads it", async ({ page }) => {
  await page.goto("/whiteboard");
  await page.getByRole("button", { name: "Actions for Garden beds", exact: true }).click();
  await expect(page.getByRole("menuitem")).toHaveText([
    "Open",
    "Share",
    "Copy link",
    "Download",
    "Rename",
    "Make a copy",
    "Delete",
  ]);
  await page.getByRole("menuitem", { name: "Download", exact: true }).press("ArrowRight");
  const saved = page.waitForEvent("download");
  await page.getByRole("menuitem", { name: "Drawing (SVG)", exact: true }).click();
  expect((await saved).suggestedFilename()).toBe("Garden beds.svg");
  await boardAction(page, "Garden beds", "Share");
  await expect(page.getByRole("dialog", { name: /Garden beds/ })).toBeVisible();
});

test("a link to a board that isn't there says so and leads back", async ({ page }) => {
  // It used to be a passing message over the list.
  await page.goto("/whiteboard?board=https%3A%2F%2Fnobody.example%2Fgone");
  await expect(page.getByRole("heading", { name: "Board not found" })).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.getByRole("link", { name: "See all boards", exact: true }).click();
  await expect(page.getByRole("article", { name: "Garden beds", exact: true })).toBeVisible();
});

test("a search reaches boards beyond the first hundred and focuses the next match", async ({
  page,
}) => {
  await page.goto("/whiteboard");
  await expect(page.getByRole("article", { name: "Garden beds" })).toBeVisible();
  const pod = await savedPod(page);
  for (let i = 1; i <= 102; i++) {
    const stem = `${DEMO_ROOT}whiteboards/workshop-${i}`;
    const sceneDocument = `${stem}.excalidraw`;
    const descriptor = `${stem}.ttl`;
    const drawing = await pod.fetch(sceneDocument, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(emptyScene()),
    });
    expect(drawing.ok).toBe(true);
    const saved = await pod.fetch(descriptor, {
      method: "PUT",
      headers: { "content-type": "text/turtle" },
      body: await describeScene(descriptor, { sceneDocument, title: `Workshop ${i}` }),
    });
    expect(saved.ok).toBe(true);
  }
  await editSavedPod(page, () => pod.snapshot());
  await page.goto("/whiteboard?q=Workshop");
  const more = page.getByRole("button", { name: "Search more boards" });
  await expect(more).toBeVisible();
  await expect(page.getByText("100 boards loaded")).toBeVisible();
  const matches = page.getByRole("button", { name: /^Open Workshop / });
  const first = await matches.evaluateAll((buttons) =>
    buttons.map((b) => b.getAttribute("aria-label")),
  );
  expect(first.length).toBeLessThanOrEqual(100);
  await more.press("Enter");
  await expect(matches).toHaveCount(102);
  await expect(more).toHaveCount(0);
  const next = await page.evaluate(() => document.activeElement?.getAttribute("aria-label"));
  expect(next).toMatch(/^Open Workshop /);
  expect(first).not.toContain(next);
  await page.keyboard.press("Enter");
  await expect(canvasOf(page)).toBeVisible();
});

test("an unconfirmed comment can be copied and removed from this browser by keyboard", async ({
  page,
}) => {
  await page.goto("/whiteboard");
  await expect(page.getByRole("article", { name: "Garden beds" })).toBeVisible();
  const comment = "Can we keep the entrance clear?";
  const key = `whiteboard.drafts.v1:${encodeURIComponent(DEMO_WEBID)}:${encodeURIComponent(DEMO_ROOT)}:reply:1`;
  await page.evaluate(([key, raw]) => localStorage.setItem(key, raw), [
    key,
    JSON.stringify({
      owner: DEMO_WEBID,
      root: DEMO_ROOT,
      boards: [
        {
          id: "https://other.example/whiteboards/path.ttl",
          title: "Floor plan",
          messageId: "1",
          text: comment,
        },
      ],
    }),
  ] as const);
  await page.reload();
  await page.getByText("1 comment to check").press("Enter");
  const field = page.getByRole("textbox", { name: "Comment on Floor plan" });
  await expect(field).toHaveValue(comment);
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
  });
  await page.getByRole("button", { name: "Copy text", exact: true }).press("Enter");
  await expect(field).toBeFocused();
  expect(
    await field.evaluate((el: HTMLTextAreaElement) => el.selectionEnd - el.selectionStart),
  ).toBe(comment.length);
  await page.getByRole("button", { name: "Remove copy", exact: true }).press("Enter");
  await expect(page.getByRole("button", { name: "Cancel", exact: true })).toBeFocused();
  await page.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
  await expect(field).toHaveValue(comment);
  await expect(page.getByRole("button", { name: "Remove copy", exact: true })).toBeFocused();
  await page.getByRole("button", { name: "Remove copy", exact: true }).press("Enter");
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.getByRole("button", { name: "Remove", exact: true }).press("Enter");
  await expect(page.getByRole("heading", { name: "Whiteboards", exact: true })).toBeFocused();
  expect(await page.evaluate((key) => localStorage.getItem(key), key)).toBeNull();
});

for (const width of [375, 768, 1280]) {
  test(`keyboard canvas and dark theme at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/whiteboard");
    await page.getByRole("button", { name: "Open Harbour Map sketch", exact: true }).click();
    const canvas = page.getByRole("application", { name: "Whiteboard canvas" });
    await canvas.focus();
    await page.keyboard.press("r");
    await page.keyboard.press("Enter");
    if (width < 768) await page.getByRole("button", { name: "Style", exact: true }).click();
    await page.getByRole("tab", { name: "Arrange" }).click();
    await page.getByLabel("Shape width", { exact: true }).fill("180");
    await expect(page.getByLabel("Shape width", { exact: true })).toHaveValue("180");
    if (width < 768) {
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);
    }
    await page.evaluate(() => document.documentElement.classList.add("dark"));
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  });
}

test("paste at the scene limit shows a notice and keeps the editor usable", async ({ page }) => {
  await page.goto("/whiteboard");
  await expect(page.getByRole("button", { name: "Import .excalidraw", exact: true })).toBeEnabled();
  const scene = {
    ...emptyScene(),
    elements: [
      rectangle(0, 0, 100, 100),
      ...Array.from({ length: 4999 }, (_, i) => ({ id: `opaque-${i}`, type: "future" })),
    ],
  };
  await page.getByLabel("Import Excalidraw file").setInputFiles({
    name: "Full board.excalidraw",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(scene)),
  });
  await page.getByRole("button", { name: "Open Full board", exact: true }).click();
  const canvas = page.getByRole("application", { name: "Whiteboard canvas" });
  await canvas.focus();
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Control+c");
  await page.keyboard.press("Control+v");
  await expect(page.getByText("Too many elements (maximum 5,000)", { exact: true })).toBeVisible();
  await expect(canvas).toBeVisible();
  await expect(page.getByRole("button", { name: /^1\. rectangle at/ })).toHaveCount(1);
});

test("editing imported large text preserves its font size and drawing in dark mode stores Ink", async ({
  page,
}) => {
  await page.goto("/whiteboard");
  await expect(page.getByRole("button", { name: "Import .excalidraw", exact: true })).toBeEnabled();
  const scene = { ...emptyScene(), elements: [text(0, 0, "Before", { fontSize: 48 })] };
  await page.getByLabel("Import Excalidraw file").setInputFiles({
    name: "Large text.excalidraw",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(scene)),
  });
  await page.getByRole("button", { name: "Open Large text", exact: true }).click();
  const canvas = page.getByRole("application", { name: "Whiteboard canvas" });
  // Selecting used to add a row above the canvas, so the second click landed beside the text.
  const top = (await canvas.boundingBox())?.y;
  await page.mouse.dblclick(...(await middleOf(page.locator(".wb-svg text").first())));
  await page.getByLabel("Text", { exact: true }).fill("After\nSecond line");
  await page.keyboard.press("Escape");
  const phone = (page.viewportSize()?.width ?? 0) < 768;
  if (phone) await page.getByRole("button", { name: "Style", exact: true }).click();
  await page.getByRole("tab", { name: "Arrange" }).click();
  await expect(page.getByLabel("Shape height", { exact: true })).toHaveValue("120");
  if (phone) await page.keyboard.press("Escape");
  expect((await canvas.boundingBox())?.y).toBe(top);
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await canvas.focus();
  await page.keyboard.press("r");
  await page.keyboard.press("Enter");
  await expect(page.locator(".wb-svg rect[stroke]").first()).toHaveAttribute(
    "stroke",
    DEFAULT_STYLE.strokeColor,
  );
});

test("words typed on the canvas survive a reload, even half way through", async ({ page }) => {
  await openBoard(page, "Harbour Map sketch");
  const words = page.locator(".wb-svg text", { hasText: "Northbank" });
  await page.mouse.dblclick(...(await middleOf(words)));
  await page.getByLabel("Text", { exact: true }).fill("Northbank Studio, week two");
  await page.reload();
  await expect(page.locator(".wb-svg text", { hasText: "week two" })).toHaveCount(1);
  // Empty canvas takes new words where it is double-clicked.
  await canvasOf(page).dblclick({ position: { x: 60, y: 130 } });
  await page.keyboard.type("Bring a map");
  await page.keyboard.press("Escape");
  await expect(shape(page, /Bring a map at/)).toHaveCount(1);
});

test("a shape moves with its label and the arrow attached to it", async ({ page }) => {
  await openBoard(page, "Harbour Map sketch");
  const label = page.locator(".wb-svg text", { hasText: "When is the" });
  const from = await middleOf(label);
  const arrow = shape(page, /arrow at/);
  const before = await arrow.textContent();
  await drag(page, from, [from[0] + 10, from[1] + 120]);
  const to = await middleOf(label);
  expect(to[1] - from[1]).toBeGreaterThan(90);
  expect(await arrow.textContent()).not.toBe(before);
  // Enter writes in the shape that is chosen.
  await canvasOf(page).press("Enter");
  await page.getByLabel("Label", { exact: true }).fill("Next ferry");
  await page.keyboard.press("Escape");
  await expect(shape(page, /rectangle “Next ferry” at/)).toHaveCount(1);
});

test("sticky notes, colour swatches and a picture from the clipboard", async ({ page }) => {
  await openBoard(page, "Garden beds");
  await canvasOf(page).focus();
  await page.keyboard.press("n");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Order bulbs");
  await page.keyboard.press("Escape");
  await expect(shape(page, /sticky note “Order bulbs”/)).toHaveCount(1);
  const phone = (page.viewportSize()?.width ?? 0) < 768;
  if (phone) await page.getByRole("button", { name: "Style", exact: true }).click();
  const fills = page.getByRole("group", { name: "Fill colour" });
  await fills.getByRole("button", { name: "Green" }).click();
  await expect(fills.getByRole("button", { name: "Green" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  if (phone) {
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
  }
  await canvasOf(page).evaluate(async (target) => {
    const drawing = document.createElement("canvas");
    drawing.width = 60;
    drawing.height = 40;
    drawing.getContext("2d")?.fillRect(0, 0, 60, 40);
    const blob = await new Promise<Blob | null>((done) => drawing.toBlob(done));
    const data = new DataTransfer();
    data.items.add(new File([blob as Blob], "dot.png", { type: "image/png" }));
    target.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true }));
  });
  await expect(shape(page, /image at/)).toHaveCount(1);
  await expect(page.locator(".wb-svg image")).toHaveAttribute("href", /^data:image\/png;base64,/);
});

test("two sticky notes and a stroke drawn while a new board is being saved all stay", async ({
  page,
}) => {
  await page.goto("/whiteboard");
  await expect(page.getByRole("button", { name: "Import .excalidraw", exact: true })).toBeEnabled();
  await createBoard(page, "Quick start");
  const canvas = canvasOf(page);
  await page.keyboard.press("Escape");
  await canvas.focus();
  await page.keyboard.press("p");
  const b = await canvas.boundingBox();
  if (!b) throw new Error("Missing canvas");
  // Clear of the style panel, which opens on the left when the screen is wide.
  const right = b.x + b.width;
  await drag(page, [right - 160, b.y + 120], [right - 60, b.y + 180]);
  await expect(shape(page, /pen stroke at/)).toHaveCount(1);
  for (const words of ["First", "Second"]) {
    await canvas.focus();
    await page.keyboard.press("n");
    await page.keyboard.press("Enter");
    await page.keyboard.type(words);
    await page.keyboard.press("Escape");
  }
  await expect(shape(page, /sticky note/)).toHaveCount(2);
  await expect(page.locator(".wb-save")).toHaveText("Saved");
  await page.reload();
  await expect(shape(page, /sticky note|pen stroke/)).toHaveCount(3);
  await page.goto("/whiteboard");
  await expect(page.getByRole("article", { name: "Quick start", exact: true })).toHaveCount(1);
});

test("a board is renamed from its own title and found by what is on it", async ({ page }) => {
  await openBoard(page, "Garden beds");
  await page.getByRole("heading", { level: 1 }).getByRole("button").click();
  await page.getByLabel("Board name", { exact: true }).fill("Spring beds");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Spring beds");
  await page.getByRole("button", { name: "All boards", exact: true }).click();
  await expect(page.getByRole("article", { name: "Spring beds", exact: true })).toBeVisible();
  const box = page.getByRole("combobox", { name: "Search boards" });
  // The header's own search box; on a phone a button opens it.
  if (!(await box.isVisible()))
    await page.getByRole("button", { name: "Search boards", exact: true }).click();
  await box.fill("wildflower");
  await box.press("Enter");
  await expect(page.getByRole("article")).toHaveCount(1);
  await page.reload();
  await expect(page.getByRole("article")).toHaveCount(1);
  await page.getByRole("button", { name: "Clear search: wildflower", exact: true }).click();
  await expect(page.getByRole("article")).toHaveCount(2);
});

test("an Excalidraw file keeps what Whiteboard doesn't draw", async ({ page }) => {
  await page.goto("/whiteboard");
  await expect(page.getByRole("button", { name: "Import .excalidraw", exact: true })).toBeEnabled();
  const embed = { id: "embed", type: "embeddable", x: 5, y: 6, theirs: { deep: [1, null] } };
  const file = {
    ...emptyScene(),
    elements: [{ ...rectangle(0, 0, 100, 100, { id: "a" }), novel: "kept" }, embed],
    libraryItems: [{ status: "published" }],
  };
  await page.getByLabel("Import Excalidraw file").setInputFiles({
    name: "Theirs.excalidraw",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(file)),
  });
  await page.getByRole("button", { name: "Open Theirs", exact: true }).click();
  await canvasOf(page).focus();
  await page.keyboard.press("Control+a");
  await page.keyboard.press("ArrowDown");
  const download = page.waitForEvent("download");
  await exportAs(page, "Excalidraw file");
  const out = JSON.parse(await readFile(await (await download).path(), "utf8"));
  expect(out.libraryItems).toEqual(file.libraryItems);
  expect(out.elements).toContainEqual(embed);
  expect(out.elements[0]).toMatchObject({ id: "a", novel: "kept", y: 1 });
});

test("an imported arrow moves with both overlapping sections and keeps its ends after a reload", async ({
  page,
}) => {
  await page.goto("/whiteboard");
  await expect(page.getByRole("button", { name: "Import .excalidraw", exact: true })).toBeEnabled();
  const file = {
    ...emptyScene(),
    elements: [
      createElement("frame", 0, 0, 600, 300, { id: "west" }),
      createElement("frame", 200, 0, 600, 300, { id: "east" }),
      arrow(595, 120, [[0, 0] as const, [-390, 0] as const], {
        id: "crossing",
        frameId: "east",
        startBinding: { elementId: "west", focus: 0, gap: 5 },
        endBinding: { elementId: "east", focus: 0, gap: 5 },
      }),
    ],
  };
  await page.getByLabel("Import Excalidraw file").setInputFiles({
    name: "Crossing.excalidraw",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(file)),
  });
  await page.getByRole("button", { name: "Open Crossing", exact: true }).click();
  await expect(page.locator(".wb-save")).toHaveText("Saved");
  await canvasOf(page).focus();
  await page.keyboard.press("Control+a");
  await page.keyboard.press("ArrowDown");
  await expect(page.locator(".wb-save")).toHaveText("Saved");
  await page.reload();
  await expect(canvasOf(page)).toBeVisible();
  const download = page.waitForEvent("download");
  await exportAs(page, "Excalidraw file");
  const { elements } = JSON.parse(await readFile(await (await download).path(), "utf8"));
  expect(elements.slice(0, 2)).toMatchObject([
    { id: "west", y: 1 },
    { id: "east", y: 1 },
  ]);
  expect(elements[2]).toMatchObject({ id: "crossing", frameId: "east" });
  expect(absolutePoints(elements[2])).toEqual([
    [595, 121],
    [205, 121],
  ]);
});

test("the canvas fills the page, with tools in reach on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await openBoard(page, "Harbour Map sketch");
  const canvas = await canvasOf(page).boundingBox();
  expect(canvas).toMatchObject({ x: 0, width: 375 });
  expect(canvas?.height).toBeGreaterThan(680);
  const tools = page.getByRole("toolbar", { name: "Drawing tools" });
  expect((await tools.boundingBox())?.y).toBeGreaterThan(650);
  const tool = await tools.getByRole("button", { name: "Rectangle (R)" }).boundingBox();
  expect(Math.min(tool?.width ?? 0, tool?.height ?? 0)).toBeGreaterThanOrEqual(44);
  expect(await tools.evaluate((row) => row.scrollWidth <= row.clientWidth)).toBe(true);
  const buttons = tools.getByRole("button");
  await expect(buttons).toHaveCount(14);
  for (const button of await buttons.all()) {
    const b = await button.boundingBox();
    expect(b?.x).toBeGreaterThanOrEqual(0);
    expect((b?.x ?? 0) + (b?.width ?? 0)).toBeLessThanOrEqual(375);
    expect(Math.min(b?.width ?? 0, b?.height ?? 0)).toBeGreaterThanOrEqual(44);
  }
  await buttons.first().focus();
  await page.keyboard.press("ArrowDown");
  await expect(tools.getByRole("button", { name: "Rectangle (R)" })).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Ellipse (O)" }).click();
  await expect(canvasOf(page)).toBeFocused();
  await expect(tools.getByRole("button", { name: "More shapes (G)" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("a flowchart grows from its shapes' edges, one press for each step", async ({ page }) => {
  await page.goto("/whiteboard");
  await createBoard(page, "Orders");
  const canvas = canvasOf(page);
  await canvas.focus();
  await page.keyboard.press("r");
  // Once for the shape, and again to write in it.
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Order comes in");
  await page.keyboard.press("Escape");
  for (const words of ["Pack it", "Send it"]) {
    await page.locator('[data-grow="s"]').click();
    await page.keyboard.type(words);
    await page.keyboard.press("Escape");
  }
  await expect(shape(page, /rectangle “(Order comes in|Pack it|Send it)”/)).toHaveCount(3);
  await expect(shape(page, /^\d+\. arrow/)).toHaveCount(2);
  await canvas.focus();
  await page.keyboard.press("Control+f");
  await page.keyboard.type("pack");
  await expect(page.getByRole("search", { name: "Find on this board" })).toContainText("1 of 1");
  await page.keyboard.press("Escape");
});

test("a retro starts from a template and is shown section by section", async ({ page }) => {
  await page.goto("/whiteboard");
  await page.getByRole("button", { name: "New board", exact: true }).click();
  await page.getByRole("radio", { name: "Retro", exact: true }).check({ force: true });
  await page.getByRole("button", { name: "Create board", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Retro");
  await expect(shape(page, /sticky note/)).toHaveCount(6);
  await expect(page.locator(".wb-save")).toHaveText("Saved");
  // In the bar where there is room, and first in the board menu on a phone.
  const showing = page.getByRole("button", { name: "Show the board, section by section" });
  if (await showing.isVisible()) await showing.click();
  else {
    await page.getByRole("button", { name: "Board menu" }).click();
    await page.getByRole("menuitem", { name: "Show the board", exact: true }).click();
  }
  const show = page.getByRole("dialog");
  await expect(show.getByRole("img", { name: "Went well" })).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await expect(show.getByRole("img", { name: "Could be better" })).toBeVisible();
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(show).toBeHidden();
});

test("a new board's first address opens it in a second tab, as one board", async ({
  page,
  context,
}) => {
  // The second tab used to say the board was not in the pod any more.
  await page.goto("/whiteboard");
  await expect(page.getByRole("button", { name: "Import .excalidraw", exact: true })).toBeEnabled();
  await createBoard(page, "Once only");
  const other = await context.newPage();
  await other.goto(page.url());
  await expect(canvasOf(other)).toBeVisible();
  await expect(page.locator(".wb-save")).toHaveText("Saved");
  await expect(other.locator(".wb-save")).toHaveText("Saved");
  await other.goto("/whiteboard");
  await expect(other.getByRole("article", { name: "Once only", exact: true })).toHaveCount(1);
});

test("what two people draw at once on one board all stays", async ({ page, context }) => {
  await page.goto("/whiteboard");
  await createBoard(page, "Together");
  await expect(page.locator(".wb-save")).toHaveText("Saved");
  const other = await context.newPage();
  await other.goto(page.url());
  await expect(canvasOf(other)).toBeVisible();
  for (const [tab, key] of [
    [page, "n"],
    [other, "o"],
  ] as const) {
    await tab.bringToFront();
    await canvasOf(tab).focus();
    await tab.keyboard.press(key);
    await tab.keyboard.press("Enter");
    await tab.keyboard.press("Escape");
  }
  // Only count a shape on the canvas. The wide toolbar has an Ellipse button too.
  const ellipse = /^\d+\. ellipse at/;
  await expect(shape(other, ellipse)).toHaveCount(1);
  for (const tab of [page, other]) {
    await tab.bringToFront();
    await expect(tab.locator(".wb-save")).toHaveText("Saved");
  }
  await other.reload();
  await expect(shape(other, /sticky note/)).toHaveCount(1);
  await expect(shape(other, ellipse)).toHaveCount(1);
});

test("a file from today's Excalidraw opens whole and goes back as it was", async ({ page }) => {
  await page.goto("/whiteboard");
  await expect(page.getByRole("button", { name: "Import .excalidraw", exact: true })).toBeEnabled();
  const common = { groupIds: [], frameId: "frame", index: "a1", roughness: 1 };
  const elements = [
    { ...rectangle(20, 20, 100, 60, { id: "a" }), ...common, groupIds: ["g"] },
    { ...rectangle(300, 200, 100, 60, { id: "b" }), ...common, groupIds: ["g"] },
    {
      ...rectangle(120, 50, 180, 180, { id: "elbow", roundness: null }),
      ...common,
      type: "arrow",
      elbowed: true,
      points: [
        [0, 0],
        [90, 0],
        [90, 180],
        [180, 180],
      ],
      startBinding: { elementId: "a", fixedPoint: [1, 0.5], focus: 0, gap: 0 },
      endBinding: { elementId: "b", fixedPoint: [0, 0.5], focus: 0, gap: 0 },
      startArrowhead: null,
      endArrowhead: "triangle",
      fixedSegments: null,
    },
    {
      ...rectangle(30, 120, 60, 20, { id: "ink" }),
      ...common,
      type: "freedraw",
      points: [
        [0, 0],
        [30, 20],
        [60, 0],
      ],
      pressures: [0.2, 0.9, 0.4],
      simulatePressure: false,
    },
    {
      ...rectangle(0, 400, 320, 180, { id: "video" }),
      type: "embeddable",
      link: "https://video.example/watch",
    },
    { ...rectangle(0, 0, 440, 300, { id: "frame" }), type: "frame", name: "First idea" },
  ];
  const file = { ...emptyScene(), elements };
  const outside: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("video.example")) outside.push(request.url());
  });
  await page.getByLabel("Import Excalidraw file").setInputFiles({
    name: "Today.excalidraw",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(file)),
  });
  await page.getByRole("button", { name: "Open Today", exact: true }).click();
  await expect(shape(page, /section.*First idea/i)).toHaveCount(1);
  await expect(page.locator(".wb-svg")).toContainText("video.example");
  const download = page.waitForEvent("download");
  await exportAs(page, "Excalidraw file");
  const out = JSON.parse(await readFile(await (await download).path(), "utf8"));
  expect(out.elements).toEqual(JSON.parse(JSON.stringify(elements)));
  expect(outside).toEqual([]);
});

test("a pen draws with a palm on the screen, and two fingers move the board", async ({ page }) => {
  await page.goto("/whiteboard");
  await createBoard(page, "Sketch");
  await canvasOf(page).focus();
  await page.keyboard.press("p");
  const send = (
    type: string,
    pointerType: string,
    pointerId: number,
    [x, y]: readonly [number, number],
  ) =>
    canvasOf(page).evaluate(
      (target, at) => {
        const box = target.getBoundingClientRect();
        // A made-up pointer can't be captured.
        target.setPointerCapture = () => {};
        target.dispatchEvent(
          new PointerEvent(at.type, {
            bubbles: true,
            cancelable: true,
            pointerId: at.pointerId,
            pointerType: at.pointerType,
            pressure: 0.7,
            buttons: at.type === "pointerup" ? 0 : 1,
            clientX: box.right - 200 + at.x,
            clientY: box.top + 150 + at.y,
          }),
        );
      },
      { type, pointerType, pointerId, x, y },
    );
  // The palm lands first, as it does.
  await send("pointerdown", "touch", 5, [100, 200]);
  await send("pointerdown", "pen", 6, [0, 0]);
  for (let i = 1; i < 8; i++) {
    await send("pointermove", "pen", 6, [i * 10, i * 5]);
    await send("pointermove", "touch", 5, [100, 200 + i * 6]);
  }
  await send("pointerup", "pen", 6, [70, 35]);
  await send("pointerup", "touch", 5, [100, 240]);
  await expect(shape(page, /pen stroke/)).toHaveCount(1);
  const zoom = page.getByRole("button", { name: /^Reset zoom/ });
  await expect(zoom).toHaveAccessibleName(/100/);
  // Now a finger moves the board, and two zoom it.
  await send("pointerdown", "touch", 7, [0, 0]);
  await send("pointerdown", "touch", 8, [40, 0]);
  await send("pointermove", "touch", 8, [80, 0]);
  await send("pointerup", "touch", 8, [80, 0]);
  await send("pointerup", "touch", 7, [0, 0]);
  await expect(zoom).toHaveAccessibleName(/200/);
  await expect(shape(page, /pen stroke/)).toHaveCount(1);
});

/** A made-up finger, since a real one can't be captured or timed from here. */
async function finger(
  page: Page,
  type: "pointerdown" | "pointermove" | "pointerup",
  [clientX, clientY]: [number, number],
) {
  // An open menu hides the canvas from its role.
  await page.locator(".wb-canvas").evaluate(
    (target, at) => {
      target.setPointerCapture = () => {};
      target.dispatchEvent(
        new PointerEvent(at.type, {
          bubbles: true,
          cancelable: true,
          pointerId: 21,
          pointerType: "touch",
          buttons: at.type === "pointerup" ? 0 : 1,
          clientX: at.clientX,
          clientY: at.clientY,
        }),
      );
    },
    { type, clientX, clientY },
  );
}
const pin = (page: Page, name: RegExp) => page.getByRole("button", { name });
const conversation = (page: Page) => page.getByRole("region", { name: "Comment", exact: true });
const onScreen = (found: Locator) =>
  found.evaluate((element) => {
    const { left, top, right, bottom } = element.getBoundingClientRect();
    return left >= 0 && top >= 0 && right <= innerWidth && bottom <= innerHeight;
  });
const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) < 768;
async function showComments(page: Page) {
  if (isPhone(page)) {
    await page.getByRole("button", { name: "Board menu" }).click();
    await page.getByRole("menuitem", { name: /^Comments/ }).click();
  } else await page.getByRole("button", { name: /^Comments/ }).click();
}
/** A new board with one rectangle, chosen, in the middle of the screen. */
async function boardWithBox(page: Page, name: string) {
  await page.goto("/whiteboard");
  await createBoard(page, name);
  await canvasOf(page).focus();
  await page.keyboard.press("r");
  await page.keyboard.press("Enter");
  await expect(shape(page, /rectangle at/)).toHaveCount(1);
}

test("a comment on a shape is answered, moves with it, is resolved and found again", async ({
  page,
}) => {
  await boardWithBox(page, "Talked about");
  await page.keyboard.press("c");
  await page.keyboard.press("Enter");
  const words = page.getByRole("textbox", { name: "Write a comment" });
  await expect(words).toBeFocused();
  // The keys that choose tools and delete shapes are only letters here.
  await page.keyboard.type("Is this the right size? nrv");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Control+Enter");
  const card = conversation(page);
  await expect(card.getByText("Is this the right size? nr", { exact: true })).toBeVisible();
  expect(await onScreen(card)).toBe(true);
  await card.getByRole("textbox", { name: "Reply" }).fill("Twice as wide");
  await card.getByRole("button", { name: "Reply", exact: true }).click();
  await expect(card.getByRole("listitem")).toHaveCount(2);
  await card.getByRole("button", { name: "Edit comment" }).last().click();
  await card.getByRole("textbox", { name: "Edit your comment" }).fill("Three times as wide");
  await card.getByRole("button", { name: "Save", exact: true }).click();
  await expect(card.getByText("Three times as wide")).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  // Escape gives the focus back to the pin, which says what is in it.
  await card.getByRole("textbox", { name: "Reply" }).press("Escape");
  const mark = pin(page, /^Comment by .*Is this the right size\? nr, 1 reply$/);
  await expect(mark).toBeFocused();
  const [x, y] = await middleOf(mark);
  await shape(page, /1\. rectangle at/).focus();
  await page.keyboard.press("Enter");
  await expect(canvasOf(page)).toBeFocused();
  for (let i = 0; i < 4; i++) await page.keyboard.press("Shift+ArrowDown");
  const [toX, toY] = await middleOf(mark);
  expect([Math.round(toX - x), Math.round(toY - y)]).toEqual([0, 40]);
  // Undo is for the drawing: what was said stays.
  for (let i = 0; i < 5; i++) await page.keyboard.press("Control+z");
  await expect(shape(page, /rectangle at/)).toHaveCount(0);
  await expect(mark).toHaveCount(1);
  await expect(page.locator(".wb-save")).toHaveText("Saved");
  await page.reload();
  await mark.click();
  await conversation(page).getByRole("button", { name: "Resolve" }).click();
  await expect(mark).toHaveCount(0);
  await showComments(page);
  const list = page.getByRole("region", { name: "Comments on this board" });
  await expect(list.getByText("Every comment is resolved.", { exact: false })).toBeVisible();
  await list.getByRole("checkbox", { name: "Show resolved (1)" }).check();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await list.getByRole("button", { name: /Is this the right size/ }).click();
  await conversation(page).getByRole("button", { name: "Open again" }).click();
  await expect(mark).toHaveCount(1);
  expect(await onScreen(mark)).toBe(true);
  // Words not sent yet wait for the next comment, wherever that goes.
  await canvasOf(page).focus();
  await page.keyboard.press("Escape");
  await expect(conversation(page)).toHaveCount(0);
  for (const typed of ["And the", " colour?"]) {
    await page.keyboard.press("c");
    await canvasOf(page).click({ position: { x: 60, y: 130 } });
    await page.keyboard.type(typed);
    await page.keyboard.press("Escape");
    await expect(canvasOf(page)).toBeFocused();
  }
  await page.keyboard.press("c");
  await canvasOf(page).click({ position: { x: 90, y: 160 } });
  await expect(page.getByRole("textbox", { name: "Write a comment" })).toHaveValue(
    "And the colour?",
  );
});

test("a comment draft survives leaving the page and stays off the shared drawing", async ({
  page,
}) => {
  await boardWithBox(page, "Walkway");
  await expect(page.locator(".wb-save")).toHaveText("Saved");
  await canvasOf(page).focus();
  await page.keyboard.press("c");
  await page.keyboard.press("Enter");
  const text = "Keep the path clear";
  await page.getByRole("textbox", { name: "Write a comment" }).fill(text);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "All boards", exact: true }).click();
  await page.getByText("1 comment to check").click();
  await expect(page.getByRole("textbox", { name: "Draft on Walkway" })).toHaveValue(text);
  await page.getByRole("button", { name: "Open Walkway", exact: true }).click();
  await canvasOf(page).focus();
  await page.keyboard.press("c");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("textbox", { name: "Write a comment" })).toHaveValue(text);
  page.once("dialog", (dialog) => dialog.accept());
  await page.goto("/whiteboard");
  await page.getByText("1 comment to check").click();
  await expect(page.getByRole("textbox", { name: "Draft on Walkway" })).toHaveValue(text);
  await expect(page.getByText(/hasn't been posted/)).toBeVisible();
  await page.getByRole("button", { name: "Open Walkway", exact: true }).click();
  await expect(canvasOf(page)).toBeVisible();
  await expect(pin(page, /Keep the path clear/)).toHaveCount(0);
});

test("removing an opening comment keeps replies and restores keyboard focus", async ({ page }) => {
  await boardWithBox(page, "Discussion");
  await page.keyboard.press("c");
  await page.keyboard.press("Enter");
  const first = page.getByRole("textbox", { name: "Write a comment" });
  await first.fill("When should we start?");
  await first.press("Control+Enter");
  const card = conversation(page);
  const reply = card.getByRole("textbox", { name: "Reply" });
  await reply.fill("In the morning");
  await reply.press("Control+Enter");
  const entries = card.getByRole("listitem");
  await expect(entries).toHaveCount(2);
  const edit = entries.first().getByRole("button", { name: "Edit comment" });
  await edit.press("Enter");
  await expect(card.getByRole("textbox", { name: "Edit your comment" })).toBeFocused();
  await card.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
  await expect(card).toBeFocused();
  await entries.first().getByRole("button", { name: "Delete comment" }).press("Enter");
  await expect(entries).toHaveCount(1);
  await expect(entries).toContainText("In the morning");
  await expect(card).toBeFocused();
  await page
    .locator("[data-sonner-toast]", { hasText: "Deleted the comment" })
    .getByRole("button", { name: "Undo", exact: true })
    .press("Enter");
  await expect(entries).toHaveCount(2);
  await expect(entries.first()).toContainText("When should we start?");
  await expect(entries.last()).toContainText("In the morning");
  await expect(card).toBeFocused();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

test("a deleted comment comes back with Undo, and files leave comments out", async ({ page }) => {
  await boardWithBox(page, "Private talk");
  await page.keyboard.press("c");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Not for the client");
  await page.keyboard.press("Control+Enter");
  await conversation(page).getByRole("button", { name: "Delete comment" }).click();
  await expect(pin(page, /^Comment by/)).toHaveCount(0);
  await expect(canvasOf(page)).toBeFocused();
  // The message's own Undo, not the board's.
  await page
    .locator("[data-sonner-toast]", { hasText: "Deleted the comment" })
    .getByRole("button", { name: "Undo", exact: true })
    .click();
  await expect(pin(page, /Not for the client/)).toHaveCount(1);
  const saved = page.waitForEvent("download");
  await exportAs(page, "Excalidraw file");
  const file = await readFile(await (await saved).path(), "utf8");
  expect(file).toContain("rectangle");
  expect(file).not.toContain("Not for the client");
  await page.goto("/whiteboard");
  await boardAction(page, "Private talk", "Make a copy");
  await page.getByRole("button", { name: "Open Copy of Private talk", exact: true }).click();
  await expect(shape(page, /rectangle at/)).toHaveCount(1);
  await expect(pin(page, /^Comment by/)).toHaveCount(0);
});

test("a right click offers what can be done there", async ({ page }) => {
  await boardWithBox(page, "Right click");
  const canvas = canvasOf(page);
  const [x, y] = await middleOf(canvas);
  await page.keyboard.press("Escape");
  await page.mouse.click(x, y, { button: "right" });
  const menu = page.getByRole("menu");
  await expect(menu.getByRole("menuitem", { name: /^Duplicate/ })).toBeVisible();
  expect((await new AxeBuilder({ page }).include("[role=menu]").analyze()).violations).toEqual([]);
  await menu.getByRole("menuitem", { name: /^Edit text/ }).click();
  // The words go straight into the shape, with nothing to click first.
  await page.keyboard.type("Dock");
  await page.keyboard.press("Escape");
  await expect(shape(page, /rectangle “Dock”/)).toHaveCount(1);
  await page.mouse.click(x, y, { button: "right" });
  await page.getByRole("menuitem", { name: /^Copy(?! style)/ }).click();
  await page.mouse.click(x + 90, y + 160, { button: "right" });
  await page.getByRole("menuitem", { name: /^Paste here/ }).click();
  await expect(shape(page, /rectangle “Dock”/)).toHaveCount(2);
  await page.keyboard.press("Control+z");
  await expect(shape(page, /rectangle “Dock”/)).toHaveCount(1);
  await page.mouse.click(x + 90, y + 160, { button: "right" });
  await page.getByRole("menuitem", { name: /^Add a sticky note/ }).click();
  await page.keyboard.type("Rope");
  await page.keyboard.press("Escape");
  await expect(shape(page, /sticky note “Rope”/)).toHaveCount(1);
  // The keyboard's own way in, for what is chosen.
  await canvas.focus();
  await page.keyboard.press("Shift+F10");
  await page.getByRole("menuitem", { name: /^Delete/ }).press("Enter");
  await expect(shape(page, /sticky note/)).toHaveCount(0);
  await expect(canvas).toBeFocused();
});

test("a finger resting on a shape opens its menu, and one that moves does not", async ({
  page,
}) => {
  await boardWithBox(page, "Long press");
  const at = await middleOf(canvasOf(page));
  await finger(page, "pointerdown", at);
  await finger(page, "pointermove", [at[0] + 30, at[1] + 30]);
  // Longer than a press has to rest for.
  await page.waitForTimeout(700);
  await finger(page, "pointerup", [at[0] + 30, at[1] + 30]);
  await expect(page.getByRole("menu")).toHaveCount(0);
  await finger(page, "pointerdown", [at[0] + 30, at[1] + 30]);
  await expect(page.getByRole("menuitem", { name: /^Duplicate/ })).toBeVisible();
  await finger(page, "pointerup", [at[0] + 30, at[1] + 30]);
  await expect(page.getByRole("menuitem", { name: /^Duplicate/ })).toBeVisible();
  await expect.poll(() => onScreen(page.getByRole("menu"))).toBe(true);
  await page.getByRole("menuitem", { name: /^Duplicate/ }).click();
  await expect(shape(page, /rectangle at/)).toHaveCount(2);
});

test("sticky notes come one after another, and one from each pasted line", async ({ page }) => {
  await page.goto("/whiteboard");
  await createBoard(page, "Ideas in a row");
  await canvasOf(page).focus();
  await page.keyboard.press("n");
  await page.keyboard.press("Enter");
  await page.keyboard.type("First");
  await page.keyboard.press("Tab");
  await page.keyboard.type("Second");
  await page.keyboard.press("Tab");
  await page.keyboard.type("Third");
  await page.keyboard.press("Escape");
  for (const words of ["First", "Second", "Third"])
    await expect(shape(page, new RegExp(`sticky note “${words}”`))).toHaveCount(1);
  // Side by side, not on top of each other.
  const places = await shape(page, /sticky note “/).allTextContents();
  expect(new Set(places.map((words) => words.replace(/.* at /, ""))).size).toBe(3);
  await canvasOf(page).evaluate((target) => {
    const data = new DataTransfer();
    data.setData("text/plain", "- Buy bulbs\n- Dig the bed\n\n- Water it");
    target.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true }));
  });
  await page.getByRole("button", { name: "Make sticky notes", exact: true }).click();
  for (const words of ["Buy bulbs", "Dig the bed", "Water it"])
    await expect(shape(page, new RegExp(`sticky note “${words}”`))).toHaveCount(1);
  await expect(shape(page, /sticky note/)).toHaveCount(6);
  // One step back is the text as it was pasted.
  await canvasOf(page).focus();
  await page.keyboard.press("Control+z");
  await expect(shape(page, /sticky note/)).toHaveCount(3);
});

test("a sticker goes where it is put, by pointer or by key", async ({ page }) => {
  await boardWithBox(page, "Votes");
  await page.getByRole("button", { name: "Sticker (S)", exact: true }).click();
  await page.getByRole("button", { name: "Thumbs up", exact: true }).click();
  const [x, y] = await middleOf(canvasOf(page));
  await page.mouse.click(x - 40, y + 120);
  await expect(shape(page, /👍/)).toHaveCount(1);
  await page.keyboard.press("Enter");
  await expect(shape(page, /👍/)).toHaveCount(2);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

test("several shapes are chosen without a mouse, and what happened is read out", async ({
  page,
}) => {
  await boardWithBox(page, "By keyboard");
  const said = page.locator("[role=status]", { hasText: /./ });
  await expect(said.filter({ hasText: "Added rectangle" })).toHaveCount(1);
  await page.keyboard.press("o");
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowRight");
  await expect(said.filter({ hasText: /^Moved to -?\d+, -?\d+$/ })).toHaveCount(1);
  const [box, circle] = [shape(page, /1\. rectangle/), shape(page, /2\. ellipse/)];
  await box.focus();
  await page.keyboard.press("Enter");
  await circle.focus();
  await page.keyboard.press("Shift+Enter");
  await expect(circle).toHaveAttribute("aria-pressed", "true");
  await expect(box).toHaveAttribute("aria-pressed", "true");
  await expect(said.filter({ hasText: "2 shapes selected" })).toHaveCount(1);
  await canvasOf(page).focus();
  await page.keyboard.press("Delete");
  await expect(said.filter({ hasText: "Deleted 2 shapes" })).toHaveCount(1);
  await expect(shape(page, /rectangle|ellipse/)).toHaveCount(0);
  await expect(canvasOf(page)).toBeFocused();
  await page.keyboard.press("Control+z");
  await expect(said.filter({ hasText: "Undone" })).toHaveCount(1);
  await expect(circle).toHaveCount(1);
});

test("the map shows the whole board and goes where it is pressed", async ({ page }) => {
  test.skip(isPhone(page), "A phone has no room for the map.");
  await boardWithBox(page, "Big board");
  const before = await middleOf(page.locator(".wb-svg rect").first());
  await page.getByRole("button", { name: "Map of the board", exact: true }).click();
  const map = page.getByRole("img", { name: "Map of the board" });
  await expect(map).toBeVisible();
  const b = await map.boundingBox();
  if (!b) throw new Error("No map");
  await page.mouse.click(b.x + 20, b.y + 20);
  await expect
    .poll(async () => (await middleOf(page.locator(".wb-svg rect").first()))[0] - before[0])
    .toBeGreaterThan(40);
  // Shift and 2 goes back to what is chosen.
  await canvasOf(page).focus();
  await page.keyboard.press("Shift+Digit2");
  // In the middle of what the style panel leaves clear, on a screen wide enough to have one.
  const [middle] = await middleOf(canvasOf(page));
  const x = middle + ((page.viewportSize()?.width ?? 0) > 900 ? 128 : 0);
  await expect
    .poll(async () => Math.abs((await middleOf(page.locator(".wb-svg rect").first()))[0] - x))
    .toBeLessThan(3);
  await page.reload();
  await expect(map).toBeVisible();
});

test("Undo keeps the same board while the pointer rests on the notification", async ({
  page,
}, info) => {
  await page.clock.install();
  await boardWithBox(page, "Crossing");
  await expect(page.locator(".wb-save")).toHaveText("Saved");
  const address = page.url();
  await page.goto("/whiteboard");
  await boardAction(page, "Crossing", "Delete");
  const undo = page.getByRole("button", { name: "Undo", exact: true });
  await undo.hover();
  // Another page sees the pending deletion. It must respect the open notification too.
  const other = await page.context().newPage();
  await other.goto("/whiteboard");
  await expect(other.getByRole("article").first()).toBeVisible();
  const restored = other.getByRole("article", { name: "Crossing", exact: true });
  await expect(restored).toHaveCount(0);
  await page.bringToFront();
  await undo.hover();
  await page.clock.fastForward(9000);
  await expect(undo).toBeVisible();
  await page.screenshot({ path: info.outputPath("undo.png") });
  await undo.click();
  const card = page.getByRole("button", { name: "Open Crossing", exact: true });
  await expect(card).toBeFocused();
  await expect(restored).toBeVisible();
  await other.close();
  await card.click();
  await expect(page).toHaveURL(address);
  await expect(shape(page, /rectangle at/)).toHaveCount(1);
});

test("a deleted board comes back as the same board, and goes to Trash if it is not asked for", async ({
  page,
}) => {
  await boardWithBox(page, "Second thoughts");
  await expect(page.locator(".wb-save")).toHaveText("Saved");
  const address = page.url();
  await page.goto("/whiteboard");
  await boardAction(page, "Second thoughts", "Delete");
  const card = page.getByRole("article", { name: "Second thoughts", exact: true });
  await expect(card).toHaveCount(0);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(card).toBeVisible();
  // Its address, and so whoever it is shared with, is as it was.
  await page.goto(address);
  await expect(shape(page, /rectangle at/)).toHaveCount(1);
  await page.goto("/whiteboard");
  await boardAction(page, "Second thoughts", "Delete");
  await expect(card).toHaveCount(0);
  // Leaving while Undo is still on offer: the deletion that was announced still happens.
  await page.reload();
  await expect(page.getByRole("article").first()).toBeVisible();
  await expect(card).toHaveCount(0);
  await page.goto(address);
  await expect(page.locator(".wb-canvas")).toHaveCount(0);
  await expect(page.getByRole("article").first()).toBeVisible();
  const waiting = () =>
    page.evaluate(() => Object.keys(localStorage).some((k) => k.startsWith("whiteboard.deleting")));
  await expect.poll(waiting, { timeout: 20_000 }).toBe(false);
  await page.reload();
  await expect(page.getByRole("article").first()).toBeVisible();
  await expect(card).toHaveCount(0);
  await page.goto(address);
  await expect(page.getByRole("heading", { name: "Board not found" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "This board is in Trash" })).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.getByRole("link", { name: "Open Trash" }).click();
  const restore = page.getByRole("button", { name: "Restore: Second thoughts", exact: true });
  await restore.click();
  await expect(restore).toHaveCount(0);
  // The row leaves while Drive is still copying the board back to its original address.
  await expect(page.getByText("Restored Second thoughts", { exact: true })).toBeVisible();
  const descriptor = new URL(address).searchParams.get("board") as string;
  await expect.poll(() => savedText(page, descriptor)).not.toBeNull();
  await page.goto(address);
  await expect(shape(page, /rectangle at/)).toHaveCount(1);
});

test("deleting a board for ever removes its drawing and retires the Trash link", async ({
  page,
}) => {
  await boardWithBox(page, "Packing list");
  await expect(page.locator(".wb-save")).toHaveText("Saved");
  const address = page.url();
  const descriptor = new URL(address).searchParams.get("board") as string;
  expect(descriptor).toMatch(/\.ttl$/);
  const drawing = descriptor.replace(/\.ttl$/, ".excalidraw");
  await expect.poll(() => savedText(page, drawing)).not.toBeNull();
  await page.goto("/whiteboard");
  await boardAction(page, "Packing list", "Delete");
  await expect(page.getByText("“Packing list” moved to Trash")).toBeVisible();
  await expect.poll(() => savedText(page, descriptor), { timeout: 20_000 }).toBeNull();
  expect(await savedText(page, drawing)).not.toBeNull();
  await page.goto(address);
  await page.getByRole("link", { name: "Open Trash", exact: true }).click();
  const remove = page.getByRole("button", { name: "Delete for ever: Packing list", exact: true });
  await remove.click();
  const confirm = page.getByRole("alertdialog", {
    name: "Delete Packing list for ever?",
    exact: true,
  });
  await confirm.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(remove).toBeVisible();
  await remove.click();
  await confirm.getByRole("button", { name: "Delete for ever", exact: true }).click();
  await expect(remove).toHaveCount(0);
  await expect.poll(() => savedText(page, drawing)).toBeNull();
  await page.goto(address);
  await expect(page.getByRole("heading", { name: "This board isn't here" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Open Trash" })).toHaveCount(0);
});

async function trashedBoard(page: Page, name: string) {
  await boardWithBox(page, name);
  await expect(page.locator(".wb-save")).toHaveText("Saved");
  const descriptor = new URL(page.url()).searchParams.get("board") as string;
  await page.goto("/whiteboard");
  await boardAction(page, name, "Delete");
  await expect(page.getByText(`“${name}” moved to Trash`)).toBeVisible();
  await expect.poll(() => savedText(page, descriptor), { timeout: 20_000 }).toBeNull();
  await expect
    .poll(() =>
      page.evaluate(() =>
        Object.keys(localStorage).some((key) => key.startsWith("whiteboard.deleting")),
      ),
    )
    .toBe(false);
  return {
    pod: await savedPod(page),
    descriptor,
    drawing: descriptor.replace(/\.ttl$/, ".excalidraw"),
  };
}

test("Trash names a later file and keeps the board available to restore", async ({
  page,
}, info) => {
  const { pod, descriptor, drawing } = await trashedBoard(page, "Sketchbook");
  const note = descriptor.replace(/\.ttl$/, ".versions/notes.txt");
  const words = "Keep these notes";
  expect((await pod.fetch(note, { method: "PUT", body: words })).ok).toBe(true);
  await editSavedPod(page, () => pod.snapshot());
  await page.goto("/drive/trash");
  await page.getByRole("button", { name: "Delete for ever: Sketchbook" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete for ever" }).click();
  await expect(
    page.getByText("Couldn't confirm “notes.txt”. The board stays in Trash."),
  ).toBeVisible();
  const restore = page.getByRole("button", { name: "Restore: Sketchbook" });
  await expect(restore).toBeVisible();
  await page.screenshot({ path: info.outputPath("kept.png") });
  expect(await savedText(page, drawing)).not.toBeNull();
  await restore.click();
  await expect(page.getByText("Restored Sketchbook", { exact: true })).toBeVisible();
  await expect.poll(() => savedText(page, descriptor)).not.toBeNull();
  expect(await savedText(page, note)).toBe(words);
});

test("Trash keeps a replacement drawing separate when restoring a board", async ({
  page,
}, info) => {
  const { pod, descriptor, drawing } = await trashedBoard(page, "Floor plan");
  await page.goto("/drive/trash");
  const restore = page.getByRole("button", { name: "Restore: Floor plan" });
  await expect(restore).toBeVisible();
  // Another tab changes the drawing after this tab has offered Restore.
  const body = JSON.stringify(emptyScene());
  const put = await pod.fetch(drawing, {
    method: "PUT",
    body,
    headers: { "content-type": "application/json" },
  });
  expect(put.ok).toBe(true);
  await editSavedPod(page, () => pod.snapshot());
  await page.evaluate((url) => {
    const changes = new BroadcastChannel("solid-suite-demo-changes");
    changes.postMessage(url);
    changes.close();
  }, drawing);
  await restore.click();
  await expect(
    page.getByText(/Couldn't confirm “.+\.excalidraw”. The board stays in Trash\./),
  ).toBeVisible();
  const note = page.getByRole("note").filter({ hasText: "The drawing has changed" });
  await expect(note).toBeVisible();
  await expect(restore).toHaveCount(0);
  expect(await savedText(page, drawing)).toBe(body);
  expect(await savedText(page, descriptor)).toBeNull();
  await page.reload();
  await expect(note).toBeVisible();
  await expect(restore).toHaveCount(0);
  await page.getByRole("checkbox", { name: "Select Floor plan" }).check();
  await expect(page.getByRole("button", { name: "Restore", exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath("drawing.png") });
  await page.getByRole("button", { name: "Delete for ever: Floor plan" }).click();
  const confirm = page.getByRole("alertdialog");
  await expect(confirm).toContainText("Any drawing, versions and comments stay in your pod.");
  await confirm.getByRole("button", { name: "Delete for ever" }).click();
  await expect(note).toHaveCount(0);
  expect(await savedText(page, drawing)).toBe(body);
  expect(await savedText(page, descriptor)).toBeNull();
});

test("Trash explains when a board's original drawing is missing", async ({ page }, info) => {
  const { pod, drawing } = await trashedBoard(page, "Outline");
  expect((await pod.fetch(drawing, { method: "DELETE" })).ok).toBe(true);
  await editSavedPod(page, () => pod.snapshot());
  await page.goto("/drive/trash");
  await expect(page.getByRole("note").filter({ hasText: "The drawing is missing" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Restore: Outline" })).toHaveCount(0);
  await page.getByRole("button", { name: "Empty trash", exact: true }).click();
  const confirm = page.getByRole("alertdialog");
  await expect(confirm).toContainText("Any drawing, versions and comments stay in your pod.");
  await expect(confirm).toHaveCSS("opacity", "1");
  await page.screenshot({ path: info.outputPath("missing.png") });
  await confirm.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("button", { name: "Delete for ever: Outline" })).toBeVisible();
});

test("an interrupted permanent deletion can be finished from Trash", async ({ page }, info) => {
  const { pod, descriptor, drawing } = await trashedBoard(page, "Checklist");
  // Resume at the point where the drawing is gone and the row still owns the deletion.
  const url = `${DEMO_ROOT}drive/.trash/index.ttl`;
  const index = trashIndexFrom(
    await parseRdf(await (await pod.fetch(url)).text(), "text/turtle", { baseIRI: url }),
  );
  const entry = trashEntries(index).find((item) => item.original === descriptor);
  if (!entry) throw new Error("Expected the board in Trash");
  index.record(entry.url).status = "deleting";
  expect(
    (
      await pod.fetch(url, {
        method: "PUT",
        headers: { "content-type": "text/turtle" },
        body: await serializeTrashIndex(index),
      })
    ).ok,
  ).toBe(true);
  expect((await pod.fetch(drawing, { method: "DELETE" })).ok).toBe(true);
  await editSavedPod(page, () => pod.snapshot());
  await page.goto("/drive/trash");
  const note = page.getByRole("note").filter({ hasText: "Deletion incomplete" });
  await expect(note).toBeVisible();
  await expect(page.getByRole("button", { name: "Restore: Checklist" })).toHaveCount(0);
  await page.getByRole("checkbox", { name: "Select Checklist" }).check();
  await expect(page.getByRole("button", { name: "Restore", exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath("deleting.png") });
  await page.getByRole("button", { name: "Delete for ever: Checklist" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete for ever" }).click();
  await expect(note).toHaveCount(0);
  await expect.poll(() => savedText(page, entry.url)).toBeNull();
});

test("a sticker goes with the note it is on, and is deleted and restored with it", async ({
  page,
}) => {
  await page.goto("/whiteboard");
  await createBoard(page, "Voted");
  const canvas = canvasOf(page);
  await canvas.focus();
  await page.keyboard.press("n");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Bridge");
  await page.keyboard.press("Escape");
  const note = page.locator(".wb-svg rect").first();
  const thumb = page.locator(".wb-svg text", { hasText: "👍" });
  const [x, y] = await middleOf(note);
  await page.getByRole("button", { name: "Sticker (S)", exact: true }).click();
  await page.getByRole("button", { name: "Thumbs up", exact: true }).click();
  await page.mouse.click(x + 40, y + 45);
  await expect(thumb).toHaveCount(1);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  const apart = async () => {
    const [[a, b], [c, d]] = [await middleOf(note), await middleOf(thumb.first())];
    return [Math.round(c - a), Math.round(d - b)];
  };
  const before = await apart();
  // By pointer, taken by a corner that the sticker isn't on.
  await drag(page, [x - 40, y - 40], [x - 10, y + 40]);
  await expect.poll(async () => Math.round((await middleOf(note))[1] - y)).toBeGreaterThan(50);
  expect(await apart()).toEqual(before);
  // By key.
  await page.keyboard.press("Shift+ArrowUp");
  expect(await apart()).toEqual(before);
  await canvas.focus();
  await page.keyboard.press("Control+d");
  await expect(thumb).toHaveCount(2);
  await page.keyboard.press("Control+z");
  await expect(thumb).toHaveCount(1);
  await shape(page, /sticky note “Bridge”/).focus();
  await page.keyboard.press("Enter");
  await canvas.focus();
  await page.keyboard.press("Delete");
  await expect(thumb).toHaveCount(0);
  await page.keyboard.press("Control+z");
  await expect(thumb).toHaveCount(1);
  expect(await apart()).toEqual(before);
});

test("the finger that opens the menu chooses nothing from it when it lifts", async ({ page }) => {
  await boardWithBox(page, "Held");
  const b = await canvasOf(page).boundingBox();
  if (!b) throw new Error("No canvas");
  const menu = page.getByRole("menu");
  // Near the bottom the menu opens upwards, over the finger.
  for (const part of [0.25, 0.5, 0.75]) {
    const at: [number, number] = [b.x + b.width / 2, b.y + b.height * part];
    await finger(page, "pointerdown", at);
    await expect(menu).toBeVisible();
    // Whatever is under the finger by now gets the lift.
    await page.evaluate(([x, y]) => {
      const under = document.elementFromPoint(x as number, y as number);
      for (const row of [under, document.querySelector("[role=menuitem]")])
        row?.dispatchEvent(
          new PointerEvent("pointerup", { bubbles: true, pointerId: 1, pointerType: "touch" }),
        );
    }, at);
    await expect(menu).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
  }
  await expect(shape(page, /rectangle at/)).toHaveCount(1);
});

test("a box of words has the browser's own menu, and a comment being corrected is kept", async ({
  page,
}) => {
  await boardWithBox(page, "Words");
  const canvas = canvasOf(page);
  await canvas.focus();
  await page.keyboard.press("Enter");
  const words = page.locator(".wb-canvas textarea");
  await expect(words).toBeFocused();
  await words.click({ button: "right" });
  await page.keyboard.press("Shift+F10");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(words).toBeFocused();
  await page.keyboard.type("Dock");
  await page.keyboard.press("Escape");
  await expect(shape(page, /rectangle “Dock”/)).toHaveCount(1);
  await canvas.focus();
  await page.keyboard.press("c");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Too wde");
  await page.keyboard.press("Control+Enter");
  const talk = conversation(page);
  await expect(talk.getByText("Too wde")).toBeVisible();
  await talk.getByRole("button", { name: /^Edit/ }).click();
  await page.keyboard.press("End");
  await page.keyboard.type(", I think");
  // Closed by accident, the correction is still there.
  await talk.getByRole("button", { name: /^Close/ }).click();
  await expect(talk).toHaveCount(0);
  await pin(page, /^Comment by/).click();
  await expect(talk.getByRole("textbox").first()).toHaveValue("Too wde, I think");
});

test("a vote is held on the sticky notes, counted when it ends, and puts the best first", async ({
  page,
}) => {
  await page.goto("/whiteboard");
  await createBoard(page, "Which first");
  const canvas = canvasOf(page);
  await canvas.focus();
  await page.keyboard.press("n");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Fence");
  await page.keyboard.press("Tab");
  await page.keyboard.type("Pond");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Shift+Digit1");
  const menu = async (item: string) => {
    await page.getByRole("button", { name: "Board menu" }).click();
    await page.getByRole("menuitem", { name: item }).click();
  };
  await menu("Start a vote…");
  const dialog = page.getByRole("dialog", { name: "Start a vote" });
  await dialog.getByRole("textbox", { name: "Question" }).fill("What do we build?");
  await dialog.getByRole("combobox", { name: "Votes for each person" }).selectOption("2");
  await expect(dialog.getByRole("radio", { name: "All sticky notes (2)" })).toBeChecked();
  expect((await new AxeBuilder({ page }).include("[role=dialog]").analyze()).violations).toEqual(
    [],
  );
  await dialog.getByRole("button", { name: "Start the vote" }).click();
  const panel = page.getByRole("region", { name: "Vote", exact: true });
  await expect(panel.getByText("You have 2 of 2 votes left.")).toBeVisible();
  const pond = page.getByRole("button", { name: /^Vote for sticky note “Pond”/ });
  // By pointer, then by key.
  await pond.click();
  await pond.press("Enter");
  await expect(panel.getByText("You have used all your votes.")).toBeVisible();
  await expect(pond).toHaveAccessibleName("Vote for sticky note “Pond”, 2 votes from you");
  await page.getByRole("button", { name: /^Vote for sticky note “Fence”/ }).click({ force: true });
  await expect(pond).toHaveAccessibleName(/2 votes from you/);
  await page.getByRole("button", { name: "Take back a vote for sticky note “Pond”" }).click();
  await page.getByRole("button", { name: /^Vote for sticky note “Fence”/ }).click();
  await page.getByRole("button", { name: "Take back a vote for sticky note “Fence”" }).click();
  // Its button went with the vote, and left the focus beside it.
  await expect(page.getByRole("button", { name: /^Vote for sticky note “Fence”/ })).toBeFocused();
  await pond.click();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  // Undo is for the drawing: nobody's vote is taken away by it.
  await canvas.focus();
  await page.keyboard.press("Control+z");
  await page.keyboard.press("Control+Shift+z");
  await expect(pond).toHaveAccessibleName(/2 votes from you/);
  await expect(page.locator(".wb-save")).toHaveText("Saved");
  await page.reload();
  await panel.getByRole("button", { name: "End the vote" }).click();
  const result = page.getByRole("region", { name: "Vote result" });
  await expect(result.getByText("2 votes from 1 person.")).toBeVisible();
  await expect(result.getByRole("listitem")).toHaveText([/Pond.*2 votes/]);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  const [fence, winner] = [/sticky note “Fence” at/, /sticky note “Pond” at/];
  const before = await shape(page, fence).textContent();
  await result.getByRole("button", { name: "Arrange by votes" }).click();
  const place = (words: string | null) => words?.replace(/.* at /, "");
  await expect.poll(async () => place(await shape(page, winner).textContent())).toBe(place(before));
  await result.getByRole("button", { name: "Close the result" }).click();
  await expect(result).toHaveCount(0);
  await menu("Result of the last vote");
  await result.getByRole("button", { name: "Delete the vote" }).click();
  await expect(result).toHaveCount(0);
  await page
    .locator("[data-sonner-toast]", { hasText: "Deleted the vote" })
    .getByRole("button", { name: "Undo", exact: true })
    .click();
  await menu("Result of the last vote");
  await expect(result.getByText("2 votes from 1 person.")).toBeVisible();
});

test("shapes behind More shapes hold words, take arrows and grow a diagram", async ({ page }) => {
  await page.goto("/whiteboard");
  await createBoard(page, "Shapes");
  const canvas = canvasOf(page);
  await page.getByRole("button", { name: "More shapes (G)" }).click();
  const picker = page.getByRole("dialog", { name: "Shapes" });
  await expect(picker.getByRole("button").filter({ has: page.locator(".wb-outline") })).toHaveCount(
    12,
  );
  const compact = (page.viewportSize()?.width ?? 0) < 880;
  await expect(picker.getByRole("button")).toHaveCount(compact ? 16 : 12);
  if (compact)
    for (const name of ["Ellipse (O)", "Diamond (D)", "Line (L)", "Section (F)"])
      await expect(picker.getByRole("button", { name, exact: true })).toBeVisible();
  await expect(picker).toHaveCSS("opacity", "1");
  expect((await new AxeBuilder({ page }).include(".wb-stickers").analyze()).violations).toEqual([]);
  await picker.getByRole("button", { name: "Triangle" }).click();
  await expect(page.getByRole("button", { name: "More shapes (G)" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  // Drawn by dragging from one corner to the other.
  const box = (await canvas.boundingBox()) as { x: number; y: number; width: number };
  // Clear of the style panel where there is room for one beside it.
  const x = box.x + (box.width > 500 ? 300 : 60);
  await page.mouse.move(x, box.y + 150);
  await page.mouse.down();
  await page.mouse.move(x + 60, box.y + 200);
  await page.mouse.move(x + 120, box.y + 250, { steps: 4 });
  await page.mouse.up();
  await expect(shape(page, /\d\. triangle at/)).toHaveCount(1);
  // Pressed twice in the middle, which is not filled: its words.
  await page.mouse.dblclick(x + 60, box.y + 215);
  await page.keyboard.type("Start");
  await page.keyboard.press("Escape");
  await expect(shape(page, /\d\. triangle “Start”/)).toHaveCount(1);
  // The next step beside it is the same shape, joined by an arrow.
  await page.mouse.click(x + 60, box.y + 247);
  await page.locator('[data-grow="s"] circle').first().click({ force: true });
  await page.keyboard.type("Next");
  await page.keyboard.press("Escape");
  await expect(shape(page, /\d\. triangle “Next”/)).toHaveCount(1);
  await expect(shape(page, /\d\. arrow/)).toHaveCount(1);
  // The key takes the last shape chosen, and Enter puts one down.
  await canvas.focus();
  await page.keyboard.press("Escape");
  await page.keyboard.press("g");
  await page.keyboard.press("Enter");
  await expect(page.locator(".wb-status, [role=status]").getByText("Added triangle")).toHaveCount(
    1,
  );
  await expect(shape(page, /\d\. triangle at/)).toHaveCount(1);
  await expect(page.locator(".wb-save")).toHaveText("Saved");
  await page.reload();
  await expect(shape(page, /\d\. triangle “Start”/)).toHaveCount(1);
});

test("an earlier version of a board can be looked at, named and restored", async ({ page }) => {
  await page.goto("/whiteboard");
  await createBoard(page, "Garden path");
  const canvas = canvasOf(page);
  const saved = page.locator(".wb-save");
  const add = async (words: string) => {
    await canvas.focus();
    await page.keyboard.press("n");
    await page.keyboard.press("Enter");
    await page.keyboard.type(words);
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await expect(saved).toHaveText("Saved");
  };
  const open = async () => {
    await page.getByRole("button", { name: "Board menu" }).click();
    await page.getByRole("menuitem", { name: "Version history…" }).click();
    const history = page.getByRole("dialog", { name: "Version history" });
    await expect(history.getByText("Loading versions…")).toHaveCount(0);
    return history;
  };
  const history = await open();
  await expect(history.getByText(/^No earlier versions yet/)).toBeVisible();
  await history.getByRole("button", { name: "Close version history" }).click();
  await add("Gravel");
  // The board as it was before this is what is kept.
  await add("Bricks");
  await open();
  const entries = history.getByRole("list", { name: "Board versions" }).getByRole("listitem");
  await expect(entries).toHaveCount(2);
  await expect(history.getByRole("img", { name: "The board now" })).toBeVisible();
  await expect(history).toHaveCSS("opacity", "1");
  expect((await new AxeBuilder({ page }).include(".wb-versions").analyze()).violations).toEqual([]);
  // One with a name.
  await history.getByRole("textbox", { name: "Name for this version" }).fill("Both ideas");
  await history.getByRole("button", { name: "Keep", exact: true }).click();
  await expect(entries).toHaveCount(3);
  await expect(entries.nth(1)).toHaveText(/^Both ideas .*You$/);
  await entries.nth(2).getByRole("button").click();
  await expect(history.getByRole("img", { name: /^The board on / })).toBeVisible();
  await history.getByRole("button", { name: "Zoom in on preview" }).press("Enter");
  const preview = history.getByRole("region", { name: "Enlarged drawing" });
  await expect(preview).toBeFocused();
  expect(
    await preview.evaluate(
      (node) => node.scrollWidth > node.clientWidth || node.scrollHeight > node.clientHeight,
    ),
  ).toBe(true);
  await history.getByRole("button", { name: "Fit preview" }).click();
  await history.getByRole("button", { name: "View as list" }).click();
  const shapes = history.getByRole("list", { name: "Shapes in this version" });
  await expect(shapes).toContainText("Gravel");
  await expect(shapes).not.toContainText("Bricks");
  await history.getByRole("button", { name: "View as drawing" }).press("Enter");
  await history.getByRole("button", { name: "Restore this version" }).click();
  await expect(history).toHaveCount(0);
  await expect(shape(page, /sticky note “Gravel”/)).toHaveCount(1);
  await expect(shape(page, /sticky note “Bricks”/)).toHaveCount(0);
  await page
    .locator("[data-sonner-toast]", { hasText: "Restored the earlier version" })
    .getByRole("button", { name: "Undo", exact: true })
    .click();
  await expect(shape(page, /sticky note “Bricks”/)).toHaveCount(1);
  // What was there before restoring is kept too.
  await expect(saved).toHaveText("Saved");
  await page.reload();
  await expect(shape(page, /sticky note “Bricks”/)).toHaveCount(1);
  await open();
  await expect(entries).toHaveCount(4);
  // Undo in a restore notice belongs to the restore, even after the next edit.
  await entries.last().getByRole("button").click();
  await history.getByRole("button", { name: "Restore this version" }).click();
  await expect(history).toHaveCount(0);
  await canvas.focus();
  await page.keyboard.press("r");
  await page.keyboard.press("Enter");
  await expect(shape(page, /rectangle at/)).toHaveCount(1);
  await page
    .locator("[data-sonner-toast]", { hasText: "Restored the earlier version" })
    .getByRole("button", { name: "Undo", exact: true })
    .click();
  await expect(
    page.getByText("The board has changed. Use version history to go back."),
  ).toBeVisible();
  await expect(shape(page, /rectangle at/)).toHaveCount(1);
  await canvas.focus();
  await page.keyboard.press("Control+z");
  await expect(shape(page, /rectangle at/)).toHaveCount(0);
  await expect(shape(page, /sticky note “Gravel”/)).toHaveCount(1);
});
