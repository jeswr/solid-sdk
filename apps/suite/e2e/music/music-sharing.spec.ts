// AUTHORED-BY Claude Opus 5.6
// Sharing a playlist from start to end, and what the people it is shared with find.
import AxeBuilder from "@axe-core/playwright";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { serializeMusic } from "../../src/apps/music/lib/model";
import { sharedFolder, sharedHref } from "../../src/apps/music/lib/shared/address";
import { type SharedList, writeList } from "../../src/apps/music/lib/shared/list";
import { DEMO_ROOT, FRIENDS_ROOT } from "../../src/lib/demo-pod/constants";
import { seedDemoSession } from "../demo-session";

test.use({ locale: "en" });
test.beforeEach(async ({ page }) => {
  await seedDemoSession(page);
});
const CAROL = "https://carol.demo.pod/profile/card#me";
const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) < 640;
const rows = (page: Page) => page.locator(".mus-row");
const player = (page: Page) => page.getByRole("region", { name: "Music player", exact: true });
const sharing = (page: Page) => page.getByRole("region", { name: "Sharing", exact: true });
const heading = (page: Page, name: string) =>
  page.getByRole("heading", { level: 1, name, exact: true });
async function choose(page: Page, menu: string, entry: string) {
  await page.getByRole("button", { name: `More actions for ${menu}`, exact: true }).click();
  await page.getByRole("menuitem", { name: entry, exact: true }).click();
}
async function play(page: Page, row: Locator) {
  if (isPhone(page)) await row.locator(".mus-track-name strong").click();
  else await row.dblclick();
  await expect(row).toHaveAttribute("data-state", "playing", { timeout: 30_000 });
}
async function accessible(page: Page) {
  const result = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
    .analyze();
  expect(result.violations).toEqual([]);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
    ),
  ).toBe(true);
}
/** What the demo pod answers, as a server would. */
const status = (page: Page, url: string) =>
  page.evaluate(async (url) => (await window.__suiteDemoPod?.fetch(url))?.status, url);
async function sharedFolders(page: Page): Promise<string[]> {
  const settings = await page.evaluate(async (url) => {
    const response = await window.__suiteDemoPod?.fetch(url);
    return response?.ok ? ((await response.json()) as unknown) : undefined;
  }, `${DEMO_ROOT}music/sharing.json`);
  const { lists } = (settings ?? { lists: {} }) as { lists: Record<string, { folder: string }> };
  return Object.values(lists).map(({ folder }) => sharedFolder(DEMO_ROOT, folder));
}

test("a playlist is shared, follows its edits, and is closed again", async ({ page }) => {
  // The demo's songs are composed in the browser, and here copied as well.
  test.slow();
  await page.goto("/music/tracks");
  await expect(rows(page).first()).toBeVisible({ timeout: 30_000 });
  await rows(page)
    .nth(0)
    .getByRole("button", { name: /^More actions for / })
    .click();
  await page.getByRole("menuitem", { name: "Add to playlist…", exact: true }).click();
  const adding = page.getByRole("dialog", { name: "Add to playlist", exact: true });
  await adding.getByRole("button", { name: "New playlist", exact: true }).click();
  await adding.getByRole("textbox", { name: "New playlist" }).fill("Evening walk");
  await page.keyboard.press("Enter");
  await expect(page.getByText("Added to Evening walk")).toBeVisible();
  await page.goto("/music/playlists");
  await page
    .locator(".mus-content")
    .getByRole("link", { name: /Evening walk/ })
    .click();
  await expect(heading(page, "Evening walk")).toBeVisible();
  await expect(rows(page)).toHaveCount(1);

  await page.getByRole("button", { name: "Share Evening walk", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: /^Share/ });
  await expect(dialog.getByText(/^They get copies of 1 song \(.+B\) to play/)).toBeVisible();
  await dialog.getByRole("combobox", { name: "Add people", exact: true }).fill(CAROL);
  await dialog.getByRole("button", { name: "Share", exact: true }).click();
  await expect(
    dialog.getByRole("listitem", { name: /^(Carol Wilder|https:\/\/carol\.demo\.pod\/)/ }),
  ).toBeVisible();
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  await expect(sharing(page)).toContainText("Shared with 1 person");
  await accessible(page);
  const [folder] = await sharedFolders(page);
  if (!folder) throw new Error("Not shared");

  // What Carol would open: the same list, from its own folder.
  await expect(sharing(page)).not.toContainText("Copying", { timeout: 60_000 });
  await expect(sharing(page).getByRole("alert")).toHaveCount(0);
  await page.goto(sharedHref(folder));
  await expect(heading(page, "Evening walk")).toBeVisible();
  await expect(rows(page).getByRole("button", { name: /^Play / })).toHaveCount(1, {
    timeout: 60_000,
  });
  await play(page, rows(page).first());
  await page.getByRole("link", { name: "Go to your own playlist", exact: true }).click();
  await expect(sharing(page)).toBeVisible();

  await sharing(page).getByRole("button", { name: "Stop sharing", exact: true }).click();
  const confirm = page.getByRole("dialog", { name: "Stop sharing Evening walk?", exact: true });
  await expect(confirm).toContainText("the copies made for them are deleted");
  await confirm.getByRole("button", { name: "Stop sharing", exact: true }).click();
  await expect(page.getByText("“Evening walk” is no longer shared")).toBeVisible();
  await expect(sharing(page)).toHaveCount(0);
  expect(await status(page, folder)).toBe(404);
  expect(await sharedFolders(page)).toEqual([]);
  // The playlist itself is as it was.
  await expect(rows(page)).toHaveCount(1);
});

