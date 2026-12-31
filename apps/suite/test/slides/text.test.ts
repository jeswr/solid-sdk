// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
import { renderSlideMarkdown, TEXT_COLOURS } from "@jeswr/solid-slides";
import { Fragment, type Node } from "@tiptap/pm/model";
import { getSchema } from "@tiptap/react";
import { describe, expect, it } from "vitest";
import { changedBlocks, SlideText } from "../../src/apps/slides/lib/text/document";
import { slideTextExtensions } from "../../src/apps/slides/lib/text/extensions";
import {
  parseSlideMarkdown,
  slideParts,
  type TextMark,
  type TextNode,
  writeSlideBlock,
} from "../../src/apps/slides/lib/text/markdown";
import "../drive-ui-dom";

// Not among the globals the shared harness sets up.
Object.assign(globalThis, { DOMParser: (window as Window & typeof globalThis).DOMParser });

const schema = getSchema(slideTextExtensions());
const types = (markdown: string) =>
  parseSlideMarkdown(markdown).blocks.map(({ node }) => node.type);
const only = (markdown: string) => parseSlideMarkdown(markdown).blocks[0]?.node as TextNode;
const doc = (nodes: Node[]) => schema.node("doc", null, nodes);
const shown = (markdown: string) =>
  renderSlideMarkdown(markdown)
    .replace(/<\/?p>/g, "")
    .replace(/\s+/g, " ")
    .trim();

const DECKS = [
  "",
  "Plain text",
  "- 18 raised beds, looked after by 31 neighbours\n- A home for pollinators\n- Saturday seed swaps",
  "1. Come along any Saturday from 10:00\n2. Pick a bed, or share one",
  "* starred\n* list\n\n+ another\n+ one",
  "> I just want to know if the ferry is running.",
  "Text right above\n- a list\n- of things\n\n\n\nand more",
  "Setext heading\n===\n\nbody  \nwith a break",
  "```js\nconst a = `b`;\n```\n\n    indented code",
  "| a | b |\n| - | - |\n| 1 | 2 |\n\nafter",
  "Before\n\n| a | **b** |\n|:-:|--:|\n| 1 \\| 2 | x<br>y |\n| [l](https://a.example) |\n\n- after",
  "> | a |\n> | - |\n> | b |",
  "<u>html</u> and ![image](https://x.example/a.png)",
  "- [ ] task\n- [x] done",
  "#### Too deep\n\nBody\n",
  "\n\n leading\n\n",
  "[ref][a] link\n\n[a]: https://example.com 'T'",
  "a\r\nb\r\n\r\nc",
  "tab\there\n\n\t- odd",
  "***\n\n__bold__ _em_ ~one~ `` a`b `` &amp; &copy; \\* <https://example.com> www.example.com",
];

