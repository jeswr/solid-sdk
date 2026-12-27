// AUTHORED-BY Claude Opus 5.6
// What people do most with their photos, on a real server: several are uploaded, found again after
// a reload in the same order, put in an album, deleted and brought back.
import type { Page } from "@playwright/test";
import { tinyVideo } from "../../test/fixtures/photos-tiny-video";
import { markKnownGap } from "./known-gaps";
import { LIVE_BROWSER } from "./origins";
import { expect, settled, test } from "./people";

test.beforeEach(() => markKnownGap(test.info()));

/** Pictures without a date of their own, each of another colour. */
const pictures = (page: Page, names: readonly string[]) =>
  page
    .evaluate(
      (count) =>
        Array.from({ length: count }, (_, index) => {
          const canvas = document.createElement("canvas");
          canvas.width = 96;
          canvas.height = 64;
          const context = canvas.getContext("2d") as CanvasRenderingContext2D;
          context.fillStyle = ["seagreen", "olive", "teal", "sienna"][index % 4] as string;
          context.fillRect(0, 0, 96, 64);
          return canvas.toDataURL("image/png").split(",")[1] as string;
        }),
      names.length,
    )
    .then((data) =>
      data.map((value, index) => ({
        name: names[index] as string,
        mimeType: "image/png",
        buffer: Buffer.from(value, "base64"),
      })),
    );
const photo = (page: Page, name: string) =>
  page.getByRole("main").getByRole("link", { name: new RegExp(`^Open ${name}`) });

test("Photos keeps several photos in order, an album of them, and a deleted one", async ({
  page,
}) => {
  test.setTimeout(240_000);
  await page.goto("/photos");
  await page.getByRole("button", { name: "Upload", exact: true }).first().waitFor();
  const names = ["fern", "ivy", "moss", "oak"];
  await page
    .getByLabel("Upload photos and videos", { exact: true })
    .setInputFiles(await pictures(page, names));
  for (const name of names) await expect(photo(page, name)).toBeVisible({ timeout: 90_000 });
  await settled(page);
  await page.goto("/photos");
  await expect(photo(page, "fern")).toBeVisible({ timeout: 45_000 });
  // The last one that was chosen comes first.
  // Another journey may have put its own photo in the same pod before.
  const shown = page
    .getByRole("main")
    .getByRole("link", { name: new RegExp(`^Open (${names.join("|")})`) });
  await expect(shown).toHaveCount(4);
  for (const [index, name] of [...names].reverse().entries())
    await expect(shown.nth(index)).toHaveAttribute("aria-label", new RegExp(`^Open ${name}`));

  await photo(page, "oak").focus();
  await page.keyboard.press("Space");
  await photo(page, "moss").focus();
  await page.keyboard.press("Space");
  await expect(page.getByText("2 selected", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Add to album", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Album name", { exact: true }).fill("Woods");
  await dialog.getByRole("button", { name: /^Create/ }).click();
  await expect(dialog).toHaveCount(0);
  await settled(page);
  await page.goto("/photos/albums");
  await page
    .getByRole("main")
    .getByRole("link", { name: /^Woods/ })
    .click({ timeout: 45_000 });
  await expect(shown).toHaveCount(2);

  await page.goto("/photos");
  await photo(page, "ivy").click({ timeout: 45_000 });
  const viewer = page.getByRole("dialog");
  await viewer.getByRole("button", { name: "Delete", exact: true }).click();
  await viewer.getByRole("button", { name: "Close photo", exact: true }).click();
  await expect(photo(page, "ivy")).toHaveCount(0);
  await settled(page);
  await page.goto("/photos/trash");
  await expect(page.getByRole("main").getByText("ivy").first()).toBeVisible({ timeout: 45_000 });
  await page
    .getByRole("button", { name: /^Restore/ })
    .first()
    .click();
  await settled(page);
  await page.goto("/photos");
  await expect(photo(page, "ivy")).toBeVisible({ timeout: 45_000 });
});

test("Photos crops a photo and keeps the copy beside the original", async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto("/photos");
  await page.getByRole("button", { name: "Upload", exact: true }).first().waitFor();
  await page
    .getByLabel("Upload photos and videos", { exact: true })
    .setInputFiles(await pictures(page, ["birch.png"]));
  await photo(page, "birch.png").click({ timeout: 90_000 });
  const viewer = page.getByRole("dialog", { name: "birch.png", exact: true });
  await viewer.getByRole("button", { name: "More actions", exact: true }).click();
  await page.getByRole("menuitem", { name: "Edit", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "Edit photo", exact: true });
  await editor.getByRole("radio", { name: "Square", exact: true }).check();
  await editor.getByRole("button", { name: "Save copy", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "birch (edited).png", exact: true })).toBeVisible({
    timeout: 60_000,
  });
  await settled(page);
  await page.goto("/photos");
  await expect(photo(page, "birch.png")).toBeVisible({ timeout: 45_000 });
  await photo(page, "birch \\(edited\\).png").click();
  await page.getByRole("button", { name: "Show information", exact: true }).click();
  await expect(page.getByText(/^64 × 64 · /)).toBeVisible();
});

test("Photos plays a long video before it is read to its end", async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto("/photos");
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  await page.getByRole("button", { name: "Upload", exact: true }).first().click();
  await page
    .getByRole("menuitemcheckbox", { name: "Remove location from uploads", exact: true })
    .click();
  await page.keyboard.press("Escape");
  // The padding is a single block, and the player of WebKit on Linux refuses one above 15 MiB.
  const size = (LIVE_BROWSER === "webkit" ? 14 : 24) * 2 ** 20;
  await page.getByLabel("Upload photos and videos", { exact: true }).setInputFiles({
    name: "Long walk.webm",
    mimeType: "video/webm",
    buffer: tinyVideo(size),
  });
  const tile = page.getByRole("link", { name: /^Open Long walk\.webm, video/ });
  await expect(tile).toBeVisible({ timeout: 90_000 });
  await settled(page);
  await page.goto("/photos");
  const parts: number[] = [];
  page.on("response", (response) => {
    if (response.status() === 206 && !new URL(response.url()).pathname.startsWith("/media-part/"))
      parts.push(Number(response.headers()["content-length"] ?? 0));
  });
  await tile.click({ timeout: 45_000 });
  const video = page.getByRole("dialog", { name: "Long walk.webm", exact: true }).locator("video");
  await expect(video).toHaveAttribute("src", /^\/media-part\//, { timeout: 30_000 });
  await expect
    .poll(() => video.evaluate((node: HTMLVideoElement) => node.readyState), { timeout: 30_000 })
    .toBeGreaterThanOrEqual(2);
  expect(parts.length).toBeGreaterThan(0);
  expect(parts.reduce((sum, part) => sum + part, 0)).toBeLessThan(size / 2);
  await video.evaluate((node: HTMLVideoElement) => {
    node.muted = true;
    return node.play();
  });
  await expect
    .poll(() => video.evaluate((node: HTMLVideoElement) => node.ended), { timeout: 60_000 })
    .toBe(true);
});
