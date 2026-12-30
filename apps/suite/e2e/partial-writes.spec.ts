// AUTHORED-BY Codex GPT-6
import { expect, type Page, test } from "@playwright/test";
import { DEMO_WEBID } from "../src/lib/demo-pod/constants";
import { sampleWav } from "../test/music-wav";
import { seedDemoSession } from "./demo-session";

test.beforeEach(async ({ page }) => {
  await seedDemoSession(page);
});

test("Docs discards only the chosen old draft with an unreadable address", async ({ page }) => {
  await page.goto("/docs");
  await page.evaluate(async (webId) => {
    for (const id of ["first", "second"]) {
      await new Promise<void>((resolve, reject) => {
        const open = indexedDB.open(`suite.docs.draft:${JSON.stringify([webId, id])}`);
        open.onupgradeneeded = () => {
          const fields = open.result.createObjectStore("custom");
          fields.put(1, "pending");
          fields.put("{", "creating");
          fields.put("Hidden title", "title");
          open.result.createObjectStore("updates", { autoIncrement: true });
        };
        open.onsuccess = () => {
          open.result.close();
          resolve();
        };
        open.onerror = () => reject(open.error);
      });
    }
  }, DEMO_WEBID);
  await page.reload();
  const discard = (id: string) =>
    page.getByRole("button", { name: `Discard draft ${id} from this device`, exact: true });
  await expect(discard("first")).toBeVisible();
  await expect(discard("second")).toBeVisible();
  await expect(page.getByText("Hidden title")).toHaveCount(0);
  page.once("dialog", (dialog) => dialog.dismiss());
  await discard("first").press("Enter");
  await expect(discard("first")).toBeEnabled();
  page.once("dialog", (dialog) => dialog.accept());
  await discard("first").press("Space");
  await expect(discard("first")).toHaveCount(0);
  await page.reload();
  await expect(discard("second")).toBeVisible();
  await expect(discard("first")).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

// A create-only PUT succeeds without an ETag, as on Community Solid Server.
// Hold Music's reply until Stop. In Photos interrupt the following thumbnail.
async function unversioned(page: Page) {
  await page.addInitScript(() => {
    type Pod = { fetch: typeof fetch };
    let pod: Pod | undefined;
    Object.defineProperty(window, "__suiteDemoPod", {
      configurable: true,
      get: () => pod,
      set: (value: Pod | undefined) => {
        if (value === pod) return;
        pod = value;
        if (!value) return;
        const send = value.fetch.bind(value);
        value.fetch = async (input, init) => {
          const url = input instanceof Request ? input.url : String(input);
          const method = init?.method ?? (input instanceof Request ? input.method : "GET");
          if (method !== "PUT" || url.endsWith("/") || !sessionStorage.getItem("intercept-upload"))
            return send(input, init);
          if (url.includes("/photos/thumbs/")) return new Response(null, { status: 503 });
          const response = await send(input, init);
          if (
            response.status === 201 &&
            (url.includes("/photos/originals/") || url.includes("/music/files/"))
          ) {
            const headers = new Headers(response.headers);
            headers.delete("etag");
            sessionStorage.setItem("uploaded", url);
            if (url.includes("/music/files/"))
              await new Promise<void>((resolve) =>
                window.addEventListener("finish-put", () => resolve(), { once: true }),
              );
            return new Response(response.body, { status: 201, headers });
          }
          return response;
        };
      },
    });
  });
}

async function stored(page: Page) {
  return page.evaluate(async () => {
    const url = sessionStorage.getItem("uploaded");
    if (!url) return;
    return (await window.__suiteDemoPod?.fetch(url, { method: "HEAD" }))?.status;
  });
}

test("Stop removes a new Music file even when PUT returns no version", async ({ page }) => {
  await unversioned(page);
  await page.goto("/music/tracks");
  await expect(page.locator(".mus-row").first()).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Add music", exact: true }).click();
  await page.getByRole("menuitem", { name: "Music files…", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Add music files", exact: true });
  await page.evaluate(() => sessionStorage.setItem("intercept-upload", "1"));
  await dialog.getByLabel("Choose audio files and lyrics").setInputFiles({
    name: "Stopped.wav",
    mimeType: "audio/wav",
    buffer: Buffer.from(sampleWav()),
  });
  await expect.poll(() => stored(page)).toBe(200);
  await dialog.getByRole("button", { name: "Stop", exact: true }).press("Enter");
  await page.evaluate(() => window.dispatchEvent(new Event("finish-put")));
  await expect(dialog.getByRole("status")).toHaveText("Stopped before 1 song.");
  await expect.poll(() => stored(page)).toBe(404);
  await expect(dialog.getByRole("button", { name: "Add the rest" })).toBeEnabled();
});

test("Stop upload removes an unpublished original from Photos after an unversioned PUT", async ({
  page,
}) => {
  await unversioned(page);
  await page.goto("/photos");
  await expect(page.locator(".pho-page .pho-grid")).toHaveAttribute("data-count", "30", {
    timeout: 30_000,
  });
  await expect(page.getByRole("button", { name: "Upload", exact: true })).toBeVisible({
    timeout: 30_000,
  });
  const png = await page.evaluate(() => {
    sessionStorage.setItem("intercept-upload", "1");
    const canvas = document.createElement("canvas");
    canvas.width = 90;
    canvas.height = 60;
    canvas.getContext("2d")?.fillRect(0, 0, 90, 60);
    return canvas.toDataURL().split(",")[1] ?? "";
  });
  await page.getByLabel("Upload photos and videos", { exact: true }).setInputFiles({
    name: "Stopped.png",
    mimeType: "image/png",
    buffer: Buffer.from(png, "base64"),
  });
  const panel = page.getByRole("region", { name: "Uploads" });
  await expect(panel).toContainText("Waiting for a connection");
  await expect.poll(() => stored(page)).toBe(200);
  await panel.getByRole("button", { name: "Show upload details" }).click();
  await panel.getByRole("button", { name: "Stop upload" }).click();
  await expect.poll(() => stored(page)).toBe(404);
  await expect(page.getByRole("link", { name: /^Open Stopped\.png/ })).toHaveCount(0);
});
