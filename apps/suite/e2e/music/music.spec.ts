// AUTHORED-BY Codex GPT-6
import { mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, type TestInfo, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";

test.use({ locale: "en" });
test.beforeEach(async ({ page }) => {
  // Real app routes sit behind the shell session guard; remember the demo account.
  await seedDemoSession(page);
  await page.route("**/__music-test-reset", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: "<!doctype html><title>Reset demo pod</title>",
    }),
  );
  await page.goto("/__music-test-reset");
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
  await page.unroute("**/__music-test-reset");
});
async function ready(page: Page, path: string, title: string) {
  await page.goto(path);
  await expect(page.getByRole("heading", { level: 1, name: title, exact: true })).toBeVisible();
  await expect(page.getByRole("status", { name: "Loading your music" })).toBeHidden({
    timeout: 30000,
  });
  await expect(page.locator(".mus-content .suite-error-state")).toHaveCount(0);
}
async function accessible(page: Page) {
  await expect(page).toHaveTitle(/Music · Solid Suite/);
  const result = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
    .analyze();
  expect(result.violations).toEqual([]);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
    ),
  ).toBe(true);
  expect(
    await page.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight + 1),
    "Music content must scroll inside the shell without increasing document height",
  ).toBe(true);
}
async function capture(page: Page, info: TestInfo, screen: string) {
  await accessible(page);
  await page.evaluate(() => document.fonts.ready);
  const dir = fileURLToPath(new URL("../../../../artifacts/screens/music/", import.meta.url));
  await mkdir(dir, { recursive: true });
  await page.screenshot({ path: `${dir}/${info.project.name}-${screen}.png`, fullPage: true });
}
function visibleLike(page: Page, name: string) {
  return page.getByRole("button", { name, exact: true }).filter({ visible: true });
}

test("home periods, library, likes, search, albums, artists and history", async ({
  page,
}, info) => {
  const remote: string[] = [];
  page.on("request", (request) => {
    if (request.resourceType() === "image" && !request.url().startsWith("http://127.0.0.1"))
      remote.push(request.url());
  });
  await ready(page, "/music", "Music");
  await expect(
    page.getByRole("list", { name: "Recently played", exact: true }).getByRole("listitem"),
  ).not.toHaveCount(0);
  const recent = page.getByRole("list", { name: "Recently played", exact: true });
  const albums = await recent
    .getByRole("link")
    .evaluateAll((links) => links.map((link) => link.getAttribute("href")));
  expect(new Set(albums).size).toBe(albums.length);
  expect(albums.length).toBeGreaterThan(1);
  // Every album without a picture of its own gets a drawn cover, and no two look the same.
  const covers = await recent
    .locator(".mus-artwork img")
    .evaluateAll((images) => images.map((image) => image.getAttribute("src")));
  expect(covers).toHaveLength(albums.length);
  expect(new Set(covers).size).toBe(covers.length);
  const periods = page.getByRole("group", { name: "Listening period" });
  const leaders: string[] = [];
  for (const period of ["Past week", "Past month", "Past year"]) {
    await periods.getByRole("button", { name: period, exact: true }).click();
    await expect(periods.getByRole("button", { name: period, exact: true })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    leaders.push(
      await page
        .getByRole("list", { name: "Your top artists", exact: true })
        .getByRole("listitem")
        .first()
        .getByRole("link")
        .innerText(),
    );
  }
  expect(new Set(leaders).size).toBe(3);
  await capture(page, info, "home");
  await ready(page, "/music/tracks", "Songs");
  await expect(visibleLike(page, "Like Amber Sky")).toBeVisible();
  await capture(page, info, "tracks");
  await visibleLike(page, "Like Amber Sky").click();
  await expect(visibleLike(page, "Like Amber Sky")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".mus-save")).toBeHidden();
  await ready(page, "/music/liked", "Liked songs");
  await expect(visibleLike(page, "Like Amber Sky")).toBeVisible();
  await capture(page, info, "liked");
  const search = page.getByRole("searchbox", { name: "Search in Music" });
  // Phones keep the search box behind a button.
  if (!(await search.isVisible()))
    await page.getByRole("button", { name: "Search in Music", exact: true }).click();
  await search.fill("Morning Glass");
  await search.press("Enter");
  await expect(page.getByRole("heading", { level: 1, name: "Search", exact: true })).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "1 result" })).toBeVisible();
  await accessible(page);
  await ready(page, "/music/albums", "Albums");
  await capture(page, info, "albums");
  await page
    .getByRole("list", { name: "Albums", exact: true })
    .getByRole("link")
    .filter({ hasText: "Soft Horizons" })
    .click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Soft Horizons", exact: true }),
  ).toBeVisible();
  await accessible(page);
  await ready(page, "/music/artists", "Artists");
  await accessible(page);
  await page
    .getByRole("list", { name: "Artists", exact: true })
    .getByRole("link")
    .filter({ hasText: "Mira & the Tides" })
    .click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Mira & the Tides", exact: true }),
  ).toBeVisible();
  await accessible(page);
  await ready(page, "/music/history", "History");
  await capture(page, info, "history");
  await page.getByRole("button", { name: "Load older history", exact: true }).click();
  await expect(page.getByRole("button", { name: "Load older history", exact: true })).toBeEnabled();
  expect(remote).toEqual([]);
});

