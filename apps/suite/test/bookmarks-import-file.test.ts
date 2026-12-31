// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
import { serializeNetscapeBookmarks } from "@jeswr/solid-bookmark/netscape";
import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import {
  IMPORT_LIMIT,
  importSizeMessage,
  readImportFile,
} from "../src/apps/bookmarks/lib/import-file";
import { newBookmarks } from "../src/apps/bookmarks/lib/links";

const file = (name: string, content: string | Uint8Array) =>
  Object.assign(new Blob([content as BlobPart]), { name });
const only = async (name: string, content: string) => {
  const { bookmarks } = await readImportFile(file(name, content));
  expect(bookmarks).toHaveLength(1);
  return bookmarks[0];
};
const link = '<DL><DT><A HREF="https://example.org/">Good</A></DL>';

describe("bookmark files", () => {
  it("keeps the notes, highlights and descriptions of repeated Raindrop links through export", async () => {
    const csv = `title,url,folder,note,highlights,excerpt
Bread,https://example.org/loaf,Baking,First note,Fold twice,Dough
Again,http://www.example.org/loaf/?utm_source=a,Weekend,Second note,Rest overnight,Slow bread
Third,https://example.org/loaf,Recipes,First note,Fold twice,Dough
Fourth,https://example.org/loaf,Recipes,,,`;
    const { bookmarks } = await readImportFile(file("raindrop.csv", csv));
    const { fresh, repeated } = newBookmarks(bookmarks, []);
    const expected = {
      url: "https://example.org/loaf",
      title: "Bread",
      tags: ["Baking", "Recipes", "Weekend"],
      notes: "First note\n\nFold twice\n\nSecond note\n\nRest overnight",
      description: "Dough\n\nSlow bread",
    };
    expect(repeated).toBe(3);
    expect(fresh).toMatchObject([expected]);
    expect(await only("export.html", serializeNetscapeBookmarks(fresh))).toMatchObject(expected);
    expect(newBookmarks(bookmarks, [{ id: "saved", data: expected }])).toEqual({
      fresh: [],
      repeated: 0,
      already: 4,
    });
    const original = { url: expected.url, notes: "My own note", description: "My description" };
    const result = newBookmarks(bookmarks, [{ id: "original", data: original }]);
    expect(result.fresh).toEqual([]);
    expect(result.copies).toMatchObject([expected]);
    expect(original.notes).toBe("My own note");
    expect(
      newBookmarks(bookmarks, [
        { id: "original", data: original },
        { id: "copy", data: expected },
      ]).copies,
    ).toBeUndefined();
  });
  it("reads a browser's HTML whatever its name", async () => {
    expect(await only("bookmarks.html", link)).toMatchObject({ title: "Good" });
    expect(await only("export", link)).toMatchObject({ url: "https://example.org/" });
  });
  it("reads Raindrop's CSV, keeping notes and highlights and turning folders into tags", async () => {
    const csv = `id,title,note,excerpt,url,folder,tags,created,cover,highlights,favorite
1,"Bread, slowly",Try on Sunday,About dough,https://example.org/bread,Cooking / Baking,"slow, weekend",2024-03-01T10:00:00.000Z,,Fold it twice,false`;
    expect(await only("raindrop.csv", csv)).toEqual({
      url: "https://example.org/bread",
      title: "Bread, slowly",
      notes: "Try on Sunday\n\nFold it twice",
      description: "About dough",
      tags: ["Baking", "Cooking", "slow", "weekend"],
      created: new Date("2024-03-01T10:00:00.000Z"),
      archived: false,
    });
  });
  it("reads Pocket's CSV, with its tags and what was read", async () => {
    const csv = `title,url,time_added,tags,status
Bread,https://example.org/bread,1700000000,slow|weekend,archive
,https://example.org/bare,later,,unread`;
    const { bookmarks } = await readImportFile(file("part_000000.csv", csv));
    expect(bookmarks).toEqual([
      {
        url: "https://example.org/bread",
        title: "Bread",
        tags: ["slow", "weekend"],
        created: new Date(1_700_000_000_000),
        archived: true,
      },
      { url: "https://example.org/bare", title: "example.org", tags: [], archived: false },
    ]);
  });
  it("reads Instapaper's CSV, where Archive means read and other folders are tags", async () => {
    const csv = `URL,Title,Selection,Folder,Timestamp,Tags
https://example.org/a,One,Chosen words,Archive,1700000000,"[""slow"",""long""]"
https://example.org/b,Two,,Recipes,1700000000,[unfinished`;
    const { bookmarks } = await readImportFile(file("instapaper-export.csv", csv));
    expect(bookmarks).toMatchObject([
      { tags: ["long", "slow"], notes: "Chosen words", archived: true },
      { tags: ["Recipes", "[unfinished"], archived: false },
    ]);
  });
  it("counts links no browser could open and passes over empty lines", async () => {
    const csv = "url,title\njavascript:alert(1),Bad\n,\nhttps://example.org/,Good\n";
    expect(await readImportFile(file("links.csv", csv))).toMatchObject({
      bookmarks: [{ title: "Good" }],
      skipped: 1,
    });
  });
  it("reads every file in Pocket's ZIP", async () => {
    const zip = zipSync({
      "pocket/part_000000.csv": strToU8("title,url\nOne,https://example.org/1"),
      "pocket/part_000001.csv": strToU8("title,url\nTwo,https://example.org/2"),
      "pocket/annotations/part_000000.json": strToU8("[]"),
      "__MACOSX/._part_000000.csv": strToU8("not this"),
    });
    const { bookmarks } = await readImportFile(file("pocket.zip", zip));
    expect(bookmarks.map(({ title }) => title)).toEqual(["One", "Two"]);
  });
  it.each([
    ["notes.txt", "Just words"],
    ["money.csv", "date,amount\n2024-01-01,3"],
    ["empty.csv", ""],
    ["broken.csv", 'url,title\n"https://example.org/'],
    ["broken.zip", "PK, but not a ZIP"],
  ])("says when a file holds no bookmarks: %s", async (name, content) => {
    await expect(readImportFile(file(name, content))).rejects.toThrow(
      "There are no bookmarks in this file.",
    );
  });
  it("has one message for every limit", async () => {
    const rows = "https://example.org/\n".repeat(IMPORT_LIMIT + 1);
    const vast = zipSync({ "a.csv": new Uint8Array(20_000_001) });
    for (const [name, content] of [
      ["vast.html", " ".repeat(20_000_001)],
      ["deep.html", `${link}${"<p>".repeat(100_002)}`],
      ["many.csv", `url\n${rows}`],
      ["vast.zip", vast],
    ] as const)
      await expect(readImportFile(file(name, content))).rejects.toThrow(importSizeMessage);
  });
});
