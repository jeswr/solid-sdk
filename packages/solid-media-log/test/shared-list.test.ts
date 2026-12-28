// AUTHORED-BY Claude Opus 5.6
import { parseRdf } from "@jeswr/fetch-rdf";
import { describe, expect, it } from "vitest";
import {
  MAX_LIST_ITEMS,
  parseSharedMediaList,
  type SharedMediaList,
  serializeMediaLog,
  serializeSharedMediaList,
  sharedListText,
} from "../src/index.js";

const url = "https://ann.example/media/shared/0123456789abcdef0123456789abcdef-1/list.ttl";
const read = async (body: string, at = url) =>
  parseSharedMediaList(at, await parseRdf(body, "text/turtle", { baseIRI: at }));
const list: SharedMediaList = {
  title: "To watch with Sam",
  description: "Rainy days first.\nThen the rest.",
  items: [
    {
      title: "The Copper Shore",
      kind: "film",
      creator: "Ines Vale",
      year: 2025,
      cover: "https://covers.example/1.jpg",
      note: "Sam loves the sea",
    },
    { title: 'A "quoted" \\ title', kind: "tv" },
    { title: "Gone from the shelf" },
    { title: "The Copper Shore", kind: "book" },
  ],
};

describe("a list for other people", () => {
  it("comes back as it was, in order", async () => {
    const back = await read(await serializeSharedMediaList(url, list));
    expect(back).toMatchObject(list);
    expect(sharedListText(back as SharedMediaList)).toBe(sharedListText(list));
  });
  it("holds an empty list too", async () => {
    const back = await read(await serializeSharedMediaList(url, { title: "Later", items: [] }));
    expect(back).toEqual({ title: "Later", description: undefined, items: [] });
  });
  it("keeps everything within limits", async () => {
    const back = await read(
      await serializeSharedMediaList(url, {
        title: "  ",
        description: "d".repeat(30_000),
        items: [
          { title: "\u{1F3AC}".repeat(300) },
          { title: "t".repeat(900), year: 12, cover: "javascript:alert(1)", note: " " },
          ...Array.from({ length: MAX_LIST_ITEMS }, () => ({ title: "Another" })),
        ],
      }),
    );
    expect(back?.title).toBe("Untitled");
    expect(back?.description).toHaveLength(20_000);
    expect(back?.items).toHaveLength(MAX_LIST_ITEMS);
    expect(back?.items[0]?.title).toBe("\u{1F3AC}".repeat(250));
    back?.items.shift();
    expect(back?.items[0]).toMatchObject({ title: "t".repeat(500) });
    expect(back?.items[0]?.year).toBeUndefined();
    expect(back?.items[0]?.cover).toBeUndefined();
    expect(back?.items[0]?.note).toBeUndefined();
  });
  it("tells lists apart by anything that they say", () => {
    const other = (change: Partial<SharedMediaList["items"][number]>) =>
      sharedListText({ ...list, items: [{ ...list.items[0], title: "x", ...change }] });
    const texts = [
      sharedListText(list),
      sharedListText({ ...list, description: undefined }),
      other({}),
      other({ note: "another" }),
      other({ year: 1999 }),
      other({ cover: undefined }),
      other({ kind: "game" }),
    ];
    expect(new Set(texts).size).toBe(texts.length);
  });
  it("is not made of a document that holds something else", async () => {
    const log = await serializeMediaLog(url, { title: "Mine", kind: "film", status: "want" });
    expect(await read(log)).toBeUndefined();
  });
});
