// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
/** Pictures, text boxes and shapes anywhere on a slide, by mouse, keyboard and touch. */
import { readFile } from "node:fs/promises";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import { seedDemoSession } from "./demo-session";

const PICTURE = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAoAAAAFCAIAAADzBuo/AAAAFklEQVR4nGNk+M+ABzDhkxxWuqzhPwAyBgIJ8o0QmgAAAABJRU5ErkJggg==",
  "base64",
);
const stage = (page: Page) => page.locator(".sld-editing");
const strip = (page: Page) => page.getByRole("navigation", { name: "Slides", exact: true });
const title = (page: Page) => page.getByRole("textbox", { name: "Slide title", exact: true });
const saved = (page: Page) => expect(page.getByText("Saved", { exact: true })).toBeVisible();
const object = (page: Page, name: string | RegExp) =>
  stage(page).getByRole("button", { name, exact: typeof name === "string" });
const tool = (page: Page, name: string | RegExp) =>
  page.getByRole("toolbar", { name: "Editing" }).getByRole("button", { name });
const undo = (page: Page) => tool(page, /^Undo/).click();

/** Where something is on the slide, in the slide's own units. */
async function place(page: Page, thing: Locator) {
  const slide = await stage(page).boundingBox();
  const box = await thing.boundingBox();
  if (!slide || !box) throw new Error("Not on the page");
  const scale = slide.width / 960;
  return {
    x: (box.x - slide.x) / scale,
    y: (box.y - slide.y) / scale,
    width: box.width / scale,
    height: box.height / scale,
  };
}
/** Drags from the middle of something, by slide units. */
async function drag(page: Page, thing: Locator, x: number, y: number) {
  const slide = await stage(page).boundingBox();
  const box = await thing.boundingBox();
  if (!slide || !box) throw new Error("Not on the page");
  const scale = slide.width / 960;
  const from = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + (x * scale) / 2, from.y + (y * scale) / 2, { steps: 4 });
  await page.mouse.move(from.x + x * scale, from.y + y * scale, { steps: 4 });
}
async function blank(page: Page, words = "Our plot") {
  await page.goto("/slides");
  await page.getByRole("button", { name: "Blank", exact: true }).click();
  await expect(title(page)).toBeVisible();
  await page.getByRole("button", { name: "New slide", exact: true }).click();
  await page.keyboard.type(words);
}
async function accessible(page: Page) {
  const result = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
    .analyze();
  expect(result.violations).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}
async function dropPictures(page: Page, ...names: string[]) {
  const data = await page.evaluateHandle(
    ({ bytes, names }) => {
      const data = new DataTransfer();
      for (const name of names)
        data.items.add(new File([new Uint8Array(bytes)], name, { type: "image/png" }));
      return data;
    },
    { bytes: [...PICTURE], names },
  );
  await stage(page).dispatchEvent("dragover", { dataTransfer: data });
  await stage(page).dispatchEvent("drop", { dataTransfer: data });
}

test.beforeEach(async ({ page }) => {
  await seedDemoSession(page);
});

