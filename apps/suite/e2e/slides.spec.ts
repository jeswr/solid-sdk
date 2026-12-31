// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra

import { readFile } from "node:fs/promises";
import AxeBuilder from "@axe-core/playwright";
import { type Deck, newDeck, newSlide, serializeDeck, TEXT_COLOURS } from "@jeswr/solid-slides";
import { expect, type Page, test } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import { powerPointFile, zip } from "../test/slides/pptx-fixtures";
import { seedDemoSession } from "./demo-session";
import { capture } from "./slides-capture";

const PICTURE = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAoAAAAFCAIAAADzBuo/AAAAFklEQVR4nGNk+M+ABzDhkxxWuqzhPwAyBgIJ8o0QmgAAAABJRU5ErkJggg==",
  "base64",
);
const title = (page: Page) => page.getByRole("textbox", { name: "Slide title", exact: true });
const text = (page: Page) => page.getByRole("textbox", { name: "Slide text", exact: true });
const subtitle = (page: Page) => page.getByRole("textbox", { name: "Subtitle", exact: true });
const strip = (page: Page) => page.getByRole("navigation", { name: "Slides", exact: true });
// After trouble it is there twice: once to see and once to hear.
const saved = (page: Page) =>
  expect(page.getByText("Saved", { exact: true }).first()).toBeVisible();
async function accessible(page: Page) {
  const result = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
    .analyze();
  expect(result.violations).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}
async function choose(page: Page, menu: string, ...items: string[]) {
  await page.getByRole("button", { name: menu, exact: true }).click();
  for (const item of items) await page.getByRole("menuitem", { name: item }).click();
}
async function blank(page: Page) {
  await page.goto("/slides");
  await page.getByRole("button", { name: "Blank", exact: true }).click();
  await expect(title(page)).toBeVisible();
}

