// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
// Drawings: made in a new note or an open one, shown like a picture, and changed again later.
import { buffer } from "node:stream/consumers";
import type { CDPSession, Locator, Page } from "@playwright/test";
import { audit, capture, card, expect, noSidewaysScroll, openNote, test } from "../fixtures/notes";
import { historySettled } from "../history";

type Point = readonly [number, number];
const studio = (page: Page, name: "New drawing" | "Change drawing" = "New drawing") =>
  page.getByRole("dialog", { name, exact: true });
const paper = (dialog: Locator) => dialog.getByRole("img", { name: /^Paper, / });
/** A place on the paper, from 0 to 1 each way, as one on the screen. */
async function on(dialog: Locator, [x, y]: Point): Promise<Point> {
  const box = await paper(dialog).boundingBox();
  if (!box) throw new Error("No paper");
  return [box.x + box.width * x, box.y + box.height * y];
}
async function draw(page: Page, dialog: Locator, ...points: Point[]) {
  for (const [index, point] of points.entries()) {
    const [x, y] = await on(dialog, point);
    await page.mouse.move(x, y, { steps: index ? 12 : 1 });
    if (!index) await page.mouse.down();
  }
  await page.mouse.up();
}
/** How many pixels of a picture are ink, once it is there. */
const ink = (image: Locator) =>
  image
    .evaluate(async (element) => {
      const picture = element as HTMLImageElement | HTMLCanvasElement;
      const width = "naturalWidth" in picture ? picture.naturalWidth : picture.width;
      const height = "naturalHeight" in picture ? picture.naturalHeight : picture.height;
      if (!width) return -1;
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext("2d") as CanvasRenderingContext2D;
      context.drawImage(picture, 0, 0);
      const { data } = context.getImageData(0, 0, width, height);
      let count = 0;
      for (let at = 0; at < data.length; at += 4)
        if (Math.min(data[at] as number, data[at + 1] as number, data[at + 2] as number) < 128)
          count++;
      return count;
    })
    .catch(() => -1);

test("a drawing in a new note, changed later in the open note", async ({ page }) => {
  await page.goto("/notes");
  await page.getByRole("button", { name: "Draw", exact: true }).click();
  const dialog = studio(page);
  await expect(paper(dialog)).toHaveAccessibleName("Paper, empty");
  await expect(dialog.getByRole("button", { name: "Done", exact: true })).toBeDisabled();
  await draw(page, dialog, [0.2, 0.2], [0.8, 0.2]);
  await draw(page, dialog, [0.2, 0.5], [0.8, 0.5]);
  await dialog.getByRole("radio", { name: "Marker", exact: true }).click();
  await dialog.getByRole("radio", { name: "Green", exact: true }).click();
  await draw(page, dialog, [0.3, 0.35], [0.7, 0.35]);
  await expect(paper(dialog)).toHaveAccessibleName("Paper, 3 strokes");
  await dialog.getByRole("textbox", { name: /^Describe it/ }).fill("The way to the cabin");
  await audit(page, "drawing");
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("textbox", { name: "Description of image 1" })).toHaveValue(
    "The way to the cabin",
  );
  // Still in the box, it opens again.
  await page.getByRole("button", { name: "Change drawing 1", exact: true }).click();
  await expect(paper(studio(page, "Change drawing"))).toHaveAccessibleName("Paper, 3 strokes");
  await page.keyboard.press("Escape");
  await expect(studio(page, "Change drawing")).toBeHidden();
  await page.getByRole("textbox", { name: "Note title", exact: true }).fill("Cabin");
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await expect(card(page, "Cabin")).toHaveAttribute("aria-busy", "false");
  await historySettled(page);
  await page.reload();
  const cover = card(page, "Cabin").getByRole("img", { name: "The way to the cabin", exact: true });
  await expect.poll(() => ink(cover)).toBeGreaterThan(200);
  await expect(cover).toHaveAttribute("data-drawing", "true");
  await page.screenshot({ path: test.info().outputPath("card.png") });

  const note = await openNote(page, "Cabin");
  const picture = note.getByRole("img", { name: "The way to the cabin", exact: true });
  await expect.poll(() => ink(picture)).toBeGreaterThan(200);
  const before = await ink(picture);
  await picture.click();
  const change = studio(page, "Change drawing");
  await expect(paper(change)).toHaveAccessibleName("Paper, 3 strokes");
  await expect(change.getByRole("textbox")).toHaveValue("The way to the cabin");
  await change.getByRole("radio", { name: "Eraser", exact: true }).click();
  await draw(page, change, [0.5, 0.45], [0.5, 0.55]);
  await expect(paper(change)).toHaveAccessibleName("Paper, 2 strokes");
  await change.getByRole("button", { name: "Done", exact: true }).click();
  await expect(change).toBeHidden();
  await expect.poll(() => ink(picture)).toBeGreaterThan(100);
  await expect.poll(() => ink(picture)).toBeLessThan(before * 0.75);
  await expect(note.getByRole("status").first()).toHaveText("Saved");
  await page.reload();
  await expect(picture).toHaveCount(1);
  await expect.poll(() => ink(picture)).toBeGreaterThan(100);
  await picture.click();
  await expect(paper(change)).toHaveAccessibleName("Paper, 2 strokes");
});

