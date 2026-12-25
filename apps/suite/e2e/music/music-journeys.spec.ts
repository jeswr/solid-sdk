// AUTHORED-BY Claude Opus 5.6
// What people do most in a music app, from the first press to the result.
import AxeBuilder from "@axe-core/playwright";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";
import { editSavedPod } from "../demo-storage";

test.use({ locale: "en" });
test.beforeEach(async ({ page }) => {
  await seedDemoSession(page);
});
const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) < 640;
const rows = (page: Page) => page.locator(".mus-row");
const titles = (list: Locator) => list.locator("strong").allTextContents();
const player = (page: Page) => page.getByRole("region", { name: "Music player", exact: true });
const toolbar = (page: Page) => page.getByRole("toolbar", { name: "Selected songs", exact: true });
/** The first visit fills the demo pod with music, which takes a busy machine a while. */
const loaded = (page: Page) => expect(rows(page).first()).toBeVisible({ timeout: 30_000 });
async function open(page: Page, path: string, title: string) {
  await page.goto(path);
  await expect(page.getByRole("heading", { level: 1, name: title, exact: true })).toBeVisible();
  await loaded(page);
}
async function openPlaylist(page: Page, name: string) {
  await page.goto("/music/playlists");
  await page
    .locator(".mus-content")
    .getByRole("link", { name: new RegExp(name) })
    .click();
  await expect(page.getByRole("heading", { level: 1, name, exact: true })).toBeVisible();
  await loaded(page);
}
async function play(page: Page, row: Locator) {
  if (isPhone(page)) await row.locator(".mus-track-name strong").click();
  else await row.dblclick();
  await expect(row).toHaveAttribute("data-state", "playing");
}
async function menu(page: Page, row: Locator, entry: string) {
  await row.getByRole("button", { name: /^More actions for / }).click();
  await page.getByRole("menuitem", { name: entry, exact: true }).click();
}
/** Drag a row by its handle onto another one, with a finger where the screen is touched. */
async function drag(page: Page, handle: Locator, target: Locator) {
  const from = await handle.boundingBox();
  const to = await target.boundingBox();
  if (!from || !to) throw new Error("Not on the page");
  const x = from.x + from.width / 2;
  const start = from.y + from.height / 2;
  const end = to.y + to.height / 2;
  const points = Array.from({ length: 8 }, (_, i) => start + ((end - start) * (i + 1)) / 8);
  if (await page.evaluate(() => navigator.maxTouchPoints > 0)) {
    const cdp = await page.context().newCDPSession(page);
    const touch = (type: "touchStart" | "touchMove" | "touchEnd", y?: number) =>
      cdp.send("Input.dispatchTouchEvent", {
        type,
        touchPoints: y === undefined ? [] : [{ x, y }],
      });
    await touch("touchStart", start);
    for (const y of points) await touch("touchMove", y);
    await touch("touchEnd");
  } else {
    await page.mouse.move(x, start);
    await page.mouse.down();
    for (const y of points) await page.mouse.move(x, y);
    await page.mouse.up();
  }
}

test("typing in the search box lists artists, albums, playlists and songs at once", async ({
  page,
}) => {
  await page.goto("/music");
  await loaded(page);
  if ((page.viewportSize()?.width ?? 0) < 768)
    await page.getByRole("button", { name: "Search in Music", exact: true }).click();
  const box = page.getByRole("combobox", { name: "Search in Music" });
  await box.click();
  await box.pressSequentially("so");
  const found = page.getByRole("group", { name: "Matches in Music" }).getByRole("option");
  await expect(found.first()).toContainText("Sol Anara");
  await expect(found.nth(1)).toContainText("Soft Horizons");
  await box.fill("deep");
  await expect(found).toHaveCount(1);
  await expect(found).toContainText("Playlist");
  await found.click();
  await expect(page.getByRole("heading", { level: 1, name: "Deep focus" })).toBeVisible();
});

