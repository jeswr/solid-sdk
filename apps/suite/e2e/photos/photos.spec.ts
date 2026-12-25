// AUTHORED-BY Codex GPT-6
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { buildAlbum, buildPhoto } from "@jeswr/solid-photos";
import { expect, type Page, type TestInfo, test } from "@playwright/test";
import type { Quad } from "@rdfjs/types";
import { Writer } from "n3";
import { scenes } from "../../test/photos-scenes";
import { seedDemoSession } from "../demo-session";

// AUTHORED-BY Codex GPT-6.1-Sol
/** One existing WebP's VP8 keyframe muxed into a two-second WebM; no binary fixture or codec dependency. */
function tinyVideo(): Buffer {
  const element = (id: number[], payload: Buffer) => {
    let width = 1;
    while (payload.length >= 2 ** (7 * width) - 1) width++;
    const size = Buffer.alloc(width);
    let remaining = payload.length;
    for (let index = width - 1; index >= 0; index--) {
      size[index] = remaining & 255;
      remaining = Math.floor(remaining / 256);
    }
    size[0] = (size[0] ?? 0) | (1 << (8 - width));
    return Buffer.concat([Buffer.from(id), size, payload]);
  };
  const uint = (id: number[], value: number) => {
    const bytes = Buffer.alloc(value > 255 ? 4 : 1);
    bytes.writeUIntBE(value, 0, bytes.length);
    return element(id, bytes);
  };
  const string = (id: number[], value: string) => element(id, Buffer.from(value));
  const webp = Buffer.from(scenes[0][1], "base64");
  expect(webp.toString("ascii", 12, 16)).toBe("VP8 ");
  const frame = webp.subarray(20, 20 + webp.readUInt32LE(16));
  const header = element(
    [0x1a, 0x45, 0xdf, 0xa3],
    Buffer.concat([
      uint([0x42, 0x86], 1),
      uint([0x42, 0xf7], 1),
      uint([0x42, 0xf2], 4),
      uint([0x42, 0xf3], 8),
      string([0x42, 0x82], "webm"),
      uint([0x42, 0x87], 2),
      uint([0x42, 0x85], 2),
    ]),
  );
  const duration = Buffer.alloc(8);
  duration.writeDoubleBE(2000);
  const info = element(
    [0x15, 0x49, 0xa9, 0x66],
    Buffer.concat([
      uint([0x2a, 0xd7, 0xb1], 1000000),
      element([0x44, 0x89], duration),
      string([0x4d, 0x80], "Solid Suite"),
      string([0x57, 0x41], "Solid Suite"),
    ]),
  );
  const tracks = element(
    [0x16, 0x54, 0xae, 0x6b],
    element(
      [0xae],
      Buffer.concat([
        uint([0xd7], 1),
        uint([0x73, 0xc5], 1),
        uint([0x83], 1),
        string([0x86], "V_VP8"),
        element([0xe0], Buffer.concat([uint([0xb0], 160), uint([0xba], 100)])),
      ]),
    ),
  );
  const cluster = element(
    [0x1f, 0x43, 0xb6, 0x75],
    Buffer.concat([
      uint([0xe7], 0),
      element([0xa3], Buffer.concat([Buffer.from([0x81, 0, 0, 0x80]), frame])),
      element([0xa3], Buffer.concat([Buffer.from([0x81, 3, 232, 0x80]), frame])),
    ]),
  );
  return Buffer.concat([
    header,
    element([0x18, 0x53, 0x80, 0x67], Buffer.concat([info, tracks, cluster])),
  ]);
}

test.use({ locale: "en" });
test.beforeEach(async ({ page }) => {
  // Real app routes sit behind the shell session guard; remember the demo account.
  await seedDemoSession(page);
  await page.route("**/__drive-test-reset", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: "<!doctype html><title>Reset demo pod</title>",
    }),
  );
  await page.goto("/__drive-test-reset");
  await page.evaluate(async () => {
    localStorage.clear();
    sessionStorage.clear();
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.deleteDatabase("solid-suite-demo");
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error("Demo pod database deletion blocked"));
    });
  });
  await page.unroute("**/__drive-test-reset");
});

