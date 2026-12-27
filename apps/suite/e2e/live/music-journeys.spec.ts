// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
// Someone's own songs on a real server: added from files, put in a playlist, downloaded, and
// played with the connection gone.
import type { Page } from "@playwright/test";
import { expect, PHONE, type SignedIn, settled, signedIn, test } from "./people";

/** A second of a quiet tone, so that each file is a different song. */
function tone(pitch: number): Buffer {
  const rate = 8_000;
  const samples = rate * 6;
  const file = Buffer.alloc(44 + samples * 2);
  file.write("RIFF", 0);
  file.writeUInt32LE(36 + samples * 2, 4);
  file.write("WAVEfmt ", 8);
  file.writeUInt32LE(16, 16);
  file.writeUInt16LE(1, 20);
  file.writeUInt16LE(1, 22);
  file.writeUInt32LE(rate, 24);
  file.writeUInt32LE(rate * 2, 28);
  file.writeUInt16LE(2, 32);
  file.writeUInt16LE(16, 34);
  file.write("data", 36);
  file.writeUInt32LE(samples * 2, 40);
  for (let i = 0; i < samples; i++)
    file.writeInt16LE(Math.round(2_000 * Math.sin((2 * Math.PI * pitch * i) / rate)), 44 + i * 2);
  return file;
}

/** Adds a song for each name, and closes the dialog once they are in the library. */
async function addSongs(page: Page, tones: Record<string, number>) {
  await page.goto("/music/tracks");
  await page.getByRole("button", { name: "Add music", exact: true }).first().click();
  await page.getByRole("menuitem", { name: "Music files…", exact: true }).click();
  const upload = page.getByRole("dialog", { name: "Add music files", exact: true });
  await upload.getByLabel("Choose audio files and lyrics").setInputFiles(
    Object.entries(tones).map(([name, pitch]) => ({
      name: `${name}.wav`,
      mimeType: "audio/wav",
      buffer: tone(pitch),
    })),
  );
  const count = Object.keys(tones).length;
  await expect(upload.getByRole("status")).toContainText(
    `Added ${count} ${count === 1 ? "song" : "songs"}`,
    { timeout: 30_000 },
  );
  await upload.getByRole("button", { name: "Close", exact: true }).click();
}
/** Puts the songs of the open list in a new playlist. */
async function makePlaylist(page: Page, name: string) {
  const row = page.locator(".mus-row").first();
  await row.getByRole("button", { name: /^More actions for / }).click();
  await page.getByRole("menuitem", { name: "Select", exact: true }).click();
  const chosen = page.getByRole("toolbar", { name: "Selected songs", exact: true });
  await chosen.getByRole("button", { name: "Select all", exact: true }).click();
  await chosen.getByRole("button", { name: "Add to playlist", exact: true }).click();
  const dialog = page.getByRole("dialog");
  // A first playlist only needs a name. With others to choose from, a new one is asked for: another
  // journey may have made one in this person's pod.
  const field = dialog.getByRole("textbox", { name: "New playlist" });
  const another = dialog.getByRole("button", { name: "New playlist", exact: true });
  await expect(field.or(another)).toBeVisible();
  if (await another.isVisible()) await another.click();
  await field.fill(name);
  await dialog.getByRole("button", { name: /^Create/ }).click();
  await expect(dialog).toBeHidden();
  await settled(page);
  await page.goto("/music/playlists");
  await page
    .locator(".mus-content")
    .getByRole("link", { name: new RegExp(name) })
    .click();
  await expect(page.getByRole("heading", { level: 1, name, exact: true })).toBeVisible();
}
const hears = (page: Page) =>
  expect
    .poll(() => page.evaluate(() => document.querySelector("audio")?.currentTime ?? 0), {
      timeout: 30_000,
    })
    .toBeGreaterThan(0.2);

