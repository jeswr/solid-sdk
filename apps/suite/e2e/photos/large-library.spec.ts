// AUTHORED-BY Claude Opus 5.6
import { expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";

const COUNT = 2_000;

/** Puts photos in the demo's saved pod as one more change to it: uploading them takes minutes. */
async function fillLibrary(page: Page, count: number) {
  await page.route("**/__photos-large", (route) =>
    route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Filling</title>" }),
  );
  await page.goto("/__photos-large");
  await page.evaluate(async (count) => {
    const root = "https://alice.demo.pod/photos/";
    const canvas = new OffscreenCanvas(160, 120);
    const context = canvas.getContext("2d") as OffscreenCanvasRenderingContext2D;
    context.fillStyle = "seagreen";
    context.fillRect(0, 0, 160, 120);
    const blob = await canvas.convertToBlob({ type: "image/jpeg" });
    const picture = new Uint8Array(await blob.arrayBuffer());
    const resources: unknown[] = [];
    for (let index = 0; index < count; index++) {
      const id = `large-${String(index).padStart(5, "0")}`;
      const taken = Date.UTC(2025, 5, 1, 12) - index * 43_200_000;
      const date = `"${new Date(taken).toISOString()}"^^xsd:dateTime`;
      const item = `@prefix schema: <https://schema.org/>. @prefix dct: <http://purl.org/dc/terms/>.
@prefix xsd: <http://www.w3.org/2001/XMLSchema#>.
<${root}items/${id}.ttl#it> a schema:Photograph; schema:name "Photo ${index}";
  schema:keywords "${index % 2 ? "harbour" : "lighthouse"}";
  schema:contentUrl <${root}originals/${id}.jpg>; schema:thumbnailUrl <${root}thumbs/${id}.jpg>;
  dct:created ${date}; dct:modified ${date}; schema:dateCreated ${date};
  schema:width 1600; schema:height 1200.`;
      const about = { etag: `"large-${index}"`, modified: taken, created: taken };
      const image = { body: picture, contentType: "image/jpeg", ...about };
      resources.push(
        [
          `${root}items/${id}.ttl`,
          { body: new TextEncoder().encode(item), contentType: "text/turtle", ...about },
        ],
        [`${root}originals/${id}.jpg`, image],
        [`${root}thumbs/${id}.jpg`, image],
      );
    }
    const done = <T>(request: IDBRequest<T>) =>
      new Promise<T>((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    const db = await done(indexedDB.open("solid-suite-demo", 1));
    const store = db.transaction("pods", "readwrite").objectStore("pods");
    const keys = (await done(store.getAllKeys())).filter(Array.isArray) as [
      string,
      string,
      number,
    ][];
    const first = keys[0] as [string, string, number];
    const last = await done(store.get(keys.at(-1) as IDBValidKey));
    await done(
      store.put({ etagSeq: last.etagSeq ?? last.snapshot.etagSeq, resources, containers: [] }, [
        first[0],
        first[1],
        keys.length,
      ]),
    );
    db.close();
  }, count);
}
const grid = (page: Page) => page.locator(".pho-page .pho-grid");
const opens = (page: Page) => page.locator(".pho-page a[data-photo-ref]");

// Nothing used to show until every photo's document was read.
test("a large library shows its newest photos while the rest is read, and stays quick to use", async ({
  page,
}) => {
  test.setTimeout(150_000);
  await seedDemoSession(page);
  await page.goto("/photos");
  await expect(grid(page)).toHaveAttribute("data-count", "30", { timeout: 60_000 });
  await fillLibrary(page, COUNT);
  await page.goto("/photos");
  const progress = page.getByText(/^Reading your library: [\d,]+ of 2,030$/);
  await expect(progress).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole("link", { name: /^Open Cat on the bed/ })).toBeVisible();
  await expect(grid(page)).toHaveAttribute("data-count", String(COUNT + 30), { timeout: 90_000 });
  await expect(progress).toHaveCount(0);
  // Only what is near the window is drawn, and the last month is one key away.
  expect(await opens(page).count()).toBeLessThan(150);
  const slider = page.getByRole("slider", { name: "Jump to a month", exact: true });
  await slider.focus();
  await page.keyboard.press("End");
  await expect(page.getByRole("link", { name: /^Open Photo 1999/ })).toBeInViewport();
  await page.goto("/photos/search?q=lighthouse");
  await expect(grid(page)).toHaveAttribute("data-count", String(COUNT / 2), { timeout: 90_000 });
});