// AUTHORED-BY Codex GPT-6.1-Sol
test("plays the demo video and an uploaded one, and keeps videos in collections", async ({
  page,
}, info) => {
  await page.goto("/photos");
  await holds(page, 30);
  const demo = page.getByRole("link", { name: /^Open Evening at the harbour, video, 0:08/ });
  await expect(demo.locator(".pho-video-badge")).toHaveText("0:08");
  await demo.click();
  let viewer = page.getByRole("dialog", { name: "Evening at the harbour", exact: true });
  await expect
    .poll(() => viewer.locator("video").evaluate((node: HTMLVideoElement) => node.readyState))
    .toBeGreaterThanOrEqual(2);
  await expect(viewer.getByRole("button", { name: "Zoom in", exact: true })).toHaveCount(0);
  await viewer.getByRole("button", { name: "Close photo", exact: true }).click();
  await page.getByRole("button", { name: "Upload", exact: true }).click();
  await page
    .getByRole("menuitemcheckbox", { name: "Remove location from uploads", exact: true })
    .click();
  await page.keyboard.press("Escape");
  await page.getByLabel("Upload photos and videos", { exact: true }).setInputFiles({
    name: "Lake clip.webm",
    mimeType: "video/webm",
    buffer: tinyVideo(),
  });
  const tile = page.getByRole("link", { name: /^Open Lake clip.webm, video, 0:02/ });
  await expect(tile).toBeVisible();
  await expect(tile.locator(".pho-video-badge")).toHaveText("0:02");
  await saved(page);
  await page.getByRole("button", { name: "Dismiss", exact: true }).click();
  await tile.focus();
  await page.keyboard.press("Enter");
  viewer = page.getByRole("dialog", { name: "Lake clip.webm", exact: true });
  const video = viewer.locator("video");
  await expect(video).toHaveAttribute("controls", "");
  await expect(video).toHaveAttribute("playsinline", "");
  await expect(video).toHaveAttribute("poster", /^blob:/);
  await expect
    .poll(() => video.evaluate((node: HTMLVideoElement) => node.readyState))
    .toBeGreaterThanOrEqual(2);
  await video.evaluate((node: HTMLVideoElement) => node.play());
  await expect.poll(() => video.evaluate((node: HTMLVideoElement) => node.paused)).toBe(false);
  await viewer.getByRole("button", { name: "Show information", exact: true }).click();
  await expect(viewer.getByText(/^0:02 · 160 × 100/)).toBeVisible();
  await viewer.getByRole("button", { name: "Favourite", exact: true }).click();
  await saved(page);
  await capture(page, info, "video-playback");
  await viewer.getByRole("button", { name: "Close photo", exact: true }).click();
  await navigate(page, "Favourites");
  await expect(page.getByRole("link", { name: /^Open Lake clip.webm, video, 0:02/ })).toBeVisible();
  await page.goto("/photos/search?q=videos");
  await expect(opens(page)).toHaveCount(2);
  await capture(page, info, "video-search");
});
async function capture(page: Page, info: TestInfo, screen: string) {
  await expect(page).toHaveTitle(/Photos/);
  await page.evaluate(() => document.fonts.ready);
  await expect(page.locator(".pho-page [role=status][aria-busy=true]")).toHaveCount(0);
  const violations = (
    await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze()
  ).violations;
  expect(violations).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(
    await page
      .locator(".pho-page")
      .evaluateAll((elements) =>
        elements.every((element) => element.scrollWidth <= element.clientWidth),
      ),
  ).toBe(true);
  const directory = resolve("../../artifacts/screens/photos");
  await mkdir(directory, { recursive: true });
  await page.screenshot({
    path: resolve(directory, `${info.project.name}-${screen}.png`),
    fullPage: true,
  });
}
async function navigate(page: Page, name: string) {
  if ((page.viewportSize()?.width ?? 1280) < 1024) {
    await page.getByRole("button", { name: "Toggle sidebar", exact: true }).click();
    await page
      .getByRole("dialog", { name: "Photos navigation", exact: true })
      .getByRole("link", { name: new RegExp(`^${name}`) })
      .click();
    await expect(page.getByRole("dialog", { name: "Photos navigation", exact: true })).toBeHidden();
  } else
    await page
      .getByRole("navigation", { name: "Photos", exact: true })
      .getByRole("link", { name: new RegExp(`^${name}`) })
      .click();
  await expect(page.getByRole("heading", { level: 1, name, exact: true })).toBeVisible();
}
/** The photos on the page. Only those near the window are drawn, so a long page counts its total. */
const opens = (page: Page) => page.locator(".pho-page a[data-photo-ref]");
const total = (page: Page) => page.locator(".pho-page .pho-grid");
async function holds(page: Page, count: number) {
  // The demo puts its sample photos there first, which takes a busy machine longer.
  await expect(total(page)).toHaveAttribute("data-count", String(count), { timeout: 30_000 });
}
async function saved(page: Page) {
  await expect(page.locator(".pho-save-status")).not.toHaveText(/^(Saving|Deleting|Restoring)/);
}