test("create playlist, add three songs, reorder by keyboard and persist", async ({
  page,
}, info) => {
  await ready(page, "/music/playlists", "Playlists");
  await accessible(page);
  await page
    .locator(".mus-page-header")
    .getByRole("button", { name: "New playlist", exact: true })
    .click();
  const create = page.getByRole("dialog", { name: "New playlist", exact: true });
  await create.getByLabel("Name", { exact: true }).fill("Sunday study");
  await create.getByLabel("Description", { exact: true }).fill("A quiet afternoon collection.");
  await create.getByRole("button", { name: "Create playlist", exact: true }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Sunday study", exact: true }),
  ).toBeVisible();
  await page
    .locator(".mus-content")
    .getByRole("button", { name: "Add songs", exact: true })
    .click();
  const add = page.getByRole("dialog", { name: "Add songs", exact: true });
  for (const title of ["Morning Glass", "Blue Hour", "Wildflower"]) {
    await add.getByRole("searchbox", { name: "Find songs", exact: true }).fill(title);
    await add.getByRole("checkbox").check();
  }
  await add.getByRole("button", { name: "Add selected songs", exact: true }).click();
  const list = page.getByRole("list", { name: "Playlist songs", exact: true });
  await expect(list.getByRole("listitem")).toHaveCount(3);
  await expect(page.locator(".mus-save")).toBeHidden();
  const phone = (page.viewportSize()?.width ?? 0) < 640;
  /** After a move the same song has the focus: on its handle, or on its menu on a phone. */
  const moved = (title: string, position: number) =>
    page.getByRole("button", {
      name: phone ? `More actions for ${title}` : `Reorder ${title}, position ${position}`,
      exact: true,
    });
  await moved("Morning Glass", 1).focus();
  if (phone) {
    await page.keyboard.press("Enter");
    await page.getByRole("menuitem", { name: "Move down", exact: true }).press("Enter");
  } else await page.keyboard.press("Alt+ArrowDown");
  await expect(list.locator(".mus-track-name strong")).toHaveText([
    "Blue Hour",
    "Morning Glass",
    "Wildflower",
  ]);
  await expect(moved("Morning Glass", 2)).toBeFocused();
  await expect(page.locator(".mus-save")).toBeHidden();
  const url = page.url();
  await page.reload();
  await expect(
    page.getByRole("heading", { level: 1, name: "Sunday study", exact: true }),
  ).toBeVisible();
  await expect(list.locator(".mus-track-name strong")).toHaveText([
    "Blue Hour",
    "Morning Glass",
    "Wildflower",
  ]);
  expect(page.url()).toBe(url);
  await capture(page, info, "playlist");
  await page.getByRole("button", { name: "More actions for Wildflower", exact: true }).focus();
  await page.keyboard.press("ArrowDown");
  await page.getByRole("menuitem", { name: "Move up", exact: true }).press("Enter");
  await expect(list.locator(".mus-track-name strong")).toHaveText([
    "Blue Hour",
    "Wildflower",
    "Morning Glass",
  ]);
  await expect(moved("Wildflower", 2)).toBeFocused();
  await expect(page.locator(".mus-save")).toBeHidden();
  await expect(moved("Wildflower", 2)).toBeFocused();
  await page.reload();
  await expect(list.locator(".mus-track-name strong")).toHaveText([
    "Blue Hour",
    "Wildflower",
    "Morning Glass",
  ]);
  const more = page.locator(".mus-hero").getByRole("button", { name: /^More actions for / });
  await more.click();
  await page.getByRole("menuitem", { name: "Edit details…", exact: true }).click();
  const details = page.getByRole("dialog", { name: "Edit playlist details", exact: true });
  await details.getByRole("textbox", { name: "Name", exact: true }).fill("Sunday focus");
  await details
    .getByRole("textbox", { name: "Description", exact: true })
    .fill("A focused afternoon.");
  await accessible(page);
  await details.getByRole("button", { name: "Save details", exact: true }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Sunday focus", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("A focused afternoon.", { exact: true })).toBeVisible();
  await expect(page.locator(".mus-content").getByRole("textbox")).toHaveCount(0);
  await expect(more).toBeFocused();
  await accessible(page);
  for (const [title, target] of [
    ["Morning Glass", moved("Wildflower", 2)],
    ["Blue Hour", moved("Wildflower", 1)],
    [
      "Wildflower",
      page.locator(".mus-content").getByRole("button", { name: "Add songs", exact: true }),
    ],
  ] as const) {
    await page.getByRole("button", { name: `More actions for ${title}`, exact: true }).focus();
    await page.keyboard.press("ArrowDown");
    await page.getByRole("menuitem", { name: "Remove from playlist", exact: true }).press("Enter");
    await expect(target).toBeFocused();
    await expect(page.locator(".mus-save")).toBeHidden();
    await expect(target).toBeFocused();
  }
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "This playlist is empty", exact: true }),
  ).toBeVisible();
  await accessible(page);
  // A playlist goes at once and can be brought back; only songs and their files ask first.
  await more.click();
  await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
  await expect(page).toHaveURL(/\/music\/playlists$/u);
  const mine = page.getByRole("list", { name: "Your playlists", exact: true });
  await expect(mine.getByRole("link", { name: /Sunday focus/ })).toHaveCount(0);
  await expect(page.getByText("Deleted “Sunday focus”").first()).toBeVisible();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(mine.getByRole("link", { name: /Sunday focus/ })).toBeVisible();
});

