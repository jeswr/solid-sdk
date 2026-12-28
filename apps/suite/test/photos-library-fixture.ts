// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
import { buildPhoto, serializePhotos } from "@jeswr/solid-photos";
import type { Page } from "@playwright/test";
import type { LibraryPhoto } from "../src/apps/photos/lib/data/library";

const root = "https://alice.demo.pod/photos/";

/** The same dates, locations, names and keywords for the browser and CPU measurements. */
export function libraryPhoto(index: number) {
  const id = `large-${String(index).padStart(5, "0")}`;
  const date = new Date(Date.UTC(2025, 5, 1, 12) - index * 43_200_000).toISOString();
  const url = `${root}items/${id}.ttl`;
  return {
    url,
    ref: `${url}#it`,
    etag: `"large-${index}"`,
    readOnly: false,
    name: `Photo ${index}`,
    keywords: [index % 2 ? "harbour" : "lighthouse"],
    created: date,
    modified: date,
    contentUrl: `${root}originals/${id}.jpg`,
    thumbnailUrl: `${root}thumbs/${id}.jpg`,
    exif: {
      dateTimeOriginal: date,
      pixelWidth: 1600,
      pixelHeight: 1200,
      location: { lat: 51.04 + (index % 50) / 1000, long: 3.7 + Math.floor(index / 50) / 1000 },
    },
  } satisfies LibraryPhoto;
}

/** Puts photos in the demo's saved pod as one more change to it: uploading them takes minutes. */
export async function fillLibrary(page: Page, count: number, distinctPictures = false) {
  const documents = [];
  for (let index = 0; index < count; index++) {
    const photo = libraryPhoto(index);
    const { url, contentUrl, thumbnailUrl, etag, created } = photo;
    const item = await serializePhotos(buildPhoto(url, photo));
    documents.push({ url, contentUrl, thumbnailUrl, etag, taken: Date.parse(created), item });
  }
  await page.route(
    "**/__photos-large",
    (route) =>
      route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Filling</title>" }),
    { times: 1 },
  );
  await page.goto("/__photos-large");
  await page.evaluate(
    async ({ documents, distinctPictures }) => {
      const canvas = new OffscreenCanvas(160, 120);
      const context = canvas.getContext("2d") as OffscreenCanvasRenderingContext2D;
      // Give the benchmark distinct JPEGs so reusing one decoded picture can't
      // hide the cost of scrolling. The functional spec only needs distinct URLs.
      async function picture(index: number) {
        const colours = ["tomato", "teal", "gold", "orchid", "steelblue", "olive", "coral"];
        const light = context.createLinearGradient(index % 137, 0, 160, 120);
        light.addColorStop(0, colours[index % 7] as string);
        light.addColorStop(1, colours[(index * 3 + 1) % 7] as string);
        context.fillStyle = light;
        context.fillRect(0, 0, 160, 120);
        context.fillStyle = "white";
        context.fillText(String(index), 8, 110);
        const blob = await canvas.convertToBlob({ type: "image/jpeg" });
        return new Uint8Array(await blob.arrayBuffer());
      }
      const shared = distinctPictures ? undefined : await picture(0);
      const resources: unknown[] = [];
      for (const [
        index,
        { url, contentUrl, thumbnailUrl, etag, taken, item },
      ] of documents.entries()) {
        const about = { etag, modified: taken, created: taken };
        const image = {
          body: shared ?? (await picture(index)),
          contentType: "image/jpeg",
          ...about,
        };
        resources.push(
          [url, { body: new TextEncoder().encode(item), contentType: "text/turtle", ...about }],
          [contentUrl, image],
          [thumbnailUrl, image],
        );
      }
      const done = <T>(request: IDBRequest<T>) =>
        new Promise<T>((resolve, reject) => {
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
      const db = await done(indexedDB.open("solid-suite-demo", 1));
      const transaction = db.transaction("pods", "readwrite");
      const store = transaction.objectStore("pods");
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
      await new Promise<void>((resolve, reject) => {
        transaction.oncomplete = () => resolve();
        transaction.onabort = () => reject(transaction.error);
      });
      db.close();
    },
    { documents, distinctPictures },
  );
}
