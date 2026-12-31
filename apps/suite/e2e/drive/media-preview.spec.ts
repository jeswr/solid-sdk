// AUTHORED-BY Codex GPT-6
import { readFile } from "node:fs/promises";
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { tinyVideo } from "../../test/fixtures/photos-tiny-video";
import { sampleWav } from "../../test/music-wav";
import { signInDemo } from "./fixtures";

test.use({ locale: "en" });
for (const kind of ["audio", "video"] as const) {
  test(`an unsupported ${kind} preview offers the original file and another player`, async ({
    page,
  }) => {
    // A real container with a codec this build can't decode.
    const audio = kind === "audio";
    const buffer = audio ? Buffer.from(sampleWav()) : tinyVideo();
    if (audio) buffer.writeUInt16LE(0x7777, 20);
    else buffer.write("V_BAD", buffer.indexOf("V_VP8"));
    const name = audio ? "Recording.wav" : "Lake.webm";
    const mimeType = audio ? "audio/wav" : "video/webm";
    await page.addInitScript((canOpen) => {
      Object.defineProperties(navigator, {
        canShare: { value: () => canOpen },
        share: {
          value: async (data: ShareData) => {
            const [file] = data.files ?? [];
            sessionStorage.setItem(
              "chosen-file",
              JSON.stringify([Object.keys(data), file?.name, file?.type, file?.size]),
            );
          },
        },
      });
    }, audio);
    await signInDemo(page);
    await page.getByTestId("drive-upload-input").setInputFiles({ name, mimeType, buffer });
    const row = page.locator("tr[data-url]").filter({ has: page.getByText(name, { exact: true }) });
    await row.focus();
    await page.keyboard.press("Enter");
    const preview = page.getByRole("dialog", { name, exact: true });
    await expect(preview.getByRole("alert")).toHaveText(
      `This browser can't play this ${audio ? "audio file" : "video"}.`,
    );
    await expect(preview.locator(kind)).toHaveCount(0);
    const download = page.waitForEvent("download");
    await preview.getByRole("link", { name: `Download ${kind}` }).press("Enter");
    const original = await download;
    expect(original.suggestedFilename()).toBe(name);
    expect((await readFile(await original.path())).equals(buffer)).toBe(true);
    await preview.getByText("Open in another app", { exact: true }).press("Enter");
    if (audio)
      await expect
        .poll(() => page.evaluate(() => sessionStorage.getItem("chosen-file")))
        .toBe(JSON.stringify([["files"], name, mimeType, buffer.byteLength]));
    else await expect(preview.getByText(/In Downloads, choose/)).toBeVisible();
    const card = preview.locator(".su-unplayable");
    expect(await card.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
    const axe = await new AxeBuilder({ page }).include(".su-unplayable").analyze();
    expect(axe.violations).toEqual([]);
    await page.keyboard.press("Escape");
    await expect(preview).toBeHidden();
  });
}