test("upload, keyboard lightbox, undo, albums, reorder, cover, favourites and trash persist", async ({
  page,
}, info) => {
  test.setTimeout(180_000);
  const remoteRequests: string[] = [];
  page.on("request", (request) => {
    if (/^https?:/.test(request.url()) && !request.url().startsWith("http://127.0.0.1:"))
      remoteRequests.push(request.url());
  });
  await page.goto("/photos");
  await holds(page, 30);
  const uploadButton = page.getByRole("button", { name: "Upload", exact: true });
  await expect(uploadButton).toHaveCount(1);
  await uploadButton.click();
  await expect(page.getByRole("menuitem", { name: "Upload files", exact: true })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Upload folder", exact: true })).toBeVisible();
  await expect(
    page.getByRole("menuitemcheckbox", { name: "Remove location from uploads", exact: true }),
  ).toBeChecked();
  await page.keyboard.press("Escape");
  await expect(uploadButton).toBeFocused();
  await page.getByLabel("Upload photos and videos", { exact: true }).setInputFiles(
    [1, 2, 3].map((n) => ({
      name: `Upload ${n}.png`,
      mimeType: "image/png",
      buffer: Buffer.from((scenes[n % scenes.length] ?? scenes[0])[0], "base64"),
    })),
  );
  await holds(page, 33);
  await saved(page);
  await page.getByRole("button", { name: "Dismiss", exact: true }).click();
  await expect(page.getByRole("link", { name: /^Open Upload/ })).toHaveCount(3);
  if ((page.viewportSize()?.width ?? 0) >= 700)
    await expect(page.getByRole("heading", { level: 3 }).first()).toContainText("Today");
  await capture(page, info, "timeline");
  await page.keyboard.press("Tab");
  await page.getByRole("link", { name: /^Open Upload 3\.png/ }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog", { name: "Upload 3.png", exact: true })).toBeVisible();
  await page.keyboard.press("ArrowRight");
  const lightbox = page.getByRole("dialog", { name: "Upload 2.png", exact: true });
  await expect(lightbox).toBeVisible();
  await lightbox.getByRole("button", { name: "Show information", exact: true }).click();
  await expect(lightbox.getByRole("button", { name: "Change date", exact: true })).toBeVisible();
  await expect(lightbox.getByRole("img", { name: "Upload 2.png", exact: true })).toBeVisible();
  await lightbox.getByRole("button", { name: "Zoom in", exact: true }).click();
  await expect(lightbox.getByRole("button", { name: "Reset zoom", exact: true })).toHaveText(
    "150%",
  );
  await lightbox.getByRole("button", { name: "Reset zoom", exact: true }).click();
  await capture(page, info, "lightbox");
  await lightbox.getByRole("button", { name: "Delete", exact: true }).click();
  // The next photo takes its place, and the move can be undone from there.
  await expect(page.getByRole("dialog", { name: "Upload 1.png", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await page.getByRole("button", { name: "Close photo", exact: true }).click();
  await expect(page.getByRole("link", { name: /^Open Upload 2\.png/ })).toBeVisible();
  await navigate(page, "Albums");
  await page.getByRole("button", { name: "New album", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "New album", exact: true });
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(page.getByRole("button", { name: "New album", exact: true })).toBeFocused();
  await page.getByRole("button", { name: "New album", exact: true }).click();
  await dialog.getByLabel("Album name", { exact: true }).fill("Weekend");
  await dialog.getByRole("button", { name: "Create album", exact: true }).click();
  await expect(dialog).toBeHidden();
  await saved(page);
  await capture(page, info, "albums");
  // A new album opens at once, ready for its photos.
  await expect(page.getByRole("heading", { name: "Weekend", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Add photos", exact: true }).first().click();
  const picker = page.getByRole("dialog", { name: "Add photos to Weekend", exact: true });
  await picker.getByRole("checkbox", { name: "Select Upload 1.png", exact: true }).check();
  await picker.getByRole("checkbox", { name: "Select Upload 2.png", exact: true }).check();
  await picker.getByRole("button", { name: "Add 2 items", exact: true }).click();
  await expect(picker).toBeHidden();
  await saved(page);
  await expect(page.getByRole("button", { name: "Add photos", exact: true })).toBeFocused();
  await expect(opens(page)).toHaveCount(2);
  // Member order follows the explicit picker selection, independent of timeline dates.
  await expect(opens(page).first()).toHaveAttribute("data-photo-ref", /.+/);
  await page.getByRole("link", { name: /^Open Upload 1\.png/ }).focus();
  await page.keyboard.press("Alt+ArrowDown");
  await saved(page);
  await expect(opens(page).first()).toHaveAttribute("aria-label", /^Open Upload 2\.png/);
  await page.reload();
  await expect(opens(page).first()).toHaveAttribute("aria-label", /^Open Upload 2\.png/);
  // Dropping the second member onto itself must leave the saved order unchanged.
  const self = page
    .locator(".pho-tile")
    .filter({ has: page.getByRole("link", { name: /^Open Upload 1\.png/ }) });
  const transfer = await page.evaluateHandle(() => new DataTransfer());
  await self.dispatchEvent("dragstart", { dataTransfer: transfer });
  await self.dispatchEvent("drop", { dataTransfer: transfer });
  await self.dispatchEvent("dragend", { dataTransfer: transfer });
  await saved(page);
  await expect(opens(page).first()).toHaveAttribute("aria-label", /^Open Upload 2\.png/);
  const chosenThumbnail = await page
    .getByRole("link", { name: /^Open Upload 1\.png/ })
    .locator("img")
    .evaluate(async (image: HTMLImageElement) =>
      Array.from(new Uint8Array(await (await fetch(image.src)).arrayBuffer())),
    );
  const albumUrl = page.url();
  await page.getByRole("button", { name: "Actions for Upload 1.png", exact: true }).click();
  await page.getByRole("menuitem", { name: "Set as cover", exact: true }).click();
  await saved(page);
  await capture(page, info, "album");
  await navigate(page, "Albums");
  await page.reload();
  const card = page.getByRole("link", { name: /^Weekend 2 photos/ });
  const coverImage = card.locator("img");
  await expect(coverImage).toHaveAttribute("alt", "");
  await expect(coverImage).toBeVisible();
  expect(
    await coverImage.evaluate(async (image: HTMLImageElement) =>
      Array.from(new Uint8Array(await (await fetch(image.src)).arrayBuffer())),
    ),
  ).toEqual(chosenThumbnail);
  await page.goto(albumUrl);
  await expect(opens(page)).toHaveCount(2);
  await page.getByRole("link", { name: /^Open Upload 1\.png/ }).click();
  const favouriteBox = page.getByRole("dialog", { name: "Upload 1.png", exact: true });
  await favouriteBox.getByRole("button", { name: "Favourite", exact: true }).click();
  await saved(page);
  await favouriteBox.getByRole("button", { name: "Close photo", exact: true }).click();
  await expect(page.getByRole("link", { name: /^Open Upload 1\.png/ })).toBeFocused();
  await navigate(page, "Favourites");
  await page.reload();
  await expect(page.getByRole("link", { name: /^Open Upload 1\.png/ })).toBeVisible();
  await capture(page, info, "favourites");
  await page.getByRole("link", { name: /^Open Upload 1\.png/ }).click();
  await page
    .getByRole("dialog", { name: "Upload 1.png", exact: true })
    .getByRole("button", { name: "Delete", exact: true })
    .click();
  // The viewer moves on to the demo's next favourite.
  await expect(page.getByRole("dialog", { name: "Upload 1.png", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Close photo", exact: true }).click();
  await saved(page);
  await navigate(page, "Trash");
  await page.reload();
  const trashCard = page.locator(".pho-trash-card").first();
  await expect(trashCard).toBeVisible();
  for (const name of ["Restore", "Delete forever"]) {
    const button = trashCard.getByRole("button", { name, exact: true });
    await expect(button).toBeVisible();
    await expect(button).toBeInViewport({ ratio: 1 });
    // Visibility alone does not detect clipped controls inside overflow:hidden.
    expect(
      await button.evaluate((element) => {
        const card = element.closest(".pho-trash-card");
        if (!card) return false;
        const bounds = card.getBoundingClientRect();
        const rect = element.getBoundingClientRect();
        return (
          rect.top >= bounds.top &&
          rect.bottom <= bounds.bottom &&
          rect.left >= bounds.left &&
          rect.right <= bounds.right &&
          element.contains(
            document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2),
          )
        );
      }),
    ).toBe(true);
  }
  await capture(page, info, "trash");
  await page.getByRole("button", { name: "Restore", exact: true }).click();
  await saved(page);
  await expect(page.getByRole("heading", { name: "Trash is empty", exact: true })).toBeVisible();
  await navigate(page, "Favourites");
  await page.reload();
  await expect(page.getByRole("link", { name: /^Open Upload 1\.png/ })).toBeVisible();
  expect(remoteRequests).toEqual([]);
});

test.describe("browser locale", () => {
  test.use({ locale: "en-GB" });
  test("formats dates in the browser's language and remembers this day in earlier years", async ({
    page,
  }) => {
    await page.clock.setFixedTime(new Date("2026-11-01T12:00:00Z"));
    await page.goto("/photos");
    await holds(page, 30);
    await expect(
      page.getByRole("heading", { level: 2, name: "October", exact: true }),
    ).toBeVisible();
    await expect(page.getByRole("link", { name: /1 year ago/ })).toBeVisible();
    await expect(page.getByRole("link", { name: /Saturday,? 31 October 2026$/ })).toBeVisible();
  });
});

test("search, selection, direct lightbox reload and album deletion keep originals", async ({
  page,
}, info) => {
  await page.goto("/photos");
  await holds(page, 30);
  const search = page.getByRole("combobox", { name: "Search in Photos", exact: true });
  const opener = page.getByRole("button", { name: "Search in Photos", exact: true });
  // Search is behind a button on phones.
  if (await opener.isVisible()) await opener.click();
  const longName = "W".repeat(100);
  await search.fill(longName);
  await search.press("Enter");
  await expect(
    page.getByRole("heading", { level: 1, name: `“${longName}”`, exact: true }),
  ).toBeVisible();
  await capture(page, info, "search-long-term");
  if (await opener.isVisible()) await opener.click();
  await search.fill("Ghent trip");
  await search.press("Enter");
  await holds(page, 8);
  expect(
    (await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze())
      .violations,
  ).toEqual([]);
  await opens(page).first().focus();
  await page.keyboard.press(" ");
  await expect(page.getByText("1 selected", { exact: true })).toBeVisible();
  await page.keyboard.press("Shift+ArrowRight");
  await expect(page.getByText("2 selected", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByText("2 selected", { exact: true })).toBeHidden();
  await opens(page).first().press("Enter");
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.getByRole("button", { name: "Close photo", exact: true }).click();
  await navigate(page, "Albums");
  await page.getByRole("link", { name: /Ghent trip/ }).click();
  const options = page.getByRole("button", { name: "Album options", exact: true });
  const choose = async (name: string) => {
    await options.click();
    await page.getByRole("menuitem", { name, exact: true }).click();
  };
  await choose("Edit name and description");
  const details = page.getByRole("dialog", { name: "Edit album", exact: true });
  await expect(details.getByLabel("Album name", { exact: true })).toBeFocused();
  await details.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(options).toBeFocused();
  await choose("Edit name and description");
  await details.getByLabel("Album name", { exact: true }).fill(longName);
  await details.getByLabel("Description").fill("Three days by the water");
  expect(
    (await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze())
      .violations,
  ).toEqual([]);
  await details.getByRole("button", { name: "Save", exact: true }).click();
  await expect(details).toBeHidden();
  await saved(page);
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: longName, exact: true })).toBeVisible();
  await expect(page.getByText("Three days by the water", { exact: true })).toBeVisible();
  await capture(page, info, "album-long-name");
  await choose("Delete album");
  // Nobody else can open it, so it goes at once and can be brought back.
  await expect(page.getByRole("heading", { level: 1, name: "Albums", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: longName })).toHaveCount(0);
  await page
    .getByRole("listitem")
    .filter({ hasText: `Deleted “${longName}”` })
    .getByRole("button", { name: "Undo", exact: true })
    .click();
  await expect(page.getByRole("link", { name: longName })).toBeVisible();
  await saved(page);
  await navigate(page, "Photos");
  await holds(page, 30);
});

// AUTHORED-BY Claude Opus 5.5
test("storage lists the largest photos and deleting one moves its space to the trash", async ({
  page,
}, info) => {
  await page.goto("/photos");
  await holds(page, 30);
  await navigate(page, "Storage");
  const largest = page.getByRole("region", { name: "Largest photos and videos", exact: true });
  const rows = largest.getByRole("listitem");
  // The list shows the 25 largest.
  await expect(rows).toHaveCount(25);
  const summary = page.getByRole("region", { name: "Storage summary", exact: true });
  await expect(summary.getByText(/· 30 items$/)).toBeVisible();
  await expect(summary.getByText(/· 0 items$/)).toBeVisible();
  await expect(page.getByText(/Couldn't measure/)).toHaveCount(0);
  const sizes = await largest.locator(".pho-storage-size").allTextContents();
  const bytes = (text: string) => {
    const [value = "0", unit = "B"] = text.split(/\s+/);
    return Number(value) * ({ B: 1, KB: 1e3, MB: 1e6 }[unit] ?? 1);
  };
  expect(sizes.every((size) => bytes(size) > 0)).toBe(true);
  expect(sizes.map(bytes)).toEqual([...sizes.map(bytes)].sort((a, b) => b - a));
  await capture(page, info, "storage");
  const first = rows.first();
  const name = (await first.locator(".pho-storage-name > span").first().textContent()) ?? "";
  const secondName =
    (await rows.nth(1).locator(".pho-storage-name > span").first().textContent()) ?? "";
  await first.getByRole("button", { name: `Delete ${name}`, exact: true }).focus();
  await page.keyboard.press("Enter");
  await saved(page);
  await expect(rows).toHaveCount(25);
  await expect(rows.first().locator(".pho-storage-name > span").first()).toHaveText(secondName);
  // Keyboard focus stays in the list on the row that took the trashed row's place.
  await expect(
    page.getByRole("button", { name: `Delete ${secondName}`, exact: true }),
  ).toBeFocused();
  await expect(summary.getByText(/· 1 item · Review trash$/)).toBeVisible();
  await summary.getByRole("link", { name: "Review trash", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Trash", exact: true })).toBeVisible();
  await expect(page.locator(".pho-trash-card")).toHaveCount(1);
});

test("storage still shows trash space when every photo is in the trash", async ({ page }) => {
  await page.goto("/photos");
  await holds(page, 30);
  await navigate(page, "Storage");
  const rows = page
    .getByRole("region", { name: "Largest photos and videos", exact: true })
    .getByRole("listitem");
  for (let left = 30; left > 0; left--) {
    await expect(rows).toHaveCount(Math.min(25, left));
    await rows
      .first()
      .getByRole("button", { name: /^Delete / })
      .click();
    await saved(page);
  }
  await expect(
    page.getByText("No photos or videos in your pod yet", { exact: true }),
  ).toBeVisible();
  const summary = page.getByRole("region", { name: "Storage summary", exact: true });
  await expect(summary.getByText(/· 30 items · Review trash$/)).toBeVisible();
  await page.reload();
  await expect(summary.getByText(/· 30 items · Review trash$/)).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: "Storage", exact: true })).toBeVisible();
});

// AUTHORED-BY Claude Opus 5.5
test("imports a Google Takeout folder with sidecar dates and album folders", async ({
  page,
}, info) => {
  test.setTimeout(120_000);
  const root = info.outputPath("Google Photos");
  const png = (n: number) => Buffer.from((scenes[n] ?? scenes[0])[0], "base64");
  const sidecar = (title: string, description: string) =>
    JSON.stringify({
      title,
      description,
      photoTakenTime: { timestamp: "1556704800" },
      geoData: { latitude: 38.72, longitude: -9.14 },
    });
  const files: [string, string | Buffer][] = [
    ["Photos from 2019/Beach.png", png(1)],
    ["Photos from 2019/Beach.png.json", sidecar("Beach.png", "Beach day")],
    ["Photos from 2019/clip.mp4", "not really a video"],
    ["Lisbon/Beach.png", png(1)],
    ["Lisbon/Tram.png", png(2)],
    ["Lisbon/Tram.png.supplemental-metadata.json", sidecar("Tram.png", "")],
    ["Lisbon/metadata.json", JSON.stringify({ title: "Lisbon" })],
    ["Trash/Deleted.png", png(3)],
    // Location can't be removed from HEIC in the browser, so it is reported, not retried.
    ["Photos from 2019/IMG_9.HEIC", "not really a HEIC"],
  ];
  for (const [path, body] of files) {
    await mkdir(resolve(root, path, ".."), { recursive: true });
    await writeFile(resolve(root, path), body);
  }
  await page.goto("/photos");
  await holds(page, 30);
  await page.getByRole("button", { name: "Upload", exact: true }).click();
  await page.getByRole("menuitem", { name: "Import from Google Takeout", exact: true }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Import from Google Takeout", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("checkbox", {
      name: "Remove location from imported photos and videos",
      exact: true,
    }),
  ).toBeChecked();
  // Desktop Chrome confirms a folder in a dialog that a window under 400px wide has no room for,
  // on any page, and then takes it as cancelled. Only the choice itself needs the width.
  const size = page.viewportSize() ?? { width: 1280, height: 900 };
  await page.setViewportSize({ ...size, width: Math.max(size.width, 480) });
  await page
    .locator(".pho-takeout-pick")
    .getByLabel("Choose folder", { exact: true })
    .setInputFiles(root);
  await page.setViewportSize(size);
  const panel = page.locator(".pho-takeout-panel");
  await expect(panel.getByRole("heading", { name: "Ready to import" })).toBeFocused();
  for (const [label, value] of [
    ["Photos and videos", "4"],
    ["With dates, places or captions from Takeout", "2"],
    ["Albums", "1"],
  ] as const)
    await expect(
      panel.locator("div", { has: page.getByText(label, { exact: true }) }).locator("dd"),
    ).toHaveText(value);
  await expect(panel).toContainText(
    "1 copy of items that are also in an album will be imported once.",
  );
  await expect(panel).toContainText("1 video included in this import.");
  await expect(panel).toContainText("1 deleted item from the Google Photos bin will be left out.");
  await capture(page, info, "takeout-preview");
  await page.getByRole("button", { name: "Import 4 items", exact: true }).click();
  await expect(panel.getByRole("heading", { name: "Import finished" })).toBeFocused({
    timeout: 60_000,
  });
  await expect(panel).toContainText("Imported 2 items into 1 album.");
  await panel.getByText("2 items couldn't be imported", { exact: true }).click();
  await expect(panel).toContainText("IMG_9.HEIC: Location can't be removed from this format here.");
  await expect(panel.getByRole("button", { name: /^Retry/ })).toHaveCount(0);
  await capture(page, info, "takeout-done");
  await page.getByRole("link", { name: "View photos and videos", exact: true }).click();
  await holds(page, 32);
  await opens(page).first().focus();
  await page.keyboard.press("End");
  await expect(page.getByRole("link", { name: /^Open Beach\.png/ })).toBeVisible();
  await navigate(page, "Albums");
  await page.getByRole("link", { name: /Lisbon/ }).click();
  await expect(opens(page)).toHaveCount(2);
});

// AUTHORED-BY Claude Opus 5.6
const encodeRef = (url: string) => Buffer.from(url).toString("base64url");
const CAROL = "https://carol.demo.pod/profile/card#me";
/** The dialog shows her name once her profile has been read. */
const CAROL_SHOWN = /^(Carol Wilder|https:\/\/carol\.demo\.pod\/profile\/card#me)$/;
const ALICE = "https://alice.demo.pod/";

test("a long timeline draws only what is near the window and can be jumped through by date", async ({
  page,
}) => {
  await page.setViewportSize({ width: page.viewportSize()?.width ?? 1280, height: 420 });
  await page.goto("/photos");
  await holds(page, 30);
  const drawn = await opens(page).count();
  expect(drawn).toBeLessThan(30);
  const slider = page.getByRole("slider", { name: "Jump to a month", exact: true });
  await slider.focus();
  await page.keyboard.press("End");
  await expect(slider).toHaveAttribute("aria-valuetext", /2025$/);
  await expect(page.getByRole("link", { name: /^Open Fog in the park/ })).toBeInViewport();
  await page.keyboard.press("Home");
  await expect(page.getByRole("link", { name: /^Open Cat on the bed/ })).toBeVisible();
  // The keyboard reaches photos that were not drawn when the page opened.
  await opens(page).first().focus();
  await page.keyboard.press("End");
  await expect(page.getByRole("link", { name: /^Open Fog in the park/ })).toBeFocused();
  await page.getByRole("radio", { name: "Small photos", exact: true }).click();
  await expect(page.getByRole("radio", { name: "Small photos", exact: true })).toBeChecked();
});

test("the viewer edits a caption, date and keywords, turns a photo and plays a slideshow", async ({
  page,
}, info) => {
  await page.goto("/photos");
  await page.getByRole("link", { name: /^Open Early walk/ }).click();
  const viewer = page.getByRole("dialog", { name: "Early walk", exact: true });
  await expect(viewer).toBeVisible();
  await page.keyboard.press("i");
  await expect(viewer.getByText(/Not recorded/)).toHaveCount(0);
  await viewer.getByLabel("Caption").fill("Mist until ten");
  await page.keyboard.press("Tab");
  await saved(page);
  await viewer.getByLabel("New keyword").fill("fog");
  await page.keyboard.press("Enter");
  await expect(viewer.getByRole("button", { name: "Remove fog", exact: true })).toBeVisible();
  await viewer.getByRole("button", { name: "Change date", exact: true }).click();
  await viewer.getByLabel("Date and time taken").fill("2024-02-03T07:15");
  await viewer.getByRole("button", { name: "Save", exact: true }).click();
  await saved(page);
  await expect(viewer.getByText(/February 3, 2024 at 7:15/).last()).toBeVisible();
  await expect(viewer.getByText(/^1024 × 759 · /)).toBeVisible();
  await viewer.getByRole("button", { name: "More actions", exact: true }).click();
  await page.getByRole("menuitem", { name: "Rotate", exact: true }).click();
  // Only how it is shown changes: the file keeps its bytes and its size.
  await expect(viewer.getByText(/^759 × 1024 · /)).toBeVisible();
  await saved(page);
  await capture(page, info, "viewer-details");
  await page.goto("/photos/search?q=mist%20fog%202024");
  await expect(opens(page)).toHaveCount(1);
  await page.goto(`/photos/a/${encodeRef(`${ALICE}photos/albums/ghent-trip.ttl`)}`);
  await page.getByRole("button", { name: "Album options", exact: true }).click();
  await page.getByRole("menuitem", { name: "Slideshow", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Belfry in Ghent", exact: true })).toBeVisible();
  await expect(page.getByRole("dialog", { name: "Coffee with Carol", exact: true })).toBeVisible({
    timeout: 15_000,
  });
  await page.mouse.move(300, 300);
  await page.getByRole("button", { name: "Pause slideshow", exact: true }).click();
});

test("sharing an album opens its photos too, and removing the person closes them", async ({
  page,
}, info) => {
  await page.goto(`/photos/a/${encodeRef(`${ALICE}photos/albums/ghent-trip.ttl`)}`);
  await page.getByRole("button", { name: "Share album", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: /^Share/ });
  await expect(dialog.getByText(/People can view and download the 8 photos/)).toBeVisible();
  await dialog.getByRole("combobox", { name: "Add people", exact: true }).fill(CAROL);
  await dialog.getByRole("button", { name: "Add", exact: true }).click();
  await expect(dialog.getByRole("listitem", { name: CAROL_SHOWN })).toBeVisible();
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  await expect(page.getByText("Shared with 1 person")).toBeVisible();
  await expect(page.locator(".pho-save-status")).not.toContainText("Updating who can open");
  await capture(page, info, "shared-album");
  // The list of albums says so too.
  const card = page.getByRole("link", { name: /^Ghent trip/ });
  await page.goto("/photos/albums");
  await expect(card).toContainText("Shared with 1 person");
  await card.click();
  // A photo in the album is now open to Carol, and one outside it is not.
  await opens(page).first().click();
  await page.getByRole("button", { name: "Share", exact: true }).click();
  await expect(dialog.getByRole("listitem", { name: CAROL_SHOWN })).toBeVisible();
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  await page.getByRole("button", { name: "Close photo", exact: true }).click();
  await page.getByRole("button", { name: "Share album", exact: true }).click();
  await dialog
    .getByRole("combobox", { name: /^Role for (Carol Wilder|https:\/\/carol\.demo\.pod\/)/ })
    .click();
  await page.getByRole("option", { name: /Remove/ }).click();
  await expect(dialog.getByRole("listitem", { name: CAROL_SHOWN })).toHaveCount(0);
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  await expect(page.getByText("Shared with 1 person")).toHaveCount(0);
  await expect(page.locator(".pho-save-status")).not.toContainText("Updating who can open");
  await opens(page).first().click();
  await page.getByRole("button", { name: "Share", exact: true }).click();
  await expect(dialog.getByText("Alice Wilder (you)")).toBeVisible();
  await expect(dialog.getByRole("listitem", { name: CAROL_SHOWN })).toHaveCount(0);
  await page.goto("/photos/albums");
  await expect(card).toBeVisible();
  await expect(card).not.toContainText("Shared");
});

test("deleting a shared album asks first and closes its photos to the person", async ({ page }) => {
  await page.goto(`/photos/a/${encodeRef(`${ALICE}photos/albums/ghent-trip.ttl`)}`);
  await opens(page).first().click();
  await expect(page.getByRole("button", { name: "Close photo", exact: true })).toBeVisible();
  const photo = page.url().replace(/\?.*$/, "");
  await page.getByRole("button", { name: "Close photo", exact: true }).click();
  await page.getByRole("button", { name: "Share album", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: /^Share/ });
  await dialog.getByRole("combobox", { name: "Add people", exact: true }).fill(CAROL);
  await dialog.getByRole("button", { name: "Add", exact: true }).click();
  await expect(dialog.getByRole("listitem", { name: CAROL_SHOWN })).toBeVisible();
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  await expect(page.locator(".pho-save-status")).not.toContainText("Updating who can open");
  const options = page.getByRole("button", { name: "Album options", exact: true });
  const remove = async () => {
    await options.click();
    await page.getByRole("menuitem", { name: "Delete album", exact: true }).click();
  };
  await remove();
  const confirm = page.getByRole("dialog", { name: /^Delete “/ });
  await expect(confirm).toContainText("Shared with 1 person");
  await confirm.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(options).toBeFocused();
  await remove();
  await confirm.getByRole("button", { name: "Delete album", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Albums", exact: true })).toBeVisible();
  await expect(page.locator(".pho-save-status")).not.toContainText("Updating who can open");
  await page.goto(photo);
  await page.getByRole("button", { name: "Share", exact: true }).click();
  await expect(dialog.getByText("Alice Wilder (you)")).toBeVisible();
  await expect(dialog.getByRole("listitem", { name: CAROL_SHOWN })).toHaveCount(0);
});

test("someone who opens a shared album sees its photos, what is missing, and can keep copies", async ({
  page,
}, info) => {
  const carol = "https://carol.example/photos/";
  const png = Buffer.from(scenes[1][0], "base64");
  const turtle = (dataset: Iterable<Quad>) => ({
    contentType: "text/turtle",
    headers: { "access-control-allow-origin": "*", "access-control-expose-headers": "*" },
    body: new Writer().quadsToString([...dataset]),
  });
  const album = `${carol}albums/picnic.ttl`;
  const asked: string[] = [];
  await page.route("https://carol.example/**", (route) => {
    const url = route.request().url();
    asked.push(url);
    if (url === album)
      return route.fulfill(
        turtle(
          buildAlbum(album, {
            name: "Picnic by the lake",
            members: [`${carol}items/a.ttl#it`, `${carol}items/b.ttl#it`],
          }),
        ),
      );
    if (url === `${carol}items/a.ttl`)
      return route.fulfill(
        turtle(
          buildPhoto(url, {
            name: "Blanket",
            contentUrl: `${carol}originals/a.png`,
            keywords: [],
            exif: {},
          }),
        ),
      );
    if (url === `${carol}originals/a.png`)
      return route.fulfill({
        contentType: "image/png",
        headers: { "access-control-allow-origin": "*" },
        body: png,
      });
    return route.fulfill({ status: 403, headers: { "access-control-allow-origin": "*" } });
  });
  await page.goto(`/photos/a/${encodeRef(album)}`);
  // Nothing is asked of the other server until the person agrees.
  await expect(page.getByText(/carol\.example, which will see/)).toBeVisible();
  expect(asked).toEqual([]);
  await page.getByRole("button", { name: "Open album", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Picnic by the lake" })).toBeVisible();
  await expect(page.getByText(/1 photo in this album couldn't be opened/)).toBeVisible();
  await capture(page, info, "recipient-album");
  await page.getByRole("link", { name: /^Open Blanket/ }).click();
  const viewer = page.getByRole("dialog", { name: "Blanket", exact: true });
  await expect(viewer.getByRole("button", { name: "Delete", exact: true })).toHaveCount(0);
  await viewer.getByRole("button", { name: "Save to my photos", exact: true }).click();
  await viewer.getByRole("button", { name: "Close photo", exact: true }).click();
  await expect(page.getByText("1 uploaded", { exact: true }).first()).toBeVisible();
  await page.goto(`/photos/a/${encodeRef(`${carol}albums/private.ttl`)}`);
  await page.getByRole("button", { name: "Open album", exact: true }).click();
  await expect(page.getByRole("heading", { name: "You can't open this album" })).toBeVisible();
});

test("places groups photos by where they were taken without asking a map server", async ({
  page,
}, info) => {
  const outside: string[] = [];
  page.on("request", (request) => {
    if (/^https?:/.test(request.url()) && !request.url().startsWith("http://127.0.0.1:"))
      outside.push(request.url());
  });
  await page.goto("/photos/places");
  await expect(page.getByRole("link", { name: /^Ghent/ })).toContainText("8 photos", {
    timeout: 30_000,
  });
  await capture(page, info, "places");
  await page.getByRole("link", { name: /^Ghent/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Ghent", exact: true })).toBeVisible();
  await holds(page, 8);
  expect(outside).toEqual([]);
});

test("search suggests months, places, keywords and types that find something", async ({
  page,
}, info) => {
  await page.goto("/photos/search");
  await expect(page.getByRole("link", { name: "Ghent", exact: true })).toBeVisible({
    timeout: 30_000,
  });
  await capture(page, info, "search-suggestions");
  await page.getByRole("link", { name: "Ghent", exact: true }).click();
  await holds(page, 8);
  await opens(page).first().click();
  await page.keyboard.press("ArrowRight");
  await page.getByRole("button", { name: "Close photo", exact: true }).click();
  await expect(page).toHaveURL(/search\?q=Ghent$/);
});
