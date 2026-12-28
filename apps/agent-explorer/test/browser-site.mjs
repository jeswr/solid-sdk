// AUTHORED-BY Claude Opus 5.6
// Serves the site to a real browser for the few checks a stubbed page cannot make: layout,
// and what is fetched when. Without a browser the caller skips, unless AX_REQUIRE_BROWSER=1.
import { createReadStream, existsSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const site = fileURLToPath(new URL("../", import.meta.url));
const TYPES = {
  ".css": "text/css",
  ".html": "text/html",
  ".js": "text/javascript",
  ".json": "application/json",
  ".svg": "image/svg+xml",
};

async function launch() {
  const { chromium } = await import("playwright");
  try {
    return await chromium.launch();
  } catch {
    // CI runners carry Chrome without Playwright's own download.
    return chromium.launch({ channel: "chrome" });
  }
}

/** `dataDir` holds a freshly written bundle and its traces, served at data/. */
export async function openSite(dataDir) {
  let browser;
  try {
    browser = await launch();
  } catch (error) {
    if (process.env.AX_REQUIRE_BROWSER === "1") throw error;
    return { skip: `no browser: ${String(error.message).split("\n")[0]}` };
  }
  const server = createServer((request, response) => {
    const path = normalize(decodeURIComponent(new URL(request.url, "http://site").pathname));
    const file = path.startsWith("/data/")
      ? join(dataDir, path.slice(6))
      : join(site, path === "/" ? "index.html" : path);
    if (!existsSync(file)) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" });
    createReadStream(file).pipe(response);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${server.address().port}/`;
  return {
    /** A page at `#/<hash>`, with the first-visit invitation already dismissed. */
    async page(hash, width, height = 900) {
      const page = await browser.newPage({ viewport: { width, height } });
      await page.addInitScript(() => localStorage.setItem("ax-invited", "1"));
      await page.goto(`${url}#/${hash}`);
      await page.waitForSelector("#view h1");
      return page;
    },
    async close() {
      await browser.close();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
