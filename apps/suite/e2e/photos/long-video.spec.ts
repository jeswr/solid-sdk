// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
import { readFile } from "node:fs/promises";
import AxeBuilder from "@axe-core/playwright";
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

// The uploader must be able to read the file to make a thumbnail. The
// player can be on a device with different codecs or a less capable server.
async function changePlayback(page: Page, failure: "codec" | "range", padding = 5 * 2 ** 20) {
  const codec = tinyVideo(padding).indexOf("V_VP8");
  expect(codec).toBeGreaterThan(0);
  await page.addInitScript(
    ({ failure, codec }) => {
      type Pod = { fetch: typeof fetch };
      let pod: Pod | undefined;
      let recording: string | undefined;
      if (failure === "range")
        Object.defineProperty(navigator, "vendor", { value: "Apple Computer, Inc." });
      Object.defineProperty(window, "__suiteDemoPod", {
        configurable: true,
        get: () => pod,
        set: (value: Pod | undefined) => {
          pod = value;
          if (!value) return;
          const answer = value.fetch.bind(value);
          value.fetch = async (input, init) => {
            const url = input instanceof Request ? input.url : String(input);
            const method = init?.method ?? (input instanceof Request ? input.method : "GET");
            // Upload also checks the originals folder and the destination.
            // Only count and alter the bytes of the recording once it exists.
            if (method === "PUT" && url.includes("/photos/originals/") && url.endsWith(".webm")) {
              const upload = await answer(input, init);
              if (upload.ok) recording = url;
              return upload;
            }
            if (method !== "GET" || url !== recording) return answer(input, init);
            const range = new Headers(
              init?.headers ?? (input instanceof Request ? input.headers : undefined),
            ).get("range");
            const key = "recording-reads";
            sessionStorage.setItem(
              key,
              JSON.stringify([...JSON.parse(sessionStorage.getItem(key) ?? "[]"), range]),
            );
            if (failure === "range" && range && !range.startsWith("bytes=0-"))
              return new Response(null, { status: 416 });
            const response = await answer(input, init);
            if (failure === "codec" && response.ok && (!range || range.startsWith("bytes=0-"))) {
              const bytes = new Uint8Array(await response.arrayBuffer());
              bytes.set(new TextEncoder().encode("V_BAD"), codec);
              return new Response(bytes, { status: response.status, headers: response.headers });
            }
            return response;
          };
        },
      });
    },
    { failure, codec },
  );
}
const recordingReads = (page: Page): Promise<(string | null)[]> =>
  page.evaluate(() => JSON.parse(sessionStorage.getItem("recording-reads") ?? "[]"));
const wholeReads = async (page: Page) =>
  (await recordingReads(page)).filter((range) => range === null).length;

test("a missing part switches WebKit to one whole file and playback finishes", async ({ page }) => {
  await changePlayback(page, "range");
  const video = await openLongVideo(page, async () => {
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  });
  await video.evaluate((node: HTMLVideoElement) => {
    node.muted = true;
    void node.play().catch(() => {});
  });
  await expect(video).toHaveAttribute("src", /^blob:/);
  expect(await played(video)).toBeCloseTo(2, 0);
  const reads = await recordingReads(page);
  expect(reads[0]).toBe("bytes=0-1048575");
  expect(reads.some((read) => read && !read.startsWith("bytes=0-"))).toBe(true);
  expect(reads.at(-1)).toBeNull();
  expect(await wholeReads(page)).toBe(1);
});