test("Music adds songs, undoes a deletion, and plays a download without a connection", async ({
  page,
}) => {
  test.slow();
  const rows = page.locator(".mus-row");
  await addSongs(page, { "Low tone": 220, "High tone": 440 });
  await expect(rows).toHaveCount(2);
  await makePlaylist(page, "Tones");
  await expect(rows).toHaveCount(2);

  // A deleted song comes back with Undo, also to its place in the playlist.
  const titles = () => rows.locator(".mus-track-name strong").allTextContents();
  const order = await titles();
  const deleteFirst = async () => {
    await rows
      .first()
      .getByRole("button", { name: /^More actions for / })
      .click();
    await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
    await expect(page.getByText(/^Deleted “/).first()).toBeVisible();
    await expect(rows).toHaveCount(1);
  };
  const list = page.url();
  await page.goto("/music/tracks");
  await expect(rows).toHaveCount(2);
  await deleteFirst();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(rows).toHaveCount(2);
  await settled(page);
  await page.goto(list);
  await expect.poll(titles).toEqual(order);

  await page.getByRole("button", { name: "Download Tones", exact: true }).click();
  await expect(page.getByRole("button", { name: "Remove the download of Tones" })).toBeVisible({
    timeout: 30_000,
  });
  await settled(page);

  // The person's own browser: the `context` fixture is another, empty one.
  await page.context().setOffline(true);
  try {
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(page.getByText("No connection. Your downloaded songs still play.")).toBeVisible({
      timeout: 30_000,
    });
    // One tap plays a song on a phone, and a second one stops it.
    if (PHONE) await rows.first().click();
    else await rows.first().dblclick();
    await expect
      .poll(() => page.evaluate(() => document.querySelector("audio")?.currentTime ?? 0))
      .toBeGreaterThan(0.2);
  } finally {
    await page.context().setOffline(false);
  }

  // Once Undo is over, the song's file goes from the server as well.
  await page.goto("/music/tracks");
  await expect(rows).toHaveCount(2);
  const gone = page.waitForResponse(
    (response) =>
      response.request().method() === "DELETE" && response.url().includes("/music/files/"),
    { timeout: 45_000 },
  );
  await deleteFirst();
  await page.mouse.move(0, 0);
  expect((await gone).ok()).toBe(true);
  await page.reload();
  await expect(rows).toHaveCount(1);
});

