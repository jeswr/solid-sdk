// AUTHORED-BY Codex GPT-6
import { expect, test } from "@playwright/test";
import { checkLargeWarning, collectionDemo, refuse, shareWithCarol } from "../collection-helpers";

test.beforeEach(({ page }) => collectionDemo(page));

test("adding songs to a shared playlist checks access and waits for a decision and a saved edit", async ({
  page,
}) => {
  test.slow();
  await page.goto("/music/tracks");
  const rows = page.locator(".mus-row");
  const menu = async (index: number, name: string) => {
    await rows.nth(index).locator(".mus-more").click();
    await page.getByRole("menuitem", { name, exact: true }).click();
  };
  const picker = page.getByRole("dialog", { name: "Add to playlist", exact: true });
  await menu(0, "Add to playlist…");
  await picker.getByRole("button", { name: "New playlist" }).click();
  const name = picker.getByRole("textbox", { name: "New playlist" });
  await name.fill("Night drive");
  await name.press("Enter");
  await expect(page.getByText("Added to Night drive")).toBeVisible();
  await page.goto("/music/playlists");
  await page
    .locator(".mus-content")
    .getByRole("link", { name: /Night drive/ })
    .click();
  await shareWithCarol(page, "Share Night drive");
  const sharing = page.getByRole("region", { name: "Sharing", exact: true });
  await expect(sharing).not.toContainText("Copying", { timeout: 60_000 });

  await page.goto("/music/tracks");
  await menu(1, "Select");
  await rows.nth(2).locator("strong").click();
  await page
    .getByRole("toolbar", { name: "Selected songs" })
    .getByRole("button", { name: "Add to playlist" })
    .click();
  const choice = picker.getByRole("button", { name: /^Night drive/ });
  await expect(choice).toContainText("Shared");
  await refuse(page, "GET /music/sharing.json");
  await choice.click();
  await expect(picker.getByRole("alert")).toContainText("check who");
  await refuse(page);
  await choice.press("Enter");
  const question = page.getByRole("alertdialog");
  await expect(question).toContainText("Night drive");
  await expect(question).toContainText("copies");
  await expect(question).toContainText("carol.demo.pod");
  await checkLargeWarning(page);
  await expect(question.getByRole("button", { name: "Cancel" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(choice).toBeFocused();
  await expect(choice).toContainText("1 song");

  await choice.click();
  const share = question.getByRole("button", { name: "Add and share" });
  await expect(share).toBeVisible();
  await refuse(page, "GET /music/shared/");
  await share.click();
  await expect(picker.getByRole("alert")).toContainText("Nothing was added");
  await expect(choice).toContainText("1 song");
  await refuse(page, "PUT /music/playlists/");
  await choice.click();
  await share.click();
  await expect(picker.getByRole("alert")).toContainText("add");
  await expect(picker).toContainText("2 songs");
  await expect(choice).toContainText("1 song");
  await refuse(page);
  await choice.click();
  await share.click();
  await expect(picker).toBeHidden();
  await expect(page.getByText("Added to Night drive")).toBeVisible();
  await page.goto("/music/playlists");
  await page
    .locator(".mus-content")
    .getByRole("link", { name: /Night drive/ })
    .click();
  await expect(rows).toHaveCount(3);

  // From inside the playlist the same choice applies.
  await page.getByRole("button", { name: "Add songs", exact: true }).click();
  const songs = page.getByRole("dialog", { name: "Add songs", exact: true });
  await songs.getByRole("searchbox").fill("golden");
  const golden = songs.getByRole("checkbox", { name: /Golden Thread/ });
  await golden.check();
  await songs.getByRole("button", { name: "Add selected songs" }).press("Enter");
  await question.getByRole("button", { name: "Cancel" }).click();
  await expect(golden).toBeChecked();
  await expect(songs.getByRole("searchbox")).toHaveValue("golden");
  await songs.getByRole("button", { name: "Add selected songs" }).click();
  await share.click();
  await expect(songs).toBeHidden();
  await expect(rows).toHaveCount(4);
});

test("a refused first addition keeps the song picker and search for a retry", async ({ page }) => {
  await page.goto("/music/playlists");
  await page
    .locator(".mus-content")
    .getByRole("button", { name: "New playlist", exact: true })
    .click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("textbox", { name: "Name", exact: true }).fill("Quiet songs");
  await dialog.getByRole("button", { name: "Create playlist" }).click();
  await page.getByRole("button", { name: "Add songs", exact: true }).click();
  const search = dialog.getByRole("searchbox");
  await search.fill("golden");
  const song = dialog.getByRole("checkbox", { name: /Golden Thread/ });
  await song.check();
  const add = dialog.getByRole("button", { name: "Add selected songs" });
  await refuse(page, "PUT /music/playlists/");
  await add.click();
  await expect(dialog.getByRole("alert")).toContainText("add");
  await expect(search).toHaveValue("golden");
  await expect(song).toBeChecked();
  await refuse(page);
  await add.click();
  await expect(dialog).toBeHidden();
  await page.reload();
  await expect(page.locator(".mus-row")).toHaveCount(1);
  await expect(page.locator(".mus-row")).toContainText("Golden Thread");
});

test("song details survive Escape, Back and a failed save", async ({ page }) => {
  await page.goto("/music/tracks");
  const row = page.locator(".mus-row").first();
  await row.locator(".mus-more").click();
  await page.getByRole("menuitem", { name: "Edit details…" }).click();
  const dialog = page.getByRole("dialog");
  const title = dialog.getByRole("textbox", { name: "Title", exact: true });
  await title.fill("A song for the road");
  await title.press("Escape");
  const question = page.getByRole("alertdialog");
  await question.getByRole("button", { name: "Keep editing" }).press("Enter");
  await expect(title).toHaveValue("A song for the road");
  await page.goBack();
  await expect(question).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(title).toHaveValue("A song for the road");
  await refuse(page, "PUT /music/tracks/");
  await title.press("Enter");
  await expect(dialog.getByRole("alert")).toBeVisible();
  await expect(title).toHaveValue("A song for the road");
  await refuse(page);
  await title.press("Enter");
  await expect(dialog).toBeHidden();
  await page.reload();
  await expect(page.locator(".mus-row").filter({ hasText: "A song for the road" })).toHaveCount(1);
});

test("a new playlist name and its details survive an accidental close", async ({ page }) => {
  await page.goto("/music/playlists");
  const dialog = page.getByRole("dialog");
  for (const name of ["New playlist", "New smart playlist"]) {
    await page.locator(".mus-content").getByRole("button", { name, exact: true }).click();
    const field = dialog.getByRole("textbox", { name: "Name", exact: true });
    await field.fill("Morning music");
    if (name === "New playlist")
      await dialog.getByLabel("Description").fill("While making breakfast");
    await page.keyboard.press("Escape");
    const question = page.getByRole("alertdialog");
    await question.getByRole("button", { name: "Keep editing" }).click();
    await expect(field).toHaveValue("Morning music");
    if (name === "New playlist")
      await expect(dialog.getByLabel("Description")).toHaveValue("While making breakfast");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await question.getByRole("button", { name: "Discard" }).click();
    await expect(dialog).toBeHidden();
  }
});