test.beforeEach(async ({ page }) => {
  await seedDemoSession(page);
});
for (const width of [375, 768, 1280]) {
  for (const theme of ["light", "dark"] as const) {
    test(`Markdown to edited presentation at ${width}px in ${theme}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ colorScheme: theme });
      await page.goto("/slides");
      await expect(
        page.getByRole("button", { name: "A greener neighbourhood", exact: true }),
      ).toBeVisible();
      await accessible(page);
      await page.getByRole("button", { name: "Import", exact: true }).click();
      const dialog = page.getByRole("dialog", { name: "Import a presentation" });
      await dialog
        .getByLabel("Or paste Markdown", { exact: true })
        .fill(
          "# Lantern launch\nA fictional project\n???\nWelcome to our launch\n---\n# Our next step\nMake something small",
        );
      await dialog.getByRole("button", { name: "Import", exact: true }).click();
      await page.getByLabel("Presentation name", { exact: true }).fill("Lantern launch revised");
      await subtitle(page).click();
      await page.keyboard.press("ControlOrMeta+a");
      await page.keyboard.press("ControlOrMeta+b");
      await page.keyboard.type("Ready");
      await page.keyboard.press("ControlOrMeta+b");
      await page.keyboard.type(" for a new idea");
      await page.getByLabel("Speaker notes", { exact: true }).fill("Remember to pause");
      await page.getByRole("button", { name: "New slide", exact: true }).click();
      await expect(title(page)).toBeFocused();
      await page.keyboard.type("Thank you");
      await expect(strip(page).getByRole("button")).toHaveCount(3);
      await page.getByRole("button", { name: "Layout", exact: true }).click();
      await page.getByRole("button", { name: "Section", exact: true }).click();
      await page.getByRole("button", { name: "Theme", exact: true }).click();
      await page.getByRole("button", { name: "Warm", exact: true }).click();
      await page.getByRole("radio", { name: "Standard (4:3)", exact: true }).click();
      await page.keyboard.press("Escape");
      // Closing hands the focus back to the toolbar.
      await expect(page.getByRole("button", { name: "Theme", exact: true })).toBeFocused();
      // The new slide went in after the first; the keyboard takes it to the end.
      await strip(page).getByRole("button", { name: "Slide 2: Thank you" }).focus();
      await page.keyboard.press("Alt+ArrowDown");
      await expect(strip(page).getByRole("button", { name: "Slide 3: Thank you" })).toBeFocused();
      await saved(page);
      await accessible(page);
      const download = page.waitForEvent("download");
      await choose(page, "File", "Download", "Markdown (.md)");
      const file = await download;
      expect(file.suggestedFilename()).toBe("Lantern launch revised.md");
      expect(await readFile(await file.path(), "utf8")).toContain("**Ready** for a new idea");
      await strip(page).getByRole("button", { name: "Slide 1: Lantern launch" }).click();
      await page.getByRole("button", { name: "Present", exact: true }).click();
      const presentation = page.getByRole("dialog", { name: "Presentation", exact: true });
      const counter = presentation.getByRole("status");
      await expect(counter).toContainText(/1.*3/);
      await page.keyboard.press("End");
      await expect(counter).toContainText(/3.*3/);
      await page.keyboard.press("Home");
      await page.keyboard.press("Space");
      await expect(counter).toContainText(/2.*3/);
      await page.keyboard.press("Escape");
      await expect(presentation).toBeHidden();
      await page.getByRole("button", { name: "All presentations", exact: true }).click();
      await page.reload();
      await page.getByRole("button", { name: "Lantern launch revised", exact: true }).click();
      await expect(subtitle(page)).toHaveText("Ready for a new idea");
      await expect(subtitle(page).locator("strong")).toHaveText("Ready");
      await expect(page.getByLabel("Speaker notes", { exact: true })).toHaveValue(
        "Remember to pause",
      );
      await page.getByRole("button", { name: "All presentations", exact: true }).click();
      await choose(page, "Options for Lantern launch revised", "Delete");
      await expect(
        page.getByRole("button", { name: "Lantern launch revised", exact: true }),
      ).toHaveCount(0);
      await page.getByRole("button", { name: "Undo", exact: true }).click();
      await expect(
        page.getByRole("button", { name: "Lantern launch revised", exact: true }),
      ).toBeVisible();
      // Once the presentation came back without a word.
      await expect(page.getByText("Restored “Lantern launch revised”")).toBeVisible();
    });
  }
}
test("a PowerPoint file opens with its slides, notes and picture, and says what stayed behind", async ({
  page,
}) => {
  const outside: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("example.org")) outside.push(request.url());
  });
  await page.goto("/slides");
  await page.getByRole("button", { name: "Import", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Import a presentation" });
  const choose = (name: string, buffer: Uint8Array) =>
    dialog
      .getByLabel("Choose a file", { exact: true })
      .setInputFiles({ name, mimeType: "", buffer: Buffer.from(buffer) });
  const start = dialog.getByRole("button", { name: "Import", exact: true });
  await choose("plan.key", new Uint8Array(1));
  await expect(dialog.getByRole("alert")).toContainText("Choose a PowerPoint (.pptx)");
  await expect(start).toBeDisabled();
  await choose("Torn.pptx", zip(powerPointFile()).slice(0, 2000));
  await start.click();
  await expect(dialog.getByRole("alert")).toContainText("It may be damaged");
  await choose("Harbour map.pptx", zip(powerPointFile()));
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await accessible(page);
  await start.click();
  const left = page.getByRole("dialog", { name: "Some items weren't imported" });
  await expect(left.getByRole("listitem")).toHaveText([
    "1 chart, on slide 2",
    "Animations, on slide 2",
    "Slide transitions, on slide 2",
  ]);
  await accessible(page);
  await left.getByRole("button", { name: "Open presentation", exact: true }).click();
  await expect(page.getByLabel("Presentation name", { exact: true })).toHaveValue("Harbour map");
  await expect(title(page)).toHaveValue("Harbour map");
  await expect(page.getByLabel("Speaker notes", { exact: true })).toHaveValue(
    "Say hello\n\nThen begin",
  );
  // It is in the pod, not only on screen.
  await page.reload();
  await expect(strip(page).getByRole("button")).toHaveCount(3);
  await strip(page)
    .getByRole("button", { name: /^Slide 2: What we do/ })
    .click();
  await expect(text(page).locator("ul ul li")).toHaveText("On foot");
  await expect(text(page).locator("ol li")).toHaveText(["First", "Second"]);
  await expect(text(page).getByRole("row")).toHaveText(["PierLength", "North90 m"]);
  await strip(page).getByRole("button", { name: "Slide 3: The pier" }).click();
  await expect(page.getByRole("img", { name: "A long pier" })).toBeVisible();
  await page.getByRole("button", { name: "All presentations", exact: true }).click();
  // The torn file left nothing behind.
  await expect(page.getByRole("button", { name: "Harbour map", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Torn", exact: true })).toHaveCount(0);
  expect(outside).toEqual([]);
});
test("types, formats and undoes on the slide, and keeps it after a reload", async ({ page }) => {
  await blank(page);
  await expect(title(page)).toHaveAttribute("placeholder", /^(Click|Tap) to add a title$/);
  await title(page).click();
  await page.keyboard.type("Harvest supper");
  // An unnamed presentation takes the name of its first title.
  await expect(page.getByLabel("Presentation name", { exact: true })).toHaveValue("Harvest supper");
  await page.getByRole("button", { name: "New slide", exact: true }).click();
  await page.keyboard.type("Who brings what");
  await page.keyboard.press("Enter");
  await expect(text(page)).toBeFocused();
  await page.keyboard.type("- Bread");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Soup");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await page.keyboard.type("Two kinds");
  await expect(text(page).locator("ul ul li")).toHaveText("Two kinds");
  // Undo reaches back across typing, a new slide and the slide before it, one step at a time.
  await page.keyboard.press("ControlOrMeta+z");
  await expect(text(page)).not.toContainText("Two kinds");
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(text(page).locator("ul ul li")).toHaveText("Two kinds");
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("Delete");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(text(page).locator("ul ul li")).toHaveText("Two kinds");
  await saved(page);
  await page.reload();
  // The address names the presentation, so a reload opens it again.
  await strip(page).getByRole("button", { name: "Slide 2: Who brings what" }).click();
  await expect(text(page).locator("ul ul li")).toHaveText("Two kinds");
  await expect(title(page)).toHaveValue("Who brings what");
});
test("shrinks text that would run off the slide, the same when presenting", async ({ page }) => {
  await blank(page);
  await page.getByRole("button", { name: "New slide", exact: true }).click();
  await page.keyboard.type("Everything at once");
  await page.keyboard.press("Enter");
  for (let line = 1; line <= 14; line++) {
    if (line > 1) await page.keyboard.press("Enter");
    await page.keyboard.type(`Point ${line}`);
  }
  const fitting = (scope: string) =>
    page.evaluate((selector) => {
      const region = document.querySelector(`${selector} .sld-body`) as HTMLElement;
      const inner = region.querySelector(".sld-fit") as HTMLElement;
      return {
        inside: inner.offsetHeight <= region.offsetHeight + 1,
        scale: Number(inner.style.getPropertyValue("--sld-fit")),
      };
    }, scope);
  const editing = await fitting(".sld-stage");
  expect(editing.inside).toBe(true);
  expect(editing.scale).toBeLessThan(1);
  await page.getByRole("button", { name: "Present", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Presentation", exact: true })).toBeVisible();
  const presenting = await fitting(".sld-present");
  expect(presenting.inside).toBe(true);
  expect(Math.abs(presenting.scale - editing.scale)).toBeLessThan(0.12);
});
test("a table is made, filled in, kept and presented", async ({ page }) => {
  await blank(page);
  await page.getByRole("button", { name: "New slide", exact: true }).click();
  await page.keyboard.type("What it costs");
  await page.keyboard.press("Enter");
  await page.keyboard.type("So far:");
  const tool = page.getByRole("button", { name: "Table", exact: true });
  await tool.click();
  const table = text(page).getByRole("table");
  await expect(table.getByRole("columnheader")).toHaveCount(3);
  for (const words of ["Item", "Who", "Cost", "Rope", "Ana", "40"]) {
    await page.keyboard.type(words);
    await page.keyboard.press("Tab");
  }
  // The editor hears of a new cursor place a frame later; no hand is quicker than that.
  const settled = () =>
    page.evaluate(
      () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
    );
  const act = async (name: string) => {
    await tool.click();
    await page.getByRole("menuitem", { name, exact: true }).click();
    // The closing menu gives the text its cursor back, which would undo a click made meanwhile.
    await expect(page.getByRole("menu")).toHaveCount(0);
    await expect(text(page)).toBeFocused();
    await settled();
  };
  await act("Delete row");
  await expect(table.getByRole("row")).toHaveCount(2);
  await table.getByText("Who").click();
  await act("Delete column");
  await expect(table.getByRole("row")).toHaveText(["ItemCost", "Rope40"]);
  // Nothing follows the table, and there was once no way to write below it.
  await table.getByText("40").click();
  await settled();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.type("Still to pay");
  await expect(text(page).locator(":scope > p")).toHaveText(["So far:", "Still to pay"]);
  await saved(page);
  await accessible(page);
  await page.reload();
  await strip(page).getByRole("button", { name: "Slide 2: What it costs" }).click();
  await expect(table.getByRole("row")).toHaveText(["ItemCost", "Rope40"]);
  await page.getByRole("button", { name: "Present", exact: true }).click();
  const shown = page.getByRole("dialog", { name: "Presentation", exact: true }).getByRole("table");
  await expect(shown.getByRole("columnheader")).toHaveText(["Item", "Cost"]);
  await expect(shown.getByRole("cell")).toHaveText(["Rope", "40"]);
});
const editTable = (page: Page) =>
  page
    .getByRole("toolbar", { name: "Editing" })
    .getByRole("button", { name: "Table", exact: true });
const cellMenu = (page: Page, name: string) => page.getByRole("menuitem", { name, exact: true });
async function hoursTable(page: Page) {
  await blank(page);
  await page.getByRole("button", { name: "New slide", exact: true }).click();
  await title(page).fill("Opening hours");
  await text(page).click();
  await text(page).evaluate((field) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", "Month\tDay\tTime\nMay\tSat\t10\nJune\tSun\t11");
    field.dispatchEvent(
      new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData }),
    );
  });
  const table = text(page).getByRole("table");
  await expect(table.getByRole("row")).toHaveCount(3);
  return table;
}

test("a keyboard selection merges as one step and keeps every word through split and undo", async ({
  page,
}) => {
  const table = await hoursTable(page);
  const tool = editTable(page);
  await table.getByText("May").click();
  await page.keyboard.press("End");
  await page.keyboard.press("Shift+ArrowRight");
  await page.keyboard.press("Shift+ArrowDown");
  await expect(table.locator(".selectedCell")).toHaveCount(4);
  await page.keyboard.press("Alt+F10");
  await expect(tool).toBeFocused();
  await page.keyboard.press("Enter");
  const merge = cellMenu(page, "Merge cells");
  await expect(merge).toBeFocused();
  await capture(page, "merge-menu");
  await page.keyboard.press("Enter");
  const merged = table.locator('td[colspan="2"][rowspan="2"]');
  await expect(text(page)).toBeFocused();
  await expect(merged).toHaveText("MaySatJuneSun");
  await expect(page.getByRole("status").filter({ hasText: "Cells merged." })).toBeAttached();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(table.getByRole("cell")).toHaveText(["May", "Sat", "10", "June", "Sun", "11"]);
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(merged).toHaveText("MaySatJuneSun");
  await merged.click();
  await page.keyboard.press("Alt+Shift+t");
  await expect(tool).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(cellMenu(page, "Merge down")).toBeDisabled();
  await capture(page, "split-menu");
  await page.keyboard.press("s");
  await expect(cellMenu(page, "Split cell")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(table.getByRole("cell")).toHaveText(["MaySatJuneSun", "", "10", "", "", "11"]);
  await expect(text(page)).toBeFocused();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(merged).toHaveText("MaySatJuneSun");
  await saved(page);
  await page.reload();
  await strip(page)
    .getByRole("button", { name: /^Slide 2/ })
    .click();
  await expect(merged).toHaveText("MaySatJuneSun");
  await page.getByRole("button", { name: "Present", exact: true }).click();
  const shown = page.getByRole("dialog", { name: "Presentation", exact: true }).getByRole("table");
  await expect(shown.locator('td[colspan="2"][rowspan="2"]')).toHaveText("MaySatJuneSun");
  await expect(shown.getByRole("cell")).toHaveText(["MaySatJuneSun", "10", "11"]);
  await capture(page, "merged-grid");
  await accessible(page);
});

test.describe("touch tables", () => {
  test.use({ hasTouch: true });
  test("a tap joins the cell beside or below without drawing a selection", async ({ page }) => {
    if (page.viewportSize()?.width === 375) await page.setViewportSize({ width: 375, height: 667 });
    const table = await hoursTable(page);
    const tool = editTable(page);
    await table.getByText("Month").tap();
    await expect(tool).toBeInViewport({ ratio: 1 });
    await tool.tap();
    await expect(cellMenu(page, "Split cell")).toBeDisabled();
    await expect(cellMenu(page, "Merge right")).toBeInViewport({ ratio: 1 });
    await expect(cellMenu(page, "Delete table")).toBeInViewport({ ratio: 1 });
    await capture(page, "touch-table");
    await cellMenu(page, "Merge right").tap();
    await expect(text(page)).toBeFocused();
    await expect(table.locator('th[colspan="2"]')).toHaveText("MonthDay");
    await table.getByText("May").tap();
    await tool.tap();
    await cellMenu(page, "Merge down").tap();
    await expect(table.locator('td[rowspan="2"]')).toHaveText("MayJune");
    await expect(table.getByRole("cell")).toHaveText(["MayJune", "Sat", "10", "Sun", "11"]);
    await table.getByText("11").tap();
    await tool.tap();
    await expect(cellMenu(page, "Merge down")).toBeDisabled();
    await expect(cellMenu(page, "Merge right")).toBeDisabled();
    await page.keyboard.press("Escape");
    await expect(text(page)).toBeFocused();
    await capture(page, "joined-cells");
    await accessible(page);
  });
});
test("a table pasted from a sheet or document stays a table", async ({ page }) => {
  await blank(page);
  await page.getByRole("button", { name: "New slide", exact: true }).click();
  await text(page).click();
  // It once arrived as "ItemCostRope40".
  await text(page).evaluate((field) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData(
      "text/html",
      "<table><tr><td>Item</td><td>Cost</td></tr><tr><td><ul><li>Rope</li><li>Lamps</li></ul></td><td>40</td></tr></table>",
    );
    field.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }),
    );
  });
  const rows = text(page).getByRole("row");
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(1).getByRole("cell")).toHaveText(["• Rope• Lamps", "40"]);
});
test("a long slide fits as soon as it is opened, and after undo", async ({ page }) => {
  await page.goto("/slides");
  await page.getByRole("button", { name: "Import", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Import a presentation" });
  const points = Array.from({ length: 16 }, (_, at) => `- Point ${at + 1}`).join("\n");
  await dialog
    .getByLabel("Or paste Markdown", { exact: true })
    .fill(`# First\n---\n# Everything at once\n${points}`);
  await dialog.getByRole("button", { name: "Import", exact: true }).click();
  await strip(page).getByRole("button", { name: "Slide 2: Everything at once" }).click();
  await expect(text(page).locator("li")).toHaveCount(16);
  const inside = () =>
    page.evaluate(() => {
      const region = document.querySelector(".sld-stage .sld-body") as HTMLElement;
      return (
        (region.querySelector(".sld-fit") as HTMLElement).offsetHeight <= region.offsetHeight + 1
      );
    });
  // It once ran off the slide until someone typed in it.
  await expect.poll(inside).toBe(true);
  await text(page).click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("Delete");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(text(page).locator("li")).toHaveCount(16);
  await expect.poll(inside).toBe(true);
});
for (const width of [375, 1280])
  test(`clicking anywhere in the text box starts writing at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await blank(page);
    await page.getByRole("button", { name: "New slide", exact: true }).click();
    const box = await page.locator(".sld-stage .sld-body").boundingBox();
    if (!box) throw new Error("The text box is not on screen.");
    // Only the first line of the box once took the click.
    await page.mouse.click(box.x + box.width / 2, box.y + box.height * 0.85);
    await expect(text(page)).toBeFocused();
    await page.keyboard.type("Here");
    await expect(text(page)).toHaveText("Here");
  });
test("the notes can be reached in a window as low as a phone on its side", async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await page.goto("/slides");
  await page.getByRole("button", { name: "A greener neighbourhood", exact: true }).click();
  const notes = page.getByLabel("Speaker notes");
  await notes.scrollIntoViewIfNeeded();
  await expect(notes).toBeInViewport({ ratio: 1 });
});
test("prints the slides with what to say about each", async ({ page }) => {
  await page.addInitScript(() => {
    window.print = () => document.body.setAttribute("data-printed", "");
  });
  await blank(page);
  await page.keyboard.type("Open day");
  await page.getByLabel("Speaker notes", { exact: true }).fill("Say hello");
  await choose(page, "File", "Print with speaker notes");
  await expect(page.locator("body[data-printed]")).toBeAttached();
  await expect(page.locator(".sld-print-notes")).toContainText("Say hello");
});
test("a picture is dropped or chosen, described, and still there after a reload", async ({
  page,
}) => {
  await blank(page);
  await page.getByRole("button", { name: "New slide", exact: true }).click();
  await page.keyboard.type("Our plot");
  const dropped = await page.evaluateHandle(
    (bytes) => {
      const data = new DataTransfer();
      data.items.add(new File([new Uint8Array(bytes)], "plot.png", { type: "image/png" }));
      return data;
    },
    [...PICTURE],
  );
  await page.locator(".sld-editing").dispatchEvent("dragover", { dataTransfer: dropped });
  await page.locator(".sld-editing").dispatchEvent("drop", { dataTransfer: dropped });
  const picture = page.locator(".sld-editing .sld-object img");
  await expect(picture).toBeVisible();
  await page.getByLabel("Picture description", { exact: true }).fill("Four raised beds");
  await expect(page.getByRole("img", { name: "Four raised beds" })).toBeVisible();
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Replace", exact: true }).click();
  await page.getByRole("button", { name: "This device", exact: true }).click();
  await (await chooser).setFiles({ name: "new.png", mimeType: "image/png", buffer: PICTURE });
  await expect(page.getByLabel("Picture description", { exact: true })).toHaveValue("");
  await page.getByLabel("Picture description", { exact: true }).fill("Five raised beds");
  await saved(page);
  const download = page.waitForEvent("download");
  await choose(page, "File", "Download", "PowerPoint (.pptx)");
  const parts = unzipSync(await readFile(await (await download).path()));
  expect(Object.keys(parts)).toContain("ppt/media/image1.png");
  expect(strFromU8(parts["ppt/slides/slide2.xml"] as Uint8Array)).toContain("Five raised beds");
  await page.reload();
  await strip(page).getByRole("button", { name: "Slide 2: Our plot" }).click();
  await expect(page.getByRole("img", { name: "Five raised beds" })).toBeVisible();
});
test("a picture is cropped by dragging or from the keyboard, and undo brings all of it back", async ({
  page,
}) => {
  await blank(page);
  await page.getByRole("button", { name: "New slide", exact: true }).click();
  await page.keyboard.type("Our plot");
  // Half green and half blue, so that what is left shows which part was kept.
  const dropped = await page.evaluateHandle(async () => {
    const canvas = document.createElement("canvas");
    Object.assign(canvas, { width: 800, height: 400 });
    const context = canvas.getContext("2d");
    for (const [colour, x] of [
      ["green", 0],
      ["blue", 400],
    ] as const) {
      if (context) context.fillStyle = colour;
      context?.fillRect(x, 0, 400, 400);
    }
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/png"));
    const data = new DataTransfer();
    data.items.add(new File([blob as Blob], "plot.png", { type: "image/png" }));
    return data;
  });
  await page.locator(".sld-editing").dispatchEvent("dragover", { dataTransfer: dropped });
  await page.locator(".sld-editing").dispatchEvent("drop", { dataTransfer: dropped });
  const size = () =>
    page
      .locator(".sld-stage :is(.sld-media, .sld-object) img")
      .evaluate((image: HTMLImageElement) => [image.naturalWidth, image.naturalHeight])
      .catch(() => []);
  await expect.poll(size).toEqual([800, 400]);
  await page.getByLabel("Picture description", { exact: true }).fill("Four raised beds");
  await page.getByRole("button", { name: "Crop", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Crop picture" });
  const crop = dialog.getByRole("button", { name: "Crop", exact: true });
  await expect(crop).toBeDisabled();
  const handle = dialog.getByRole("button", { name: "Left edge", exact: true });
  await expect(handle).toBeVisible();
  await accessible(page);
  const area = await dialog.locator(".sld-crop-picture").boundingBox();
  const from = await handle.boundingBox();
  if (!area || !from) throw new Error("The picture isn't shown");
  const middle = from.y + from.height / 2;
  await page.mouse.move(from.x + from.width / 2, middle);
  await page.mouse.down();
  await page.mouse.move(area.x + area.width * 0.3, middle);
  await page.mouse.move(area.x + area.width / 2, middle);
  await page.mouse.up();
  await expect(dialog.getByRole("status")).toHaveText(/Keeping 50% of the width and 100%/);
  await dialog.getByRole("button", { name: "Bottom edge", exact: true }).focus();
  await page.keyboard.press("Shift+ArrowUp");
  await page.keyboard.press("Shift+ArrowUp");
  await expect(dialog.getByRole("status")).toHaveText(/50% of the width and 80% of the height/);
  await crop.click();
  await expect(dialog).toBeHidden();
  await expect.poll(async () => (await size())[1]).toBe(320);
  // The drag lands on a whole pixel of the screen, not of the picture.
  expect(Math.abs(((await size())[0] ?? 0) - 400)).toBeLessThan(8);
  const kept = await page
    .locator(".sld-stage :is(.sld-media, .sld-object) img")
    .evaluate((image: HTMLImageElement) => {
      const canvas = document.createElement("canvas");
      const context = canvas.getContext("2d");
      context?.drawImage(image, -image.naturalWidth / 2, 0);
      return [...(context?.getImageData(0, 0, 1, 1).data ?? [])];
    });
  expect(kept).toEqual([0, 0, 255, 255]);
  await expect(page.getByRole("img", { name: "Four raised beds" })).toBeVisible();
  await saved(page);
  await page.getByRole("button", { name: /^Undo/ }).click();
  await expect.poll(size).toEqual([800, 400]);
  await page.getByRole("button", { name: /^Redo/ }).click();
  await saved(page);
  await page.reload();
  await strip(page).getByRole("button", { name: "Slide 2: Our plot" }).click();
  await expect.poll(async () => (await size())[1]).toBe(320);
});
test("slides are dragged into order, duplicated, skipped and deleted from the strip", async ({
  page,
}) => {
  await page.goto("/slides");
  await page.getByRole("button", { name: "A greener neighbourhood", exact: true }).click();
  const slides = strip(page).getByRole("button");
  await expect(slides).toHaveCount(4);
  const names = () =>
    slides.evaluateAll((all) =>
      all.map((slide) => slide.getAttribute("aria-label")?.replace(/^Slide \d+: /, "")),
    );
  const [first, second, ...rest] = await names();
  const from = await slides.nth(0).boundingBox();
  const to = await slides.nth(1).boundingBox();
  if (!from || !to) throw new Error("The slide strip is not on screen.");
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2 + 4, { steps: 8 });
  await page.mouse.up();
  await expect.poll(names).toEqual([second, first, ...rest]);
  await page.keyboard.press("ControlOrMeta+d");
  await expect(slides).toHaveCount(5);
  await page.keyboard.press("Delete");
  await expect(slides).toHaveCount(4);
  await page.getByRole("button", { name: /^Undo/ }).click();
  await expect(slides).toHaveCount(5);
  await page.keyboard.press("ControlOrMeta+z");
  // The copy that was open is gone, and the editor stays where it was.
  await expect(slides).toHaveCount(4);
  await expect(slides.nth(2)).toHaveAttribute("aria-current", "true");
  await slides.nth(0).focus();
  await slides.nth(0).click({ button: "right" });
  await page.getByRole("menuitemcheckbox", { name: "Skip when presenting" }).click();
  await expect(slides.nth(0)).toHaveAttribute("aria-label", /skipped when presenting/);
  await page.getByRole("button", { name: "Present", exact: true }).click();
  await expect(
    page.getByRole("dialog", { name: "Presentation", exact: true }).getByRole("status"),
  ).toHaveText("Slide 2 of 3");
});
test("several slides are chosen and moved, copied, skipped and deleted together", async ({
  page,
  isMobile,
}) => {
  await page.goto("/slides");
  await page.getByRole("button", { name: "A greener neighbourhood", exact: true }).click();
  const slides = strip(page).getByRole("button", { name: /^Slide / });
  const names = () =>
    slides.evaluateAll((all) =>
      all.map((slide) => slide.getAttribute("aria-label")?.replace(/^Slide \d+: /, "")),
    );
  await expect(slides).toHaveCount(4);
  const [first, second, third, fourth] = await names();
  const options = (name: string) => choose(page, "Slide options", name);
  if (isMobile) {
    await options("Choose several slides");
    await slides.nth(1).tap();
    await expect(
      page.getByText("2 slides chosen. Tap more, then use Slide options."),
    ).toBeVisible();
  } else {
    await slides.nth(0).click();
    await slides.nth(1).click({ modifiers: ["Shift"] });
  }
  await expect(strip(page).getByRole("button", { pressed: true })).toHaveCount(2);
  await options("Move later");
  await expect.poll(names).toEqual([third, first, second, fourth]);
  // They stay chosen, so the next key moves them on.
  await slides.nth(2).press("Alt+End");
  await expect.poll(names).toEqual([third, fourth, first, second]);
  await options("Duplicate 2 slides");
  await expect.poll(names).toEqual([third, fourth, first, second, first, second]);
  await expect(strip(page).getByRole("button", { pressed: true })).toHaveCount(2);
  await options("Delete 2 slides");
  await expect.poll(names).toEqual([third, fourth, first, second]);
  await page.getByRole("button", { name: /^Undo/ }).click();
  await expect(slides).toHaveCount(6);
  await page.getByRole("button", { name: /^Redo/ }).click();
  await slides.nth(0).click();
  await expect(strip(page).getByRole("button", { pressed: true })).toHaveCount(0);
  await slides.nth(0).press("Control+a");
  await expect(strip(page).getByRole("button", { pressed: true })).toHaveCount(4);
  await accessible(page);
  await page.keyboard.press("Escape");
  await expect(strip(page).getByRole("button", { pressed: true })).toHaveCount(0);
  if (isMobile) return;
  // Dragging one of those chosen takes the others along.
  await slides.nth(0).click();
  await slides.nth(1).click({ modifiers: ["ControlOrMeta"] });
  const from = (await slides.nth(1).boundingBox()) as { x: number; y: number; height: number };
  const to = (await slides.nth(3).boundingBox()) as { x: number; y: number; height: number };
  await page.mouse.move(from.x + 60, from.y + 30);
  await page.mouse.down();
  await page.mouse.move(from.x + 60, from.y + 60, { steps: 4 });
  await page.mouse.move(to.x + 60, to.y + to.height / 2 + 10, { steps: 8 });
  await page.mouse.up();
  await expect.poll(names).toEqual([first, second, third, fourth]);
});
test("presenting advances by click, goes black, and returns to the slide shown", async ({
  page,
}) => {
  await page.goto("/slides");
  await page.getByRole("button", { name: "A greener neighbourhood", exact: true }).click();
  await page.getByRole("button", { name: "Present", exact: true }).click();
  const presentation = page.getByRole("dialog", { name: "Presentation", exact: true });
  await presentation.click({ position: { x: 60, y: 200 } });
  await expect(presentation.getByRole("status")).toContainText(/2.*4/);
  await page.keyboard.press("b");
  await expect(presentation.locator(".sld-slide")).toBeHidden();
  await page.keyboard.press("b");
  await expect(presentation.locator(".sld-slide")).toBeVisible();
  await expect(presentation).toHaveAttribute("data-idle", "true", { timeout: 10_000 });
  await page.mouse.move(100, 100);
  await expect(presentation).not.toHaveAttribute("data-idle", "true");
  await page.keyboard.press("Escape");
  await expect(presentation).toBeHidden();
  await expect(strip(page).getByRole("button", { name: /^Slide 2:/ })).toHaveAttribute(
    "aria-current",
    "true",
  );
  await expect(page.getByRole("button", { name: "Present", exact: true })).toBeFocused();
});
test("goes straight to a slide, and points with a laser from either window", async ({
  page,
  context,
  isMobile,
}) => {
  await page.goto("/slides");
  await page.getByRole("button", { name: "A greener neighbourhood", exact: true }).click();
  const popup = context.waitForEvent("page");
  await choose(page, "File", "Presenter view");
  const presenter = await popup;
  const presentation = page.getByRole("dialog", { name: "Presentation", exact: true });
  const shown = presentation.getByRole("status");
  // By number, from the list, and from the list in presenter view.
  await presentation.press("3");
  await presentation.press("Enter");
  await expect(shown).toContainText("Slide 3 of 4");
  await presentation.getByLabel("Go to slide").selectOption({ label: "2. What we grew together" });
  await expect(shown).toContainText("Slide 2 of 4");
  await presentation.press("ArrowRight");
  await expect(shown).toContainText("Slide 3 of 4");
  await presenter.getByLabel("Go to slide").selectOption("0");
  await expect(shown).toContainText("Slide 1 of 4");

  await presentation.press("l");
  await expect(
    presentation.getByRole("button", { name: "Laser pointer (L)", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  const slide = presentation.locator(".sld-present-slide");
  const dot = presentation.locator(".sld-laser");
  const box = (await slide.boundingBox()) as {
    x: number;
    y: number;
    width: number;
    height: number;
  };
  if (isMobile) {
    await page.touchscreen.tap(box.x + box.width / 4, box.y + box.height / 2);
    // Pointing with a finger must not turn the page.
    await expect(shown).toContainText("Slide 1 of 4");
  } else await page.mouse.move(box.x + box.width / 4, box.y + box.height / 2);
  await expect(dot).toBeVisible();
  const at = (await dot.boundingBox()) as { x: number; width: number };
  expect(Math.abs(at.x + at.width / 2 - box.x - box.width / 4)).toBeLessThan(3);
  await presentation.press("l");
  await expect(dot).toHaveCount(0);

  await presenter.getByRole("button", { name: "Laser pointer", exact: true }).click();
  await presenter.locator(".sld-presenter-current").hover();
  await expect(dot).toBeVisible();
  await presenter.getByRole("heading", { name: "Presenter view" }).hover();
  await expect(dot).toHaveCount(0);
  await presenter.close();
});
test("presenter view syncs notes and navigation between windows", async ({ page, context }) => {
  await page.goto("/slides");
  await page.getByRole("button", { name: "A greener neighbourhood", exact: true }).click();
  const popup = context.waitForEvent("page");
  await choose(page, "File", "Presenter view");
  const presenter = await popup;
  await expect(
    presenter.getByRole("heading", { name: "Presenter view", exact: true }),
  ).toBeVisible();
  await expect(
    presenter.getByText("Welcome everyone. Dana introduces the volunteers, then I start.", {
      exact: true,
    }),
  ).toBeVisible();
  await presenter.getByRole("button", { name: "Next", exact: true }).click();
  await expect(
    page.getByRole("dialog", { name: "Presentation", exact: true }).getByRole("status"),
  ).toContainText(/2.*4/);
  await expect(presenter.getByRole("timer", { name: "Elapsed time" })).toBeVisible();
  // The page's own headings once took the colour out of the slides' titles.
  const colours = await presenter
    .locator(".sld-title h2")
    .evaluateAll((titles) =>
      titles.map((title) => [
        getComputedStyle(title).color,
        getComputedStyle(title.closest(".sld-slide") as Element).color,
      ]),
    );
  expect(colours).toHaveLength(2);
  for (const [shown, slide] of colours) expect(shown).toBe(slide);
  await accessible(presenter);
  await presenter.getByRole("button", { name: "End presentation", exact: true }).click();
  await expect(presenter.getByText("Presentation ended", { exact: true })).toBeVisible();
  await presenter.close();
});
test("Back returns to the library, which sorts, renames and copies", async ({ page }) => {
  await page.goto("/slides");
  await page.getByRole("button", { name: "Project update", exact: true }).click();
  await expect(page).toHaveURL(/\/slides\?deck=/);
  await page.getByLabel("Presentation name", { exact: true }).fill("Zebra crossing");
  await saved(page);
  await page.goBack();
  const cards = page.getByRole("article").getByRole("heading");
  await expect(cards.first()).toHaveText("Zebra crossing");
  await expect(page.getByRole("article").first()).toContainText(/Changed just now · \d slides/);
  await page.getByRole("combobox", { name: "Sort by", exact: true }).click();
  await page.getByRole("option", { name: "Name", exact: true }).click();
  await expect(cards.last()).toHaveText("Zebra crossing");
  await choose(page, "Options for Zebra crossing", "Rename");
  const rename = page.getByRole("dialog", { name: "Rename presentation" });
  await rename.getByLabel("Name", { exact: true }).fill("Alder road crossing");
  await page.keyboard.press("Enter");
  await expect(rename).toBeHidden();
  await choose(page, "Options for Alder road crossing", "Make a copy");
  await expect(cards).toContainText(["Alder road crossing (copy)"]);
  // A menu on a phone is a step in the history, which ends what was forward of it.
  if ((page.viewportSize()?.width ?? 1280) >= 1024) await page.goForward();
  else await page.getByRole("button", { name: "Alder road crossing", exact: true }).click();
  await expect(page.getByLabel("Presentation name", { exact: true })).toHaveValue(
    "Alder road crossing",
  );
  await page.goBack();
});
test("a star follows a saved presentation between its header and the library", async ({ page }) => {
  await blank(page);
  await title(page).fill("A growing season");
  await page.getByLabel("Presentation name", { exact: true }).fill("A growing season");
  await saved(page);
  const desktop = (page.viewportSize()?.width ?? 1280) >= 768;
  if (desktop) {
    await page.getByRole("button", { name: "Star presentation", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Unstar presentation", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
  } else await choose(page, "File", "Star presentation");
  await accessible(page);
  await capture(page, "header");
  await page.reload();
  await page.getByRole("button", { name: "All presentations", exact: true }).click();
  await expect(page.getByRole("link", { name: "Trash", exact: true })).toHaveAttribute(
    "href",
    "/drive/trash",
  );
  const filter = page.getByRole("button", { name: "Starred", exact: true });
  await filter.click();
  await expect(page.locator("[data-deck] h3 button")).toHaveText(["A growing season"]);
  await accessible(page);
  await capture(page, "starred");
  await choose(page, "Options for A growing season", "Unstar presentation");
  await expect(page.getByText("No starred presentations", { exact: true })).toBeVisible();
  await expect(filter).toBeFocused();
  await capture(page, "starred-empty");
  await filter.click();
  await expect(page.getByRole("button", { name: "A growing season", exact: true })).toBeVisible();
  await capture(page, "library");
});
test("a phone makes a presentation from the round button, with a one-row header", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 700 });
  await page.goto("/slides");
  await page.getByRole("button", { name: "New presentation", exact: true }).click();
  await expect(title(page)).toBeVisible();
  const tops = await page
    .getByRole("button", { name: /^(Share|Present|File)$/ })
    .evaluateAll((all) => all.map((button) => button.getBoundingClientRect().top));
  expect(tops).toHaveLength(3);
  expect(Math.max(...tops) - Math.min(...tops)).toBeLessThan(8);
  await page.getByRole("button", { name: "New slide", exact: true }).click();
  await expect(strip(page).getByRole("button", { name: /^Slide 2/ })).toBeInViewport({ ratio: 1 });
  await expect(page.locator(".sld-stage .sld-slide")).toBeInViewport({ ratio: 1 });
});

/** A presentation in Bea's pod, on a server that knows nothing of the reader. */
async function theirs(page: Page, allow: string | undefined, patch: Partial<Deck> = {}) {
  const url = "https://bea.example/slides/open-day.ttl";
  const pod = {
    url,
    writes: [] as string[],
    headers: [] as Record<string, string>[],
    version: 1,
    refuse: false,
    readRefused: false,
    commentsRefused: false,
    commentReads: 0,
    reads: 0,
    attempts: 0,
    /** What someone else does just before the next save arrives. */
    meanwhile: undefined as (() => void) | undefined,
    body: await serializeDeck(url, {
      ...newDeck("Open day", new Date("2026-12-01T09:00:00Z")),
      slides: [
        { ...newSlide("one"), layout: "title", title: "Open day", body: "Come and *dig*" },
        { ...newSlide("two"), position: 1, title: "Where", body: "By the gate", notes: "Point" },
      ],
      ...patch,
    }),
  };
  const cors = {
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "GET, HEAD, PUT, OPTIONS",
    "access-control-allow-headers": "accept, content-type, if-match, if-none-match, link",
    "access-control-expose-headers": "etag, wac-allow, link",
  };
  await page.context().route("https://bea.example/**", async (route) => {
    const request = route.request();
    pod.headers.push(await request.allHeaders());
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    if (request.url().includes("/slides/comments/")) {
      pod.commentReads++;
      if (pod.commentsRefused) return route.fulfill({ status: 403, headers: cors });
    }
    if (request.url() !== url) return route.fulfill({ status: 404, headers: cors });
    const etag = () => `"${pod.version}"`;
    if (request.method() === "PUT") {
      pod.attempts++;
      if (pod.refuse) return route.fulfill({ status: 403, headers: cors });
      pod.meanwhile?.();
      pod.meanwhile = undefined;
      if (request.headers()["if-match"] !== etag())
        return route.fulfill({ status: 412, headers: cors });
      pod.body = request.postData() ?? "";
      pod.writes.push(pod.body);
      pod.version++;
      return route.fulfill({ status: 205, headers: { ...cors, etag: etag() } });
    }
    pod.reads++;
    if (pod.readRefused) return route.fulfill({ status: 403, headers: cors });
    return route.fulfill({
      status: 200,
      body: pod.body,
      headers: {
        ...cors,
        etag: etag(),
        "content-type": "text/turtle",
        link: '<http://www.w3.org/ns/ldp#Resource>; rel="type"',
        ...(allow ? { "wac-allow": allow } : {}),
      },
    });
  });
  return pod;
}
test("a template starts a presentation that already has its look", async ({ page }) => {
  await page.goto("/slides");
  const start = page.getByRole("region", { name: "Start a new presentation" });
  await expect(start.getByRole("button")).toHaveCount(10);
  await start.getByRole("button", { name: "Research findings", exact: true }).click();
  await expect(title(page)).toHaveText("What we found out");
  await expect(strip(page).getByRole("button", { name: /^Slide \d/ })).toHaveCount(6);
  await expect(page.locator(".sld-stage [data-heading]").first()).toHaveAttribute(
    "data-heading",
    /serif/,
  );
  await saved(page);
  await accessible(page);
});
test("someone else's presentation opens to view and present, and is easy to find again", async ({
  page,
}) => {
  const pod = await theirs(page, 'user="read", public="read"');
  await page.goto(`/slides?deck=${encodeURIComponent(pod.url)}`);
  await expect(
    page.getByText(/shared this presentation\. You can view and present it\./),
  ).toBeVisible();
  await expect(page.getByRole("heading", { name: "Open day" }).first()).toBeVisible();
  // Nothing on the page offers an edit that couldn't be kept.
  await expect(title(page)).toHaveCount(0);
  await expect(page.getByRole("toolbar")).toHaveCount(0);
  await expect(page.getByLabel("Presentation name", { exact: true })).not.toBeEditable();
  await strip(page).getByRole("button", { name: "Slide 2: Where" }).focus();
  await page.keyboard.press("Delete");
  await expect(strip(page).getByRole("button")).toHaveCount(2);
  await accessible(page);
  await page.getByRole("button", { name: "Present", exact: true }).click();
  await expect(
    page.getByRole("dialog", { name: "Presentation", exact: true }).getByRole("status"),
  ).toContainText(/1.*2|2.*2/);
  await page.keyboard.press("Escape");
  expect(pod.writes).toEqual([]);
  for (const headers of pod.headers) {
    expect(headers).not.toHaveProperty("authorization");
    expect(headers).not.toHaveProperty("dpop");
    expect(headers).not.toHaveProperty("cookie");
  }
  await page.getByRole("button", { name: "All presentations", exact: true }).click();
  await page.getByRole("tab", { name: "Shared with you", exact: true }).click();
  await accessible(page);
  await page.getByRole("button", { name: "Open day", exact: true }).click();
  await expect(page.getByText(/You can view and present it/)).toBeVisible();
  // A copy is the reader's own, and can be changed.
  await choose(page, "File", "Make a copy");
  await expect(page.getByLabel("Presentation name", { exact: true })).toHaveValue(
    "Open day (copy)",
  );
  await expect(title(page)).toBeEditable();
});
test("an editor's change is saved to the owner's copy, and never over a newer one", async ({
  page,
}) => {
  const pod = await theirs(page, 'user="read write", public="read write"');
  await page.goto(`/slides?deck=${encodeURIComponent(pod.url)}`);
  await expect(page.getByText(/Your changes are saved to their copy/)).toBeVisible();
  await title(page).fill("Open day in June");
  await expect.poll(() => pod.writes.length).toBeGreaterThan(0);
  await saved(page);
  await page.reload();
  await expect(title(page)).toHaveValue("Open day in June");
  // Bea changes the same title meanwhile. Any earlier, and Slides may show it before the edit here.
  pod.meanwhile = () => {
    pod.body = pod.body.replace("Open day in June", "Open day in May");
    pod.version++;
  };
  await title(page).fill("Open day in July");
  // What both of them wrote is kept, without a question.
  await expect(title(page)).toHaveValue("Open day in May July");
  await expect.poll(() => pod.body).toContain("Open day in May July");
  await saved(page);
  // Two names can't be joined, so that is asked, and Bea's stays until it is answered.
  pod.meanwhile = () => {
    pod.body = pod.body.replace('"Open day"', '"Summer day"');
    pod.version++;
  };
  const writes = pod.writes.length;
  await page.getByLabel("Presentation name", { exact: true }).fill("Winter day");
  await page.keyboard.press("Enter");
  const conflict = page.getByRole("dialog", { name: /was changed somewhere else/ });
  await expect(conflict).toBeVisible();
  expect(pod.writes).toHaveLength(writes);
  expect(pod.body).toContain('"Summer day"');
  await expect(conflict.getByText(/Summer day/)).toBeVisible();
  await capture(page, "conflict");
  const download = page.waitForEvent("download");
  await conflict.getByRole("button", { name: "Download my version" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe("Winter day.md");
  expect(await readFile(await file.path(), "utf8")).toContain("Open day in May July");
  await expect(conflict).toBeVisible();
  await conflict.getByRole("button", { name: "Keep mine as a copy", exact: true }).click();
  await expect(title(page)).toHaveValue("Open day in May July");
  await expect(page.getByText(/shared this presentation/)).toHaveCount(0);
});
test("two people work on one presentation at once, and each sees what the other did", async ({
  page,
}) => {
  const pod = await theirs(page, 'user="read write", public="read write"');
  await page.goto(`/slides?deck=${encodeURIComponent(pod.url)}`);
  await expect(title(page)).toHaveValue("Open day");
  // Bea changes the second slide, and it shows here without a reload.
  pod.body = pod.body.replace("By the gate", "By the pond");
  pod.version++;
  await page.evaluate(() => dispatchEvent(new Event("focus")));
  await expect(strip(page).getByText("By the pond")).toBeVisible();
  // Both change something before either has seen it. This used to ask which version to keep.
  pod.body = pod.body.replace("By the pond", "By the oak");
  pod.version++;
  await title(page).fill("Open day in June");
  await expect.poll(() => pod.writes.at(-1) ?? "").toContain("Open day in June");
  expect(pod.writes.at(-1)).toContain("By the oak");
  await expect(strip(page).getByText("By the oak")).toBeVisible();
  // The same title, a few words each.
  pod.body = pod.body.replace("Open day in June", "Second open day in June");
  pod.version++;
  await title(page).press("End");
  await page.keyboard.type(" at ten");
  await expect(title(page)).toHaveValue("Second open day in June at ten");
  await page.keyboard.type("!");
  await expect.poll(() => pod.writes.at(-1) ?? "").toContain("Second open day in June at ten!");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  // Undo takes back what was done here, and leaves Bea's words.
  const undo = page.getByRole("button", { name: /^Undo/ });
  await undo.click();
  await undo.click();
  await expect(title(page)).toHaveValue("Second open day in June");
  await undo.click();
  await expect(title(page)).toHaveValue("Second open day");
  await expect(strip(page).getByText("By the oak")).toBeVisible();
});
test("an offline table join keeps the other editor's change to a different cell", async ({
  page,
}) => {
  const body =
    "| Season | Day | Time |\n| --- | --- | --- |\n| May | Sat | 10 |\n| June | Sun | 11 |";
  const pod = await theirs(page, 'user="read write", public="read write"', {
    slides: [{ ...newSlide("one"), title: "Hours", body }],
  });
  await page.goto(`/slides?deck=${encodeURIComponent(pod.url)}`);
  const table = text(page).getByRole("table");
  await table.getByText("May").click();
  let offline = true;
  await page.route(pod.url, (route) =>
    offline && route.request().method() === "PUT"
      ? route.abort("internetdisconnected")
      : route.fallback(),
  );
  await editTable(page).click();
  await cellMenu(page, "Merge right").click();
  const merged = table.locator('td[colspan="2"]');
  await expect(merged).toHaveText("MaySat");
  await expect(page.locator('.sld-save[data-state="failed"]')).toBeVisible();
  expect(pod.writes).toHaveLength(0);
  pod.body = pod.body.replace("June | Sun", "July | Sun");
  pod.version++;
  offline = false;
  await page.evaluate(() => dispatchEvent(new Event("online")));
  await expect.poll(() => pod.body).toContain("sld-merge:2x1");
  await saved(page);
  await page.reload();
  await expect(merged).toHaveText("MaySat");
  await expect(table.getByText("July")).toBeVisible();
});
test("a highlight and another editor's words survive a delayed save together", async ({ page }) => {
  const pod = await theirs(page, 'user="read write", public="read write"');
  await page.goto(`/slides?deck=${encodeURIComponent(pod.url)}`);
  const line = subtitle(page);
  await expect(line).toHaveText("Come and dig");
  await line.click();
  await page.keyboard.press("End");
  await page.keyboard.press("ControlOrMeta+Shift+ArrowLeft");
  let offline = true;
  await page.route(pod.url, (route) =>
    offline && route.request().method() === "PUT"
      ? route.abort("internetdisconnected")
      : route.fallback(),
  );
  await page.getByRole("button", { name: "Highlight colour", exact: true }).click();
  await page.getByRole("button", { name: "Yellow", exact: true }).click();
  await expect(line.locator("mark")).toHaveText("dig");
  await expect(page.locator('.sld-save[data-state="failed"]')).toBeVisible();
  expect(pod.writes).toHaveLength(0);
  pod.body = pod.body.replace("Come and", "Come along and");
  pod.version++;
  offline = false;
  await page.evaluate(() => dispatchEvent(new Event("online")));
  await expect.poll(() => pod.body).toContain(`background-color:${TEXT_COLOURS.Yellow}`);
  await expect(line).toHaveText("Come along and dig");
  await expect(line.locator("mark")).toHaveText("dig");
  await saved(page);
  await page.reload();
  await expect(line).toHaveText("Come along and dig");
  await expect(line.locator("mark")).toHaveText("dig");
});
test("a save the owner's pod refuses keeps the change, and offers it as a copy", async ({
  page,
}) => {
  // What the pod said when the presentation opened no longer holds.
  const pod = await theirs(page, 'user="read write", public="read write"');
  pod.refuse = true;
  await page.goto(`/slides?deck=${encodeURIComponent(pod.url)}`);
  await title(page).fill("Not mine to change");
  await expect(page.getByText(/Your changes can't be saved to it any more/)).toBeVisible();
  await page.getByRole("button", { name: "Keep my changes as a copy", exact: true }).click();
  await expect(title(page)).toHaveValue("Not mine to change");
  await saved(page);
  await page.reload();
  await expect(title(page)).toHaveValue("Not mine to change");
});
test("earlier edits remain downloadable after reopening a presentation without access", async ({
  page,
}) => {
  const pod = await theirs(page, 'user="read write", public="read write"');
  pod.refuse = true;
  await page.goto(`/slides?deck=${encodeURIComponent(pod.url)}`);
  await title(page).fill("An earlier edit");
  await expect(page.getByText(/Your changes can't be saved to it any more/)).toBeVisible();
  pod.readRefused = true;
  await page.reload();
  const download = page.getByRole("button", { name: "Download my earlier changes" });
  await expect(download).toBeVisible();
  const reads = pod.reads;
  await capture(page, "earlier-changes");
  const ready = page.waitForEvent("download");
  await download.click();
  expect(await readFile(await (await ready).path(), "utf8")).toContain("An earlier edit");
  await accessible(page);
  expect(pod.reads).toBe(reads);
  expect(pod.attempts).toBe(1);
});
test("a change in comment access leaves the words in the composer until access returns", async ({
  page,
}) => {
  const pod = await theirs(page, 'user="read write", public="read write"');
  await page.goto(`/slides?deck=${encodeURIComponent(pod.url)}`);
  await expect(title(page)).toHaveValue("Open day");
  await choose(page, "File", "Comment on this slide");
  const panel = page.getByRole("complementary", { name: "Comments" });
  const input = panel.getByRole("textbox", { name: "Add comment" });
  await input.fill("Should we add a map?");
  pod.commentsRefused = true;
  await page.evaluate(() => dispatchEvent(new Event("focus")));
  const retry = page.getByRole("button", { name: "Check comment access" });
  await expect(retry).toBeVisible();
  await expect(input).toHaveValue("Should we add a map?");
  await expect(panel.getByRole("button", { name: "Comment", exact: true })).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  const count = pod.commentReads;
  await page.evaluate(() => dispatchEvent(new Event("focus")));
  await capture(page, "comment-access");
  await accessible(page);
  expect(pod.commentReads).toBe(count);
  pod.commentsRefused = false;
  await retry.click();
  await expect(retry).toBeHidden();
  await expect(input).toHaveValue("Should we add a map?");
  await expect(panel.getByRole("button", { name: "Comment", exact: true })).not.toHaveAttribute(
    "aria-disabled",
    "true",
  );
});
test("a refusal pauses automatic checks and saving until the person tries again", async ({
  page,
}) => {
  const pod = await theirs(page, 'user="read write", public="read write"');
  await page.goto(`/slides?deck=${encodeURIComponent(pod.url)}`);
  await expect(title(page)).toHaveValue("Open day");
  pod.readRefused = true;
  await page.evaluate(() => dispatchEvent(new Event("focus")));
  const notice = page.getByText(/permission to check for changes/);
  await expect(notice).toBeVisible();
  await capture(page, "refused-read");
  const reads = pod.reads;
  await page.evaluate(() => dispatchEvent(new Event("focus")));
  pod.readRefused = false;
  await page.getByRole("button", { name: "Try again", exact: true }).click();
  await expect(notice).toBeHidden();
  expect(pod.reads).toBe(reads + 1);
  pod.refuse = true;
  await title(page).fill("First draft");
  await expect(page.getByText(/Your changes can't be saved/)).toBeVisible();
  const writes = pod.attempts;
  await title(page).fill("Final draft");
  await page.evaluate(() => dispatchEvent(new Event("online")));
  await expect(page.locator('.sld-save[data-state="failed"]')).toBeVisible();
  await capture(page, "refused");
  await accessible(page);
  expect(pod.attempts).toBe(writes);
  pod.refuse = false;
  await page.getByRole("button", { name: "Try again", exact: true }).click();
  await expect.poll(() => pod.body).toContain("Final draft");
  await expect(page.getByText(/Your changes can't be saved/)).toBeHidden();
  await saved(page);
});
test("a link that leads nowhere says so", async ({ page }) => {
  await theirs(page, undefined);
  await page.goto(`/slides?deck=${encodeURIComponent("https://bea.example/slides/gone.ttl")}`);
  await expect(page.getByText("This presentation isn't here any more")).toBeVisible();
  await page.getByRole("button", { name: "All presentations", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Presentations", exact: true })).toBeVisible();
});
test("a deleted presentation waits in Trash, and opens again once restored", async ({ page }) => {
  await blank(page);
  await page.getByLabel("Presentation name", { exact: true }).fill("Spring fair");
  await saved(page);
  await page.getByRole("button", { name: "All presentations", exact: true }).click();
  await choose(page, "Options for Spring fair", "Delete");
  const deleted = page.getByText("Deleted “Spring fair”");
  await expect(deleted).toBeVisible();
  // The keyboard goes on from the next presentation, not from the top of the page.
  await expect(page.locator(":is([data-deck], [data-deck] *):focus")).toHaveCount(1);
  const deleting = () =>
    page.evaluate(() =>
      Object.values(localStorage).some((value) => /trash\\?":\[\{/.test(String(value))),
    );
  await expect.poll(deleting).toBe(true);
  // The message stays for as long as the pointer rests on it, and it can open under the pointer.
  await page.mouse.move(0, 0);
  // It moves once it can no longer be undone.
  await expect(deleted).toBeHidden({ timeout: 20_000 });
  // Loading another page while the file is moving stops it until Slides is opened again.
  await expect.poll(deleting).toBe(false);
  await expect(page.locator(".sld-library").getByRole("link", { name: "Trash" })).toHaveAttribute(
    "href",
    "/drive/trash",
  );
  const restore = page.getByRole("button", { name: "Restore: Spring fair", exact: true });
  await expect(async () => {
    await page.goto("/drive/trash");
    await expect(restore).toBeVisible({ timeout: 4000 });
  }).toPass();
  await restore.click();
  await expect(page.getByText("Restored Spring fair")).toBeVisible();
  // Nobody it was shared with before can open it, or its pictures, until it is shared again.
  await expect(page.getByText("Only you can open it.", { exact: false })).toBeVisible();
  await page.goto("/slides");
  await page.getByRole("button", { name: "Spring fair", exact: true }).click();
  await expect(page.getByLabel("Presentation name", { exact: true })).toHaveValue("Spring fair");
});
test("Drive opens a PowerPoint file with Slides and keeps the file", async ({ page }) => {
  const name = "Harbour map.pptx";
  await page.goto("/drive/my");
  await page
    .getByTestId("drive-upload-input")
    .setInputFiles({ name, mimeType: "", buffer: Buffer.from(zip(powerPointFile())) });
  const row = page.locator("tr[data-url]").filter({ has: page.getByText(name, { exact: true }) });
  await row.click({ button: "right" });
  const trigger = page.getByRole("menuitem", { name: "Open with", exact: true });
  await trigger.focus();
  await trigger.press("ArrowRight");
  await page.getByRole("menuitem", { name: /^Slides/ }).click();
  await expect(page.getByLabel("Presentation name", { exact: true })).toHaveValue("Harbour map");
  await expect(page.getByText(/1 chart, on slide 2/)).toBeVisible();
  await page.goto("/drive/my");
  await expect(row).toBeVisible();
});