test.describe("two people", () => {
  let alice: SignedIn;
  let bob: SignedIn;
  test.beforeAll(async ({ browser }) => {
    // Each is kept as soon as it is there, so that one failing still closes the other.
    const people = await Promise.allSettled([
      signedIn(browser, "Alice").then((person) => {
        alice = person;
      }),
      signedIn(browser, "Bob").then((person) => {
        bob = person;
      }),
    ]);
    for (const person of people) if (person.status === "rejected") throw person.reason;
  });
  test.afterAll(async () => {
    const closed = await Promise.allSettled([alice?.close(), bob?.close()]);
    for (const result of closed) if (result.status === "rejected") throw result.reason;
  });

  test("a shared playlist plays for the other person, follows its edits, and ends for them", async () => {
    test.slow();
    const page = await alice.context.newPage();
    const rows = page.locator(".mus-row");
    await addSongs(page, { "Low tone": 220, "High tone": 440, "Kept private": 330 });
    await expect(rows).toHaveCount(3);
    await makePlaylist(page, "Tones for Bob");
    await rows
      .filter({ hasText: "Kept private" })
      .getByRole("button", { name: /^More actions for / })
      .click();
    await page.getByRole("menuitem", { name: "Remove from playlist", exact: true }).click();
    await expect(rows).toHaveCount(2);
    await settled(page);

    // Everything that is written from here on, for what must never change.
    const written: string[] = [];
    page.on("request", (request) => {
      if (!["GET", "HEAD", "OPTIONS"].includes(request.method())) written.push(request.url());
    });
    await page.getByRole("button", { name: "More actions for Tones for Bob", exact: true }).click();
    await page.getByRole("menuitem", { name: "Share…", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: /^Share / });
    await expect(dialog.getByText(/^They get copies of 2 songs \(.+B\) to play/)).toBeVisible();
    const picker = dialog.getByRole("combobox", { name: "Add people", exact: true });
    await picker.fill(bob.person.webId);
    await picker.press("Enter");
    await dialog.getByRole("button", { name: "Share", exact: true }).click();
    await expect(
      dialog
        .getByRole("region", { name: "People with access", exact: true })
        .getByRole("listitem")
        .filter({ hasText: bob.person.name }),
    ).toBeVisible();
    await dialog.getByRole("button", { name: "Copy link", exact: true }).click();
    await expect(dialog.getByText("Link copied", { exact: true })).toBeVisible();
    const link = await page.evaluate(() => navigator.clipboard.readText());
    await dialog.getByRole("button", { name: "Done", exact: true }).click();
    const sharing = page.getByRole("region", { name: "Sharing", exact: true });
    await expect(sharing).toContainText("Shared with 1 person");
    await expect(sharing).not.toContainText("Copying", { timeout: 30_000 });
    await settled(page);
    expect(written.filter((url) => url.includes("/music/files/"))).toEqual([]);
    expect(written.filter((url) => url.includes("/music/tracks/"))).toEqual([]);

    const theirs = await bob.context.newPage();
    await theirs.goto(link);
    // Both have a pod at the same host, which therefore learns nothing new from his asking.
    await theirs.getByRole("button", { name: "Open with your account", exact: true }).click();
    await expect(
      theirs.getByRole("heading", { level: 1, name: "Tones for Bob", exact: true }),
    ).toBeVisible();
    const songs = theirs.locator(".mus-row");
    await expect(songs).toHaveCount(2);
    await expect(songs.getByRole("button", { name: /^Play / })).toHaveCount(2, { timeout: 30_000 });
    // As on the owner's shelf, a second tap on a phone pauses the song.
    if (PHONE) await songs.first().locator(".mus-track-name strong").click();
    else await songs.first().dblclick();
    await expect(songs.first()).toHaveAttribute("data-state", "playing", { timeout: 30_000 });
    await hears(theirs);
    // The next one follows by itself: each is a few seconds long.
    await expect(songs.nth(1)).toHaveAttribute("data-state", "playing", { timeout: 30_000 });
    await hears(theirs);

    // Bob keeps a song for himself.
    await songs
      .first()
      .getByRole("button", { name: /^More actions for / })
      .click();
    await theirs.getByRole("menuitem", { name: "Add to my music", exact: true }).click();
    await expect(theirs.getByText("Added 1 song.", { exact: true })).toBeVisible({
      timeout: 30_000,
    });

    // A song that Alice takes out leaves his page when he comes back to it.
    await rows
      .first()
      .getByRole("button", { name: /^More actions for / })
      .click();
    await page.getByRole("menuitem", { name: "Remove from playlist", exact: true }).click();
    await expect(rows).toHaveCount(1);
    await expect
      .poll(
        async () => {
          await theirs.evaluate(() => window.dispatchEvent(new Event("focus")));
          return songs.count();
        },
        // Every look reads his own library again as well.
        { timeout: 60_000, intervals: [3_000] },
      )
      .toBe(1);

    await sharing.getByRole("button", { name: "Stop sharing", exact: true }).click();
    await page
      .getByRole("dialog", { name: "Stop sharing Tones for Bob?", exact: true })
      .getByRole("button", { name: "Stop sharing", exact: true })
      .click();
    await expect(sharing).toHaveCount(0, { timeout: 30_000 });
    await expect(rows).toHaveCount(1);
    // What the server says about a folder that is gone, or that he may not ask about.
    await expect
      .poll(
        async () => {
          await theirs.evaluate(() => window.dispatchEvent(new Event("focus")));
          return theirs
            .getByRole("heading", { name: /no longer shared|can’t open this music/ })
            .count();
        },
        // Every look reads his own library again as well.
        { timeout: 60_000, intervals: [3_000] },
      )
      .toBe(1);
    // What he kept is his.
    await theirs.goto("/music/tracks");
    await expect(theirs.locator(".mus-row")).toHaveCount(1);
    await theirs.close();
    await page.close();
  });
});
