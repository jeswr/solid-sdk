// AUTHORED-BY Codex GPT-6
import { expect, type Page, test } from "@playwright/test";
import { Store, serializeMusic, Track } from "../../src/apps/music/lib/model";
import { S } from "../../src/apps/music/lib/model/vocab";
import { DEMO_ROOT } from "../../src/lib/demo-pod/constants";
import { collectionDemo, refuse } from "../collection-helpers";
import { seedDemoSession } from "../demo-session";

test.use({ locale: "en" });

/** Alongside the demo's 40 songs, eight albums with 250 tracks each. */
async function library(page: Page) {
  await seedDemoSession(page);
  await page.goto("/music/tracks");
  const rows = page.locator(".mus-row");
  await expect(rows.first()).toHaveAttribute("aria-setsize", "40", { timeout: 40_000 });
  const data = new Store();
  const music = `${DEMO_ROOT}music/`;
  const url = `${music}tracks/journey.ttl`;
  for (let i = 0; i < 1960; i++) {
    const track = new Track(`${url}#track-${i}`, data).stampType();
    track.title = `Journey ${String(i).padStart(4, "0")}`;
    track.setArtist(`${music}artists/catalog.ttl#artist-${(i % 8) % 6}`);
    track.setAlbum(`${music}albums/catalog.ttl#album-${i % 8}`);
    track.durationSeconds = 94;
    track.contentUrl = `${music}files/song-${(i % 40) + 1}.wav`;
    track.writeString(`${S}trackNumber`, String(Math.floor(i / 8) + 6));
  }
  const status = await page.evaluate(
    async ({ url, body }) =>
      (
        await window.__suiteDemoPod?.fetch(url, {
          method: "PUT",
          headers: { "If-None-Match": "*", "Content-Type": "text/turtle" },
          body,
        })
      )?.status,
    { url, body: await serializeMusic(data) },
  );
  expect(status).toBe(201);
  await page.reload();
  await expect(rows.first()).toHaveAttribute("aria-setsize", "2000", { timeout: 40_000 });
  return rows;
}

test("a suggested song opens at its own Play button, even at the end of a long album", async ({
  page,
}) => {
  test.slow();
  const rows = await library(page);
  const phone = (page.viewportSize()?.width ?? 0) < 768;
  if (phone) await page.getByRole("button", { name: "Search in Music", exact: true }).click();
  const search = page.getByRole("combobox", { name: "Search in Music" });
  await search.click();
  await search.fill("Journey 1959");
  const option = page.getByRole("option", { name: /^Journey 1959/ });
  await expect(option).toBeVisible();
  if (phone) await option.click();
  else {
    await search.press("ArrowDown");
    await expect(option).toHaveAttribute("aria-selected", "true");
    await search.press("Enter");
  }
  const song = rows.filter({ hasText: "Journey 1959" });
  const play = song.getByRole("button", { name: "Play Journey 1959", exact: true });
  await expect(song).toHaveAttribute("aria-posinset", "250");
  await expect(song).toBeInViewport({ ratio: 0.95 });
  await expect(play).toBeFocused();
  const player = page.getByRole("region", { name: "Music player", exact: true });
  await expect(player).toBeHidden();
  await page.keyboard.press("Enter");
  await expect(player).toContainText("Journey 1959");
  await expect(song).toHaveAttribute("data-state", "playing");
  await expect(rows).not.toHaveCount(250);
});

