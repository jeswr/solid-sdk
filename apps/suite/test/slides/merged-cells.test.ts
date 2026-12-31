// AUTHORED-BY GPT-6.3 Astra
// @vitest-environment jsdom
import {
  deckFromMarkdown,
  deckToMarkdown,
  newDeck,
  newSlide,
  TEXT_COLOURS,
} from "@jeswr/solid-slides";
import { Editor } from "@tiptap/react";
import { strFromU8, unzipSync } from "fflate";
import { afterEach, expect, it } from "vitest";
import { readPptx } from "../../src/apps/slides/lib/import/pptx-read";
import { mergeDecks } from "../../src/apps/slides/lib/merge";
import { objectName } from "../../src/apps/slides/lib/objects";
import { deckToPptx } from "../../src/apps/slides/lib/pptx";
import { SlideText } from "../../src/apps/slides/lib/text/document";
import { slideTextExtensions } from "../../src/apps/slides/lib/text/extensions";
import { cellEdit } from "../../src/apps/slides/lib/text/formatting";
import {
  parseSlideMarkdown,
  shownTable,
  type TextNode,
  writeSlideBlock,
} from "../../src/apps/slides/lib/text/markdown";
import { cell, para, presentation, run, slideXml, table, zip } from "./pptx-fixtures";

const row = "<!--sld-merge:2x1-->";
const column = "<!--sld-merge:1x2-->";
const four = "<!--sld-merge:2x2-->";
const heading = "| Season | Day | Time |\n| --- | --- | --: |\n";
const hours = `${heading}| May | Sat | 10 |\n| June | Sun | 11 |`;
const joined = `${heading}| ${four}May<br>Sat<br>June<br>Sun |  | 10 |\n|  |  | 11 |`;
const parse = (source: string) => parseSlideMarkdown(source).blocks[0]?.node as TextNode;
const deck = (body: string) => ({
  ...newDeck("Opening hours", new Date(0)),
  slides: [{ ...newSlide("one"), title: "Hours", body }],
});

let editor: Editor;
function open(source: string) {
  editor = new Editor({ extensions: slideTextExtensions() });
  const text = new SlideText(editor.schema);
  const content = text.read(source);
  editor.commands.setContent({ type: "doc", content: content.map((node) => node.toJSON()) });
  text.settle(editor.state.doc);
  return () => text.write(editor.state.doc);
}
afterEach(() => editor?.destroy());
function place(text: string) {
  let result = -1;
  editor.state.doc.descendants((node, at) => {
    if (node.firstChild?.firstChild?.text === text) result = at;
  });
  expect(result).toBeGreaterThan(0);
  return result;
}
function cursor(text: string) {
  editor.commands.setTextSelection(place(text) + 2);
}
function select(first: string, last: string) {
  editor.commands.setCellSelection({ anchorCell: place(first), headCell: place(last) });
}

it("offers joining only in a table", () => {
  open("Text");
  expect(cellEdit(editor, "Merge right")).toBe(false);
});

it("merges a rectangle in reading order and leaves every line editable after splitting", () => {
  const write = open(hours);
  select("Sun", "May");
  expect(cellEdit(editor, "Merge right")).toBe(false);
  expect(cellEdit(editor, "Merge cells")).toBe(true);
  expect(write()).toBe(hours);
  expect(cellEdit(editor, "Merge cells", true)).toBe(true);
  expect(write()).toBe(joined);
  expect(editor.getHTML()).toMatch(/colspan="2" rowspan="2"/);
  expect(editor.state.selection.empty).toBe(true);
  editor.commands.insertContent("day");
  expect(write()).toBe(joined.replace("Sun", "Sunday"));
  expect(cellEdit(editor, "Split cell", true)).toBe(true);
  expect(write()).toBe(`${heading}| May<br>Sat<br>June<br>Sunday |  | 10 |\n|  |  | 11 |`);
  expect(cellEdit(editor, "Split cell")).toBe(false);
});

it("merges to the right or down from the cursor and stops at the edge or a partial cell", () => {
  const write = open(hours);
  cursor("11");
  expect(cellEdit(editor, "Merge cells")).toBe(false);
  expect(cellEdit(editor, "Merge right")).toBe(false);
  expect(cellEdit(editor, "Merge down")).toBe(false);
  cursor("Sun");
  expect(cellEdit(editor, "Merge right", true)).toBe(true);
  expect(write()).toBe(`${heading}| May | Sat | 10 |\n| June | ${row}Sun<br>11 |  |`);
  cursor("Sat");
  expect(cellEdit(editor, "Merge down")).toBe(false);
  select("May", "Sun");
  expect(cellEdit(editor, "Merge cells")).toBe(true);
  cursor("May");
  expect(cellEdit(editor, "Merge down", true)).toBe(true);
  expect(write()).toBe(`${heading}| ${column}May<br>June | Sat | 10 |\n|  | ${row}Sun<br>11 |  |`);
  cursor("May");
  expect(cellEdit(editor, "Merge right")).toBe(false);
  cursor("Sat");
  expect(cellEdit(editor, "Merge right", true)).toBe(true);
  expect(cellEdit(editor, "Merge down", true)).toBe(true);
  expect(write()).toContain(`${four}Sat<br>10<br>Sun<br>11`);
});

