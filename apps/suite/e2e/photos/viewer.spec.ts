// AUTHORED-BY Claude Opus 5.6
import { expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";

test.beforeEach(async ({ page }) => {
  await seedDemoSession(page);
});
async function open(page: Page) {
  await page.goto("/photos");
  await expect(page.locator(".pho-page .pho-grid")).toHaveAttribute("data-count", "30", {
    timeout: 30_000,
  });
}
const viewer = (page: Page) => page.locator(".pho-lightbox");
const focusInside = (page: Page) =>
  page.evaluate(() => Boolean(document.activeElement?.closest(".pho-lightbox")));

test("the keys go on working at the first and the last photo, and each photo is named", async ({
  page,
}) => {
  // The button used to go with the last photo and take the focus out of the viewer.
  test.skip((page.viewportSize()?.width ?? 0) < 700, "A phone has no buttons to go on with.");
  await open(page);
  await page.goto("/photos/favourites");
  const links = page.getByRole("link", { name: /^Open / });
  await expect(links.first()).toBeVisible();
  const total = await links.count();
  expect(total).toBeGreaterThan(1);
  await links.first().click();
  const next = viewer(page).getByRole("button", { name: "Next photo", exact: true });
  await next.focus();
  // Presses that follow one another quickly each count.
  for (let index = 1; index < total; index++) await page.keyboard.press("Enter");
  await expect(page.locator(".pho-position")).toContainText(`${total} / ${total}`);
  await expect(next).toBeFocused();
  await expect(next).toHaveAttribute("aria-disabled", "true");
  await expect(viewer(page).getByRole("status").first()).toHaveText(
    new RegExp(`, (photo|video) ${total} of ${total}$`),
  );
  await page.keyboard.press("ArrowLeft");
  await expect(page.locator(".pho-position")).toContainText(`${total - 1} / ${total}`);
  const previous = viewer(page).getByRole("button", { name: "Previous photo", exact: true });
  await previous.focus();
  for (let index = 1; index < total; index++) await page.keyboard.press("Enter");
  await expect(page.locator(".pho-position")).toContainText(`1 / ${total}`);
  expect(await focusInside(page)).toBe(true);
  await page.keyboard.press("ArrowRight");
  await expect(page.locator(".pho-position")).toContainText(`2 / ${total}`);
});

test("Escape leaves a date that is being changed before it leaves the photo", async ({ page }) => {
  // It used to close the photo and drop the change without a word.
  await open(page);
  await page
    .getByRole("link", { name: /^Open / })
    .first()
    .click();
  await viewer(page).getByRole("button", { name: "Show information", exact: true }).click();
  const change = viewer(page).getByRole("button", { name: "Change date", exact: true });
  await change.click();
  await expect(viewer(page).getByLabel("Date and time taken")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(change).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(viewer(page)).toHaveCount(0);
});

test("deleting from the viewer goes on to the next photo, and Ctrl+Z brings it back", async ({
  page,
}) => {
  await open(page);
  // "Photo not found" used to show for a moment, and was read out.
  await page.evaluate(() => {
    const seen = window as unknown as { missing?: boolean };
    new MutationObserver(() => {
      if (document.body.innerText.includes("Photo not found")) seen.missing = true;
    }).observe(document.body, { childList: true, subtree: true, characterData: true });
  });
  await page
    .getByRole("link", { name: /^Open / })
    .first()
    .click();
  // A phone has no room to show it.
  const heading = viewer(page).locator(".pho-bar-title h1");
  const deleted = (await heading.textContent()) as string;
  await expect(page).toHaveTitle(`${deleted} · Photos · Solid Suite`);
  await viewer(page).getByRole("button", { name: "Delete", exact: true }).click();
  await expect(heading).not.toHaveText(deleted);
  await expect(page.getByText(`Deleted “${deleted}”`)).toBeVisible();
  expect(
    await page.evaluate(() => (window as unknown as { missing?: boolean }).missing),
  ).toBeUndefined();
  await page.keyboard.press("Escape");
  await expect(viewer(page)).toHaveCount(0);
  await expect(page).toHaveTitle("Photos · Solid Suite");
  await expect(page.locator(".pho-page .pho-grid")).toHaveAttribute("data-count", "29");
  await page.keyboard.press("Control+z");
  await expect(page.locator(".pho-page .pho-grid")).toHaveAttribute("data-count", "30");
});

// It was drawn below the whole page, where nobody saw it.
test("going forward to a photo that was deleted says so over the page, and closes", async ({
  page,
}) => {
  await open(page);
  const first = page.getByRole("link", { name: /^Open / }).first();
  await first.click();
  await expect(viewer(page)).toBeVisible();
  await page.goBack();
  await expect(viewer(page)).toHaveCount(0);
  await page.getByRole("button", { name: "Select photos", exact: true }).click();
  await first.click();
  const bar = page.getByRole("toolbar", { name: "Selected photos", exact: true });
  await bar.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.locator(".pho-page .pho-grid")).toHaveAttribute("data-count", "29");
  await page.goForward();
  const missing = page.getByRole("dialog", { name: "Photo not found", exact: true });
  await expect(missing).toBeInViewport();
  await missing.getByRole("button", { name: "Close", exact: true }).first().click();
  await expect(missing).toHaveCount(0);
  await expect(page).toHaveURL(/\/photos$/);
});

test("the round upload button is as large as in the other apps", async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 0) >= 700, "Only phones have it.");
  await open(page);
  const box = await page.getByRole("button", { name: "Upload", exact: true }).boundingBox();
  expect([box?.width, box?.height]).toEqual([56, 56]);
});

test("a finger swipes to the next photo and down to close, and two zoom", async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 0) >= 700, "Touch screens only");
  await open(page);
  await page
    .getByRole("link", { name: /^Open / })
    .first()
    .click();
  const name = viewer(page).locator(".pho-bar-title h1");
  const first = (await name.textContent()) as string;
  const client = await page.context().newCDPSession(page);
  const touch = (
    type: "touchStart" | "touchMove" | "touchEnd",
    ...touchPoints: { x: number; y: number; id?: number }[]
  ) => client.send("Input.dispatchTouchEvent", { type, touchPoints });
  await touch("touchStart", { x: 320, y: 400 });
  for (const x of [260, 180, 60]) await touch("touchMove", { x, y: 400 });
  await touch("touchEnd");
  await expect(name).not.toHaveText(first);
  const second = (await name.textContent()) as string;
  const fingers = (apart: number) =>
    [
      { x: 187 - apart, y: 400, id: 1 },
      { x: 187 + apart, y: 400, id: 2 },
    ] as const;
  await touch("touchStart", ...fingers(30));
  for (const apart of [50, 80, 110]) await touch("touchMove", ...fingers(apart));
  await touch("touchEnd");
  const zoom = viewer(page).getByRole("button", { name: "Reset zoom", exact: true });
  await expect(zoom).toHaveText(/^[23]\d\d%$/);
  await expect(name).toHaveText(second);
  await zoom.click();
  await expect(zoom).toHaveCount(0);
  await touch("touchStart", { x: 187, y: 300 });
  for (const y of [360, 450, 560]) await touch("touchMove", { x: 187, y });
  await touch("touchEnd");
  await expect(viewer(page)).toHaveCount(0);
});
