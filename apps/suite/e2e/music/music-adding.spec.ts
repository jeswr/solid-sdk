// AUTHORED-BY Claude Opus 5.6
import { mkdir, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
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