/** Presses Tab until this has the focus, as far as a person would go. */
async function tabTo(page: Page, target: Locator) {
  await expect(target).toBeEnabled();
  for (let presses = 0; presses < 40; presses++) {
    if (await target.evaluate((element) => element === document.activeElement)) return;
    await page.keyboard.press("Tab");
  }
  await expect(target).toBeFocused();
}
test("a playlist is shared and closed again with the keyboard alone", async ({ page }) => {
  test.slow();
  await page.goto("/music/playlists");
  const list = page
    .locator(".mus-content")
    .getByRole("list", { name: "Your playlists", exact: true })
    .getByRole("link")
    .first();
  await list.press("Enter", { timeout: 30_000 });
  const share = page.getByRole("button", { name: /^Share / });
  await expect(share).toBeEnabled();
  await share.press("Enter");
  const dialog = page.getByRole("dialog", { name: /^Share/ });
  await tabTo(page, dialog.getByRole("combobox", { name: "Add people", exact: true }));
  await page.keyboard.type(CAROL);
  await page.keyboard.press("Enter");
  const send = dialog.getByRole("button", { name: "Share", exact: true });
  await tabTo(page, send);
  await page.keyboard.press("Enter");
  await expect(dialog.getByRole("listitem", { name: /carol/i })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  const manage = page.getByRole("button", { name: /^Manage sharing of / });
  await expect(manage).toBeFocused();
  await expect(sharing(page)).toContainText("Shared with 1 person");
  await expect(sharing(page)).not.toContainText("Copying", { timeout: 90_000 });

  await tabTo(page, sharing(page).getByRole("button", { name: "Stop sharing", exact: true }));
  await page.keyboard.press("Enter");
  const confirm = page.getByRole("dialog", { name: /^Stop sharing / });
  await tabTo(page, confirm.getByRole("button", { name: "Stop sharing", exact: true }));
  await page.keyboard.press("Enter");
  await expect(sharing(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Share / })).toBeVisible();
  // Whoever goes on with the keyboard is still on the page, not back at its start.
  await expect(page.locator(".mus-hero, .mus-content").locator(":focus")).not.toHaveCount(0);
});

test("a long playlist is still copied in another app, which shows how far it is", async ({
  page,
}) => {
  test.slow();
  await page.goto("/music/playlists");
  await page
    .locator(".mus-content")
    .getByRole("list", { name: "Your playlists", exact: true })
    .getByRole("link")
    .first()
    .click({ timeout: 30_000 });
  await page.getByRole("button", { name: /^Share / }).click();
  const dialog = page.getByRole("dialog", { name: /^Share/ });
  await dialog.getByRole("combobox", { name: "Add people", exact: true }).fill(CAROL);
  await dialog.getByRole("button", { name: "Share", exact: true }).click();
  await expect(dialog.getByRole("listitem", { name: /carol/i })).toBeVisible();
  // The demo's songs, which are composed when they are read, wait until the person is in another app.
  await page.evaluate(() => {
    const compose = Worker.prototype.postMessage as (this: Worker, message: unknown) => void;
    const held = new Promise<void>((resolve) => {
      window.addEventListener("test:go-on", () => resolve(), { once: true });
    });
    Worker.prototype.postMessage = function (message: unknown) {
      void held.then(() => compose.call(this, message));
    };
  });
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  await expect(sharing(page)).toContainText("Copying the songs.");

  // It used to stop here, and the other person could play only what had been copied so far.
  await page
    .getByRole("link", { name: "Drive", exact: true })
    .filter({ visible: true })
    .first()
    .click();
  await expect(page).toHaveURL(/\/drive/);
  const bar = page.getByRole("region", { name: "Copying songs to share", exact: true });
  await expect(bar.getByRole("link")).toContainText(/^Copying “.+” to share: \d of 8$/);
  const axe = await new AxeBuilder({ page }).include(".mus-bar-adding").analyze();
  expect(axe.violations).toEqual([]);
  await page.evaluate(() => window.dispatchEvent(new Event("test:go-on")));
  await expect(bar).toHaveCount(0, { timeout: 90_000 });
  const [folder] = await sharedFolders(page);
  await page.goto(sharedHref(folder as string));
  await expect(rows(page).getByRole("button", { name: /^Play / })).toHaveCount(8, {
    timeout: 30_000,
  });
});