test("several songs go into a new playlist, some of them are taken out, and Undo brings them back", async ({
  page,
}) => {
  await open(page, "/music/tracks", "Songs");
  const all = await titles(rows(page));
  // On a phone a tap in this menu used to play the song as well.
  await menu(page, rows(page).nth(1), "Select");
  await expect(player(page)).toHaveCount(0);
  await expect(rows(page).nth(1).getByRole("checkbox")).toBeFocused();
  await rows(page)
    .nth(4)
    .locator("strong")
    .click({ modifiers: ["Shift"] });
  await expect(toolbar(page).getByRole("status")).toHaveText("4 selected");
  await toolbar(page).getByRole("button", { name: "Add to playlist", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Add to playlist", exact: true });
  await dialog.getByRole("button", { name: "New playlist", exact: true }).click();
  await dialog.getByRole("textbox", { name: "New playlist" }).fill("Long drive");
  await page.keyboard.press("Enter");
  await expect(page.getByText("Added to Long drive")).toBeVisible();
  await expect(toolbar(page)).toHaveCount(0);

  await openPlaylist(page, "Long drive");
  await expect(rows(page).locator("strong")).toHaveText(all.slice(1, 5));
  await menu(page, rows(page).nth(0), "Select");
  await rows(page).nth(2).locator("strong").click();
  await toolbar(page).getByRole("button", { name: "Remove from playlist", exact: true }).click();
  await expect(rows(page)).toHaveCount(2);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(rows(page).locator("strong")).toHaveText(all.slice(1, 5));
  await expect(page.locator(".mus-save")).toBeHidden();
  await page.reload();
  await expect(rows(page).locator("strong")).toHaveText(all.slice(1, 5));

  // The same song is not put in twice without asking.
  await menu(page, rows(page).nth(0), "Add to playlist…");
  await page
    .getByRole("dialog", { name: "Add to playlist", exact: true })
    .getByRole("button", { name: /^Long drive/ })
    .click();
  const twice = page.getByRole("dialog", { name: "Already in Long drive", exact: true });
  await twice.getByRole("button", { name: "Back", exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(rows(page)).toHaveCount(4);
});

test("Escape and Select all while choosing songs", async ({ page }) => {
  await open(page, "/music/tracks", "Songs");
  await menu(page, rows(page).first(), "Select");
  await toolbar(page).getByRole("button", { name: "Select all", exact: true }).click();
  await expect(toolbar(page).getByRole("status")).toHaveText(
    `${await rows(page).count()} selected`,
  );
  await page.keyboard.press("Escape");
  await expect(toolbar(page)).toHaveCount(0);
  await expect(rows(page).getByRole("checkbox")).toHaveCount(0);
});

test("a playlist and the queue are put in order by dragging, by mouse or finger", async ({
  page,
}) => {
  await openPlaylist(page, "After hours");
  const before = await titles(rows(page));
  // A phone shows the handles once asked to.
  if (isPhone(page)) await page.getByRole("button", { name: "Change order", exact: true }).click();
  else await rows(page).nth(0).hover();
  await drag(page, rows(page).nth(0).locator(".mus-handle"), rows(page).nth(2));
  const moved = [before[1], before[2], before[0], ...before.slice(3)] as string[];
  await expect(rows(page).locator("strong")).toHaveText(moved);
  await expect(page.locator(".mus-save")).toBeHidden();
  await page.reload();
  await expect(rows(page).locator("strong")).toHaveText(moved);

  await play(page, rows(page).nth(0));
  await player(page).getByRole("button", { name: "Expand player", exact: true }).click();
  const now = page.getByRole("dialog", { name: "Now playing", exact: true });
  await now.getByRole("button", { name: "Queue", exact: true }).click();
  const queue = now.getByRole("list", { name: "Songs in the queue" }).getByRole("listitem");
  await drag(page, queue.nth(3).locator(".mus-handle"), queue.nth(1));
  await expect(queue.locator("strong")).toHaveText([
    moved[0],
    moved[3],
    moved[1],
    moved[2],
    ...moved.slice(4),
  ] as string[]);
  // Clearing the queue used to stop the music, with no way back.
  await now.getByRole("button", { name: "Clear queue", exact: true }).click();
  await expect(queue).toHaveCount(1);
  await expect(now.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
  await now.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(queue).toHaveCount(moved.length);
});

test("shuffle plays every song from here on, and is still on after a reload", async ({ page }) => {
  await openPlaylist(page, "After hours");
  const list = await titles(rows(page));
  // It used to leave songs before the current one, where they were never played.
  await play(page, rows(page).nth(4));
  const expand = () =>
    player(page).getByRole("button", { name: "Expand player", exact: true }).click();
  const now = page.getByRole("dialog", { name: "Now playing", exact: true });
  const shuffle = now.getByRole("button", { name: "Shuffle", exact: true });
  const queue = now.getByRole("list", { name: "Songs in the queue" }).getByRole("listitem");
  await expand();
  await now.getByRole("button", { name: "Queue", exact: true }).click();
  await shuffle.click();
  await expect(queue.first()).toHaveAttribute("aria-current", "true");
  await expect(queue.first()).toContainText(list[4] as string);
  const order = await titles(queue);
  expect(order.toSorted()).toEqual(list.toSorted());
  await page.reload();
  await expect(player(page)).toContainText(list[4] as string);
  await expand();
  await now.getByRole("button", { name: "Queue", exact: true }).click();
  await expect(shuffle).toHaveAttribute("aria-pressed", "true");
  await expect(queue.locator("strong")).toHaveText(order);
  await shuffle.click();
  await expect(queue.locator("strong")).toHaveText(list);
});

test("the volume and the lock screen follow the player", async ({ page }) => {
  await page.addInitScript(() => {
    const told: unknown[] = [];
    const set = navigator.mediaSession.setPositionState.bind(navigator.mediaSession);
    navigator.mediaSession.setPositionState = (state) => {
      told.push(state);
      set(state);
    };
    Object.assign(window, { told });
  });
  await open(page, "/music/tracks", "Songs");
  await play(page, rows(page).nth(1));
  const last = () =>
    page.evaluate(
      () => (window as unknown as { told: MediaPositionState[] }).told.at(-1) as MediaPositionState,
    );
  await expect.poll(async () => (await last())?.duration ?? 0).toBeGreaterThan(60);
  await player(page).getByRole("button", { name: "Expand player", exact: true }).click();
  const now = page.getByRole("dialog", { name: "Now playing", exact: true });
  await now.getByRole("slider", { name: "Seek" }).focus();
  await page.keyboard.press("PageDown");
  await page.keyboard.press("PageUp");
  await page.keyboard.press("PageUp");
  await expect.poll(async () => (await last()).position ?? 0).toBeGreaterThan(15);
  await page.keyboard.press("Escape");
  // Phones have their own volume buttons.
  if ((page.viewportSize()?.width ?? 0) <= 1100) return;
  const volume = player(page).getByRole("slider", { name: "Volume" });
  await volume.focus();
  for (let i = 0; i < 3; i++) await page.keyboard.press("PageDown");
  const left = await volume.getAttribute("aria-valuenow");
  expect(Number(left)).toBeLessThan(0.6);
  await page.reload();
  await expect(volume).toHaveAttribute("aria-valuenow", left as string);
  expect(await page.evaluate(() => document.querySelector("audio")?.volume)).toBe(Number(left));
});

test("the song that was pressed stays in view when the player appears", async ({ page }) => {
  await page.goto("/music/tracks");
  await loaded(page);
  // The row at the very bottom of the page, just above where the player will be.
  const index = await page.evaluate(() => {
    const content = document.querySelector(".mus-content") as HTMLElement;
    const { bottom } = content.getBoundingClientRect();
    return [...document.querySelectorAll(".mus-row")].findLastIndex(
      (row) => row.getBoundingClientRect().bottom <= bottom,
    );
  });
  const button = rows(page)
    .nth(index)
    .getByRole("button", { name: /^Play / });
  await button.focus();
  await page.keyboard.press("Enter");
  await expect(player(page)).toBeVisible();
  const pressed = rows(page)
    .nth(index)
    .getByRole("button", { name: /^Pause / });
  await expect(pressed).toBeFocused();
  // How far the player reaches over the song's name, at most, in the frames that are painted. The
  // player grows for "Loading song…" just now, and an intersection observer takes both positions in
  // the frame itself, after the page has reacted to the new size.
  const covered = (frames: number, taller = 0) =>
    player(page).evaluate(
      async (bar, { index, frames, taller }) => {
        bar.style.paddingTop = `${Number.parseFloat(getComputedStyle(bar).paddingTop) + taller}px`;
        let most = Number.NEGATIVE_INFINITY;
        for (let frame = 0; frame < frames; frame++) {
          const name = document.querySelectorAll(".mus-row")[index]?.querySelector("strong");
          if (!name) throw new Error("The song is not on the page");
          const seen = await new Promise<IntersectionObserverEntry[]>((resolve) => {
            const observer = new IntersectionObserver((entries) => {
              observer.disconnect();
              resolve(entries);
            });
            observer.observe(name);
            observer.observe(bar);
          });
          const at = (element: Element) =>
            seen.find((entry) => entry.target === element)?.boundingClientRect;
          most = Math.max(most, (at(name)?.bottom ?? Infinity) - (at(bar)?.top ?? 0));
        }
        return most;
      },
      { index, frames, taller },
    );
  expect(await covered(60)).toBeLessThanOrEqual(0);
  // Whatever the player has to say, and however long it says it.
  expect(await covered(3, 40)).toBeLessThanOrEqual(0);
});

test("a downloaded album plays from this device, and can be removed from it", async ({ page }) => {
  await page.goto("/music/albums");
  await page
    .getByRole("link", { name: /Night Garden/ })
    .first()
    .click();
  await expect(page.getByRole("heading", { level: 1, name: "Night Garden" })).toBeVisible();
  const songs = await rows(page).count();
  await page.getByRole("button", { name: "Download Night Garden", exact: true }).click();
  const remove = page.getByRole("button", { name: "Remove the download of Night Garden" });
  await expect(remove).toBeVisible({ timeout: 20_000 });
  await expect(rows(page).getByRole("img", { name: "Downloaded", exact: true })).toHaveCount(songs);

  // The files are gone from the pod, so what plays can only be the copies.
  await editSavedPod(page, (pod) => ({
    ...pod,
    resources: pod.resources.filter(([url]) => !url.includes("/music/files/")),
  }));
  await page.reload();
  await expect(remove).toBeVisible();
  await play(page, rows(page).first());
  await expect
    .poll(() => page.evaluate(() => document.querySelector("audio")?.currentTime ?? 0))
    .toBeGreaterThan(0.2);

  // They have a list of their own.
  await page.goto("/music/playlists");
  await page
    .locator(".mus-content")
    .getByRole("link", { name: /^Downloaded/ })
    .click();
  await expect(page.getByRole("heading", { level: 1, name: "Downloaded" })).toBeVisible();
  await expect(rows(page)).toHaveCount(songs);
  await menu(page, rows(page).first(), "Remove download");
  await expect(rows(page)).toHaveCount(songs - 1);
  await page.getByRole("button", { name: "Remove the download of Downloaded" }).click();
  await expect(rows(page)).toHaveCount(0);
});

test("an album gets a new cover from a picture on this device", async ({ page }) => {
  await page.goto("/music/albums");
  await page
    .getByRole("link", { name: /Night Garden/ })
    .first()
    .click();
  const hero = page.locator(".mus-hero-picture img");
  await expect(hero).toBeVisible();
  const before = await hero.getAttribute("src");
  await page.getByRole("button", { name: "More actions for Night Garden", exact: true }).click();
  await page.getByRole("menuitem", { name: "Edit album…", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Edit album", exact: true });
  const picture = dialog.getByLabel("Cover picture");
  await picture.setInputFiles({
    name: "notes.png",
    mimeType: "image/png",
    buffer: Buffer.from("not a picture"),
  });
  await expect(dialog.getByRole("alert")).toContainText("This picture can’t be read");
  // A wide picture is cropped to a square.
  const wide = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 1600;
    canvas.height = 1200;
    const context = canvas.getContext("2d");
    if (context) {
      context.fillStyle = "rebeccapurple";
      context.fillRect(0, 0, 1600, 1200);
    }
    return canvas.toDataURL("image/png").split(",")[1] ?? "";
  });
  await picture.setInputFiles({
    name: "cover.png",
    mimeType: "image/png",
    buffer: Buffer.from(wide, "base64"),
  });
  await expect(dialog.getByRole("img", { name: "The new cover" })).toBeVisible();
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(hero).not.toHaveAttribute("src", before ?? "");
  const size = () =>
    hero.evaluate((image: HTMLImageElement) => [image.naturalWidth, image.naturalHeight]);
  await expect.poll(size).toEqual([1000, 1000]);
  await page.reload();
  await expect.poll(size).toEqual([1000, 1000]);
});

test("a song with a corrected track or disc number moves to its place on the album", async ({
  page,
}) => {
  await page.goto("/music/albums");
  await page
    .locator(".mus-content")
    .getByRole("link", { name: /Soft Horizons/ })
    .first()
    .click();
  await expect(page.getByRole("heading", { level: 1, name: "Soft Horizons" })).toBeVisible();
  await loaded(page);
  const before = await titles(rows(page));
  const dialog = page.getByRole("dialog", { name: "Edit song", exact: true });
  const number = dialog.getByRole("textbox", { name: "Track number", exact: true });
  await menu(page, rows(page).first(), "Edit details…");
  await expect(number).toHaveValue("1");
  await number.fill("one");
  await dialog.getByRole("button", { name: /^Save/ }).click();
  await expect(dialog.getByRole("alert")).toContainText("whole numbers from 1");
  await number.fill("9");
  await dialog.getByRole("button", { name: /^Save/ }).click();
  await expect(dialog).toHaveCount(0);
  await expect(rows(page).locator("strong")).toHaveText([...before.slice(1), before[0] as string]);

  // On a disc of its own it comes last, under a heading for each disc.
  await menu(page, rows(page).first(), "Edit details…");
  await dialog.getByRole("textbox", { name: "Disc number", exact: true }).fill("2");
  await dialog.getByRole("button", { name: /^Save/ }).click();
  await expect(rows(page).last().locator("strong")).toHaveText(before[1] as string);
  await expect(page.getByText("Disc 2", { exact: true })).toBeVisible();
  await expect(page.locator(".mus-save")).toBeHidden();
  await page.reload();
  await expect(rows(page).last().locator("strong")).toHaveText(before[1] as string);
});

test("a song is found in a playlist, which can be seen and played in another order", async ({
  page,
}) => {
  await openPlaylist(page, "After hours");
  const list = page.getByRole("list", { name: "Playlist songs", exact: true });
  const titles = list.locator(".mus-track-name strong");
  await expect(titles).toHaveCount(8);
  const own = await titles.allTextContents();
  await page.getByRole("combobox", { name: "Sort playlist", exact: true }).selectOption("title");
  const sorted = [...own].sort((a, b) => a.localeCompare(b));
  await expect(titles).toHaveText(sorted);
  await page.locator(".mus-hero").getByRole("button", { name: "Play", exact: true }).click();
  await expect(player(page)).toContainText(sorted[0] as string);

  await page.getByRole("button", { name: "Find in this playlist", exact: true }).click();
  const field = page.getByRole("textbox", { name: "Find in this playlist", exact: true });
  await expect(field).toBeFocused();
  await field.fill("small hours");
  await expect(page.locator(".mus-found")).toHaveText(/^\d of 8$/);
  await expect(titles.first()).toHaveText(/Small Hours|Sleepless City|Passing Trains/);
  expect(
    (await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze()).violations,
  ).toEqual([]);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
    ),
  ).toBe(true);
  await field.fill("no such song");
  await page.getByRole("button", { name: "Show all songs", exact: true }).click();
  await expect(field).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("button", { name: "Find in this playlist", exact: true }),
  ).toBeFocused();
  // The playlist itself has kept its order.
  await page.getByRole("combobox", { name: "Sort playlist", exact: true }).selectOption("own");
  await expect(titles).toHaveText(own);
});
