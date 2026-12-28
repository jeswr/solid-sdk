// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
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
  it("leaves room for a suffix and avoids names that would be the same on import", () => {
    const full = "A".repeat(500);
    const data = ["Été", "Ete (2)", "ete", full, full].map((title) => ({ title, items: [] }));
    const names = parseMediaListsCsv(serializeMediaListsCsv(data))?.map(({ title }) => title);
    expect(names).toEqual(["Été", "Ete (2)", "ete (3)", full, `${"A".repeat(496)} (2)`]);
  });
  it("keeps whole characters when a duplicate list gets a number", () => {
    const prefix = "a".repeat(495);
    const list = { title: `${prefix}🎞abc`, items: [] };
    const text = serializeMediaListsCsv([list, list]);
    expect(parseMediaListsCsv(text)?.map(({ title }) => title)).toEqual([
      list.title,
      `${prefix} (2)`,
    ]);
  });
  it("keeps apostrophes from a service and reverses only the escapes it wrote", () => {
    const text = [
      "Letterboxd list export v7",
      "Date,Name,Description",
      "2024-03-01,'Til tomorrow,'Soon",
      "Position,Name,Year,Description",
      "1,'71,2014,'A film'",
      "2,Unknown,2022.5",
    ].join("\n");
    const data = [
      {
        title: "'Til tomorrow",
        description: "'Soon",
        items: [
          { title: "'71", kind: "film" as const, year: 2014, note: "'A film'" },
          { title: "Unknown", kind: "film" as const },
        ],
      },
    ];
    expect(parseMediaListsCsv(text)).toEqual(data);
    expect(parseMediaListsCsv(serializeMediaListsCsv(data))).toEqual(data);
    expect(
      parseMediaListsCsv("List,Position,Name\n'Til tomorrow,1,'71")?.[0]?.items[0]?.title,
    ).toBe("'71");
  });
  it("refuses ambiguous headers instead of silently losing titles or notes", () => {
    expect(() => parseMediaListsCsv("List,Name,Name,Position\nA,B,C,1")).toThrow(
      "duplicate columns",
    );
    expect(() =>
      parseMediaListsCsv("Letterboxd list export v7\nName,Name\nA,B\nPosition,Name\n1,Title"),
    ).toThrow("duplicate columns");
    expect(() =>
      parseMediaListsCsv("Letterboxd list export v7\nName\nList\nPosition,Year\n1,1997"),
    ).toThrow("Name column");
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
  it("rejects an oversized list header before reading any of the titles", () => {
    const text = `List,Position,Name,${"x".repeat(64 * 1024)}\nA,1,Paper Moons`;
    expect(() => parseMediaListsCsv(text)).toThrow("The CSV header exceeds the import limit");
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