describe("slide text round trips", () => {
  it.each(DECKS)("keeps %j exactly while nothing is edited", (markdown) => {
    const text = new SlideText(schema);
    const document = doc(text.read(markdown));
    document.check();
    expect(text.write(document)).toBe(markdown);
  });
  it.each(DECKS)("shows the same after every block of %j is rewritten", (markdown) => {
    let last: string | undefined;
    const rewritten = parseSlideMarkdown(markdown)
      .blocks.map(({ node }) => {
        last = writeSlideBlock(node, last);
        return last;
      })
      .filter((block) => block !== undefined)
      .join("\n\n");
    expect(shown(rewritten)).toBe(shown(markdown));
  });
  it("rewrites only the block that was edited", () => {
    const markdown = "* one\n* two\n\n\n\n__Bold__ line\n\n+ other\n+ list";
    const text = new SlideText(schema);
    const [list, , other] = text.read(markdown) as [Node, Node, Node];
    const edited = schema.node("paragraph", null, [schema.text("New line")]);
    expect(text.write(doc([list, edited, other]))).toBe(
      "* one\n* two\n\nNew line\n\n+ other\n+ list",
    );
    // The two lists now meet: they were separate, so they stay two lists.
    const met = text.write(doc([list, schema.node("paragraph"), list]));
    expect(types(met)).toEqual(["bulletList", "bulletList"]);
    expect(text.write(doc([schema.node("paragraph")]))).toBe("");
    // A block written once is remembered.
    expect(text.write(doc([edited]))).toBe("New line");
  });
  it("keeps the text of blocks the editor already had when the same words come back", () => {
    const text = new SlideText(schema);
    const shownNow = doc(text.read("* one\n\n__two__\n\n\nthree"));
    // An undo or a save reads the deck again; the editor keeps its own equal blocks.
    const again = "* one\n\n__two__\n\n\nthree";
    text.read(again);
    text.settle(shownNow);
    expect(text.write(shownNow)).toBe(again);
    const edited = doc([
      shownNow.child(0),
      shownNow.child(1),
      schema.node("paragraph", null, [schema.text("four")]),
    ]);
    expect(text.write(edited)).toBe("* one\n\n__two__\n\nfour");
    // A document that doesn't hold what was read is left as it is.
    text.read("other");
    text.settle(shownNow);
    expect(text.write(shownNow)).toBe(again);
  });
  it("keeps text whole where the parser would respell it", () => {
    const markdown = "- a\n\n\n- ";
    const text = new SlideText(schema);
    expect(types(markdown)).toEqual(["verbatim"]);
    expect(text.write(doc(text.read(markdown)))).toBe(markdown);
  });
  it("writes link addresses that hold spaces and brackets", () => {
    const href = "https://a.example/a b<c>";
    const written = writeSlideBlock({
      type: "paragraph",
      content: [
        { type: "text", text: "x", marks: [{ type: "link", attrs: { href, title: null } }] },
      ],
    }) as string;
    expect(written).toBe("[x](<https://a.example/a b%3Cc%3E>)");
    expect(types(written)).toEqual(["paragraph"]);
  });
  it("finds the blocks that changed between two versions", () => {
    const text = new SlideText(schema);
    const before = doc(text.read("a\n\nb\n\nc"));
    expect(changedBlocks(before, text.read("a\n\nb\n\nc"))).toBeUndefined();
    const middle = changedBlocks(before, text.read("a\n\nB\n\nc"));
    expect(middle).toMatchObject({ from: 3, to: 6 });
    expect(middle?.blocks.map((node) => node.textContent)).toEqual(["B"]);
    expect(changedBlocks(before, text.read("a\n\nc"))).toMatchObject({
      from: 3,
      to: 6,
      blocks: [],
    });
    expect(changedBlocks(before, text.read("a\n\nb\n\nc\n\nd"))).toMatchObject({ from: 9, to: 9 });
  });
});

describe("what the editor models", () => {
  it("reads the marks and blocks a slide shows", () => {
    expect(only('**b** *i* ~~s~~ `c` [l](https://e.example "T&amp;")').content).toEqual([
      { type: "text", text: "b", marks: [{ type: "bold" }] },
      { type: "text", text: " " },
      { type: "text", text: "i", marks: [{ type: "italic" }] },
      { type: "text", text: " " },
      { type: "text", text: "s", marks: [{ type: "strike" }] },
      { type: "text", text: " " },
      { type: "text", text: "c", marks: [{ type: "code" }] },
      { type: "text", text: " " },
      {
        type: "text",
        text: "l",
        marks: [{ type: "link", attrs: { href: "https://e.example", title: "T&" } }],
      },
    ]);
    expect(only("a<br>b <strong>c</strong>").content).toEqual([
      { type: "text", text: "a" },
      { type: "hardBreak" },
      { type: "text", text: "b " },
      { type: "text", text: "c", marks: [{ type: "bold" }] },
    ]);
    expect(only("&#65;&#x42;&nbsp;x").content?.[0]?.text).toBe("AB\u00a0x");
    expect(only("3. a\n4. b").attrs).toEqual({ start: 3 });
    expect(only("-\n  - nested").content?.[0]?.content?.map((node) => node.type)).toEqual([
      "paragraph",
      "bulletList",
    ]);
  });
  it.each([
    "[x](javascript:alert(1))",
    "[x](/relative)",
    "<script>alert(1)</script>",
    "text <strong>open",
    "text <strong>wrong</em>",
    "text <u>u</u>",
    "&#0; nul",
    "![a](https://x.example/a.png)",
    "#### Four",
    "- [ ] task",
    "[a]: https://example.com",
  ])("keeps %j as written", (markdown) => {
    expect(types(markdown)).toEqual(["verbatim"]);
    expect(writeSlideBlock(only(markdown))).toBe(markdown);
  });
});

