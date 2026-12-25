// AUTHORED-BY Claude Opus 5.6
import {
  editMediaList,
  type MediaList,
  type MediaRecord,
  parseMediaListsCsv,
  serializeMediaListsCsv,
} from "@jeswr/solid-media-log";
import { expect, it } from "vitest";
import { listFiles, listFrom, newLists } from "../../src/apps/media/lib/list-files";

const record = (
  id: string,
  data: Partial<MediaRecord["data"]>,
  url: string | null = `https://me.example/media/${id}`,
): MediaRecord => ({
  id,
  url,
  etag: null,
  data: { title: id, kind: "film", status: "want", ...data },
});
const shelf = [
  record("ferry", { title: "Night Ferry", year: 2019 }),
  record("again", { title: "Night Ferry", year: 2019, status: "finished" }),
  record("moon", { title: "Letters from the Moon", kind: "book", creator: "Ada Reyes" }),
];
const url = "https://me.example/media/lists/a";
const list = (title: string, items: [item: string, name: string, note?: string][]): MediaList => ({
  url,
  etag: null,
  data: {
    title,
    purpose: "collection",
    items: items.map(([item, name, note], at) => ({ id: `${url}#${at}`, item, name, note })),
  },
});
const own = list("With Sam", [
  ["https://me.example/media/moon#work", "Letters from the Moon", "Aloud"],
  ["https://me.example/media/gone#work", "Something deleted"],
  ["https://me.example/media/ferry#work", "Night Ferry"],
]);

it("brings a list back from its file with its order, notes and titles", () => {
  const files = parseMediaListsCsv(serializeMediaListsCsv(listFiles([own], shelf))) ?? [];
  expect(files).toHaveLength(1);
  const data = listFrom(files[0] as never, shelf)("https://other.example/media/lists/b");
  expect(data).toMatchObject({ title: "With Sam", purpose: "collection" });
  expect(data.items.map(({ item, name, note }) => [item, name, note])).toEqual([
    ["https://me.example/media/moon#work", "Letters from the Moon", "Aloud"],
    // Its entry had gone, so its name is all there is, in a place of the list's own.
    ["https://other.example/media/lists/b#title-2", "Something deleted", undefined],
    ["https://me.example/media/ferry#work", "Night Ferry", undefined],
  ]);
  expect(listFiles([{ url: "x", etag: null, data }], shelf)).toEqual(listFiles([own], shelf));
  // It can be saved, and changed like any other.
  expect(editMediaList(data, [{ kind: "details", title: "Again" }]).items).toHaveLength(3);
});
it("keeps a title that isn't on the shelf by its name, year and page, and each only once", () => {
  const film = {
    title: "Paper Moons",
    kind: "film",
    year: 1998,
    origin: "https://boxd.it/a",
  } as const;
  const { items } = listFrom({ title: "Rainy days", items: [film, film] }, [
    record("new:1", { title: "Paper Moons", year: 1998 }, null),
  ])(url);
  expect(items).toEqual([
    expect.objectContaining({ item: "https://boxd.it/a", name: "Paper Moons (1998)" }),
  ]);
});
it("leaves lists alone that there are already, whatever the case of their names", () => {
  const files = ["WITH SAM", "New", "new"].map((title) => ({ title, items: [] }));
  expect(newLists(files, [own])).toEqual([files[1]]);
});
