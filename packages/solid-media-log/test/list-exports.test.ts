// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import {
  MAX_IMPORT_CHARS,
  type MediaListFile,
  parseMediaListsCsv,
  serializeMediaListsCsv,
} from "../src/index.js";

const lists: MediaListFile[] = [
  {
    title: "To watch with Sam, soon",
    description: 'Not the "long" ones.\nReally.',
    items: [
      {
        title: "=SUM of its Parts",
        kind: "film",
        year: 2019,
        origin: "https://boxd.it/abc",
        note: "- bring snacks",
      },
      { title: "Letters from the Moon", kind: "book", creator: "Ada Reyes" },
      { title: "Something deleted" },
    ],
  },
  { title: "Empty for now", description: "Later", items: [] },
];

describe("lists as CSV", () => {
  it("reads its own file back as it was", () => {
    const text = serializeMediaListsCsv(lists);
    expect(text).toContain("'=SUM of its Parts");
    expect(parseMediaListsCsv(text)).toEqual(lists);
    expect(serializeMediaListsCsv(parseMediaListsCsv(`\uFEFF${text}`) ?? [])).toBe(text);
  });
  it("keeps lists of the same name apart", () => {
    const same = ["One", "Two", "Three"].map((title) => ({ title: "Best", items: [{ title }] }));
    expect(parseMediaListsCsv(serializeMediaListsCsv(same))?.map(({ title }) => title)).toEqual([
      "Best",
      "Best (2)",
      "Best (3)",
    ]);
  });
  it("goes by the positions when a spreadsheet sorted the rows", () => {
    const [first, ...rows] = serializeMediaListsCsv(
      [1, 2].map((list) => ({
        title: `List ${list}`,
        items: ["c", "a", "b"].map((title) => ({ title })),
      })),
    )
      .trim()
      .split("\r\n");
    const read = parseMediaListsCsv([first, ...rows.reverse()].join("\n"));
    expect(read?.map(({ title, items }) => [title, items.map((item) => item.title)])).toEqual([
      ["List 2", ["c", "a", "b"]],
      ["List 1", ["c", "a", "b"]],
    ]);
  });
  it("reads a list as Letterboxd exports it", () => {
    const text = [
      "Letterboxd list export v7",
      "Date,Name,Tags,URL,Description",
      '2024-03-01,Rainy days,,https://boxd.it/list,"Warm, and dry"',
      "",
      "Position,Name,Year,URL,Description",
      "1,Paper Moons,1998,https://boxd.it/one,",
      '2,"Night, Ferry",2019,https://boxd.it/two,The storm!',
      "",
    ].join("\n");
    expect(parseMediaListsCsv(text)).toEqual([
      {
        title: "Rainy days",
        description: "Warm, and dry",
        items: [
          { title: "Paper Moons", kind: "film", year: 1998, origin: "https://boxd.it/one" },
          {
            title: "Night, Ferry",
            kind: "film",
            year: 2019,
            origin: "https://boxd.it/two",
            note: "The storm!",
          },
        ],
      },
    ]);
    expect(parseMediaListsCsv("Letterboxd list export v7\n")).toEqual([
      { title: "Untitled list", items: [] },
    ]);
  });
  it("leaves out what it can't read, and is not taken in by other files", () => {
    const text =
      "List,Position,Name,Year,Kind,URL\n,1,Nowhere\nA,x,One,soon,opera,ftp://x\nA,1,Two\nA,x,Three";
    expect(parseMediaListsCsv(text)).toEqual([
      { title: "A", items: [{ title: "Two" }, { title: "One" }, { title: "Three" }] },
    ]);
    for (const other of ["Name,Year\nPaper Moons,1998", "", "x".repeat(MAX_IMPORT_CHARS + 1)])
      expect(parseMediaListsCsv(other)).toBeUndefined();
    const long = Array.from({ length: 2001 }, (_, at) => `A,${at + 1},Film ${at}`);
    expect(() => parseMediaListsCsv(["List,Position,Name", ...long].join("\n"))).toThrow(
      "A list holds up to 2,000 titles, and 'A' has more",
    );
  });
});