it("allows a single selected cell to join but keeps adjacent spans whole", () => {
  const source = `| Month | Day | Time |\n| --- | --- | --- |\n| May | ${column}Sat | 10 |\n| June |  | 11 |`;
  const write = open(source);
  cursor("May");
  expect(cellEdit(editor, "Merge right")).toBe(false);
  cursor("June");
  expect(cellEdit(editor, "Merge right")).toBe(false);
  select("Month", "Month");
  expect(cellEdit(editor, "Merge right", true)).toBe(true);
  expect(write()).toContain(`${row}Month<br>Day`);
  cursor("Month");
  expect(cellEdit(editor, "Merge down")).toBe(false);
  cursor("Time");
  expect(cellEdit(editor, "Merge down", true)).toBe(true);
  expect(write()).toContain(`${column}Time<br>10`);
});

it("keeps the same cell as rows and columns are inserted and removed alongside it", () => {
  const write = open(joined);
  cursor("May");
  editor.commands.addRowBefore();
  editor.commands.addColumnAfter();
  expect(write()).toContain(`${four}May<br>Sat<br>June<br>Sun`);
  expect(editor.state.doc.firstChild?.childCount).toBe(4);
  const saved = write();
  editor.destroy();
  const reopen = open(saved);
  expect(editor.getHTML()).toContain('rowspan="2"');
  cursor("May");
  expect(cellEdit(editor, "Split cell", true)).toBe(true);
  expect(reopen()).not.toContain("sld-merge");
  expect(reopen()).toContain("May<br>Sat<br>June<br>Sun");
});

it.each([
  joined,
  `| ${row}Session |  | Time |\n| --- | --- | --: |\n| A | B | 10 |`,
  `| ${column}Session | Time |\n| --- | --: |\n|  | 10 |`,
  `| ${four} |  |\n| --- | --- |\n|  |  |`,
  `${heading}| ${row}<mark style="background-color:${TEXT_COLOURS.Yellow}">May</mark><br>**Sat** |  | 10 |`,
])("round trips the full grid and all the marks in %s", (source) => {
  const node = parse(source);
  expect(node.type).toBe("table");
  expect(writeSlideBlock(node)).toBe(source);
  expect(deckFromMarkdown(deckToMarkdown(deck(source))).slides[0]?.body).toBe(source);
  const write = open(source);
  editor.state.doc.check();
  expect(write()).toBe(source);
  const html = editor.getHTML();
  expect(html).not.toContain("sld-merge");
  expect(html).toMatch(/(?:colspan|rowspan)="2"/);
  editor.commands.setContent(html);
  expect(write()).toBe(source);
});

it.each([
  `${heading}| ${row}May | Second | 10 |`,
  `${heading}| ${column}May | Sat | 10 |`,
  `${heading}| ${four}May |  | 10 |\n|  | ${row} |  |`,
  `${heading}| ${column}May | Sat | 10 |\n| <br> |  | 11 |`,
  `${heading}| A | B | ${row}11 |`,
  `${heading}| <!--sld-merge:999999999x999999999-->A | B | C |`,
  `${heading}| <!--sld-merge:0x0-->A | B | C |`,
  `${heading}| A | ${column}B | C |\n| ${row}D |  | F |`,
])("keeps the original words when a proposed span is not a clear rectangle in %s", (source) => {
  expect(parse(source)).toEqual({ type: "verbatim", attrs: { source } });
  const shown = shownTable(source);
  expect(shown?.type).toBe("table");
  expect(shown?.content?.[1]?.content).toHaveLength(3);
  if (source.includes("Second")) expect(JSON.stringify(shown)).toContain("Second");
});

it("keeps a simple pasted table joined, including across rows", () => {
  const write = open("");
  editor.view.pasteHTML(
    '<table><tr><th>Zone</th><th colspan="2">Day</th></tr><tr><td rowspan="2">Lake</td><td>Sat</td><td>Sun</td></tr><tr><td>One</td><td>Two</td></tr></table>',
    new Event("paste") as ClipboardEvent,
  );
  expect(write()).toBe(
    `| Zone | ${row}Day |  |\n| --- | --- | --- |\n| ${column}Lake | Sat | Sun |\n|  | One | Two |`,
  );
  cursor("One");
  expect(cellEdit(editor, "Merge right")).toBe(true);
  cursor("Day");
  expect(cellEdit(editor, "Merge down")).toBe(true);
  expect(cellEdit(editor, "Split cell")).toBe(true);
  cursor("Zone");
  expect(cellEdit(editor, "Merge right")).toBe(false);
});

it("leaves a literal marker as words and removes structural markers from the table name", () => {
  const source = `| \\${row}Day | Night |\n| --- | --- |`;
  expect(writeSlideBlock(parse(source))).toBe(source);
  const text = `| ${row}Day |  | Night |\n| --- | --- | --- |`;
  expect(objectName({ id: "box", x: 0, y: 0, width: 400, height: 100, text })).toBe(
    "Table: Day Night",
  );
});

