// AUTHORED-BY Codex GPT-6
import { expect, type Page, test } from "@playwright/test";
import { PHOTO_UPLOADS_PREFIX } from "../src/apps/photos/state/upload-store";
import { DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/constants";
import { sampleWav } from "../test/music-wav";
import { seedDemoSession } from "./demo-session";

test.beforeEach(async ({ page }) => {
  await seedDemoSession(page);
});

async function fits(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}

test("Docs discards only the chosen old draft with an unreadable address", async ({ page }) => {
  await page.goto("/docs");
  await page.evaluate(async (webId) => {
    for (const [owner, id] of [
      [webId, "first"],
      [webId, "second"],
      [webId, "other-pod"],
      ["https://another.test/me", "first"],
    ] as const) {
      await new Promise<void>((resolve, reject) => {
        const open = indexedDB.open(`suite.docs.draft:${JSON.stringify([owner, id])}`);
        open.onupgradeneeded = () => {
          const fields = open.result.createObjectStore("custom");
          fields.put(1, "pending");
          fields.put("{", "creating");
          fields.put("Hidden title", "title");
          if (id === "other-pod") fields.put("https://another.test/docs/old.ttl", "promoted");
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
  await expect(discard("other-pod")).toHaveCount(0);
  await expect(page.getByText("Hidden title")).toHaveCount(0);
  page.once("dialog", (dialog) => dialog.dismiss());
  await discard("first").press("Enter");
  await expect(discard("first")).toBeEnabled();
  page.once("dialog", (dialog) => dialog.accept());
  await discard("first").press("Space");
  await expect(discard("first")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Refresh documents" })).toBeFocused();
  await page.reload();
  await expect(discard("second")).toBeVisible();
  await expect(discard("first")).toHaveCount(0);
  // A different writer changes the draft after the list captures its state.
  const other = await page.context().newPage();
  await other.goto("/docs");
  await other.evaluate(async (webId) => {
    await new Promise<void>((resolve, reject) => {
      const open = indexedDB.open(`suite.docs.draft:${JSON.stringify([webId, "second"])}`);
      open.onsuccess = () => {
        const tx = open.result.transaction("custom", "readwrite");
        tx.objectStore("custom").put("Changed in another tab", "title");
        tx.oncomplete = () => {
          open.result.close();
          resolve();
        };
        tx.onabort = () => reject(tx.error);
      };
      open.onerror = () => reject(open.error);
    });
  }, DEMO_WEBID);
  await other.close();
  page.once("dialog", (dialog) => dialog.accept());
  await discard("second").press("Enter");
  await expect(page.getByText(/Couldn’t discard this draft/)).toBeVisible();
  await expect(discard("second")).toBeFocused();
  const copies = await page.evaluate(async (webId) => {
    return await Promise.all(
      [
        [webId, "first"],
        [webId, "second"],
        [webId, "other-pod"],
        ["https://another.test/me", "first"],
      ].map(
        (key) =>
          new Promise<string | undefined>((resolve, reject) => {
            const open = indexedDB.open(`suite.docs.draft:${JSON.stringify(key)}`);
            open.onupgradeneeded = () => open.transaction?.abort();
            open.onsuccess = () => {
              const tx = open.result.transaction("custom");
              const title = tx.objectStore("custom").get("title");
              tx.oncomplete = () => {
                open.result.close();
                resolve(title.result ?? "");
              };
              tx.onabort = () => reject(tx.error);
            };
            open.onerror = () => reject(open.error);
          }),
      ),
    );
  }, DEMO_WEBID);
  expect(copies).toEqual(["", "Changed in another tab", "Hidden title", "Hidden title"]);
  await page.getByRole("button", { name: "Check drafts again" }).press("Enter");
  await expect(page.getByText(/Couldn’t discard this draft/)).toHaveCount(0);
  await expect(discard("second")).toBeEnabled();
  await fits(page);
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

async function holdFirstSong(page: Page) {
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
  return dialog;
}

test("Stop removes a new Music file even when PUT returns no version", async ({ page }) => {
  const dialog = await holdFirstSong(page);
  await dialog.getByRole("button", { name: "Stop", exact: true }).press("Enter");
  await page.evaluate(() => window.dispatchEvent(new Event("finish-put")));
  await expect(dialog.getByRole("status")).toHaveText("Stopped before 1 song.");
  await expect.poll(() => stored(page)).toBe(404);
  await expect(dialog.getByRole("button", { name: "Add the rest" })).toBeEnabled();
  await fits(page);
});

test("Music keeps a file another tab has reserved and can finish the stopped song", async ({
  page,
}) => {
  const dialog = await holdFirstSong(page);
  const other = await page.context().newPage();
  try {
    // A second importer has finished checking the bytes but hasn't published
    // its song yet. Hold a shared reservation until that tab closes.
    await other.goto("/music/tracks");
    await other.evaluate(async (name) => {
      const locks = await navigator.locks.query();
      if (!locks.held?.some((lock) => lock.name === name && lock.mode === "shared"))
        throw new Error("The first importer has no reservation");
      await new Promise<void>((resolve, reject) => {
        void navigator.locks
          .request(name, { mode: "shared", ifAvailable: true }, (lock) => {
            if (!lock) throw new Error("Couldn't reserve Music files");
            resolve();
            return new Promise<void>(() => {});
          })
          .catch(reject);
      });
    }, `music-media:${DEMO_ROOT}music/`);
    await dialog.getByRole("button", { name: "Stop", exact: true }).press("Enter");
    await page.evaluate(() => window.dispatchEvent(new Event("finish-put")));
    await expect(dialog.getByRole("status")).toHaveText(
      "Stopped before 1 song. Music couldn’t safely remove 1 file from your pod.",
    );
    const name = await page.evaluate(() => sessionStorage.getItem("uploaded")?.split("/").at(-1));
    if (!name) throw new Error("The file name was lost");
    await expect(dialog.getByRole("alert")).toContainText(name);
    expect(await stored(page)).toBe(200);
    await fits(page);
  } finally {
    await other.close();
  }
  await dialog.getByRole("button", { name: "Add the rest" }).press("Space");
  await expect(dialog.getByRole("status")).toHaveText("Added 1 song.");
  expect(await stored(page)).toBe(200);
});

const queuedPhotos = (page: Page) =>
  page.evaluate(
    (name) =>
      new Promise<number>((resolve, reject) => {
        const open = indexedDB.open(name);
        open.onupgradeneeded = () => open.transaction?.abort();
        open.onsuccess = () => {
          const tx = open.result.transaction("files");
          const count = tx.objectStore("files").count();
          tx.oncomplete = () => {
            open.result.close();
            resolve(count.result);
          };
          tx.onabort = () => reject(tx.error);
        };
        open.onerror = () => reject(open.error);
      }),
    `${PHOTO_UPLOADS_PREFIX}${JSON.stringify([DEMO_WEBID, DEMO_ROOT])}`,
  );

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
  await expect.poll(() => queuedPhotos(page)).toBe(1);
  await panel.getByRole("button", { name: "Show upload details" }).click();
  await fits(page);
  await panel.getByRole("button", { name: "Stop upload" }).press("Space");
  await expect.poll(() => queuedPhotos(page)).toBe(0);
  await expect.poll(() => stored(page)).toBe(404);
  await expect(page.getByRole("link", { name: /^Open Stopped\.png/ })).toHaveCount(0);
});