test("a text box is added, written in, dragged to the middle, undone, kept and presented", async ({
  page,
}) => {
  await blank(page);
  await tool(page, "Text box").click();
  // The cursor is in it at once.
  await page.keyboard.type("Open on **Sunday");
  const box = object(page, /^Text box: Open on/);
  await page.keyboard.press("Escape");
  await expect(box).toBeFocused();
  // The centre still moves the box, even when the slide is small and handles surround it.
  await expect(box).toHaveAttribute("aria-pressed", "true");
  expect(
    await box.evaluate((button) => {
      const { x, y, width, height } = button.getBoundingClientRect();
      return document.elementFromPoint(x + width / 2, y + height / 2) === button;
    }),
  ).toBe(true);
  const before = await place(page, box);
  // Away from the middle, and back to within a few units of it, where it sticks.
  await drag(page, box, 120, 90);
  await page.mouse.up();
  const away = await place(page, box);
  expect(away.x).toBeCloseTo(before.x + 120, -1);
  expect(away.y).toBeCloseTo(before.y + 90, -1);
  await drag(page, box, 480 - (away.x + away.width / 2) + 4, 0);
  await expect(page.locator('.sld-guide[data-axis="x"]')).toBeVisible();
  await page.mouse.up();
  await expect(page.locator(".sld-guide")).toHaveCount(0);
  const middle = await place(page, box);
  expect(middle.x + middle.width / 2).toBeCloseTo(480, 0);
  await undo(page);
  expect((await place(page, box)).x).toBeCloseTo(away.x, 0);
  await tool(page, /^Redo/).click();
  await saved(page);
  await accessible(page);
  await page.reload();
  await strip(page).getByRole("button", { name: "Slide 2: Our plot" }).click();
  expect((await place(page, box)).x).toBeCloseTo(middle.x, 0);
  await expect(strip(page).getByText("Open on")).toBeAttached();
  await page.getByRole("button", { name: "Present", exact: true }).click();
  const show = page.getByRole("dialog", { name: "Presentation", exact: true });
  await expect(show.getByText("Open on")).toBeVisible();
});
test("a text box nobody writes in is not left behind", async ({ page }) => {
  await blank(page);
  await tool(page, "Text box").click();
  await expect(stage(page).getByRole("textbox", { name: "Text in text box" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(object(page, /^Text box/)).toHaveCount(0);
  // Nothing was added, so undo takes back the title's words.
  await undo(page);
  await expect(title(page)).toHaveText("");
});
test("several pictures share a slide, and each is resized, layered, duplicated and deleted", async ({
  page,
}) => {
  await blank(page);
  await dropPictures(page, "one.png", "two.png");
  const pictures = object(page, /^Picture/);
  await expect(pictures).toHaveCount(2);
  const [first, second] = [await place(page, pictures.nth(0)), await place(page, pictures.nth(1))];
  // Side by side, not one on the other.
  expect(first.x + first.width).toBeLessThanOrEqual(second.x + 1);
  await pictures.nth(1).click();
  await drag(page, page.locator('.sld-grip[data-grip="nw"]'), -60, -30);
  await page.mouse.up();
  const large = await place(page, pictures.nth(1));
  expect(large.width).toBeGreaterThan(second.width + 40);
  expect(large.width / large.height).toBeCloseTo(2, 1);
  await pictures.nth(1).press("ControlOrMeta+d");
  await expect(pictures).toHaveCount(3);
  await expect(pictures.nth(2)).toBeFocused();
  await tool(page, "Description").click();
  await page.getByRole("textbox", { name: "Picture description" }).fill("Raised beds");
  await page.keyboard.press("Enter");
  const beds = object(page, "Picture: Raised beds");
  await expect(beds).toBeFocused();
  await tool(page, "Arrange").click();
  await page.getByRole("menuitem", { name: "Send to back" }).click();
  await expect(stage(page).locator(".sld-object-hit").first()).toHaveAccessibleName(
    "Picture: Raised beds",
  );
  await beds.press("Delete");
  await expect(pictures).toHaveCount(2);
  await undo(page);
  await expect(beds).toBeVisible();
  await saved(page);
  await accessible(page);
});
test("the keyboard alone chooses, moves, resizes and copies to another slide", async ({ page }) => {
  await blank(page);
  await tool(page, "Shape").click();
  await page.getByRole("button", { name: "Star", exact: true }).press("Enter");
  const star = object(page, /^Star/);
  await expect(star).toBeFocused();
  const before = await place(page, star);
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Shift+ArrowDown");
  await page.keyboard.press("Alt+ArrowRight");
  const after = await place(page, star);
  expect(after.x).toBeCloseTo(before.x + 10, 0);
  expect(after.y).toBeCloseTo(before.y + 1, 0);
  expect(after.width).toBeCloseTo(before.width + 10, 0);
  await page.keyboard.type("Best");
  await expect(stage(page).getByRole("textbox", { name: "Text in star" })).toHaveText("Best");
  await page.keyboard.press("Escape");
  await expect(object(page, "Star: Best")).toBeFocused();
  await page.keyboard.press("ControlOrMeta+c");
  await strip(page)
    .getByRole("button", { name: /^Slide 1/ })
    .click();
  await page.keyboard.press("ControlOrMeta+v");
  await expect(object(page, "Star: Best")).toBeFocused();
  await expect(strip(page).getByText("Best")).toHaveCount(2);
});
test("a shape takes a colour, a border and words, and several are lined up", async ({ page }) => {
  await blank(page);
  for (const name of ["Ellipse", "Arrow"]) {
    await tool(page, "Shape").click();
    await page.getByRole("button", { name, exact: true }).click();
    await expect(object(page, name)).toBeFocused();
    if (name === "Arrow") break;
    await tool(page, "Fill colour").click();
    await page.getByRole("button", { name: "Green", exact: true }).click();
    await drag(page, object(page, name), -200, 40);
    await page.mouse.up();
  }
  await object(page, "Ellipse").click({ modifiers: ["Shift"] });
  await expect(page.locator(".sld-select")).toHaveCount(2);
  await tool(page, "Arrange").click();
  await page.getByRole("menuitem", { name: "Middle", exact: true }).click();
  const [ellipse, arrow] = [
    await place(page, object(page, "Ellipse")),
    await place(page, object(page, "Arrow")),
  ];
  expect(Math.abs(ellipse.y + ellipse.height / 2 - (arrow.y + arrow.height / 2))).toBeLessThan(3);
  await accessible(page);
});
test("dragging a layout's own picture leaves the title and text where they are", async ({
  page,
}) => {
  await blank(page);
  await page.getByRole("button", { name: "New slide", exact: true }).click();
  await page.keyboard.type("Beds");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Four of them");
  await dropPictures(page, "beds.png");
  const picture = object(page, /^Picture/);
  await expect(picture).toBeVisible();
  const words = page.getByRole("textbox", { name: "Slide text", exact: true });
  const [before, was] = [await place(page, words), await place(page, picture)];
  await drag(page, picture, -60, 70);
  await page.mouse.up();
  expect((await place(page, picture)).y).toBeCloseTo(was.y + 70, -1);
  expect(await place(page, words)).toEqual(before);
});
test("PowerPoint gets every object where it is, and gives them back", async ({ page }) => {
  await blank(page);
  await dropPictures(page, "one.png", "two.png");
  await expect(object(page, /^Picture/)).toHaveCount(2);
  await tool(page, "Text box").click();
  await page.keyboard.type("Caption");
  await page.keyboard.press("Escape");
  const caption = await place(page, object(page, "Text box: Caption"));
  await saved(page);
  await page.getByRole("button", { name: "File", exact: true }).click();
  await page.getByRole("menuitem", { name: "Download" }).click();
  const download = page.waitForEvent("download");
  await page.getByRole("menuitem", { name: "PowerPoint (.pptx)" }).click();
  const path = await (await download).path();
  const xml = strFromU8(unzipSync(await readFile(path))["ppt/slides/slide2.xml"] as Uint8Array);
  expect(xml.match(/<p:pic>/g)).toHaveLength(2);
  await page.goto("/slides");
  await page.getByRole("button", { name: "Import", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Import a presentation" });
  const file = dialog.getByLabel("Choose a file", { exact: true });
  await file.setInputFiles({ name: "Back.pptx", mimeType: "", buffer: await readFile(path) });
  await dialog.getByRole("button", { name: "Import", exact: true }).click();
  await strip(page).getByRole("button", { name: "Slide 2: Our plot" }).click();
  await expect(object(page, /^Picture/)).toHaveCount(2);
  const back = await place(page, object(page, "Text box: Caption"));
  expect(back.x).toBeCloseTo(caption.x, 0);
  expect(back.y).toBeCloseTo(caption.y, 0);
});
test("Markdown says what it leaves out", async ({ page }) => {
  await blank(page);
  await tool(page, "Shape").click();
  await page.getByRole("button", { name: "Star", exact: true }).click();
  await page.getByRole("button", { name: "File", exact: true }).click();
  await page.getByRole("menuitem", { name: "Download" }).click();
  const download = page.waitForEvent("download");
  await page.getByRole("menuitem", { name: "Markdown (.md)" }).click();
  await download;
  await expect(page.getByText(/Markdown/).filter({ hasText: /shape/i })).toBeVisible();
});
test.describe("by touch", () => {
  test.use({ hasTouch: true, viewport: { width: 375, height: 720 } });
  test("a tap chooses, a second writes, and a drag moves without scrolling", async ({
    page,
    context,
  }) => {
    await blank(page);
    await tool(page, "Text box").tap();
    await page.keyboard.type("Hello");
    await title(page).tap();
    const box = object(page, "Text box: Hello");
    await box.tap();
    await expect(page.locator(".sld-select")).toHaveCount(1);
    const before = await place(page, box);
    const at = await box.boundingBox();
    if (!at) throw new Error("Not on the page");
    const touch = await context.newCDPSession(page);
    const send = (type: "touchStart" | "touchMove" | "touchEnd", by: number) =>
      touch.send("Input.dispatchTouchEvent", {
        type,
        touchPoints:
          type === "touchEnd"
            ? []
            : [{ x: at.x + at.width / 2, y: at.y + at.height / 2 + by, id: 1 }],
      });
    const scrolled = await page.evaluate(() => scrollY);
    await send("touchStart", 0);
    for (const by of [10, 20, 30, 40]) await send("touchMove", by);
    await send("touchEnd", 0);
    await expect.poll(async () => (await place(page, box)).y).toBeGreaterThan(before.y + 60);
    expect(await page.evaluate(() => scrollY)).toBe(scrolled);
    await box.tap();
    await expect(stage(page).getByRole("textbox", { name: "Text in text box" })).toBeFocused();
    await accessible(page);
  });
});
test("a five-slide talk is made from the keyboard, put in order, and given with its notes", async ({
  page,
  context,
}) => {
  await page.goto("/slides");
  await page.getByRole("button", { name: "Blank", exact: true }).click();
  await title(page).fill("Lantern walk");
  const slides = ["What it is", "Who comes", "What we need", "Say yes"];
  for (const [at, words] of slides.entries()) {
    await page.keyboard.press("Control+m");
    await expect(title(page)).toBeFocused();
    await page.keyboard.type(words);
    await page.keyboard.press("Enter");
    await page.keyboard.type(`Point ${at + 1}`);
  }
  await page.getByLabel("Speaker notes", { exact: true }).fill("Ask for a show of hands");
  await tool(page, "Theme").click();
  await page.getByRole("button", { name: "Warm", exact: true }).click();
  await page.keyboard.press("Escape");
  // Closing gives the focus back a moment later, which must not land after the slide has it.
  await expect(tool(page, "Theme")).toBeFocused();
  // The presentation took its name from its first title.
  await expect(page.getByLabel("Presentation name", { exact: true })).toHaveValue("Lantern walk");
  await expect(strip(page).getByRole("button")).toHaveCount(5);
  await strip(page).getByRole("button", { name: "Slide 5: Say yes" }).focus();
  await page.keyboard.press("Alt+ArrowUp");
  await expect(strip(page).getByRole("button", { name: "Slide 4: Say yes" })).toBeFocused();
  await saved(page);
  const second = context.waitForEvent("page");
  await page.getByRole("button", { name: "File", exact: true }).click();
  await page.getByRole("menuitem", { name: "Presenter view", exact: true }).click();
  const view = await second;
  await expect(view.getByText("Ask for a show of hands")).toBeVisible();
  await expect(
    page
      .getByRole("dialog", { name: "Presentation", exact: true })
      .getByRole("heading", { name: "Say yes" }),
  ).toBeVisible();
});
