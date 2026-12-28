// AUTHORED-BY GPT-6.3 Astra
// @vitest-environment jsdom
import { newSlide } from "@jeswr/solid-slides";
import { expect, it } from "vitest";
import {
  cellTable,
  tableBox,
  tableOnClipboard,
  tabularText,
} from "../../src/apps/slides/lib/sheet-table";
import { parseSlideMarkdown, writeSlideBlock } from "../../src/apps/slides/lib/text/markdown";

const clipboard = (text: string, html = "") =>
  tableOnClipboard({ getData: (name) => (name === "text/plain" ? text : html) });
it("turns a copied range into cells without interpreting its contents", () => {
  const rows = clipboard('Label\tAmount\tNotes\r\nTea | milk\t=2+3\t"**Strong**\n<a>"\r\n\t0\t');
  expect(rows).toEqual([
    ["Label", "Amount", "Notes"],
    ["Tea | milk", "=2+3", "**Strong**\n<a>"],
    ["", "0", ""],
  ]);
  const written = writeSlideBlock(cellTable(rows as string[][])) as string;
  const read = parseSlideMarkdown(written).blocks[0]?.node;
  expect(read?.type).toBe("table");
  const cells = read?.content?.map((row) =>
    row.content?.map((cell) =>
      cell.content?.[0]?.content
        ?.map((item) => (item.type === "hardBreak" ? "\n" : item.text))
        .join(""),
    ),
  );
  expect(cells).toEqual(rows);
  expect(JSON.stringify(read)).not.toContain("marks");
  expect(JSON.stringify(read)).toContain("hardBreak");
});
it("keeps a whole table as a movable text box even on a blank slide", () => {
  const empty = tableBox({ ...newSlide(), layout: "blank" }, "16:9");
  expect(empty).toMatchObject({ width: 588, height: 160, x: 186, y: 190 });
  expect(parseSlideMarkdown(empty.text as string).blocks[0]?.node.content).toHaveLength(3);
  const tall = tableBox(
    { ...newSlide(), objects: [empty] },
    "4:3",
    Array.from({ length: 20 }, () => ["Name", "Count"]),
  );
  expect(tall).toMatchObject({ width: 392, height: 624, y: 48 });
});
it("leaves irregular text, one quoted value and very large ranges to ordinary paste", () => {
  expect(tabularText("notes")).toBeUndefined();
  expect(tabularText("x\ty\nz")).toBeUndefined();
  expect(tabularText('"x\ty"')).toBeUndefined();
  expect(tabularText("a\tb\n".repeat(501))).toBeUndefined();
});
it("reads only a standalone HTML table and ignores formatting, links and images", () => {
  const table =
    '<table><tr><th>Day</th><th>Words</th></tr><tr><td>Fri</td><td><img src="/never.png"/><script>1</script><b>Tea</b><br><a href="/away">Cake</a></td></tr></table>';
  expect(clipboard("", table)).toEqual([
    ["Day", "Words"],
    ["Fri", "Tea\nCake"],
  ]);
  for (const html of [
    "",
    table + table,
    `other${table}`,
    "<table></table>",
    "<table><tr><td>A</td></tr><tr><td>B</td><td>C</td></tr></table>",
    `<table>${"x".repeat(100001)}`,
  ]) {
    expect(clipboard("", html)).toBeUndefined();
  }
});
