// AUTHORED-BY Claude Opus 5.6
// Someone's own songs on a real server: added from files, put in a playlist, downloaded, and
// played with the connection gone.
import { expect, PHONE, settled, test } from "./people";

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

test("Music adds songs, chooses them into a playlist, and plays a download without a connection", async ({
  page,
}) => {
  test.slow();
  await page.goto("/music/tracks");
  await page.getByRole("button", { name: "Add music", exact: true }).first().click();
  await page.getByRole("menuitem", { name: "Music files…", exact: true }).click();
  const upload = page.getByRole("dialog", { name: "Add music files", exact: true });
  await upload.getByLabel("Choose audio files and lyrics").setInputFiles([
    { name: "Low tone.wav", mimeType: "audio/wav", buffer: tone(220) },
    { name: "High tone.wav", mimeType: "audio/wav", buffer: tone(440) },
  ]);
  await expect(upload.getByRole("status")).toContainText("Added 2 songs", { timeout: 30_000 });
  await upload.getByRole("button", { name: "Close", exact: true }).click();
  const rows = page.locator(".mus-row");
  await expect(rows).toHaveCount(2);

  await rows
    .first()
    .getByRole("button", { name: /^More actions for / })
    .click();
  await page.getByRole("menuitem", { name: "Select", exact: true }).click();
  const chosen = page.getByRole("toolbar", { name: "Selected songs", exact: true });
  await chosen.getByRole("button", { name: "Select all", exact: true }).click();
  await chosen.getByRole("button", { name: "Add to playlist", exact: true }).click();
  const dialog = page.getByRole("dialog");
  // Without a playlist to choose, the dialog opens at the name of a first one.
  await dialog.getByRole("textbox", { name: "New playlist" }).fill("Tones");
  await dialog.getByRole("button", { name: /^Create/ }).click();
  await expect(dialog).toBeHidden();
  await settled(page);

  await page.goto("/music/playlists");
  await page.locator(".mus-content").getByRole("link", { name: /Tones/ }).click();
  await expect(rows).toHaveCount(2);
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
});
