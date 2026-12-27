// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
// Deleting offers Undo right away and a recoverable copy for 30 days.
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { DEMO_ROOT } from "../../src/lib/demo-pod/constants";
import { seedDemoSession } from "../demo-session";

test.use({ locale: "en" });
test.beforeEach(async ({ page }) => {
  await seedDemoSession(page);
});
const rows = (page: Page) => page.locator(".mus-row");
const titles = (page: Page) => rows(page).locator(".mus-track-name strong").allTextContents();
const heading = (page: Page, name: string) =>
  page.getByRole("heading", { level: 1, name, exact: true });
const undo = (page: Page) => page.getByRole("button", { name: "Undo", exact: true });
async function choose(page: Page, menu: string, entry: string) {
  await page.getByRole("button", { name: `More actions for ${menu}`, exact: true }).click();
  await page.getByRole("menuitem", { name: entry, exact: true }).click();
}
/** The audio files in the demo pod. */
const files = (page: Page) =>
  page.evaluate(async (url) => {
    const response = await window.__suiteDemoPod?.fetch(url, {
      headers: { accept: "text/turtle" },
    });
    return response?.ok ? [...(await response.text()).matchAll(/[\w-]+\.(?:wav|mp3)/gu)].length : 0;
  }, `${DEMO_ROOT}music/files/`);
async function openAlbum(page: Page, title: string) {
  await page.goto("/music/albums");
  await page
    .locator(".mus-content")
    .getByRole("link", { name: new RegExp(title, "u") })
    .first()
    .click({ timeout: 30_000 });
  await expect(heading(page, title)).toBeVisible();
}

test("a deleted album comes back with Undo as it was, also in playlists and Liked songs", async ({
  page,
}) => {
  test.slow();
  await openAlbum(page, "Soft Horizons");
  await expect(rows(page).first()).toBeVisible();
  const album = await titles(page);
  const cover = await page
    .locator(".mus-hero img")
    .first()
    .getAttribute("src")
    .catch(() => null);
  await page.goto("/music/liked");
  await expect(heading(page, "Liked songs")).toBeVisible();
  await expect(rows(page).first()).toBeVisible();
  const liked = await titles(page);
  await page.goto("/music/playlists");
  const lists = page.locator(".mus-content").getByRole("list", { name: "Your playlists" });
  await expect(lists.getByRole("link").first()).toBeVisible();
  const playlists = await lists.getByRole("listitem").allTextContents();

  await openAlbum(page, "Soft Horizons");
  await choose(page, "Soft Horizons", "Delete");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page).toHaveURL(/\/music\/albums$/u);
  await expect(page.getByText("Deleted “Soft Horizons”").first()).toBeVisible();
  const albums = page.locator(".mus-content").getByRole("link", { name: /Soft Horizons/u });
  await expect(albums).toHaveCount(0);
  await undo(page).click();
  await expect(albums.first()).toBeVisible({ timeout: 15_000 });
  await expect(page.locator(".mus-save")).toBeHidden({ timeout: 15_000 });

  await openAlbum(page, "Soft Horizons");
  await expect.poll(() => titles(page)).toEqual(album);
  if (cover?.startsWith("http"))
    await expect(page.locator(".mus-hero img").first()).toHaveAttribute("src", cover);
  await page.goto("/music/liked");
  await expect.poll(() => titles(page)).toEqual(liked);
  await page.goto("/music/playlists");
  await expect
    .poll(() => lists.getByRole("listitem").allTextContents(), { timeout: 15_000 })
    .toEqual(playlists);
});