test("Stop sharing closes the list at once, also while its songs are still being copied", async ({
  page,
}) => {
  await page.goto("/music/playlists");
  await page
    .locator(".mus-content")
    .getByRole("list", { name: "Your playlists", exact: true })
    .getByRole("link")
    .first()
    .click({ timeout: 30_000 });
  await page.getByRole("button", { name: /^Share / }).click();
  const dialog = page.getByRole("dialog", { name: /^Share/ });
  await dialog.getByRole("combobox", { name: "Add people", exact: true }).fill(CAROL);
  await dialog.getByRole("button", { name: "Share", exact: true }).click();
  await expect(dialog.getByRole("listitem", { name: /carol/i })).toBeVisible();
  // The songs are never composed, so the copying can't get on.
  await page.evaluate(() => {
    Worker.prototype.postMessage = () => {};
  });
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  await expect(sharing(page)).toContainText("Copying the songs.");
  const [folder] = await sharedFolders(page);
  // It used to wait for the copying first.
  await sharing(page).getByRole("button", { name: "Stop sharing", exact: true }).click();
  await page
    .getByRole("dialog", { name: /^Stop sharing / })
    .getByRole("button", { name: "Stop sharing", exact: true })
    .click();
  await expect(page.getByText(/^“.+” is no longer shared$/).first()).toBeVisible();
  await expect(sharing(page)).toHaveCount(0);
  expect(await status(page, folder as string)).toBe(404);
  expect(await sharedFolders(page)).toEqual([]);
});

test("closing the dialog without choosing anyone shares and copies nothing", async ({ page }) => {
  await page.goto("/music/albums");
  await page
    .locator(".mus-content")
    .getByRole("link", { name: /Soft Horizons/ })
    .first()
    .click();
  await expect(heading(page, "Soft Horizons")).toBeVisible();
  await choose(page, "Soft Horizons", "Share…");
  const dialog = page.getByRole("dialog", { name: /^Share/ });
  await expect(dialog.getByText(/^They get copies of 5 songs/)).toBeVisible({ timeout: 30_000 });
  // Back closes a dialog that fills a phone's screen, Escape one in the middle of a page.
  if (isPhone(page)) await page.goBack();
  else await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(heading(page, "Soft Horizons")).toBeVisible();
  await expect(sharing(page)).toHaveCount(0);
  for (const folder of await sharedFolders(page))
    expect(await status(page, `${folder}list.ttl`)).toBe(404);
});

test("a friend's playlist is in the sidebar, plays, and gives a song to keep", async ({ page }) => {
  test.slow();
  await page.goto("/music");
  await expect(page.locator(".mus-content").getByRole("heading").first()).toBeVisible({
    timeout: 30_000,
  });
  const link = page
    .getByRole("navigation", { name: "Music", exact: true })
    .getByRole("list", { name: "Shared with you", exact: true })
    .getByRole("link", { name: "Songs for the road", exact: true });
  const sidebar = page.getByRole("button", { name: "Toggle sidebar", exact: true });
  if ((await sidebar.getAttribute("aria-expanded")) === "false") await sidebar.click();
  await link.click();
  await expect(heading(page, "Songs for the road")).toBeVisible();
  await expect(page.locator(".mus-hero")).toContainText(/Shared by Maya/);
  await expect(rows(page)).toHaveCount(4);
  await accessible(page);
  await play(page, rows(page).nth(1));
  await expect(player(page)).toContainText("Two Lane Morning");
  // Someone else's song has no heart: it isn't in this library.
  await expect(page.getByRole("button", { name: /^(Like|Unlike) / })).toHaveCount(0);

  await rows(page)
    .nth(2)
    .getByRole("button", { name: /^More actions for / })
    .click();
  await page.getByRole("menuitem", { name: "Add to my music", exact: true }).click();
  await expect(page.getByText("Added 1 song.", { exact: true })).toBeVisible({ timeout: 60_000 });
  await page.goto("/music/search?q=Rest%20Stop");
  await expect(rows(page).filter({ hasText: "Rest Stop" })).toContainText("Echo Orchard");
});