test("a drawing goes where the writing is, and Escape and Back ask before it is lost", async ({
  page,
}) => {
  await page.goto("/notes");
  await capture(page, "Shed", "Before the drawing");
  const note = await openNote(page, "Shed");
  const body = note.getByRole("textbox", { name: "Note body", exact: true });
  await body.press("ControlOrMeta+End");
  const start = note.getByRole("button", { name: "Draw", exact: true });
  await start.click();
  const dialog = studio(page);
  // Nothing drawn: nothing to ask.
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(note).toBeVisible();
  await start.click();
  await draw(page, dialog, [0.3, 0.3], [0.6, 0.6], [0.3, 0.6]);
  await page.keyboard.press("Escape");
  const question = page.getByRole("alertdialog", { name: "Discard this drawing?", exact: true });
  await question.getByRole("button", { name: "Keep editing", exact: true }).click();
  await expect(paper(dialog)).toHaveAccessibleName("Paper, 1 stroke");
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await audit(page, "drawing-question");
  await question.getByRole("button", { name: "Keep editing", exact: true }).click();
  // Undo, redo and clear, by key and by button.
  await dialog.getByRole("radio", { name: "Pen", exact: true }).focus();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(paper(dialog)).toHaveAccessibleName("Paper, empty");
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(paper(dialog)).toHaveAccessibleName("Paper, 1 stroke");
  await dialog.getByRole("button", { name: "Clear the drawing", exact: true }).click();
  await expect(paper(dialog)).toHaveAccessibleName("Paper, empty");
  await dialog.getByRole("button", { name: "Undo", exact: true }).click();
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(note.getByRole("img", { name: "Drawing", exact: true })).toBeVisible();
  await expect(body).toContainText("Before the drawing");
  await expect(note.getByRole("status").first()).toHaveText("Saved");
  await page.reload();
  // Closed without a change, the drawing stays selected, and the toolbar opens it by key too.
  await note.getByRole("img", { name: "Drawing", exact: true }).click();
  await expect(paper(studio(page, "Change drawing"))).toHaveAccessibleName("Paper, 1 stroke");
  await page.keyboard.press("Escape");
  await expect(studio(page, "Change drawing")).toBeHidden();
  const button = note.getByRole("button", { name: "Change drawing", exact: true });
  if (await button.count()) await button.press("Enter");
  else {
    await note.getByRole("button", { name: "More formatting", exact: true }).press("Enter");
    await page.getByRole("menuitem", { name: "Change drawing", exact: true }).press("Enter");
  }
  // A new description alone keeps the picture.
  const change = studio(page, "Change drawing");
  await change.getByRole("textbox").fill("The shed from above");
  await change.getByRole("button", { name: "Done", exact: true }).press("Enter");
  await expect(change).toBeHidden();
  await expect(note.getByRole("status").first()).toHaveText("Saved");
  await page.reload();
  await expect(note.getByRole("img", { name: "The shed from above", exact: true })).toBeVisible();
});

test("a drawing that can't be saved stays open", async ({ page }) => {
  await page.goto("/notes");
  await capture(page, "Fence", "Posts");
  const note = await openNote(page, "Fence");
  await note.getByRole("button", { name: "Draw", exact: true }).click();
  const dialog = studio(page);
  await draw(page, dialog, [0.3, 0.3], [0.6, 0.6]);
  await page.evaluate(() => {
    const toBlob = HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.toBlob = (done) => {
      HTMLCanvasElement.prototype.toBlob = toBlob;
      done(null);
    };
  });
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText("Couldn't save your drawing");
  await expect(paper(dialog)).toHaveAccessibleName("Paper, 1 stroke");
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(note.getByRole("img", { name: "Drawing", exact: true })).toBeVisible();
});

