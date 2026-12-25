// AUTHORED-BY Claude Opus 5.6
import { expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";

const editor = (page: Page) => page.getByRole("dialog", { name: "Edit photo", exact: true });
const picture = (page: Page) => page.locator(".pho-slide-photo img[alt]:not([alt=''])");

async function open(page: Page) {
  await seedDemoSession(page);
  await page.goto("/photos");
  await expect(page.locator(".pho-page .pho-grid")).toHaveAttribute("data-count", "30", {
    timeout: 30_000,
  });
  await page.locator('a[data-photo-ref][aria-label^="Cat on the bed"]').click();
  await expect(page.getByRole("heading", { level: 1, name: "Cat on the bed" })).toBeVisible();
  await page.mouse.move(200, 200);
  await page.getByRole("button", { name: "More actions", exact: true }).click();
  await page.getByRole("menuitem", { name: "Edit", exact: true }).click();
  await expect(editor(page).getByRole("img")).toBeVisible();
}
/** The size of the photo on the stage, in its own pixels. */
const pixels = (page: Page) =>
  picture(page)
    .last()
    .evaluate(async (image: HTMLImageElement) => {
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
  await expect(
    page.getByRole("heading", { level: 1, name: "Cat on the bed (edited)" }),
  ).toBeVisible();
  const [width, height] = await pixels(page);
  expect(Math.abs(width - height)).toBeLessThanOrEqual(1);
  const colourful = await picture(page)
    .last()
    .evaluate((image: HTMLImageElement) => {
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
  const at = names.findIndex((name) => name.startsWith("Cat on the bed (edited)"));
  expect(at).toBeGreaterThanOrEqual(0);
  expect([names[at - 1], names[at + 1]].some((name) => name?.startsWith("Cat on the bed"))).toBe(
    true,
  );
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
  await expect(page.getByRole("heading", { level: 1, name: "Cat on the bed" })).toBeVisible();
});

test("a turned photo is saved the way it is seen", async ({ page }) => {
  await open(page);
  const dialog = editor(page);
  const box = await dialog.getByRole("img").boundingBox();
  if (!box) throw new Error("The photo isn't shown");
  await dialog.getByRole("button", { name: "Turn right", exact: true }).click();
  await dialog.getByRole("slider", { name: "Straighten", exact: true }).fill("5");
  await expect
    .poll(async () => {
      const now = await dialog.getByRole("img").boundingBox();
      return now ? now.width / now.height : 0;
    })
    .toBeCloseTo(box.height / box.width, 1);
  await dialog.getByRole("button", { name: "Save copy", exact: true }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Cat on the bed (edited)" }),
  ).toBeVisible();
  const [width, height] = await pixels(page);
  expect(width / height).toBeCloseTo(box.height / box.width, 1);
});