test("all of a friend's playlist can be kept, also after sharing a long one", async ({ page }) => {
  test.slow();
  // The demo saves what it holds in one go, which the copies of a shared playlist once outgrew.
  await page.goto("/music/playlists");
  const lists = page.locator(".mus-content");
  await lists
    .getByRole("list", { name: "Your playlists", exact: true })
    .getByRole("link")
    .first()
    .click({ timeout: 30_000 });
  await page.getByRole("button", { name: /^Share / }).click();
  const dialog = page.getByRole("dialog", { name: /^Share/ });
  await dialog.getByRole("combobox", { name: "Add people", exact: true }).fill(CAROL);
  await dialog.getByRole("button", { name: "Share", exact: true }).click();
  await expect(dialog.getByRole("listitem", { name: /carol/i })).toBeVisible();
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  await expect(sharing(page)).toContainText("Shared with 1 person");
  await expect(sharing(page)).not.toContainText("Copying", { timeout: 90_000 });

  await page.goto("/music/playlists");
  await lists.getByRole("link", { name: /^Songs for the road/ }).click();
  await page.getByRole("button", { name: "Add to my music", exact: true }).click();
  await expect(page.getByText("Added 4 songs.", { exact: true })).toBeVisible({ timeout: 60_000 });
  await page.goto("/music/search?q=Harbour%20Lights");
  await expect(rows(page).filter({ hasText: "Harbour Lights" })).toHaveCount(1);
});

test("a link from elsewhere asks first, then says what it found", async ({ page }) => {
  const folder = (id: string) => `https://carol.example/music/shared/${id.padEnd(20, "0")}/`;
  const list: SharedList = {
    kind: "album",
    name: "Porch recordings",
    description: "",
    order: ["one", "two"],
    songs: [
      { key: "one", title: "Crickets", artists: ["Carol"], album: "it", track: 1, audio: "a.mp3" },
      { key: "two", title: "Rain on tin", artists: ["Carol"], album: "it", track: 2 },
    ],
    albums: [{ key: "it", title: "Porch recordings", artists: ["Carol"], year: 2025 }],
  };
  const body = await serializeMusic(writeList(folder("open"), list));
  const asked: string[] = [];
  const cors = { "access-control-allow-origin": "*", "access-control-expose-headers": "*" };
  await page.route("https://carol.example/**", (route) => {
    const url = route.request().url();
    asked.push(url);
    if (url === `${folder("open")}list.ttl`)
      return route.fulfill({ contentType: "text/turtle", headers: cors, body });
    if (url.startsWith(folder("down"))) return route.abort("connectionrefused");
    return route.fulfill({ status: url.startsWith(folder("gone")) ? 404 : 403, headers: cors });
  });
  const open = async (id: string) => {
    await page.goto(sharedHref(folder(id)));
    await page.getByRole("button", { name: "Open", exact: true }).click();
  };
  await page.goto(sharedHref(folder("open")));
  await expect(page.getByText(/carol\.example, which will see/)).toBeVisible();
  expect(asked).toEqual([]);
  await page.getByRole("button", { name: "Open", exact: true }).click();
  await expect(heading(page, "Porch recordings")).toBeVisible();
  await expect(page.locator(".mus-hero")).toContainText("Shared from carol.example");
  await expect(page.getByText(/^1 song is still being copied/)).toBeVisible();
  await expect(rows(page).nth(1)).toContainText("Still being copied");
  expect(asked).toEqual([`${folder("open")}list.ttl`]);

  // Kept in the sidebar until it is taken out.
  await choose(page, "Porch recordings", "Keep in the sidebar");
  await expect(page.getByText("“Porch recordings” is now in the sidebar")).toBeVisible();
  await choose(page, "Porch recordings", "Remove from the sidebar");
  await expect(page.getByText("Removed “Porch recordings” from the sidebar")).toBeVisible();

  for (const [id, title] of [
    ["private", "You can’t open this music"],
    ["gone", "This music is no longer shared"],
    ["down", "Couldn’t reach carol.example"],
  ] as const) {
    await open(id);
    await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
    await accessible(page);
  }
  await page.goto("/music/shared/not-an-address");
  await expect(page.getByRole("heading", { name: "This link isn’t a shared list" })).toBeVisible();
});

test("lists from other people are also beside one's own playlists, where a phone shows them", async ({
  page,
}) => {
  await page.goto("/music/playlists");
  await page
    .locator(".mus-content")
    .getByRole("list", { name: "Shared with you", exact: true })
    .getByRole("link", { name: /^Songs for the road/ })
    .click({ timeout: 30_000 });
  await expect(heading(page, "Songs for the road")).toBeVisible();
  await expect(rows(page)).toHaveCount(4);
});

test("a list that a friend stopped sharing says so", async ({ page }) => {
  await page.goto(sharedHref(`${FRIENDS_ROOT}music/shared/this-one-was-ended/`));
  await expect(page.getByRole("heading", { name: "This music is no longer shared" })).toBeVisible({
    timeout: 30_000,
  });
  await page.getByRole("link", { name: "Go to your music", exact: true }).click();
  await expect(page).toHaveURL(/\/music$/);
});