test("a drawing refused with 403 can be saved as a file and edited again", async ({ page }) => {
  await page.goto("/notes");
  await capture(page, "Brook", "Reeds");
  const note = await openNote(page, "Brook");
  await page.evaluate(() => {
    const pod = window.__suiteDemoPod;
    if (!pod) throw new Error("Demo pod fixture is unavailable");
    const send = pod.fetch;
    // Only the first picture write fails. Adding the downloaded file uses the real pod again.
    const refuse: typeof fetch = async (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      if (init?.method === "PUT" && /\/notes\/media\/[^/]+\.png$/.test(url)) {
        Object.assign(pod, { fetch: send });
        return new Response(null, { status: 403 });
      }
      return send(input, init);
    };
    Object.assign(pod, { fetch: refuse });
  });
  await note.getByRole("button", { name: "Draw", exact: true }).click();
  const dialog = studio(page);
  await draw(page, dialog, [0.2, 0.4], [0.7, 0.6]);
  await dialog.getByRole("textbox").fill("Footbridge");
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText("You don't have access");
  const downloading = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "Save drawing as a file" }).click();
  const file = await downloading;
  expect(file.suggestedFilename()).toBe("drawing.png");
  const bytes = await buffer(await file.createReadStream());
  await expect(dialog.getByRole("textbox")).toHaveValue("Footbridge");
  await expect(paper(dialog)).toHaveAccessibleName("Paper, 1 stroke");
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  const discard = page.getByRole("alertdialog", { name: "Discard this drawing?", exact: true });
  await expect(discard).toContainText("can't be undone");
  await discard.getByRole("button", { name: "Discard", exact: true }).click();
  await expect(dialog).toBeHidden();
  await note.getByLabel("Choose note image", { exact: true }).setInputFiles({
    name: file.suggestedFilename(),
    mimeType: "image/png",
    buffer: bytes,
  });
  await page.getByRole("textbox", { name: /^Describe this image/ }).fill("Footbridge");
  await page.getByRole("button", { name: "Insert image", exact: true }).click();
  await expect(note.getByRole("status").first()).toHaveText("Saved");
  await page.reload();
  await expect(note.getByRole("textbox", { name: "Note body" })).toContainText("Reeds");
  await note.getByRole("img", { name: "Footbridge", exact: true }).click();
  const change = studio(page, "Change drawing");
  await expect(paper(change)).toHaveAccessibleName("Paper, 1 stroke");
  await draw(page, change, [0.1, 0.6], [0.9, 0.4]);
  await expect(paper(change)).toHaveAccessibleName("Paper, 2 strokes");
  await change.getByRole("button", { name: "Done", exact: true }).click();
  await expect(change).toBeHidden();
  await expect(note.getByRole("status").first()).toHaveText("Saved");
});

test("a drawing made without a connection waits on the device with its note", async ({
  page,
  context,
}) => {
  await page.goto("/notes");
  await expect(page.getByRole("heading", { name: "Notes you add appear here" })).toBeVisible();
  // Its code has to be on the device: Notes loads it with the page.
  await context.setOffline(true);
  await page.getByRole("button", { name: "Draw", exact: true }).click();
  await draw(page, studio(page), [0.2, 0.2], [0.8, 0.8]);
  await studio(page).getByRole("button", { name: "Done", exact: true }).click();
  await expect(page.getByRole("button", { name: "Change drawing 1", exact: true })).toBeVisible();
  await page.getByRole("textbox", { name: "Note title", exact: true }).fill("Trail");
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await expect(card(page, "Trail")).toContainText("Saved on this device");
  await context.setOffline(false);
  await expect(page.locator(".notes-device-chip")).toHaveCount(0);
  const note = await openNote(page, "Trail");
  await note.getByRole("img", { name: "Drawing", exact: true }).click();
  await expect(paper(studio(page, "Change drawing"))).toHaveAccessibleName("Paper, 1 stroke");
});