// AUTHORED-BY Claude Opus 5.5
test("imports Last.fm and ListenBrainz history once, keeping unknown songs by name", async ({
  page,
}, info) => {
  const seconds = Math.floor(Date.now() / 1000);
  const files = [
    {
      name: "scrobbles.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(
        [
          "artist,album,track,timestamp",
          `Mira & the Tides,Soft Horizons,Morning Glass,${seconds - 3600}`,
          `Imaginary Band,,Faraway Song,${seconds - 7200}`,
          "not a full row",
        ].join("\n"),
      ),
    },
    {
      name: "listens.jsonl",
      mimeType: "application/json",
      buffer: Buffer.from(
        JSON.stringify({
          listened_at: seconds - 10800,
          track_metadata: { artist_name: "Nora Field", track_name: "Embers" },
        }),
      ),
    },
  ];
  await ready(page, "/music/import", "Import listening history");
  const input = page.getByLabel("Choose export files", { exact: true });
  await input.setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("x"),
  });
  await expect(page.locator(".mus-import-error")).toContainText("Choose Last.fm .csv files");
  await expect(input).toHaveAccessibleDescription(/Choose Last\.fm \.csv files/);
  await expect(input).toBeFocused();
  await input.setInputFiles(files);
  const preview = page.locator(".mus-import-preview");
  await expect(preview.getByRole("heading", { name: "Ready to import" })).toBeFocused();
  await expect(preview).toContainText("3 listens from");
  await expect(
    preview.locator("div", { hasText: "Songs in your library" }).locator("dd"),
  ).toHaveText("1");
  await expect(preview.locator("div", { hasText: "Kept by name" }).locator("dd")).toHaveText("2");
  await expect(preview.locator("div", { hasText: "Rows skipped" }).locator("dd")).toHaveText("1");
  await accessible(page);
  await capture(page, info, "import-preview");
  await page.getByRole("button", { name: "Choose different files", exact: true }).click();
  await expect(input).toBeFocused();
  await input.setInputFiles(files);
  await expect(preview.getByRole("heading", { name: "Ready to import" })).toBeFocused();
  await page.getByRole("button", { name: "Import 3 listens", exact: true }).click();
  await expect(preview.getByRole("heading", { name: "Import finished" })).toBeFocused();
  await expect(preview).toContainText("Added 3 listens.");
  await page.getByRole("link", { name: "View history", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "History", exact: true })).toBeVisible();
  const timeline = page.locator(".mus-timeline");
  for (const [song, artist, source] of [
    ["Faraway Song", "Imaginary Band", "Last.fm"],
    ["Embers", "Nora Field", "ListenBrainz"],
  ] as const) {
    const row = timeline.locator("li", { hasText: song });
    await expect(row).toContainText(artist);
    await expect(row).toContainText(source);
  }
  await expect(
    timeline.locator("li", { hasText: "Morning Glass" }).filter({ hasText: "Last.fm" }),
  ).toHaveCount(1);
  await accessible(page);
  await capture(page, info, "import-history");
  await page.getByRole("link", { name: "Import history", exact: true }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Import listening history", exact: true }),
  ).toBeVisible();
  await page.getByLabel("Choose export files", { exact: true }).setInputFiles(files);
  await page.getByRole("button", { name: "Import 3 listens", exact: true }).click();
  await expect(preview).toContainText("Added 0 listens. 3 listens were already in Music.");
});