test("a deleted song's file goes when Undo is over, or at a later visit", async ({ page }) => {
  test.slow();
  await page.goto("/music/tracks");
  await expect(rows(page).first()).toBeVisible({ timeout: 30_000 });
  const [first, second, third] = (await titles(page)) as [string, string, string];
  // By keyboard: it goes on from the song that takes its place.
  const more = (title: string) =>
    page.getByRole("button", { name: `More actions for ${title}`, exact: true });
  await more(first).focus();
  await page.keyboard.press("ArrowDown");
  await page.getByRole("menuitem", { name: "Delete", exact: true }).press("Enter");
  await expect(page.getByText(`Deleted “${first}”`).first()).toBeVisible();
  await expect(more(second)).toBeFocused();
  const violations = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
    .analyze();
  expect(violations.violations).toEqual([]);
  const pending = () =>
    page.evaluate(
      () =>
        Object.keys(localStorage).filter((key) => key.startsWith("music:deleted-files:")).length,
    );
  expect(await pending()).toBe(1);
  await page.mouse.move(0, 0);
  await expect(undo(page)).toHaveCount(0, { timeout: 20_000 });
  await expect.poll(pending, { timeout: 15_000 }).toBe(0);

  // The page closes while Undo is still offered.
  const before = await files(page);
  await choose(page, second, "Delete");
  await expect(page.getByText(`Deleted “${second}”`).first()).toBeVisible();
  await expect(page.locator(".mus-save")).toBeHidden();
  expect(await pending()).toBe(1);
  await page.goto("/drive");
  // As if some time had passed.
  await page.evaluate(() => {
    for (const key of Object.keys(localStorage))
      if (key.startsWith("music:deleted-files:"))
        localStorage.setItem(
          key,
          (localStorage.getItem(key) as string).replace(/"at":\d+/u, '"at":1'),
        );
  });
  await page.goto("/music/tracks");
  await expect(rows(page).first()).toContainText(third, { timeout: 30_000 });
  await expect.poll(pending, { timeout: 15_000 }).toBe(0);
  expect(await files(page)).toBeLessThanOrEqual(before);
  const sidebar = page.getByRole("button", { name: "Toggle sidebar", exact: true });
  if ((await sidebar.getAttribute("aria-expanded")) === "false") await sidebar.click();
  await page
    .getByRole("navigation", { name: "Music", exact: true })
    .getByRole("link", { name: "Trash", exact: true })
    .click();
  await expect(heading(page, "Trash")).toBeVisible();
  await expect(page.getByText(/stay here for 30 days/)).toBeVisible();
  await page.reload();
  const items = page.getByRole("list", { name: "Deleted music" });
  await expect(items.getByRole("listitem")).toHaveCount(2);
  await expect(items.getByText(/Restore by/)).toHaveCount(2);
  const check = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
    .analyze();
  expect(check.violations).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const restore = (title: string) =>
    items.getByRole("button", { name: `Restore ${title}`, exact: true });
  await restore(first).press("Enter");
  await expect(restore(second)).toBeFocused();
  await restore(second).press("Space");
  await expect(heading(page, "Trash")).toBeFocused();
  await expect(page.getByText("Trash is empty", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Browse songs", exact: true }).click();
  await expect.poll(async () => (await titles(page)).slice(0, 3)).toEqual([first, second, third]);
  expect(await files(page)).toBeGreaterThan(before);
  const restored = rows(page).first();
  if ((page.viewportSize()?.width ?? 0) < 768)
    await restored.locator(".mus-track-name strong").click();
  else await restored.dblclick();
  await expect(restored).toHaveAttribute("data-state", "playing");
  await expect
    .poll(() => page.evaluate(() => document.querySelector("audio")?.currentTime ?? 0))
    .toBeGreaterThan(0.2);
});

test("a smart playlist can be restored from Trash after leaving Music", async ({ page }) => {
  await page.goto("/music/playlists");
  await page.getByRole("button", { name: "New smart playlist", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "New smart playlist", exact: true });
  await dialog.getByLabel("Name", { exact: true }).fill("For a rainy day");
  await dialog.getByLabel("Subject of condition 1").selectOption("Album");
  await dialog.getByLabel("Value of condition 1").fill("After the Rain");
  await dialog.getByRole("button", { name: "Create playlist", exact: true }).click();
  await expect(heading(page, "For a rainy day")).toBeVisible();
  await expect(rows(page)).toHaveCount(5);
  const before = await titles(page);
  const address = page.url();
  await choose(page, "For a rainy day", "Delete");
  await expect(undo(page)).toBeVisible();
  await page.goto("/music/trash");
  const trash = page.getByRole("list", { name: "Deleted music" });
  await expect(trash.getByText(/Smart playlist/)).toBeVisible();
  await trash.getByRole("button", { name: "Restore For a rainy day" }).click();
  await expect(page.getByText("Trash is empty", { exact: true })).toBeVisible();
  await page.goto(address);
  await expect.poll(() => titles(page)).toEqual(before);
});

test("several chosen songs go together and come back together", async ({ page }) => {
  await page.goto("/music/tracks");
  await expect(rows(page).first()).toBeVisible({ timeout: 30_000 });
  const before = await titles(page);
  await choose(page, before[0] as string, "Select");
  await rows(page).nth(1).locator("strong").click();
  await page.getByRole("toolbar").getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.getByText("Deleted 2 songs").first()).toBeVisible();
  await expect.poll(() => titles(page)).toEqual(before.slice(2));
  await undo(page).click();
  await expect.poll(() => titles(page), { timeout: 15_000 }).toEqual(before);
});

test("? lists what the keyboard does in Music, and c makes a playlist", async ({ page }) => {
  await page.goto("/music");
  await expect(
    heading(page, "Home")
      .or(page.getByRole("heading", { level: 1 }))
      .first(),
  ).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByRole("button", { name: /^Play / }).first()).toBeVisible();
  await page.keyboard.press("?");
  const help = page.getByRole("dialog");
  for (const label of ["New playlist", "Play or pause", "Next song", "Previous song"])
    await expect(help.getByText(label, { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(help).toHaveCount(0);
  await page.keyboard.press("c");
  const dialog = page.getByRole("dialog", { name: "New playlist", exact: true });
  await expect(dialog.getByRole("textbox", { name: "Name" })).toBeFocused();
  await page.keyboard.type("Rainy afternoon");
  await page.keyboard.press("Enter");
  await expect(heading(page, "Rainy afternoon")).toBeVisible({ timeout: 15_000 });
});
