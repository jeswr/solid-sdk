// AUTHORED-BY Codex GPT-6
// MEDIA_MEASURE=1 uses the full libraries and prints request counts.
import { buildPhoto, serializePhotos } from "@jeswr/solid-photos";
import { expect, it } from "vitest";
import { serializeMusic, Store, Track } from "../src/apps/music/lib/model";
import { musicTrash } from "../src/apps/music/state/trash/storage";
import { listLibrary } from "../src/apps/photos/lib/data/library";
import { photoDataStorage } from "../src/apps/photos/lib/data/storage";
import { purgePhotos, trashPhoto } from "../src/apps/photos/lib/data/trash";
import { createDemoPod, type DemoSeedFile } from "../src/lib/demo-pod/pod";

const root = "https://measure.demo.pod/";
const webId = `${root}profile/card#me`;
const measured = !!process.env.MEDIA_MEASURE;
const modified = Date.now() - 60_000;
function library(seed: DemoSeedFile[]) {
  const pod = createDemoPod({ root, seed });
  let calls = 0;
  let members = 0;
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = String(input);
    calls++;
    if (url.includes("/stable-") && (init?.method ?? "GET") === "GET") members++;
    return pod.fetch(input, init);
  };
  const count = (operation: string) => {
    if (measured) console.log(operation, { requests: calls, unchangedDocuments: members });
    const result = { calls, members };
    calls = 0;
    members = 0;
    return result;
  };
  return { pod, fetch, count };
}

async function photoRecord(id: string) {
  const path = `photos/items/${id}.ttl`;
  const body = await serializePhotos(buildPhoto(root + path, {
    contentUrl: `${root}photos/originals/${id}.png`,
    thumbnailUrl: `${root}photos/thumbs/${id}.webp`,
    name: id,
    keywords: [],
    exif: {},
  }));
  return { path, body, modified, contentType: "text/turtle" };
}

it("checks fresh Photos listings without reading every unchanged photo per purge or stopped file", async () => {
  const size = measured ? 3000 : 30;
  const seed: DemoSeedFile[] = [];
  for (let i = 1; i < size; i++) seed.push(await photoRecord(`stable-${i}`));
  seed.push(await photoRecord("one"));
  for (const id of ["one", "stopped"]) {
    seed.push(
      { path: `photos/originals/${id}.png`, body: id, contentType: "image/png", modified },
      { path: `photos/thumbs/${id}.webp`, body: id, contentType: "image/webp", modified },
    );
  }
  const { pod, fetch, count } = library(seed);
  const io = photoDataStorage(fetch, root, { verifyDestination: async () => true });
  expect((await listLibrary(io)).items).toHaveLength(size);
  count("Photos opening the library");
  const moved = await trashPhoto(io, `${io.root}items/one.ttl`, "one", webId, new Date().toISOString());
  expect(moved.ok).toBe(true);
  count("Photos moving one photo to Trash");
  const copy = `${io.root}.trash/one.ttl`;
  expect(await purgePhotos(io, [copy])).toEqual({ purged: [copy], failures: [] });
  const purge = count("Photos deleting one photo forever");
  const stopped = new Map<string, string>();
  for (const path of ["originals/stopped.png", "thumbs/stopped.webp"]) {
    const url = io.root + path;
    stopped.set(url, (await pod.fetch(url)).headers.get("etag") as string);
  }
  expect(await io.removeUnused(`${io.root}items/stopped.ttl`, stopped)).toEqual([...stopped.keys()]);
  const stop = count("Photos removing two files on Stop");
  expect(purge.members).toBe(0);
  expect(stop.members).toBe(0);
  expect(purge.calls).toBeLessThan(40);
  expect(stop.calls).toBeLessThan(20);
}, 120_000);

async function trackRecord(id: string, file: string) {
  const path = `music/tracks/${id}.ttl`;
  const data = new Store();
  const track = new Track(`${root}${path}#it`, data).stampType();
  track.title = id;
  track.contentUrl = `${root}music/files/${file}.mp3`;
  return { path, body: await serializeMusic(data), modified, contentType: "text/turtle" };
}

it("checks a Music library with one document per song only once across successive cleanups", async () => {
  const size = measured ? 2000 : 20;
  const seed: DemoSeedFile[] = [];
  for (let i = 0; i < size; i++) seed.push(await trackRecord(`stable-${i}`, `song-${i}`));
  for (const id of ["first", "second", "third"]) {
    seed.push({ path: `music/files/${id}.mp3`, body: id, contentType: "audio/mpeg", modified });
  }
  const { pod, fetch, count } = library(seed);
  const archive = musicTrash({
    webId, fetch, storageUrl: root, mode: "demo", displayName: "Listener",
    subscribe: () => () => {}, reset: async () => {},
  }, async () => {});
  async function finish(id: string) {
    const file = `${root}music/files/${id}.mp3`;
    const version = (await pod.fetch(file)).headers.get("etag") as string;
    expect(await archive.finishPending(id, [file], { [file]: version }, () => {})).toEqual([]);
    return count(`Music removing the ${id} unused file`);
  }
  expect((await finish("first")).members).toBe(size);
  const second = await finish("second");
  expect(pod.has(`${root}music/files/second.mp3`)).toBe(false);
  const changed = await trackRecord("stable-0", "third");
  await pod.fetch(root + changed.path, {
    method: "PUT", body: changed.body, headers: { "content-type": changed.contentType },
  });
  const third = await finish("third");
  expect(pod.has(`${root}music/files/third.mp3`)).toBe(true);
  expect(second.members).toBe(0);
  expect(second.calls).toBeLessThan(10);
  expect(third.members).toBe(1);
}, 120_000);