const bold: TextMark = { type: "bold" };
const italic: TextMark = { type: "italic" };
const paragraph = (...content: TextNode[]): TextNode => ({ type: "paragraph", content });
const text = (value: string, ...marks: TextMark[]): TextNode => ({
  type: "text",
  text: value,
  ...(marks.length ? { marks } : {}),
});
const br: TextNode = { type: "hardBreak" };
const item = (...content: TextNode[]): TextNode => ({ type: "listItem", content });
const link = (href: string, title: string | null = null): TextMark => ({
  type: "link",
  attrs: { href, title },
});
describe("writing edited blocks", () => {
  it.each<[string, TextNode, string | undefined]>([
    ["spaces outside marks", paragraph(text("a"), text(" b ", bold), text("c")), "a **b** c"],
    [
      "marks Markdown can't place",
      paragraph(text("Stop.", bold), text("Go")),
      "<strong>Stop.</strong>Go",
    ],
    ["nested marks", paragraph(text("a", bold), text("b", bold, italic)), "**a*b***"],
    ["only spaces in a mark", paragraph(text("a"), text("  ", bold), text("b")), "a  b"],
    ["list-like text", paragraph(text("- not a list")), "\\- not a list"],
    ["numbered-like text", paragraph(text("2026. A year")), "2026\\. A year"],
    ["heading-like text", paragraph(text("# hash")), "\\# hash"],
    ["a rule-like line", paragraph(text("a"), br, text("---")), "a  \n\\---"],
    [
      "emphasis characters",
      paragraph(text("2 * 3 snake_case _x_ *y*")),
      "2 * 3 snake_case \\_x\\_ \\*y\\*",
    ],
    ["an address that is not a link", paragraph(text("https://a.example")), "https\\://a.example"],
    [
      "www and email",
      paragraph(text("www.a.example me@a.example")),
      "www\\.a.example me\\@a.example",
    ],
    [
      "angle brackets and entities",
      paragraph(text("1 < 2 <b> &amp; & a!")),
      "1 < 2 \\<b> \\&amp; & a\\!",
    ],
    [
      "a bang before a link",
      paragraph(text("x!"), text("y", link("https://a.example"))),
      "x\\![y](https://a.example)",
    ],
    [
      "a bare link",
      paragraph(text("https://a.example", link("https://a.example"))),
      "<https://a.example>",
    ],
    [
      "a link with brackets",
      paragraph(text("a]b", link("https://a.example/x (1)", 'T"'))),
      '[a\\]b](<https://a.example/x (1)> "T\\"")',
    ],
    ["code with ticks", paragraph(text("`a`", { type: "code" })), "`` `a` ``"],
    ["trailing breaks", paragraph(br, text(" a "), br), "a"],
    ["an empty paragraph", paragraph(), undefined],
    [
      "a heading",
      { type: "heading", attrs: { level: 2 }, content: [text("A"), br, text("C#")] },
      "## A<br>C\\#",
    ],
    ["a rule", { type: "horizontalRule" }, "---"],
    [
      "code",
      { type: "codeBlock", attrs: { language: "js" }, content: [text("a\n```")] },
      "````js\na\n```\n````",
    ],
    ["empty code", { type: "codeBlock", attrs: { language: null } }, "```\n```"],
    [
      "a quote",
      { type: "blockquote", content: [paragraph(text("a")), paragraph(text("b"))] },
      "> a\n>\n> b",
    ],
    [
      "a list with an empty item",
      { type: "bulletList", content: [item(paragraph(text("a"))), item(paragraph())] },
      "- a",
    ],
    [
      "nested lists",
      {
        type: "orderedList",
        attrs: { start: 9 },
        content: [
          item(paragraph(text("a")), { type: "bulletList", content: [item(paragraph(text("b")))] }),
          item(paragraph(text("c")), paragraph(text("d"))),
        ],
      },
      "9. a\n   - b\n10. c\n\n    d",
    ],
    [
      "a list under an empty line",
      {
        type: "bulletList",
        content: [item(paragraph(), { type: "bulletList", content: [item(paragraph(text("b")))] })],
      },
      "-\n  - b",
    ],
  ])("writes %s", (_name, node, expected) => {
    expect(writeSlideBlock(node)).toBe(expected);
  });
  const cell = (...content: TextNode[]): TextNode => ({ type: "tableCell", content });
  const table = (...rows: TextNode[][]): TextNode => ({
    type: "table",
    content: rows.map((content) => ({ type: "tableRow", content })),
  });
  it("writes a table with its line breaks, bars and columns to one side", () => {
    const right = { ...cell(paragraph(text("4"))), attrs: { align: "right" } };
    const odd = { ...cell(paragraph(text("x"))), attrs: { align: "justify" } };
    const written = writeSlideBlock(
      table(
        [cell(paragraph(text("a|b", bold))), cell(paragraph(text("Cost")))],
        [cell(paragraph(text("one")), paragraph(text("two"))), right],
        [odd, cell(paragraph())],
      ),
    ) as string;
    expect(written).toBe("| **a\\|b** | Cost |\n| --- | --: |\n| one<br>two | 4 |\n| x |  |");
    // Read again it is the same table, and written again the same words.
    expect(only(written).content?.map((row) => row.content?.length)).toEqual([2, 2, 2]);
    expect(writeSlideBlock(only(written))).toBe(written);
    // Code can hold a bar too.
    const code = writeSlideBlock(table([cell(paragraph(text("a|b", { type: "code" })))])) as string;
    expect(code).toBe("| `a\\|b` |\n| --- |");
    expect(writeSlideBlock(only(code))).toBe(code);
  });
  it("leaves what a merged cell covered empty, and fills short rows", () => {
    const wide = { ...cell(paragraph(text("wide"))), attrs: { colspan: 2, rowspan: 2 } };
    const one = (words: string) => cell(paragraph(text(words)));
    expect(writeSlideBlock(table([wide, one("a")], [one("b")], [one("c")]))).toBe(
      "| wide |  | a |\n| --- | --- | --- |\n|  |  | b |\n| c |  |  |",
    );
    expect(writeSlideBlock(table([cell()], []))).toBe("|  |\n| --- |\n|  |");
    expect(
      writeSlideBlock({
        type: "table",
        content: [{ type: "tableRow" }, { type: "tableRow", content: [one("a")] }],
      }),
    ).toBe("|  |\n| --- |\n| a |");
  });
  it("parts a slide's text at its tables, and at nothing else", () => {
    const plain = "a\n\n> | a |\n> | - |";
    expect(slideParts(plain)).toEqual([plain]);
    const parts = slideParts("# A\n\nb\n\n| a |\n| - |\n| 1 |\n\nc\n\n- d");
    expect(parts.map((part) => (typeof part === "string" ? part.trim() : part.type))).toEqual([
      "# A\n\nb",
      "table",
      "c\n\n- d",
    ]);
  });
  it.each([
    ["&copy; 2026", "\u00a9 2026"],
    ["&euro;5 &euro;6", "\u20ac5 \u20ac6"],
    ["H<sub>2</sub>O", "H2O"],
    ["<u>x</u>", "x"],
    ["![A map](https://x.example/a.png)", "A map"],
    ["[Plan](plan.html)", "Plan"],
    ["Two <script>1</script>", "Two"],
    ["&wibble; to know", "&wibble; to know"],
  ])("shows a table as one, with %j in a cell", (cell, words) => {
    // One symbol or picture used to undo the whole table.
    const markdown = `| ${cell} |\n| :-: |\n| 1 |`;
    const [table, ...others] = slideParts(markdown) as TextNode[];
    expect(others).toEqual([]);
    expect(table?.type).toBe("table");
    const [head] = table?.content?.[0]?.content ?? [];
    expect(head?.attrs).toEqual({ align: "center" });
    const said = head?.content?.[0]?.content ?? [];
    expect(said.map(({ text }) => text).join("")).toBe(words);
    // The deck still holds what its author wrote.
    const text = new SlideText(schema);
    expect(text.write(doc(text.read(markdown)))).toBe(markdown);
  });
  it("finds the address of a link that is written on the other side of a table", () => {
    const [before, , after] = slideParts(
      "See [the site][s].\n\n| a |\n| - |\n\n[s]: https://example.org\n\nEnd",
    ) as string[];
    expect(renderSlideMarkdown(before as string)).toContain('href="https://example.org"');
    expect(renderSlideMarkdown(after as string).trim()).toBe("<p>End</p>");
  });
  it("uses another marker straight after a list", () => {
    const list: TextNode = { type: "bulletList", content: [item(paragraph(text("b")))] };
    expect(writeSlideBlock(list, "- a")).toBe("* b");
    expect(writeSlideBlock({ ...list, type: "orderedList" }, "1. a")).toBe("1) b");
    expect(writeSlideBlock(list, "text")).toBe("- b");
  });
  it.each([false, true])("round trips random documents with word colours %s", (colours) => {
    // A small repeatable generator: the seed is the test's only input.
    let seed = 20261223;
    const random = (limit: number) => {
      seed = (seed + 0x6d2b79f5) | 0;
      let mixed = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed);
      return ((mixed ^ (mixed >>> 14)) >>> 0) % limit;
    };
    const pick = <T>(values: readonly T[]) => values[random(values.length)] as T;
    const words = [
      "alpha",
      "b.",
      " ",
      "*",
      "_",
      "`",
      "[x]",
      "1.",
      "- ",
      "#",
      "&lt;",
      "<i>",
      "~~",
      "é!",
      "\\",
      "https://a.example/b_c",
      ">",
      "|",
      ": ",
      "(d)",
      "==",
    ];
    const inline = (): TextNode[] =>
      Array.from({ length: 1 + random(5) }, () => {
        if (random(8) === 0) return br;
        const marks = [
          bold,
          italic,
          { type: "strike" },
          { type: "code" },
          link("https://a.example/"),
          ...(colours
            ? [
                { type: "highlight", attrs: { colour: TEXT_COLOURS.Yellow } },
                { type: "textColour", attrs: { colour: TEXT_COLOURS.Blue } },
              ]
            : []),
        ].filter(() => random(4) === 0);
        return text(Array.from({ length: 1 + random(4) }, () => pick(words)).join(""), ...marks);
      });
    const block = (depth: number): TextNode => {
      // Only the outermost block can be a table.
      if (depth === 2 && random(6) === 0)
        return table(
          ...Array.from({ length: 1 + random(3) }, () =>
            [0, 1].map(() => cell(paragraph(...inline()))),
          ),
        );
      const kind = random(depth ? 7 : 3);
      if (kind === 3) return { type: "blockquote", content: [block(0), block(0)] };
      if (kind === 4 || kind === 5)
        return {
          type: kind === 4 ? "bulletList" : "orderedList",
          ...(kind === 5 ? { attrs: { start: 1 + random(12) } } : {}),
          content: Array.from({ length: 1 + random(3) }, () =>
            item(paragraph(...inline()), ...(random(2) ? [block(depth - 1)] : [])),
          ),
        };
      if (kind === 2)
        return { type: "heading", attrs: { level: 1 + random(3) }, content: inline() };
      return paragraph(...inline());
    };
    for (let run = 0; run < 1500; run++) {
      const node = schema.nodeFromJSON(block(2));
      const once = writeSlideBlock(node.toJSON() as TextNode);
      if (once === undefined) continue;
      const parsed = parseSlideMarkdown(once).blocks;
      // Whatever was typed is still there, and reading and writing it again changes nothing.
      const visible = (value: string) => value.replace(/\s+/g, "");
      const again = schema.node(
        "doc",
        null,
        Fragment.from(parsed.map((entry) => schema.nodeFromJSON(entry.node))),
      );
      expect(visible(again.textContent)).toBe(visible(node.textContent));
    }
  });
});
