// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
import { expect, type Page, test } from "@playwright/test";
import { tinyVideo } from "../../test/fixtures/photos-tiny-video";
import { seedDemoSession } from "../demo-session";

test.use({ locale: "en" });

async function openLongVideo(page: Page, ready = async () => {}, padding = 5 * 2 ** 20) {
  await seedDemoSession(page);
  await page.goto("/photos");
  await expect(page.locator(".pho-page .pho-grid")).toHaveAttribute("data-count", "30", {
    timeout: 30_000,
  });
  await ready();
  // A WebM is only taken as it is.
  await page.getByRole("button", { name: "Upload", exact: true }).first().click();
  await page
    .getByRole("menuitemcheckbox", { name: "Remove location from uploads", exact: true })
    .click();
  await page.keyboard.press("Escape");
  await page.getByLabel("Upload photos and videos", { exact: true }).setInputFiles({
    name: "Long lake.webm",
    mimeType: "video/webm",
    buffer: tinyVideo(padding),
  });
  const tile = page.getByRole("link", { name: /^Open Long lake.webm, video, 0:02/ });
  await expect(tile).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(".pho-uploads")).toContainText("1 uploaded");
  await tile.click();
  return page.getByRole("dialog", { name: "Long lake.webm", exact: true }).locator("video");
}
const played = (video: ReturnType<Page["locator"]>) =>
  video.evaluate(async (node: HTMLVideoElement) => {
    node.muted = true;
    await node.play();
    await new Promise((resolve) => node.addEventListener("ended", resolve, { once: true }));
    return node.currentTime;
  });

// A long video used to be read to its end before its first picture was shown.
test("a long video plays to its end while it loads, part by part", async ({ page }) => {
  const asked: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.startsWith("/media-part/"))
      asked.push(request.headers().range ?? "");
  });
  const video = await openLongVideo(page, async () => {
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  });
  await expect(video).toHaveAttribute("src", /^\/media-part\/[\da-f-]{36}$/);
  expect(await played(video)).toBeCloseTo(2, 0);
  expect(asked.length).toBeGreaterThan(1);
  // The address alone is worth nothing: outside the player there is no such page.
  const src = (await video.getAttribute("src")) as string;
  expect(await page.evaluate(async (url) => (await fetch(url)).status, src)).toBe(404);
});

// Chromium opens ranges without an end. Ask the page the additional questions that
// WebKit sends on the same private port, then play the real worker's stream.
test("the player can probe two bytes, read the end and still play from the start", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "vendor", { value: "Apple Computer, Inc." });
  });
  const video = await openLongVideo(page, async () => {
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  });
  await expect(video).toHaveAttribute("src", /^\/media-part\/[\da-f-]{36}$/);
  const file = tinyVideo(5 * 2 ** 20);
  const ask = (start: number, end: number) =>
    video.evaluate(
      async (node: HTMLVideoElement, { start, end }) => {
        const id = node.src.split("/").at(-1);
        const { port1, port2 } = new MessageChannel();
        const received = new Promise((resolve) => {
          port1.onmessage = ({ data }) => {
            port1.close();
            resolve(data && { ...data, body: [...new Uint8Array(data.body)] });
          };
        });
        navigator.serviceWorker.dispatchEvent(
          new MessageEvent("message", {
            data: { type: "media-part", id, start, end },
            ports: [port2],
          }),
        );
        return received;
      },
      { start, end },
    );
  const last = file.length - 1;
  for (const [start, end] of [
    [0, 1],
    [last, last],
    [last - 7, last],
    [0, 1],
  ] as const) {
    expect(await ask(start, end)).toEqual({
      body: [...file.subarray(start, end + 1)],
      size: file.length,
      start,
      type: "video/webm",
    });
  }
  expect(await played(video)).toBeCloseTo(2, 0);
  await expect(video).toHaveAttribute("src", /^\/media-part\/[\da-f-]{36}$/);
});

test("a short clip plays whole when the first range goes past its end", async ({ page }) => {
  // Like Community Solid Server, the demo pod answers an oversized range with 416.
  expect(tinyVideo().length).toBeLessThan(2 ** 20);
  const video = await openLongVideo(
    page,
    async () => {
      await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
    },
    0,
  );
  await expect(video).toHaveAttribute("src", /^blob:/);
  expect(await played(video)).toBeCloseTo(2, 0);
});

test.describe("without the offline worker", () => {
  test.use({ serviceWorkers: "block" });
  test("a long video is read whole, and plays", async ({ page }) => {
    const video = await openLongVideo(page);
    await expect(video).toHaveAttribute("src", /^blob:/);
    expect(await played(video)).toBeCloseTo(2, 0);
  });
});