for (const padding of [0, 5 * 2 ** 20]) {
  test(`an unsupported ${padding ? "streamed" : "local"} video offers the original file`, async ({
    page,
  }) => {
    await changePlayback(page, "codec", padding);
    const video = await openLongVideo(
      page,
      async () => {
        await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
      },
      padding,
    );
    const viewer = page.getByRole("figure", { name: "Video viewer" });
    await expect(viewer.getByRole("alert")).toHaveText("This browser can't play this video.");
    await expect(video).toHaveCount(0);
    await expect(viewer.getByRole("status")).toHaveCount(0);
    expect((await recordingReads(page))[0]).toBe("bytes=0-1048575");
    expect(await wholeReads(page)).toBe(padding ? 0 : 1);
    const download = page.waitForEvent("download");
    await viewer.getByRole(padding ? "button" : "link", { name: "Download video" }).press("Enter");
    const original = await download;
    const expected = tinyVideo(padding);
    expected.write("V_BAD", expected.indexOf("V_VP8"));
    expect(original.suggestedFilename()).toBe("Long lake.webm");
    expect((await readFile(await original.path())).equals(expected)).toBe(true);
    expect(await wholeReads(page)).toBe(1);
    const play = page.getByRole("button", { name: "Play slideshow", exact: true });
    await play.press("Enter");
    await expect(page.getByRole("button", { name: "Pause slideshow" })).toBeVisible();
    const open = viewer.getByText("Open in another app", { exact: true });
    const instructions = viewer.getByText(/In Downloads, choose/);
    await open.press("Space");
    await expect(instructions).toBeVisible();
    await expect(play).toBeVisible();
    await open.press("Enter");
    await expect(instructions).toBeHidden();
    await open.click();
    await expect(instructions).toBeVisible();
    expect(await viewer.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
    const axe = await new AxeBuilder({ page }).include(".su-unplayable").analyze();
    expect(axe.violations).toEqual([]);
  });
}

// Chromium itself only sends open-ended ranges. Deliver WebKit's requests
// to the installed worker, with the real page as its only source of bytes.
test("Safari's probe, aborted full range, simultaneous seeks and 416 in the installed worker", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "vendor", { value: "Apple Computer, Inc." });
  });
  const video = await openLongVideo(page, async () => {
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  });
  await expect(video).toHaveAttribute("src", /^\/media-part\/[\da-f-]{36}$/);
  await expect.poll(() => video.evaluate((node: HTMLVideoElement) => node.duration)).toBe(2);
  const worker = page
    .context()
    .serviceWorkers()
    .find((item) => item.url().endsWith("/service-worker"));
  if (!worker) throw new Error("No controlling service worker");
  const src = await video.evaluate((node: HTMLVideoElement) => node.src);
  const file = tinyVideo(5 * 2 ** 20);
  const last = file.length - 1;
  const result = await worker.evaluate(
    async ({ src, last }) => {
      const { clients } = globalThis as unknown as {
        clients: { matchAll(): Promise<{ id: string }[]> };
      };
      const [viewer] = await clients.matchAll();
      if (!viewer) throw new Error("The player is not controlled by the worker");
      const ask = (range: string) => {
        const request = new Request(src, { headers: { range } });
        Object.defineProperty(request, "destination", { value: "video" });
        let reply: Promise<Response> | undefined;
        dispatchEvent(
          Object.assign(new Event("fetch"), {
            request,
            clientId: viewer.id,
            respondWith: (response: Promise<Response>) => {
              reply = response;
            },
          }),
        );
        if (!reply) throw new Error("The worker did not take this range");
        return reply;
      };
      const part = async (start: number, end: number) => {
        const reply = await ask(`bytes=${start}-${end}`);
        return {
          status: reply.status,
          range: reply.headers.get("content-range"),
          length: reply.headers.get("content-length"),
          body: [...new Uint8Array(await reply.arrayBuffer())],
        };
      };
      const probe = await part(0, 1);
      const whole = await ask(`bytes=0-${last}`);
      const reader = whole.body?.getReader();
      const first = await reader?.read();
      await reader?.cancel();
      const seeks = await Promise.all([part(last, last), part(last - 9, last + 20), part(13, 27)]);
      const beyond = await part(last + 1, last + 4);
      const resumed = await ask(`bytes=0-${last}`);
      const bytes = new Uint8Array(await resumed.arrayBuffer());
      return {
        probe,
        range: whole.headers.get("content-range"),
        first: first?.value?.byteLength,
        seeks,
        beyond,
        resumed: [
          resumed.status,
          resumed.headers.get("content-length"),
          bytes.length,
          ...bytes.slice(-16),
        ],
      };
    },
    { src, last },
  );
  const part = (start: number, end: number) => ({
    status: 206,
    range: `bytes ${start}-${end}/${file.length}`,
    length: String(end - start + 1),
    body: [...file.subarray(start, end + 1)],
  });
  expect(result).toEqual({
    probe: part(0, 1),
    range: `bytes 0-${last}/${file.length}`,
    first: 2 ** 20,
    seeks: [part(last, last), part(last - 9, last), part(13, 27)],
    beyond: { status: 416, range: `bytes */${file.length}`, length: "0", body: [] },
    resumed: [206, String(file.length), file.length, ...file.subarray(-16)],
  });
  expect(await played(video)).toBeCloseTo(2, 0);
  expect(await video.evaluate((node: HTMLVideoElement) => node.src)).toBe(src);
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
