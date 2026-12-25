// AUTHORED-BY Claude Opus 5.6
import { expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";

const editor = (page: Page) => page.getByRole("dialog", { name: "Edit photo", exact: true });
const viewer = (page: Page, name: string) => page.getByRole("dialog", { name, exact: true });
const picture = (page: Page) =>
  page.locator('.pho-slide-photo img[alt^="Cat on the bed (edited)"]');

async function open(page: Page, turned = false) {
  await seedDemoSession(page);
  await page.goto("/photos");
  await expect(page.locator(".pho-page .pho-grid")).toHaveAttribute("data-count", "30", {
    timeout: 30_000,
  });
  await page.locator('a[data-photo-ref][aria-label^="Open Cat on the bed"]').click();
  await expect(viewer(page, "Cat on the bed")).toBeVisible();
  await page.mouse.move(200, 200);
  if (turned) {
    await page.getByRole("button", { name: "More actions", exact: true }).click();
    await page.getByRole("menuitem", { name: "Rotate", exact: true }).click();
    await expect(page.locator('.pho-slide-photo img[alt^="Cat on the bed"]')).toHaveAttribute(
      "data-turn",
      "90",
    );
  }
  await page.getByRole("button", { name: "More actions", exact: true }).click();
  await page.getByRole("menuitem", { name: "Edit", exact: true }).click();
  await expect(editor(page).getByRole("img")).toBeVisible();
}
/** The size of the photo on the stage, in its own pixels. */
const pixels = (page: Page) =>
  picture(page).evaluate(async (image: HTMLImageElement) => {
    await image.decode();
    return [image.naturalWidth, image.naturalHeight] as const;
  });

test("a photo is cropped square and made grey, as a copy beside the original", async ({ page }) => {
  await open(page);
  const dialog = editor(page);
  const save = dialog.getByRole("button", { name: "Save copy", exact: true });
  await expect(save).toBeDisabled();
  await dialog.getByRole("radio", { name: "Square", exact: true }).check();
  await dialog.getByRole("slider", { name: "Colour", exact: true }).fill("-100");
  await save.click();
  await expect(page.getByText("Saved as a copy. The original is unchanged.")).toBeVisible();
  await expect(viewer(page, "Cat on the bed (edited)")).toBeVisible();
  const [width, height] = await pixels(page);
  expect(Math.abs(width - height)).toBeLessThanOrEqual(1);
  const colourful = await picture(page).evaluate((image: HTMLImageElement) => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 64;
    const context = canvas.getContext("2d") as CanvasRenderingContext2D;
    context.drawImage(image, 0, 0, 64, 64);
    const { data } = context.getImageData(0, 0, 64, 64);
    let most = 0;
    for (let at = 0; at < data.length; at += 4)
      most = Math.max(most, Math.abs((data[at] as number) - (data[at + 2] as number)));
    return most;
  });
  expect(colourful).toBeLessThan(12);
  await page.keyboard.press("Escape");
  await expect(page.locator(".pho-page .pho-grid")).toHaveAttribute("data-count", "31");
  // The copy has the original's date, so it stands beside it.
  const names = await page
    .locator("a[data-photo-ref]")
    .evaluateAll((links) => links.map((link) => link.getAttribute("aria-label") ?? ""));
  const at = names.findIndex((name) => name.startsWith("Open Cat on the bed (edited)"));
  expect(at).toBeGreaterThanOrEqual(0);
  expect(
    [names[at - 1], names[at + 1]].some((name) => name?.startsWith("Open Cat on the bed")),
  ).toBe(true);
});

test("the crop follows the pointer and the arrow keys, and leaving asks first", async ({
  page,
}) => {
  await open(page);
  const dialog = editor(page);
  const crop = dialog.locator(".pho-edit-crop");
  const corner = dialog.getByRole("button", { name: /^Bottom right corner/ });
  const before = await crop.boundingBox();
  const grip = await corner.boundingBox();
  if (!before || !grip) throw new Error("The crop isn't shown");
  const [x, y] = [grip.x + grip.width / 2, grip.y + grip.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - before.width / 2, y - before.height / 4, { steps: 5 });
  await page.mouse.up();
  const after = await crop.boundingBox();
  expect(after?.width).toBeCloseTo(before.width / 2, -1);
  expect(after?.height).toBeCloseTo((before.height * 3) / 4, -1);
  await crop.focus();
  await page.keyboard.press("Shift+ArrowRight");
  expect((await crop.boundingBox())?.x).toBeCloseTo(before.x + before.width / 10, -1);
  await page.keyboard.press("Escape");
  const question = page.getByRole("dialog", { name: "Leave without saving?", exact: true });
  await question.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Start again", exact: true }).click();
  expect((await crop.boundingBox())?.width).toBeCloseTo(before.width, -1);
  // With nothing changed there is nothing to ask.
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(viewer(page, "Cat on the bed")).toBeVisible();
});

/** The colours of a picture in a few large squares, one after the other. */
const squares = (source: HTMLCanvasElement | HTMLImageElement) => {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 8;
  const context = canvas.getContext("2d") as CanvasRenderingContext2D;
  context.imageSmoothingQuality = "high";
  context.drawImage(source, 0, 0, 8, 8);
  return [...context.getImageData(0, 0, 8, 8).data];
};
const difference = (one: number[], other: number[]) =>
  one.reduce((sum, value, at) => sum + Math.abs(value - (other[at] as number)), 0) / one.length;