it("merges a change alongside the rectangle and asks before covering another writer's words", () => {
  const source = `${heading}| May |  | 10 |\n|  |  | 11 |`;
  const base = deck(source);
  const local = deck(`${heading}| ${four}May |  | 10 |\n|  |  | 11 |`);
  const other = (replace: string) => deck(source.replace("|  |  | 11 |", replace));
  expect(mergeDecks(base, local, other("|  |  | 12 |"))?.slides[0]?.body).toBe(
    local.slides[0]?.body.replace("11", "12"),
  );
  expect(mergeDecks(base, local, other("|  | Thu | 11 |"))).toBeUndefined();
  expect(mergeDecks(base, other("| Fri |  | 11 |"), local)).toBeUndefined();
});

it("makes real merged PowerPoint cells and restores tabbed shapes from their visible words", () => {
  const source = deck(joined);
  const data = deckToPptx(
    {
      ...source,
      slides: [
        {
          ...newSlide("one"),
          title: "Hours",
          body: joined,
          objects: [
            {
              id: "obj",
              x: 20,
              y: 50,
              width: 660,
              height: 220,
              shape: "rectangle",
              text: joined,
              textSize: 16,
            },
          ],
        },
      ],
    },
    new Map(),
  );
  const file = unzipSync(data);
  const xml = strFromU8(file["ppt/slides/slide1.xml"] as Uint8Array);
  const grid = new DOMParser().parseFromString(xml, "application/xml");
  const cells = [...grid.getElementsByTagNameNS("*", "tc")];
  expect(cells).toHaveLength(9);
  expect(cells[3]?.getAttribute("gridSpan")).toBe("2");
  expect(cells[3]?.getAttribute("rowSpan")).toBe("2");
  expect(cells[4]?.getAttribute("hMerge")).toBe("1");
  expect(cells[6]?.getAttribute("vMerge")).toBe("1");
  expect(cells[7]?.getAttribute("hMerge")).toBe("1");
  expect(cells[7]?.getAttribute("vMerge")).toBe("1");
  expect(xml).not.toContain("<!--sld-merge");
  const slide = readPptx(data, "Hours.pptx").deck.slides[0];
  expect(slide?.body).toBe(joined);
  expect(slide?.objects?.[0]?.text).toBe(joined);
});

it("keeps full-width headings and all-merged columns in tables with an explicit heading row", () => {
  const source = `| ${row}Hours |  |\n| --- | --- |\n| ${row}May |  |`;
  expect(readPptx(deckToPptx(deck(source), new Map()), "Hours.pptx").deck.slides[0]?.body).toBe(
    source,
  );
});

it("keeps rows rectangular for a join at each edge of the grid", () => {
  for (let width = 1; width <= 5; width++)
    for (let height = 1; height <= 4; height++) {
      for (const left of [0, 5 - width])
        for (const top of [0, 4 - height]) {
          const source = Array.from({ length: 4 }, (_, y) => {
            const cells = Array.from({ length: 5 }, (_, x) => {
              if (x === left && y === top && width * height > 1)
                return `<!--sld-merge:${width}x${height}-->Group`;
              if (x >= left && x < left + width && y >= top && y < top + height) return "";
              return `R${y + 1}C${x + 1}`;
            });
            return `| ${cells.join(" | ")} |${y ? "" : "\n| --- | --- | --- | --- | --- |"}`;
          }).join("\n");
          expect(writeSlideBlock(parse(source))).toBe(source);
        }
    }
});

it("reads joins in imported tables and keeps words in occupied covered cells", () => {
  const read = (rows: string[]) =>
    readPptx(zip(presentation([{ number: 1, xml: slideXml(table(rows)) }])), "Hours.pptx").deck
      .slides[0]?.body;
  const first = cell(para(run("Day"))) + cell(para(run("Opening")));
  const second = cell(para(run("Sat")), 'rowSpan="2"') + cell(para(run("10")));
  expect(read([first, second, cell("", 'vMerge="1"') + cell(para(run("11")))])).toBe(
    `| Day | Opening |\n| --- | --- |\n| ${column}Sat | 10 |\n|  | 11 |`,
  );
  expect(
    read([first, second, cell(para(run("Sun")), 'vMerge="1"') + cell(para(run("11")))]),
  ).toContain("| Sun | 11 |");
  const many =
    cell(para(run("Day")), 'gridSpan="999999999"') + cell(para(run("Time")), 'hMerge="1"');
  expect(read([many, first])).toContain("| Day | Time |");
  const fractional =
    cell(para(run("Day")), 'gridSpan="1.5"') + cell(para(run("Time")), 'hMerge="1"');
  expect(read([fractional, first])).toContain("| Day | Time |");
  const occupied =
    cell(para(run("Heading")), 'gridSpan="2"') + cell(para(run("Detail")), 'hMerge="1"');
  expect(read([occupied, first])).toContain("| Heading | Detail |");
  expect(read([cell(para(run("Day")), 'gridSpan="2"') + cell(para(run("Sat"))), first])).toContain(
    "| Day | Sat |",
  );
});
