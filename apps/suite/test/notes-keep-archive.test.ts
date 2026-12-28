// AUTHORED-BY Claude Opus 5.6
import { strToU8, zipSync } from "fflate";
import { expect, it } from "vitest";
import {
  findKeepPicture,
  isKeepArchive,
  readKeepArchive,
} from "../src/apps/notes/lib/keep/archive";
import { createNotesStore } from "../src/apps/notes/lib/model/store";
import { createDemoPod } from "../src/lib/demo-pod/pod";

const zip = (files: Record<string, Uint8Array>) =>
  new Blob([zipSync(files) as Uint8Array<ArrayBuffer>]);

it("knows a ZIP by its name or type", () => {
  expect(isKeepArchive({ name: "takeout.ZIP" })).toBe(true);
  expect(isKeepArchive({ name: "takeout", type: "application/x-zip-compressed" })).toBe(true);
  expect(isKeepArchive({ name: "note.json", type: "application/json" })).toBe(false);
  expect(isKeepArchive({ name: "note.json" })).toBe(false);
});

it("takes the notes and pictures of the Keep folder, whatever else is in the ZIP", async () => {
  const large = new Uint8Array(700_000).map((_, index) => (index * 7919) % 251);
  const files = await readKeepArchive(
    zip({
      "Takeout/Keep/": new Uint8Array(),
      "Takeout/Keep/A.json": strToU8('{"title":"A"}'),
      "Takeout/Keep/a.PNG": large,
      "Takeout/Keep/Labels.txt": strToU8("x"),
      "Takeout/Chat/B.json": strToU8("{}"),
    }),
  );
  expect(files.map(({ path, file }) => [path, file.name, file.type, file.size])).toEqual([
    ["Takeout/Keep/A.json", "A.json", "application/json", 13],
    ["Takeout/Keep/a.PNG", "a.PNG", "image/png", 700_000],
  ]);
  expect(await files[0]?.file.text()).toBe('{"title":"A"}');
});

it("reads a ZIP that is larger than what it holds in memory at once", async () => {
  const noise = new Uint8Array(400_000);
  let seed = 1;
  for (let index = 0; index < noise.length; index += 1) {
    seed = (seed * 48271) % 2147483647;
    noise[index] = seed & 255;
  }
  const archive = zip({ "Keep/a.png": noise, "Keep/A.json": strToU8("{}") });
  expect(archive.size).toBeGreaterThan(300_000);
  const files = await readKeepArchive(archive);
  expect(files.map(({ path, file }) => [path, file.size])).toEqual([
    ["Keep/a.png", 400_000],
    ["Keep/A.json", 2],
  ]);
});

it("looks everywhere when the folder has another language's name", async () => {
  const files = await readKeepArchive(zip({ "Takeout/Notizen/A.json": strToU8("{}") }));
  expect(files.map(({ path }) => path)).toEqual(["Takeout/Notizen/A.json"]);
});

// Each photo of a full Takeout was unpacked and held before the Keep folder was picked out.
it("never unpacks what other products put in the ZIP", async () => {
  const room = { bytes: 100 };
  const files = await readKeepArchive(
    zip({
      "Takeout/Google Photos/a.jpg": new Uint8Array(100_000),
      "Takeout/Google Photos/a.jpg.json": strToU8('{"title":"a.jpg"}'),
      "Takeout/Keep/A.json": strToU8("{}"),
      "Takeout/Google Photos/b.jpg": new Uint8Array(100_000),
    }),
    room,
  );
  expect(files.map(({ path }) => path)).toEqual(["Takeout/Keep/A.json"]);
  expect(room.bytes).toBe(98);
});

it("takes pictures only from the folders with notes when none is called Keep", async () => {
  const files = await readKeepArchive(
    zip({
      "Takeout/Google Fotos/a.jpg": new Uint8Array(100_000),
      "Takeout/Google Fotos/a.jpg.json": strToU8('{"title":"a.jpg"}'),
      "Takeout/Notizen/A.json": strToU8('{"title":"A","isTrashed":false}'),
      "Takeout/Notizen/b.jpg": new Uint8Array(10),
    }),
    { bytes: 1000 },
  );
  expect(files.map(({ path }) => path)).toEqual([
    "Takeout/Notizen/A.json",
    "Takeout/Notizen/b.jpg",
  ]);
});

it("stops when small files unpack to more than a tab can hold", async () => {
  const blank = zip({
    "Keep/A.json": strToU8("{}"),
    "Keep/a.png": new Uint8Array(400_000),
    "Keep/b.png": new Uint8Array(400_000),
  });
  expect(blank.size).toBeLessThan(5000);
  await expect(readKeepArchive(blank, { bytes: 500_000 })).rejects.toMatchObject({
    code: "BATCH_TOO_LARGE",
  });
  // The ZIPs chosen together share the room.
  const room = { bytes: 1_000_000 };
  await readKeepArchive(blank, room);
  await expect(readKeepArchive(blank, room)).rejects.toMatchObject({ code: "BATCH_TOO_LARGE" });
});

it("holds no more of an oversized file than shows it is too large", async () => {
  const [note] = await readKeepArchive(zip({ "Keep/A.json": new Uint8Array(5 * 1024 * 1024) }));
  expect(note?.file.size).toBe(1024 * 1024 + 1);
});

it("refuses a damaged ZIP", async () => {
  const bytes = zipSync({
    "Keep/A.json": strToU8('{"title":"A much longer title, again, again"}'),
  });
  bytes.fill(0xff, 41, 60);
  await expect(readKeepArchive(new Blob([bytes as Uint8Array<ArrayBuffer>]))).rejects.toThrow();
});

it("finds a picture saved with another ending than the note gives", () => {
  const jpg = new File([], "a.jpg");
  const media = new Map([["Keep/a.jpg", jpg]]);
  expect(findKeepPicture(media, "Keep/a.jpg")).toBe(jpg);
  expect(findKeepPicture(media, "Keep/a.jpeg")).toBe(jpg);
  expect(findKeepPicture(media, "Keep/b.jpeg")).toBeUndefined();
  expect(findKeepPicture(media, "a")).toBeUndefined();
});

it("gives an imported note the dates it had, in the Archive when it was archived", async () => {
  const pod = createDemoPod({ root: "https://pod.example/" });
  const store = createNotesStore({
    fetch: pod.fetch,
    podRoot: "https://pod.example/",
    webId: "https://pod.example/profile/card#me",
  });
  const { url } = await store.create(
    { title: "Old idea" },
    { created: "2019-01-02T03:04:05.000Z", updated: "2020-01-02T03:04:05.000Z", archived: true },
  );
  expect(url).toBe("https://pod.example/notes/archive/old-idea.ttl");
  expect(await store.read(url)).toMatchObject({
    location: "archived",
    created: "2019-01-02T03:04:05.000Z",
    modified: "2020-01-02T03:04:05.000Z",
  });
});
