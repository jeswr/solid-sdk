// AUTHORED-BY Codex GPT-6
// From apps/suite with a local production fixture build running:
// SUITE_E2E_PORT=3597 node test/photos.measure.mjs
// SUITE_E2E_CHROMIUM may name an installed Chromium. PHOTOS_WIDTH defaults to 375.
// Node 24 can import the typed fixture. Close other CPU-heavy tasks for comparable runs.
import { chromium } from "@playwright/test";
import { DEMO_PLAIN_KEY } from "../src/lib/demo-pod/constants.ts";
import { fillLibrary } from "./photos-library-fixture.ts";

const port = Number(process.env.SUITE_E2E_PORT ?? 3210);
const baseURL = `http://127.0.0.1:${port}`;
const count = 3000;
const rate = 4;
const width = Number(process.env.PHOTOS_WIDTH ?? 375);
const browser = await chromium.launch({
  channel: "chromium",
  executablePath: process.env.SUITE_E2E_CHROMIUM,
  args: ["--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost"],
});

function timings(samples) {
  const ordered = [...samples].sort((a, b) => a - b);
  const value = (p) => Math.round(ordered[Math.ceil(p * ordered.length) - 1] * 10) / 10;
  const elapsed = samples.reduce((sum, time) => sum + time, 0);
  const meanMs = Math.round((elapsed / samples.length) * 10) / 10;
  return {
    frames: samples.length,
    meanMs,
    medianMs: value(0.5),
    p95Ms: value(0.95),
    maxMs: value(1),
  };
}

// Advance on each animation frame, using real elapsed time between callbacks. The two runs
// cover different parts of the library so the faster one doesn't just show cached pictures.
async function scroll(page, step) {
  const samples = await page.locator("main.suite-main").evaluate(async (main, step) => {
    const frames = [];
    const frame = () => new Promise((done) => requestAnimationFrame(() => done(performance.now())));
    let then = await frame();
    for (let i = 0; i < 100; i++) {
      const from = main.scrollTop;
      main.scrollTop += step;
      const now = await frame();
      if (main.scrollTop <= from) throw new Error("Photos stopped scrolling");
      frames.push(now - then);
      then = now;
    }
    return frames;
  }, step);
  return { pxPerFrame: step, ...timings(samples) };
}

async function measure(page) {
  await page.addInitScript((key) => localStorage.setItem(key, "1"), DEMO_PLAIN_KEY);
  await page.goto("/photos");
  await page.getByRole("button", { name: "Try it with a demo pod" }).click();
  const grid = (size) => page.locator(`.pho-page .pho-grid[data-count="${size}"]`);
  await grid(30).waitFor();
  await fillLibrary(page, count - 30, true);
  const client = await page.context().newCDPSession(page);
  await client.send("Emulation.setCPUThrottlingRate", { rate });
  await page.goto("/photos", { waitUntil: "commit" });
  const time = () => page.evaluate(() => Math.round(performance.now()));
  await page.locator(".pho-grid a[data-photo-ref]").first().waitFor();
  const firstPhotosMs = await time();
  await grid(count).waitFor();
  const libraryMs = await time();
  const normal = await scroll(page, 120);
  const fast = await scroll(page, 480);

  // Measure responsiveness from before focus through the first suggestions and the results
  // page. Wall time also includes typing, the search debounce and navigation.
  await page.evaluate(() => {
    window.photosFrames = [];
    let then = performance.now();
    const sample = () => {
      const now = performance.now();
      window.photosFrames.push(now - then);
      then = now;
      window.photosFrame = requestAnimationFrame(sample);
    };
    window.photosFrame = requestAnimationFrame(sample);
  });
  const started = await time();
  if (width < 768) await page.getByRole("button", { name: "Search in Photos" }).click();
  const box = page.getByRole("combobox", { name: "Search in Photos" });
  await box.click();
  await box.pressSequentially("lighthouse", { delay: 65 });
  const typed = await time();
  const matches = page.getByRole("group", { name: "Matches in Photos", exact: true });
  await matches.getByRole("option", { name: /^lighthouse.*Keyword/i }).waitFor();
  const submitted = await time();
  await box.press("Enter");
  await grid((count - 30) / 2)
    .locator("a[data-photo-ref]")
    .first()
    .waitFor();
  const frames = await page.evaluate(async () => {
    await new Promise(requestAnimationFrame);
    cancelAnimationFrame(window.photosFrame);
    return window.photosFrames;
  });
  const done = await time();
  const search = {
    suggestionsMs: submitted - started,
    afterTypingMs: submitted - typed,
    resultsMs: done - started,
    afterEnterMs: done - submitted,
    ...timings(frames),
  };
  return {
    chromium: browser.version(),
    width,
    rate,
    count,
    firstPhotosMs,
    libraryMs,
    normal,
    fast,
    search,
    underTargets:
      Math.max(normal.meanMs, normal.medianMs) < 57 &&
      Math.max(fast.meanMs, fast.medianMs) < 159 &&
      search.maxMs < 1500,
  };
}

try {
  const page = await browser.newPage({
    baseURL,
    viewport: { width, height: 900 },
    reducedMotion: "reduce",
    hasTouch: width < 768,
  });
  page.setDefaultTimeout(150_000);
  const result = await measure(page);
  console.log(JSON.stringify(result, null, 2));
} finally {
  await browser.close();
}
