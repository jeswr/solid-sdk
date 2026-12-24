// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6

import { readFile } from "node:fs/promises";
import AxeBuilder from "@axe-core/playwright";
import { DEFAULT_STYLE, emptyScene, rectangle, text } from "@jeswr/excalidraw-scene";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { seedDemoSession } from "./demo-session";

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
test("board duplicate, rename, delete with undo and mobile canvas", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 900 });
  await page.goto("/whiteboard");
  await boardAction(page, "Garden beds", "Duplicate");
  // A copy can be renamed once it has its address in the pod.
  await expect(page.getByRole("article", { name: "Garden beds — copy" })).not.toContainText(
    "Saving new board",
  );
  await boardAction(page, "Garden beds — copy", "Rename");
  await page.getByLabel("Board name", { exact: true }).fill("Garden copy");
  await page.getByRole("button", { name: "Save name", exact: true }).click();
  await boardAction(page, "Garden copy", "Delete");
  await expect(page.getByText("Deleted “Garden copy”")).toBeVisible();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.getByRole("article", { name: "Garden copy", exact: true })).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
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
  const box = page.getByRole("searchbox", { name: "Search boards" });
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
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