test.describe("with a finger and a pen", () => {
  test.use({ hasTouch: true, isMobile: true });

  const touch = (client: CDPSession, type: "touchStart" | "touchMove" | "touchEnd", at: Point[]) =>
    client.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: at.map(([x, y], id) => ({ x, y, id })),
    });
  async function finger(client: CDPSession, dialog: Locator, from: Point, to: Point) {
    const [a, b] = [await on(dialog, from), await on(dialog, to)];
    await touch(client, "touchStart", [a]);
    for (let step = 1; step <= 10; step++)
      await touch(client, "touchMove", [
        [a[0] + ((b[0] - a[0]) * step) / 10, a[1] + ((b[1] - a[1]) * step) / 10],
      ]);
    await touch(client, "touchEnd", []);
  }
  const pen = (
    client: CDPSession,
    type: "mousePressed" | "mouseMoved" | "mouseReleased",
    [x, y]: Point,
    force: number,
  ) =>
    client.send("Input.dispatchMouseEvent", {
      type,
      x,
      y,
      force,
      pointerType: "pen",
      button: "left",
      buttons: type === "mouseReleased" ? 0 : 1,
      clickCount: 1,
    });

  test("Done stays above the keyboard while describing a drawing", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto("/notes");
    await page.getByRole("button", { name: "Draw", exact: true }).tap();
    const dialog = studio(page);
    await draw(page, dialog, [0.2, 0.3], [0.7, 0.6]);
    const field = dialog.getByRole("textbox", { name: /^Describe it/ });
    await field.fill("The path through the wood");
    // A phone keyboard can cover the bottom of the page without resizing the window.
    await page.evaluate(() => {
      const view = window.visualViewport as VisualViewport;
      Object.defineProperty(view, "height", { configurable: true, value: 370 });
      view.dispatchEvent(new Event("resize"));
    });
    await expect(page.locator("html")).toHaveAttribute("data-phone-keyboard");
    await field.scrollIntoViewIfNeeded();
    const done = dialog.getByRole("button", { name: "Done", exact: true });
    for (const control of [done, field]) {
      const bounds = await control.evaluate((item) => item.getBoundingClientRect().toJSON());
      expect(bounds.top).toBeGreaterThanOrEqual(0);
      expect(bounds.bottom).toBeLessThanOrEqual(370);
    }
    await done.tap();
    await expect(page.getByRole("textbox", { name: "Description of image 1" })).toHaveValue(
      "The path through the wood",
    );
  });

  test("a finger draws while the page stays still, and a palm doesn't draw beside a pen", async ({
    page,
  }) => {
    await page.goto("/notes");
    await page.getByRole("button", { name: "Draw", exact: true }).tap();
    const dialog = studio(page);
    const client = await page.context().newCDPSession(page);
    const place = () =>
      page.evaluate(() => [
        scrollY,
        visualViewport?.scale,
        visualViewport?.offsetTop,
        document.querySelector(".notes-drawing")?.scrollTop,
      ]);
    const still = await place();
    await finger(client, dialog, [0.3, 0.9], [0.4, 0.1]);
    await expect(paper(dialog)).toHaveAccessibleName("Paper, 1 stroke");
    expect(await place()).toEqual(still);
    await noSidewaysScroll(page, "drawing");
    for (const control of await dialog.locator("button").all()) {
      const box = await control.boundingBox();
      expect(Math.min(box?.width ?? 0, box?.height ?? 0)).toBeGreaterThanOrEqual(44);
    }
    // The hand comes down first and then its pen: only the pen draws.
    const palm = await on(dialog, [0.8, 0.8]);
    await touch(client, "touchStart", [palm]);
    await touch(client, "touchMove", [[palm[0] - 30, palm[1]]]);
    await pen(client, "mousePressed", await on(dialog, [0.2, 0.3]), 0.3);
    await pen(client, "mouseMoved", await on(dialog, [0.5, 0.4]), 0.9);
    await touch(client, "touchMove", [[palm[0] - 60, palm[1]]]);
    await pen(client, "mouseReleased", await on(dialog, [0.5, 0.4]), 0);
    await touch(client, "touchEnd", []);
    await expect(paper(dialog)).toHaveAccessibleName("Paper, 2 strokes");
    // After it a finger is a hand too, until its owner says otherwise.
    await finger(client, dialog, [0.1, 0.6], [0.4, 0.6]);
    await expect(paper(dialog)).toHaveAccessibleName("Paper, 2 strokes");
    await dialog.getByRole("button", { name: "Draw with fingers", exact: true }).tap();
    await finger(client, dialog, [0.1, 0.6], [0.4, 0.6]);
    await expect(paper(dialog)).toHaveAccessibleName("Paper, 3 strokes");
    await audit(page, "drawing-phone");
    await dialog.getByRole("button", { name: "Done", exact: true }).tap();
    await page.getByRole("textbox", { name: "Note title", exact: true }).fill("Sketch");
    await page.getByRole("button", { name: "Close", exact: true }).tap();
    await expect(card(page, "Sketch")).toHaveAttribute("aria-busy", "false");
    const note = await openNote(page, "Sketch");
    await noSidewaysScroll(page, "open note");
    await note.getByRole("img", { name: "Drawing", exact: true }).tap();
    const change = studio(page, "Change drawing");
    await expect(paper(change)).toHaveAccessibleName("Paper, 3 strokes");
    await finger(client, change, [0.5, 0.7], [0.9, 0.7]);
    // Back asks, as Escape does.
    await page.goBack();
    const question = page.getByRole("alertdialog");
    await expect(question).toBeVisible();
    await question.getByRole("button", { name: "Discard", exact: true }).tap();
    await expect(change).toBeHidden();
    await expect(note).toBeVisible();
  });
});