test("a photo turned before, mirrored and straightened is saved the way it is seen", async ({
  page,
}) => {
  await open(page, true);
  const dialog = editor(page);
  const image = dialog.locator("canvas");
  const first = await image.evaluate(squares);
  await dialog.getByRole("button", { name: "Mirror", exact: true }).click();
  await dialog.getByRole("button", { name: "Turn right", exact: true }).click();
  await dialog.getByRole("slider", { name: "Straighten", exact: true }).fill("9");
  await expect
    .poll(async () => difference(first, await image.evaluate(squares)))
    .toBeGreaterThan(8);
  const seen = await image.evaluate(squares);
  await dialog.getByRole("button", { name: "Save copy", exact: true }).click();
  await expect(viewer(page, "Cat on the bed (edited)")).toBeVisible();
  await pixels(page);
  expect(difference(seen, await picture(page).evaluate(squares))).toBeLessThan(4);
  // Back leaves the copy, not a step in the editor.
  await page.goBack();
  await expect(page.locator(".pho-page .pho-grid")).toHaveAttribute("data-count", "31");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

/**
 * The demo's pod answers in the page. "gone" in the session's storage says what becomes of its
 * answers: "yes" loses them all, "soon" from the next new photo on, "held" keeps a new photo waiting.
 */
async function unreliable(page: Page) {
  await page.addInitScript(() => {
    type Pod = { fetch: typeof fetch };
    let pod: Pod | undefined;
    Object.defineProperty(window, "__suiteDemoPod", {
      configurable: true,
      get: () => pod,
      set: (value: Pod | undefined) => {
        pod = value;
        if (!value) return;
        const answer = value.fetch.bind(value);
        value.fetch = async (input, init) => {
          if (sessionStorage.getItem("gone") === "yes") throw new TypeError("Failed to fetch");
          const url = input instanceof Request ? input.url : String(input);
          const method = init?.method ?? (input instanceof Request ? input.method : "GET");
          const item = method === "PUT" && url.includes("/photos/items/");
          while (item && sessionStorage.getItem("gone") === "held")
            await new Promise((resolve) => setTimeout(resolve, 50));
          const response = await answer(input, init);
          if (item && sessionStorage.getItem("gone") === "soon") {
            sessionStorage.setItem("gone", "yes");
            throw new TypeError("Failed to fetch");
          }
          return response;
        };
      },
    });
  });
}
// Each try used to make a new photo, also when only the answer to the first one was lost.
test("saving again after the connection went makes one copy", async ({ page }) => {
  await unreliable(page);
  await open(page);
  const dialog = editor(page);
  const save = dialog.getByRole("button", { name: "Save copy", exact: true });
  await dialog.getByRole("radio", { name: "Square", exact: true }).check();
  await page.evaluate(() => sessionStorage.setItem("gone", "soon"));
  await save.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText(/^Couldn't save this change/)).toBeVisible();
  await expect(save).toBeFocused();
  await expect(dialog.getByRole("radio", { name: "Square", exact: true })).toBeChecked();
  await page.evaluate(() => sessionStorage.removeItem("gone"));
  await page.keyboard.press("Enter");
  await expect(viewer(page, "Cat on the bed (edited)")).toBeVisible();
  await page.goto("/photos");
  await expect(page.locator(".pho-page .pho-grid")).toHaveAttribute("data-count", "31", {
    timeout: 30_000,
  });
});

test("a copy that is saved after the person left doesn't call them back", async ({ page }) => {
  await unreliable(page);
  await open(page);
  await editor(page).getByRole("radio", { name: "Square", exact: true }).check();
  await page.evaluate(() => sessionStorage.setItem("gone", "held"));
  await editor(page).getByRole("button", { name: "Save copy", exact: true }).click();
  await expect(editor(page).getByRole("button", { name: "Saving…", exact: true })).toBeVisible();
  await page.evaluate(() => window.history.go(-2));
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.evaluate(() => sessionStorage.removeItem("gone"));
  await expect(page.getByText("Saved as a copy. The original is unchanged.")).toBeVisible();
  await expect(page.locator(".pho-page .pho-grid")).toHaveAttribute("data-count", "31");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page).toHaveURL(/\/photos$/);
});

test("Back asks before it leaves a changed photo, and arrow keys change a square", async ({
  page,
}) => {
  await open(page);
  const dialog = editor(page);
  await dialog.getByRole("radio", { name: "Square", exact: true }).check();
  const crop = dialog.locator(".pho-edit-crop");
  const before = await crop.boundingBox();
  await dialog.getByRole("button", { name: /^Bottom right corner/ }).focus();
  await page.keyboard.press("Shift+ArrowLeft");
  const after = await crop.boundingBox();
  expect(after?.width).toBeLessThan((before?.width ?? 0) - 10);
  expect(after?.width).toBeCloseTo(after?.height ?? 0, -1);
  await page.goBack();
  const question = page.getByRole("dialog", { name: "Leave without saving?", exact: true });
  await expect(question).toBeVisible();
  // Back again takes the question away, not the photo.
  await page.goBack();
  await expect(question).toHaveCount(0);
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await question.getByRole("button", { name: "Leave", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(viewer(page, "Cat on the bed")).toBeVisible();
});

test("the photo and every control can be reached in a very small window", async ({ page }) => {
  await open(page);
  await page.setViewportSize({ width: 320, height: 256 });
  const dialog = editor(page);
  await expect
    .poll(async () => (await dialog.locator("canvas").boundingBox())?.width)
    .toBeGreaterThan(100);
  for (const name of ["Straighten", "Colour"]) {
    const slider = dialog.getByRole("slider", { name, exact: true });
    await slider.scrollIntoViewIfNeeded();
    await expect(slider).toBeInViewport();
  }
});