// AUTHORED-BY Codex GPT-6.1-Sol
function ownedWav() {
  const rate = 8000;
  const count = rate * 12;
  const bytes = Buffer.alloc(44 + count * 2);
  bytes.write("RIFF", 0);
  bytes.writeUInt32LE(bytes.length - 8, 4);
  bytes.write("WAVEfmt ", 8);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(rate, 24);
  bytes.writeUInt32LE(rate * 2, 28);
  bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write("data", 36);
  bytes.writeUInt32LE(count * 2, 40);
  for (let i = 0; i < count; i++)
    bytes.writeInt16LE(Math.round(Math.sin((i / rate) * Math.PI * 880) * 100), 44 + i * 2);
  return bytes;
}
test("upload owned WAV, play, pause, keep playback between routes and manage queue", async ({
  page,
}, info) => {
  await ready(page, "/music/tracks", "Songs");
  const width = page.viewportSize()?.width ?? 0;
  const phone = width < 768;
  // On a tablet Add music is in the sidebar, a drawer behind the header's button.
  if (!phone && width < 1024)
    await page.getByRole("button", { name: "Toggle sidebar", exact: true }).click();
  await page.getByRole("button", { name: "Add music", exact: true }).click();
  await page.getByRole("menuitem", { name: "Music files…", exact: true }).click();
  const upload = page.getByRole("dialog", { name: "Add music files", exact: true });
  await upload.getByLabel("Choose audio files and lyrics").setInputFiles([
    { name: "My chime.wav", mimeType: "audio/wav", buffer: ownedWav() },
    {
      name: "My chime.lrc",
      mimeType: "text/plain",
      buffer: Buffer.from("[00:00.00]A little chime\n[00:03.00]Your own music"),
    },
  ]);
  await expect(upload.getByRole("status")).toContainText("Added 1 song");
  await upload.getByRole("button", { name: "Close", exact: true }).click();
  if (!phone && width < 1024) await page.keyboard.press("Escape");
  const player = page.getByRole("region", { name: "Music player", exact: true });
  await expect(player).toHaveCount(0);
  const row = page.locator(".mus-row", { hasText: "My chime" });
  if (phone) await row.locator(".mus-track-name strong").click();
  else await row.dblclick();
  await expect(player).toContainText("My chime");
  await expect(row).toHaveAttribute("data-state", "playing");
  await player
    .getByRole("button", { name: "Pause", exact: true })
    .filter({ visible: true })
    .click();
  await expect(
    player.getByRole("button", { name: "Play", exact: true }).filter({ visible: true }),
  ).toBeVisible();
  await expect(row).toHaveAttribute("data-state", "paused");
  // Moving between pages keeps the one media element and the queue.
  await page.goto("/music/albums");
  await expect(player).toContainText("My chime");
  await expect(page.locator("audio")).toHaveCount(1);
  await player.getByRole("button", { name: "Expand player", exact: true }).click();
  const now = page.getByRole("dialog", { name: "Now playing", exact: true });
  await now.getByRole("button", { name: "Lyrics", exact: true }).click();
  await expect(now.getByRole("button", { name: "Your own music", exact: true })).toBeVisible();
  await accessible(page);
  await now.getByRole("button", { name: "Queue", exact: true }).click();
  await expect(now.getByRole("list", { name: "Songs in the queue" })).toContainText("My chime");
  await accessible(page);
  await now.getByRole("button", { name: "Clear queue", exact: true }).click();
  // With one song left there is nothing to clear: the same place closes the player.
  await now.getByRole("button", { name: "Close player", exact: true }).click();
  await expect(player).toHaveCount(0);
  await expect(now).toHaveCount(0);
  await capture(page, info, "owned-audio");
});
