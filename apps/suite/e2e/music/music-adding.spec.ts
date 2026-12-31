// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { DEMO_ROOT } from "../../src/lib/demo-pod/constants";
import { seedDemoSession } from "../demo-session";

test.use({ locale: "en" });
test.beforeEach(async ({ page }) => {
  await seedDemoSession(page);
});
interface Tags {
  title: string;
  artist: string;
  album: string;
  track: number;
}
const chunk = (id: string, body: Buffer) => {
  const head = Buffer.alloc(8);
  head.write(id, 0, "latin1");
  head.writeUInt32LE(body.length, 4);
  return Buffer.concat([head, body, Buffer.alloc(body.length % 2)]);
};
const lossless = 1;
/** A quiet tone with its details inside. In an unknown encoding, no browser can play it. */
function song({ title, artist, album, track }: Tags, seconds: number, encoding = lossless) {
  const rate = 8000;
  const format = Buffer.alloc(16);
  format.writeUInt16LE(encoding, 0);
  format.writeUInt16LE(1, 2);
  format.writeUInt32LE(rate, 4);
  format.writeUInt32LE(rate * 2, 8);
  format.writeUInt16LE(2, 12);
  format.writeUInt16LE(16, 14);
  const sound = Buffer.alloc(rate * seconds * 2);
  for (let i = 0; i < sound.length / 2; i++)
    sound.writeInt16LE(Math.round(Math.sin((i / rate) * Math.PI * 880) * 100), i * 2);
  const info = Object.entries({ INAM: title, IART: artist, IPRD: album, ITRK: String(track) });
  const tags = info.map(([id, value]) => chunk(id, Buffer.from(`${value}\0`)));
  const body = Buffer.concat([
    Buffer.from("WAVE"),
    chunk("fmt ", format),
    chunk("LIST", Buffer.concat([Buffer.from("INFO"), ...tags])),
    chunk("data", sound),
  ]);
  return chunk("RIFF", body);
}
async function folder(files: Record<string, Buffer | string>): Promise<string> {
  const root = test.info().outputPath("My music");
  for (const [name, content] of Object.entries(files)) {
    const file = path.join(root, name);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, content);
  }
  return root;
}
async function add(page: Page, root: string) {
  await page.goto("/music/tracks");
  await page.getByRole("button", { name: "Add music", exact: true }).click();
  await page.getByRole("menuitem", { name: "Music files…", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Add music files", exact: true });
  // Chromium's test driver hands no folder to a narrow window, where people choose files anyway.
  if ((page.viewportSize()?.width ?? 0) >= 768)
    await dialog.getByLabel("Choose a folder of music").setInputFiles(root);
  else {
    const entries = await readdir(root, { recursive: true, withFileTypes: true });
    await dialog
      .getByLabel("Choose audio files and lyrics")
      .setInputFiles(
        entries
          .filter((file) => file.isFile())
          .map((file) => path.join(file.parentPath, file.name)),
      );
  }
  // Said once every file has been read and saved, however slow the machine.
  await expect(dialog.getByRole("status")).toContainText(/^(?:Added|Already in your library)/, {
    timeout: 20_000,
  });
  return dialog;
}

test("a folder of music becomes albums, and says which files it left out and why", async ({
  page,
}) => {
  const album = "Road Mix";
  const root = await folder({
    "Road Mix/01.wav": song({ title: "First Mile", artist: "Ana Example", album, track: 1 }, 2),
    "Road Mix/02.wav": song({ title: "Long Bridge", artist: "Ben Example", album, track: 2 }, 2),
    "Road Mix/03.wav": song({ title: "Last Exit", artist: "Cy Example", album, track: 3 }, 2),
    "Road Mix/list.m3u": "01.wav\n02.wav",
    "Broken.mp3": "This is not music.",
    "Old.wma": "This is Windows Media.",
  });
  const dialog = await add(page, root);
  await expect(dialog.getByRole("status")).toContainText("Added 3 songs. Couldn’t add 2 files.");
  const problems = dialog.getByRole("region", { name: "Files that were not added" });
  await expect(problems.getByRole("listitem")).toHaveText(["Broken.mp3", "Old.wma"]);
  await expect(problems).not.toContainText("list.m3u");
  const axe = await new AxeBuilder({ page }).include('[role="dialog"]').analyze();
  expect(axe.violations).toEqual([]);
  await dialog.getByRole("button", { name: "Close", exact: true }).click();

  // One album by several artists, not three albums of one song each.
  await page.goto("/music/albums");
  const card = page
    .getByRole("list", { name: "Albums", exact: true })
    .getByRole("link", { name: "Road Mix" });
  await expect(card).toHaveCount(1);
  await card.click();
  await expect(page.locator(".mus-row")).toHaveCount(3);
  await expect(page.locator(".mus-content")).toContainText("Various Artists");
  await page.reload();
  await expect(page.locator(".mus-row")).toHaveText([/First Mile/, /Long Bridge/, /Last Exit/]);

  // The same folder again adds nothing twice.
  const again = await add(page, root);
  await expect(again.getByRole("status")).toContainText("Already in your library: 3.");
  await again.getByRole("button", { name: "Close", exact: true }).click();
  await expect(page.locator(".mus-row", { hasText: "First Mile" })).toHaveCount(1);
});

test("a chosen song in an unknown format offers Download and another player", async ({ page }) => {
  const album = "Around the lake";
  const recording = song({ title: "Evening", artist: "Jo Example", album, track: 1 }, 2, 0x7777);
  const root = await folder({ "01.wav": recording });
  await (await add(page, root)).getByRole("button", { name: "Close", exact: true }).click();
  await page.goto("/music/albums");
  await page.getByRole("list", { name: "Albums" }).getByRole("link", { name: album }).click();
  await page.locator(".mus-content").getByRole("button", { name: "Play", exact: true }).click();
  const player = page.getByRole("region", { name: "Music player" });
  await expect(player.getByRole("alert")).toHaveText("This browser can't play this song.");
  const download = page.waitForEvent("download");
  await player.getByRole("button", { name: "Download song" }).press("Enter");
  const original = await download;
  expect(original.suggestedFilename()).toBe("Evening.wav");
  expect((await readFile(await original.path())).equals(recording)).toBe(true);
  await player.getByText("Open in another app", { exact: true }).press("Enter");
  await expect(player.getByText(/In Downloads, choose/)).toBeVisible();
  expect(await player.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
  const axe = await new AxeBuilder({ page }).include(".su-unplayable").analyze();
  expect(axe.violations).toEqual([]);
  await player.getByRole("button", { name: "Expand player" }).click();
  const expanded = page.getByRole("dialog");
  await expect(expanded.getByRole("button", { name: "Download song" })).toBeVisible();
  await expanded.getByRole("button", { name: "Retry playback" }).click();
  await expect(expanded.getByRole("alert")).toHaveText("This browser can't play this song.");
  await page.keyboard.press("Escape");
  await page
    .getByRole("link", { name: "Drive", exact: true })
    .filter({ visible: true })
    .first()
    .click();
  const bar = page.getByRole("region", { name: "Now playing", exact: true });
  await expect(bar.getByRole("alert")).toHaveText("This browser can't play this song.");
  await bar.getByRole("button", { name: "Download or open song in another app" }).click();
  const recovery = page.getByRole("dialog", { name: "Evening" });
  await expect(recovery.getByRole("button", { name: "Download song" })).toBeVisible();
  await expect(recovery.getByText("Open in another app", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  // Media is a watch and reading log. The Suite's player is the one
  // playback surface there, and the file should still be available.
  await page
    .getByRole("button", {
      name: (page.viewportSize()?.width ?? 1280) < 768 ? "More apps" : "Apps",
      exact: true,
    })
    .filter({ visible: true })
    .click();
  const apps = page.getByRole("dialog", { name: "Apps", exact: true });
  await apps.locator('a[href="/media"]').press("Enter");
  await expect(page).toHaveURL(/\/media\/?$/);
  await expect(bar.getByRole("alert")).toHaveText("This browser can't play this song.");
  await bar.getByRole("button", { name: "Download or open song in another app" }).press("Enter");
  await expect(recovery.getByRole("button", { name: "Download song" })).toBeVisible();
  await expect(recovery.getByText("Open in another app", { exact: true })).toBeVisible();
});

test("music goes on by itself, past a song that can't be played", async ({ page }) => {
  const [artist, album] = ["Dee Example", "Three Tones"];
  const root = await folder({
    "1.wav": song({ title: "Tone One", artist, album, track: 1 }, 5),
    "2.wav": song({ title: "Tone Two", artist, album, track: 2 }, 5, 0x7777),
    "3.wav": song({ title: "Tone Three", artist, album, track: 3 }, 60),
  });
  await (await add(page, root)).getByRole("button", { name: "Close", exact: true }).click();
  await page.goto("/music/albums");
  await page.getByRole("list", { name: "Albums" }).getByRole("link", { name: album }).click();
  await page.locator(".mus-content").getByRole("button", { name: "Play", exact: true }).click();
  await expect(page.locator(".mus-row", { hasText: "Tone One" })).toHaveAttribute(
    "data-state",
    "playing",
  );
  await expect(page.getByText("“Tone Two” can’t be played, so it was skipped.")).toBeVisible({
    timeout: 15_000,
  });
  await expect(page.locator(".mus-row", { hasText: "Tone Three" })).toHaveAttribute(
    "data-state",
    "playing",
  );
  await expect(page.locator("audio")).toHaveCount(1);
});

test("the next song takes over and a long recording seeks by range", async ({ page }) => {
  const [artist, album] = ["Eli Example", "Live by the river"];
  const root = await folder({
    "1.wav": song({ title: "River Intro", artist, album, track: 1 }, 6),
    "2.wav": song({ title: "River Song", artist, album, track: 2 }, 30),
    "3.wav": song({ title: "River Concert", artist, album, track: 3 }, 1100),
  });
  const dialog = await add(page, root);
  await expect(dialog.getByRole("status")).toContainText("Added 3 songs");
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await page.goto("/music/albums");
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  await page.getByRole("list", { name: "Albums" }).getByRole("link", { name: album }).click();
  await page.locator(".mus-content").getByRole("button", { name: "Play", exact: true }).click();
  const row = (title: string) => page.locator(".mus-row", { hasText: title });
  const audio = page.locator("audio");
  await expect(row("River Intro")).toHaveAttribute("data-state", "playing");
  await audio.evaluate((element) => element.setAttribute("data-first", ""));
  await expect(row("River Song")).toHaveAttribute("data-state", "playing", { timeout: 15_000 });
  // The already decoded song takes over. There is still only one player on the page.
  await expect(audio).toHaveCount(1);
  await expect(audio).not.toHaveAttribute("data-first", "");
  const parts: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.startsWith("/media-part/"))
      parts.push(request.headers().range ?? "");
  });
  await page
    .getByRole("region", { name: "Music player" })
    .getByRole("button", { name: "Next song", exact: true })
    .filter({ visible: true })
    .click();
  await expect(row("River Concert")).toHaveAttribute("data-state", "playing");
  await expect(audio).toHaveAttribute("src", /^\/media-part\/[\da-f-]{36}$/);
  await expect.poll(() => audio.evaluate((node: HTMLAudioElement) => node.duration)).toBe(1100);
  await audio.evaluate((node: HTMLAudioElement) => {
    node.currentTime = 1097;
  });
  await expect
    .poll(() => audio.evaluate((node: HTMLAudioElement) => node.currentTime))
    .toBeGreaterThan(1097);
  expect(parts.length).toBeGreaterThan(1);
  expect(parts.every((range) => range.startsWith("bytes="))).toBe(true);
  // The address cannot be opened by a script.
  expect(
    await audio.evaluate(async (node: HTMLAudioElement) => (await fetch(node.src)).status),
  ).toBe(404);
});

test("the private pod queue resumes paused on a fresh device, and closing it travels too", async ({
  page,
}) => {
  const [artist, album] = ["Vera Example", "Overnight"];
  const root = await folder({
    "1.wav": song({ title: "First Light", artist, album, track: 1 }, 60),
    "2.wav": song({ title: "Back to Sea", artist, album, track: 2 }, 70),
    "3.wav": song({ title: "The Seafront", artist, album, track: 3 }, 80),
  });
  const dialog = await add(page, root);
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await page.goto("/music/albums");
  await page.getByRole("list", { name: "Albums" }).getByRole("link", { name: album }).click();
  await page.locator(".mus-content").getByRole("button", { name: "Play", exact: true }).click();
  const player = page.getByRole("region", { name: "Music player", exact: true });
  const expand = () => player.getByRole("button", { name: "Expand player", exact: true }).click();
  const now = page.getByRole("dialog", { name: "Now playing", exact: true });
  const openQueue = () => now.getByRole("button", { name: "Queue", exact: true }).click();
  const slider = now.getByRole("slider", { name: "Seek" });
  const list = now.getByRole("list", { name: "Songs in the queue" });
  const saved = now.getByText("Queue and position saved privately in your pod.");
  await expand();
  await now.getByRole("button", { name: "Next song", exact: true }).click();
  await expect(page.locator(".mus-row", { hasText: "Back to Sea" })).toHaveAttribute(
    "data-state",
    "playing",
  );
  await now.getByRole("button", { name: "Pause", exact: true }).click();
  await slider.press("Home");
  await slider.press("PageUp");
  await expect(slider).toHaveAttribute("aria-valuenow", "10");
  await openQueue();
  await expect(saved).toBeVisible();
  const titles = ["First Light", "Back to Sea", "The Seafront"];
  await expect(list.locator("strong")).toHaveText(titles);
  // This context keeps its demo pod but the new page has no queue in local storage.
  await page.addInitScript(() => {
    for (const key of Object.keys(localStorage))
      if (key.startsWith("music:queue:1:")) localStorage.removeItem(key);
  });
  await page.reload();
  await expect(player).toContainText("Back to Sea");
  await expect(page.locator("audio")).not.toHaveAttribute("src", /.+/);
  await expand();
  await expect(now.getByRole("button", { name: "Play", exact: true })).toBeVisible();
  await expect(slider).toHaveAttribute("aria-valuenow", "10");
  await openQueue();
  await expect(list.locator("strong")).toHaveText(titles);
  await expect(list.getByRole("listitem").nth(1)).toHaveAttribute("aria-current", "true");
  await expect(list.getByRole("button", { name: /Play Back to Sea Vera Example/ })).toBeVisible();
  const axe = await new AxeBuilder({ page }).include('[role="dialog"]').analyze();
  expect(axe.violations).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await now.getByRole("button", { name: "Play", exact: true }).click();
  await expect
    .poll(() => page.locator("audio").evaluate((audio: HTMLAudioElement) => audio.currentTime))
    .toBeGreaterThan(10);
  await now.getByRole("button", { name: "Clear queue", exact: true }).click();
  await now.getByRole("button", { name: "Close player", exact: true }).click();
  await expect(player).toHaveCount(0);
  const closed = () =>
    page.evaluate(() => {
      const key = Object.keys(localStorage).find((key) => key.startsWith("music:queue:1:"));
      const record = key && JSON.parse(localStorage.getItem(key) ?? "null");
      return Boolean(record && record.queue === null && !record.pending);
    });
  await expect.poll(closed).toBe(true);
  await page.reload();
  // Acknowledgement on an empty device also comes from the pod.
  await expect.poll(closed).toBe(true);
  await expect(player).toHaveCount(0);
});

test("another device's queue waits for a choice while this player is in use", async ({ page }) => {
  const [artist, album] = ["Sol Example", "Shorelines"];
  const root = await folder({
    "1.wav": song({ title: "Daybreak", artist, album, track: 1 }, 60),
    "2.wav": song({ title: "The Jetty", artist, album, track: 2 }, 70),
  });
  const dialog = await add(page, root);
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await page.goto("/music/albums");
  await page.getByRole("list", { name: "Albums" }).getByRole("link", { name: album }).click();
  await page.locator(".mus-content").getByRole("button", { name: "Play", exact: true }).click();
  const player = page.getByRole("region", { name: "Music player", exact: true });
  await expect(player).toContainText("Daybreak");
  await player
    .getByRole("button", { name: "Pause", exact: true })
    .filter({ visible: true })
    .click();
  const paused = player
    .getByRole("button", { name: "Play", exact: true })
    .filter({ visible: true });
  await expect(paused).toBeVisible();
  const address = `${DEMO_ROOT}music/playback/queue.json`;
  const committed = () =>
    page.evaluate(async (url) => {
      const response = await window.__suiteDemoPod?.fetch(url);
      if (!response?.ok) return undefined;
      const result = await response.json();
      const key = Object.keys(localStorage).find((key) => key.startsWith("music:queue:1:"));
      const local = key && JSON.parse(localStorage.getItem(key) ?? "null");
      return local && !local.pending && local.id === result.id ? result.queue.index : undefined;
    }, address);
  const offer = page.getByRole("status").filter({ hasText: "Another device saved" });
  const elsewhere = async () => {
    await expect.poll(committed).toBe(0);
    await page.evaluate(async (url) => {
      const pod = window.__suiteDemoPod;
      if (!pod) throw new Error("Missing demo pod");
      const before = await pod.fetch(url);
      const previous = await before.json();
      const version = before.headers.get("etag");
      if (!version) throw new Error("No queue version");
      const other = {
        ...previous,
        id: crypto.randomUUID(),
        queue: { ...previous.queue, index: 1, elapsed: 23 },
      };
      const response = await pod.fetch(url, {
        method: "PUT",
        headers: { "Content-Type": "application/json", "If-Match": version },
        body: JSON.stringify(other),
      });
      if (!response.ok) throw new Error("Could not save on the second device");
      window.dispatchEvent(new Event("focus"));
    }, address);
    await expect(offer).toContainText("The Jetty");
    await expect(offer).toContainText("0:23");
    await expect(player).toContainText("Daybreak");
    await expect(paused).toBeVisible();
  };
  await elsewhere();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole("button", { name: "Save this queue instead" }).press("Enter");
  await expect(offer).toHaveCount(0);
  await expect(player.getByRole("button", { name: "Expand player" })).toBeFocused();
  await elsewhere();
  await page.getByRole("button", { name: "Use saved queue" }).press("Space");
  await expect(offer).toHaveCount(0);
  await expect(player).toContainText("The Jetty");
  await expect(paused).toBeVisible();
  await expect.poll(committed).toBe(1);
  await expect(player.getByRole("button", { name: "Expand player" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("dialog", { name: "Now playing" }).getByRole("slider", { name: "Seek" }),
  ).toHaveAttribute("aria-valuenow", "23");
});

test("two albums that are really one are joined by giving them the same title", async ({
  page,
}) => {
  await page.goto("/music/albums");
  const albums = page.getByRole("list", { name: "Albums", exact: true });
  const card = (title: string) => albums.getByRole("link", { name: title });
  await expect(card("Small Hours")).toHaveCount(1);
  await card("Small Hours").click();
  await expect(page.getByRole("heading", { level: 1, name: "Small Hours" })).toBeVisible();
  const kept = await page.locator(".mus-row").count();
  await page.goBack();
  await card("Soft Horizons").click();
  await expect(page.getByRole("heading", { level: 1, name: "Soft Horizons" })).toBeVisible();
  const moved = await page.locator(".mus-row").count();
  await page.getByRole("button", { name: "More actions for Soft Horizons", exact: true }).click();
  await page.getByRole("menuitem", { name: "Edit album…", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Edit album", exact: true });
  await dialog.getByLabel("Title", { exact: true }).fill("Small Hours");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Small Hours" })).toBeVisible();
  await expect(page.locator(".mus-row")).toHaveCount(kept + moved);
  await page.goto("/music/albums");
  await expect(card("Small Hours")).toHaveCount(1);
  await expect(card("Soft Horizons")).toHaveCount(0);
});

test("adding music goes on in another app, which shows how far it is", async ({ page }) => {
  const titles = Array.from({ length: 12 }, (_, n) => `Mile ${n + 1}`);
  const root = await folder(
    Object.fromEntries(
      titles.map((title, n) => [
        `Long drive/${n + 1}.wav`,
        song({ title, artist: "Ana Example", album: "Long drive", track: n + 1 }, 2 + n / 10),
      ]),
    ),
  );
  await page.goto("/music/tracks");
  await expect(page.locator(".mus-row").first()).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Add music", exact: true }).click();
  await page.getByRole("menuitem", { name: "Music files…", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Add music files", exact: true });
  await expect(dialog).toBeVisible();
  // Its files wait until the person is in another app.
  await page.evaluate(() => {
    const read = File.prototype.arrayBuffer;
    const held = new Promise<void>((resolve) => {
      window.addEventListener("test:go-on", () => resolve(), { once: true });
    });
    File.prototype.arrayBuffer = async function () {
      await held;
      return read.call(this);
    };
  });
  await dialog
    .getByLabel("Choose audio files and lyrics")
    .setInputFiles(titles.map((_, n) => path.join(root, "Long drive", `${n + 1}.wav`)));
  await expect(dialog.getByRole("status")).toContainText("Adding music: 0 of 12");
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await page
    .getByRole("link", { name: "Drive", exact: true })
    .filter({ visible: true })
    .first()
    .click();
  await expect(page).toHaveURL(/\/drive/);
  const bar = page.getByRole("region", { name: "Adding music", exact: true });
  await expect(bar).toContainText("Adding music: 0 of 12");
  const axe = await new AxeBuilder({ page }).include(".mus-bar-adding").analyze();
  expect(axe.violations).toEqual([]);
  // It takes room of its own at the bottom, above a phone's tabs.
  const box = await bar.boundingBox();
  const height = page.viewportSize()?.height ?? 0;
  expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(height);
  await page.evaluate(() => window.dispatchEvent(new Event("test:go-on")));
  await expect(page.getByText("Added 12 songs.", { exact: true })).toBeVisible({ timeout: 60_000 });
  await expect(bar).toHaveCount(0);
  await expect(page.locator("html")).not.toHaveAttribute("data-music-bar");
  await page.goto("/music/search?q=Mile");
  await expect(page.locator(".mus-row")).toHaveCount(12);
});