test("a library of 2,000 songs can be browsed and selected with the keyboard", async ({ page }) => {
  test.slow();
  const rows = await library(page);
  const first = rows.locator(".mus-more").first();
  await first.focus();
  await page.keyboard.press("End");
  const last = page.locator('.mus-row[aria-posinset="2000"]');
  await expect(last.locator(".mus-more")).toBeFocused();
  await expect(last).toBeInViewport({ ratio: 0.95 });
  const chosen = page.getByRole("toolbar", { name: "Selected songs" });
  await page.keyboard.press("Shift+ArrowUp");
  await expect(chosen.getByRole("status")).toHaveText("2 selected");
  const previous = page.locator('.mus-row[aria-posinset="1999"]');
  await expect(previous.getByRole("checkbox")).toBeFocused();
  await page.keyboard.press("Shift+Home");
  await expect(chosen.getByRole("status")).toHaveText("2,000 selected");
  await expect(rows.first().getByRole("checkbox")).toBeFocused();
  await expect(rows.first()).toBeInViewport({ ratio: 0.95 });
  await page.keyboard.press("Escape");
  await expect(rows.first().locator('[data-cell="play"]')).toBeFocused();
  await page.keyboard.press("Control+a");
  await expect(rows.first().getByRole("checkbox")).toBeFocused();
  await expect(chosen.getByRole("status")).toHaveText("2,000 selected");
  await page.keyboard.press("Escape");
  // Jump with the scrollbar. Only a small part should be in the DOM.
  const scroll = page.locator(".mus-content");
  for (const fraction of [0.5, 1, 0.25, 0]) {
    await scroll.evaluate((el, n) => {
      el.scrollTop = (el.scrollHeight - el.clientHeight) * n;
    }, fraction);
    const near = page.locator(
      `.mus-row[aria-posinset="${Math.min(2000, Math.round(2000 * fraction) + 1)}"]`,
    );
    await expect(near).toBeInViewport();
    expect(await rows.count()).toBeLessThanOrEqual(150);
  }
  await rows.first().locator('[data-cell="play"]').focus();
  await page.keyboard.press("Control+a");
  const clearance = async () => {
    const [row, bar] = await Promise.all([last.boundingBox(), chosen.boundingBox()]);
    return row && bar ? bar.y - (row.y + row.height) : -1;
  };
  for (const size of [100, 200]) {
    await page.addStyleTag({ content: `html {font-size: ${size}% !important}` });
    await page.keyboard.press("Home");
    await expect(rows.first().getByRole("checkbox")).toBeFocused();
    await page.keyboard.press("End");
    await expect(last.getByRole("checkbox")).toBeFocused();
    await expect.configure({soft:true}).poll(clearance, { message: `Last row clear at ${size}%` }).toBeGreaterThanOrEqual(0);
  }
});

test("a refused music folder explains access and lets the listener retry", async ({ page }) => {
  await collectionDemo(page);
  await page.goto("/music/tracks");
  const first = page.locator(".mus-row").first();
  await expect(first).toBeVisible({ timeout: 30_000 });
  await refuse(page, "GET /music/");
  await page.reload();
  const failure = page.locator("main .suite-error-state [role=alert]");
  await expect(failure).toHaveAttribute("data-category", "forbidden");
  await expect(failure).toContainText("access");
  await refuse(page);
  await failure.getByRole("button", { name: "Retry" }).press("Enter");
  await expect(first).toBeVisible();
  await expect(failure).toBeHidden();
  await expect(page.getByRole("heading", { name: "Songs", level: 1 })).toBeFocused();
});

test("larger text leaves album names, artist names and the player times readable", async ({
  page,
}) => {
  await seedDemoSession(page);
  await page.goto("/music");
  const cards = page.locator(".mus-card:visible");
  await expect(cards.first()).toBeVisible({ timeout: 40_000 });
  await page.addStyleTag({ content: "html {font-size: 200% !important}" });
  const cutOff = await cards
    .locator("strong, .mus-muted")
    .evaluateAll((labels) =>
      labels
        .filter(
          (el) => el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1,
        )
        .map((el) => el.textContent),
    );
  expect.soft(cutOff).toEqual([]);
  await page.goto("/music/tracks");
  const song = page.locator(".mus-row").filter({ hasText: "The Long Way Home" });
  await song.locator('[data-cell="play"]').press("Enter");
  await page.getByRole("button", { name: "Expand player", exact: true }).click();
  const now = page.getByRole("dialog", { name: "Now playing", exact: true });
  await expect(now.getByRole("slider", { name: "Seek" })).toBeVisible();
  await page.addStyleTag({ content: "html {font-size: 200% !important}" });
  await expect(now.locator(".mus-player-title")).toHaveText("The Long Way Home");
  const overflow = await now
    .locator(".mus-player-title, .mus-player-artist, .mus-seek, .mus-seek > span:not([data-slot])")
    .evaluateAll((parts) =>
      parts
        .filter((el) => el.scrollWidth > el.clientWidth + 1)
        .map((el) => el.outerHTML.slice(0, 100)),
    );
  expect(overflow).toEqual([]);
  await expect(now.getByRole("button", { name: "Next song", exact: true })).toBeInViewport();
});
