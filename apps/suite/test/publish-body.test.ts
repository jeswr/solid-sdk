// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
// What a page stores is Markdown. These tests hold the editor to it: nothing an author wrote
// changes unless they changed it, and everything the editor can make reads back the same.
import type { JSONContent } from "@tiptap/react";
import { describe, expect, it } from "vitest";
import { isSafeContentLink, typedLink } from "../src/apps/publish/lib/body/links";
import { looksLikeMarkdown, normalised, openBody } from "../src/apps/publish/lib/body/parse";
import { closeBody } from "../src/apps/publish/lib/body/serialize";
import { plain, tidy } from "../src/apps/publish/lib/body/tidy";

const text = (value: string, ...marks: (string | object)[]): JSONContent => ({
  type: "text",
  text: value,
  ...(marks.length
    ? { marks: marks.map((m) => (typeof m === "string" ? { type: m } : m)) as never }
    : {}),
});
const p = (...content: (string | JSONContent)[]): JSONContent => ({
  type: "paragraph",
  content: content.map((c) => (typeof c === "string" ? text(c) : c)),
});
const link = (href: string, title: string | null = null) => ({
  type: "link",
  attrs: { href, title },
});
const empty = openBody("");
/** What the editor holds, written as Markdown and opened again. */
function roundTrip(...nodes: JSONContent[]) {
  const content = nodes.map(normalised);
  const markdown = closeBody(content, empty);
  expect(openBody(markdown).content, markdown).toEqual(content);
  return markdown;
}
const types = (markdown: string) => openBody(markdown).content.map((node) => node.type);

const LEGACY = `Hello, I'm **Alice**.
Same line   \nnext line

Setext heading
==============

* star one
* star two
    * nested *item*

+ plus list

1) one
2) two

7. seven

| Day | Tide |
|:----|-----:|
| Sun | 14:20 |

<div class="x">
Raw <b>HTML</b>
</div>

![Alt *text*](https://example.org/a.png "A \\"quoted\\" caption")

![one](1.png)
![two](2.png)

Text with ![inline](3.png) picture

See [the tides][t] and <https://example.org> &copy; 2026

[t]: https://example.org/tides "Tides"

    indented code
    <b>

~~~js title
fenced
~~~

> quote
continued lazily
> - in a quote

- [x] done
- [ ] not yet

___

Trailing_snake_case and 2 * 3 * 4 &amp; more &#x263a;


`;

describe("a stored page opened in the editor", () => {
  it("is saved exactly as it was when nothing changed", () => {
    for (const markdown of [LEGACY, "", "\n\n", "One\n\n\n\nTwo  ", "\r\nA\r\n\r\nB\r\n"]) {
      const opened = openBody(markdown);
      // The editor always keeps an empty line to type on; it is not a change.
      expect(closeBody([...opened.content, { type: "paragraph" }], opened)).toBe(markdown);
    }
  });
  it("changes only the paragraph that was edited, added, moved or removed", () => {
    const opened = openBody(LEGACY);
    const at = opened.content.findIndex((node) => JSON.stringify(node).includes("snake"));
    const edited = opened.content.slice();
    edited[at] = p("New words.");
    expect(closeBody(edited, opened)).toBe(
      LEGACY.replace("Trailing_snake_case and 2 * 3 * 4 &amp; more &#x263a;\n\n\n", "New words."),
    );
    const inserted = opened.content.slice();
    inserted.splice(2, 0, p("Between."));
    expect(closeBody(inserted, opened)).toBe(
      LEGACY.trimEnd().replace("* star one", "Between.\n\n* star one"),
    );
    const removed = opened.content.slice();
    removed.splice(1, 1);
    expect(closeBody(removed, opened)).toBe(
      LEGACY.trimEnd().replace("Setext heading\n==============\n\n", ""),
    );
  });
  it("reads back the same after any mix of removed, moved and added blocks", () => {
    const opened = openBody(LEGACY);
    // A small repeatable generator, so a failure can be reproduced.
    let seed = 7;
    const random = (below: number) => {
      seed = (seed * 48271) % 2147483647;
      return seed % below;
    };
    const additions = [
      p("Plain."),
      { type: "bulletList", content: [{ type: "listItem", content: [p("new")] }] },
      {
        type: "orderedList",
        attrs: { start: 1 },
        content: [{ type: "listItem", content: [p("n")] }],
      },
      { type: "codeBlock", attrs: { language: null }, content: [text("x\n\n  y")] },
      { type: "horizontalRule" },
      table([cell("tableHeader", ["h"])], [cell("tableCell", ["1"])]),
    ].map(normalised);
    const definition = opened.content.findIndex((n) => JSON.stringify(n).includes("/tides \\"));
    expect(definition).toBeGreaterThan(0);
    for (let run = 0; run < 300; run++) {
      const nodes = opened.content.slice();
      for (let change = 0; change < 1 + random(4); change++) {
        const at = random(nodes.length);
        const [taken] = random(2) ? nodes.splice(at, 1) : [additions[random(6)] as JSONContent];
        if (random(3)) nodes.splice(random(nodes.length + 1), 0, taken as JSONContent);
      }
      const markdown = closeBody(nodes, opened);
      // A checklist may swap its bullets to stay apart from a list put before it.
      const bullets = (content: JSONContent[]) =>
        JSON.stringify(content, null, 1).replaceAll("* [", "- [").replaceAll("\\n* ", "\\n- ");
      expect(bullets(openBody(markdown).content), markdown).toBe(bullets(tidy(nodes)));
    }
  });
  it("spells links out when the definition they lean on is deleted", () => {
    const opened = openBody("See [the tides][t].\n\n* a\n\n<i>x\n\n[t]: https://example.org/t 'T'");
    expect(closeBody(opened.content.slice(0, -1), opened)).toBe(
      'See [the tides](https://example.org/t "T").\n\n- a\n\n<i>x',
    );
  });
  it("shows what it has controls for and keeps the rest as its own source", () => {
    expect(types(LEGACY)).toEqual([
      "paragraph",
      "heading",
      "bulletList",
      "bulletList",
      "orderedList",
      "orderedList",
      "table",
      "source",
      "picture",
      "picture",
      "picture",
      "source",
      "source",
      "source",
      "codeBlock",
      "codeBlock",
      "blockquote",
      "source",
      "horizontalRule",
      "paragraph",
    ]);
    const picture = openBody(LEGACY).content.find((node) => node.type === "picture");
    expect(picture?.attrs).toEqual({
      src: "https://example.org/a.png",
      alt: "Alt text",
      title: 'A "quoted" caption',
      beside: false,
    });
    for (const markdown of [
      "a <kbd>x</kbd>",
      "a <b>unclosed",
      "a </b> closed",
      "a <b>crossed <i>over</b></i>",
      "&#0; &#xd800; &#x110000;",
      "- ```\n  code first\n  ```",
      "- a\n\n  | a |\n  |---|\n  | 1 |",
      "> | a |\n> |---|\n> | 1 |",
      "| a |\n|---|\n| ![x](a.png) |",
      "# ![in a heading](a.png)",
      "[![linked](a.png)](https://example.org)",
      "![&nope;](a.png)",
    ])
      expect(types(markdown), markdown).toEqual(["source"]);
    expect(openBody("a <br> b <strong>c</strong>&nbsp;d").content).toEqual([
      normalised(p("a ", { type: "hardBreak" }, " b ", text("c", "bold"), "\u00a0d")),
    ]);
    expect(types(">")).toEqual(["source"]);
    expect(types("-")).toEqual(["bulletList"]);
    expect(types("![a](a.png)  \n![b](b.png)")).toEqual(["picture", "picture"]);
  });
});

const cell = (type: string, content: (string | JSONContent)[] = [], align?: string) => ({
  type,
  attrs: { align: align ?? null },
  content: [content.length ? p(...content) : { type: "paragraph" }],
});
const table = (...rows: JSONContent[][]) => ({
  type: "table",
  content: rows.map((content) => ({ type: "tableRow", content })),
});
describe("text side by side", () => {
  const side = (...columns: string[]) =>
    `<div class="columns">\n${columns.map((words) => `<div>\n\n${words}\n\n</div>`).join("\n")}\n</div>`;
  it("is ordinary Markdown between two lines of HTML", () => {
    const markdown = `Before.\n\n${side("## Left\n\n- a\n- b", "![x](x.png)\n![y](y.png)", "")}\n\n\nAfter.`;
    const opened = openBody(markdown);
    expect(opened.content.map(({ type }) => type)).toEqual(["paragraph", "columns", "paragraph"]);
    expect(closeBody(opened.content, opened)).toBe(markdown);
    const inside = opened.content[1]?.content?.map((column) => column.content?.map((n) => n.type));
    expect(inside).toEqual([["heading", "bulletList"], ["picture", "picture"], ["paragraph"]]);
    // Written anew, it reads back the same.
    const anew = closeBody(opened.content, openBody(""));
    expect(anew).toBe(markdown.replace("\n\n\nAfter", "\n\nAfter"));
    expect(openBody(anew).content).toEqual(opened.content);
  });
  it("keeps as source, inside a column, what has no controls there", () => {
    const markdown = side("| a |\n|---|\n| b |", "- [x] done");
    const [columns] = openBody(markdown).content;
    expect(columns?.content?.map((column) => column.content?.[0]?.type)).toEqual([
      "source",
      "source",
    ]);
    expect(closeBody([columns as JSONContent], openBody(""))).toBe(markdown);
  });
  it("opens tables in neighbouring columns with their own headings, marks, links and line breaks", () => {
    const left = table(
      [cell("tableHeader", ["Day"]), cell("tableHeader", ["Route"], "center")],
      [
        cell("tableCell", [text("Sun", "bold")]),
        cell(
          "tableCell",
          ["A|B", { type: "hardBreak" }, text("Map", link("https://example.org"))],
          "center",
        ),
      ],
    );
    const right = table([cell("tableHeader", ["Notes"])], [cell("tableCell")]);
    const written = roundTrip(p("Times"), {
      type: "columns",
      content: [
        { type: "column", content: [left, p("Weekend")] },
        { type: "column", content: [right] },
      ],
    });
    expect(written).toBe(
      "Times\n\n" +
        side(
          "| Day | Route |\n| --- | :---: |\n| **Sun** | A\\|B<br>[Map](https://example.org) |\n\nWeekend",
          "| Notes |\n| --- |\n|  |",
        ),
    );
    const opened = openBody(written);
    expect(closeBody(opened.content, opened)).toBe(written);
    expect(looksLikeMarkdown("| Notes |\n| --- |\n|  |")).toBe(true);
    expect(looksLikeMarkdown("Speed | Direction\nMore text")).toBe(false);
  });
  it("keeps the entire source when a row has more cells than the headings", () => {
    const wide = "| Day | Tide |\n| --- | --- |\n| Sun | 6.30 | Late |";
    for (const markdown of [wide, side(wide, "Wind")]) {
      const opened = openBody(markdown);
      expect(JSON.stringify(opened.content)).toContain("Late");
      expect(closeBody(opened.content, empty)).toBe(markdown);
    }
  });
  it("leaves alone columns that somebody wrote another way", () => {
    for (const markdown of [
      side("one"),
      side("1", "2", "3", "4"),
      side("", ""),
      side(side("a", "b"), "c"),
      side("[a][t]", "[t]: https://example.org"),
      side("a", "b").replace("\n\n</div>\n</div>", ""),
    ]) {
      const opened = openBody(markdown);
      expect(types(markdown), markdown).toContain("source");
      expect(closeBody(opened.content, opened)).toBe(markdown);
      expect(closeBody([...opened.content, p("More.")], opened)).toBe(`${markdown}\n\nMore.`);
    }
  });
  it("keeps two lists apart in one column when another is written anew", () => {
    for (const lists of ["* a\n\n- [ ] x", "1) a\n\n1. [ ] x", "- [ ] x\n\n* a\n\n- b"]) {
      const opened = openBody(side(lists, "words"));
      const [columns] = opened.content as [JSONContent];
      const [one, two] = columns.content as [JSONContent, JSONContent];
      const changed = { ...columns, content: [one, { ...two, content: [p("other words")] }] };
      const again = openBody(closeBody([changed], opened)).content[0]?.content?.[0]?.content;
      expect(
        again?.map(({ type }) => type),
        lists,
      ).toEqual(one.content?.map(({ type }) => type));
    }
  });
  it("goes when every column is empty", () => {
    const empty = { type: "column", content: [{ type: "paragraph" }] };
    expect(tidy([{ type: "columns", content: [empty, empty] }])).toEqual([]);
  });
});
describe("tables", () => {
  it("lose no cell to code that Markdown can't hold in a table", () => {
    const stored = closeBody(
      [
        table(
          [cell("tableHeader", ["Find"]), cell("tableHeader", ["Means"])],
          [cell("tableCell", [text("grep 'a\\|b'", "code")]), cell("tableCell", ["second"])],
          [cell("tableCell", [text("a|b", "code")]), cell("tableCell", ["c\\|d"])],
        ),
      ],
      openBody(""),
    );
    const [read] = openBody(stored).content;
    const cells = read?.content?.map((row) =>
      row.content?.map((one) => plain(one.content?.[0] ?? {})),
    );
    expect(cells).toEqual([
      ["Find", "Means"],
      ["grep 'a\\|b'", "second"],
      ["a|b", "c\\|d"],
    ]);
  });
  it("are plain Markdown tables, with a heading row and columns that line up", () => {
    expect(
      roundTrip(
        table(
          [cell("tableHeader", ["Day"]), cell("tableHeader", ["Tide"], "right")],
          [cell("tableCell", [text("Sun", "bold")]), cell("tableCell", ["14:20"], "right")],
          [cell("tableCell"), cell("tableCell", ["a|b \\", { type: "hardBreak" }, "c"], "right")],
        ),
      ),
    ).toBe("| Day | Tide |\n| --- | ---: |\n| **Sun** | 14:20 |\n|  | a\\|b \\\\<br>c |");
  });
  it("keep code, links and words that look like Markdown", () => {
    roundTrip(
      table(
        [cell("tableHeader", [text("a|b", "code")]), cell("tableHeader", [], "center")],
        [
          cell("tableCell", [text("x", link("https://example.org/a|b"))]),
          cell("tableCell", ["# - 1. | --- |"], "center"),
        ],
      ),
    );
  });
  it("change only when one of their own cells does", () => {
    const opened = openBody("Before\n\n| a|b |\n|:-:|---|\n|1|2|\n\nAfter");
    const nodes = structuredClone(opened.content);
    nodes[2] = p("Later");
    expect(closeBody(nodes, opened)).toBe("Before\n\n| a|b |\n|:-:|---|\n|1|2|\n\nLater");
    const first = nodes[1]?.content?.[1]?.content?.[0];
    if (first) first.content = [p("one")];
    expect(closeBody(nodes, opened)).toBe(
      "Before\n\n| a | b |\n| :---: | --- |\n| one | 2 |\n\nLater",
    );
  });
});
describe("what the editor makes", () => {
  it("is plain, ordinary Markdown", () => {
    expect(
      roundTrip(
        { type: "heading", attrs: { level: 2 }, content: [text("The long way home")] },
        p(
          "A ",
          text("bold", "bold"),
          " and ",
          text("quiet", "italic"),
          " ",
          text("gone", "strike"),
          ".",
        ),
        p(
          text("the tides", link("https://example.org/a_(b)", 'A "title"')),
          " ",
          text("x`y", "code"),
        ),
        {
          type: "bulletList",
          content: [
            {
              type: "listItem",
              content: [
                p("one"),
                {
                  type: "orderedList",
                  attrs: { start: 9 },
                  content: [
                    { type: "listItem", content: [p("nine")] },
                    { type: "listItem", content: [p("ten")] },
                  ],
                },
              ],
            },
            { type: "listItem", content: [p("two")] },
          ],
        },
        { type: "blockquote", content: [p("Make something."), p("Try again.")] },
        { type: "codeBlock", attrs: { language: "js" }, content: [text("a\n```\nb")] },
        { type: "horizontalRule" },
        {
          type: "picture",
          attrs: { src: "https://pod.example/a.png", alt: "A [gate]", title: "By night" },
        },
      ),
    ).toBe(`## The long way home

A **bold** and *quiet* ~~gone~~.

[the tides](<https://example.org/a_(b)> "A \\"title\\"") \`\`x\`y\`\`

- one
  9. nine
  10. ten
- two

> Make something.
>
> Try again.

\`\`\`\`js
a
\`\`\`
b
\`\`\`\`

---

![A \\[gate\\]](https://pod.example/a.png "By night")`);
  });
  it.each([
    "# not a heading",
    "#hashtag",
    "- not a list",
    "+ nor this",
    "1. nor 2) this",
    "2026. A year",
    "> not a quote",
    "--- not a rule",
    "---",
    "===",
    "- - -",
    "*stars* _lines_ __init__ snake_case ~~waves~~ ~",
    "`ticks` and \\ slashes \\* too",
    "[not](a link) ![nor](a picture) [ref]",
    "<b>not html</b> a < b > c",
    "&amp; &copy; &#38; R&D AT&T",
    "https://example.org www.example.org me@example.org ftp://x.example",
    "| a | b |",
    "```",
    "~~~",
    "a  b",
    "Ends with \\",
    "[t]: https://example.org",
    "😀 é ß 中文",
    "=",
    "10) ten",
  ])("keeps the words %j as words", (words) => {
    roundTrip(p(words), p("x", { type: "hardBreak" }, words, " end"), {
      type: "bulletList",
      content: [{ type: "listItem", content: [p(words)] }],
    });
    roundTrip({ type: "heading", attrs: { level: 3 }, content: [text(words)] });
    roundTrip(p(text(words, "bold")), p(text(words, link("https://example.org/?a=1&copy;=2"))));
    roundTrip({ type: "picture", attrs: { src: "a b.png", alt: words, title: words } });
  });
  it("keeps formatting wherever it starts and stops", () => {
    roundTrip(p("a", text('"b"', "bold"), "c"));
    // An exclamation mark just before a link used to turn it into a picture.
    roundTrip(p("Read more!", text("here", link("https://example.org/"))));
    roundTrip(p("\\!", text("here", "bold", link("https://example.org/"))));
    roundTrip(p(text("a", "bold"), text("b", "italic"), text("c", "bold", "italic"), "d"));
    roundTrip(p(text("a", "bold"), text("b", "bold", "italic"), text("c", "italic")));
    roundTrip(p("x", text("y", "strike"), text("z", "code"), text("`", "code", "bold")));
    roundTrip(p(text(" a ", "code"), text(" ", "code")));
    roundTrip(
      p(text("a", link("https://a.example")), text("b", "bold", link("https://b.example/<x>\\"))),
    );
    // Spaces a person happened to include move outside, where Markdown can keep them.
    const spaced = closeBody([p("a", text(" b ", "bold"), "c", text(" ", "italic"), "d")], empty);
    expect(spaced).toBe("a **b** c d");
  });
  it("keeps pictures side by side, in a quotation too", () => {
    const picture = (src: string, beside = false): JSONContent => ({
      type: "picture",
      attrs: { src, alt: "", title: "", beside },
    });
    expect(roundTrip(picture("a.png"), picture("b.png", true), picture("c.png"), p("d"))).toBe(
      "![](a.png)\n![](b.png)\n\n![](c.png)\n\nd",
    );
    expect(
      roundTrip({ type: "blockquote", content: [picture("a.png"), picture("b.png", true)] }),
    ).toBe("> ![](a.png)\n> ![](b.png)");
    // Putting one more beside pictures that were there keeps their Markdown.
    const opened = openBody("![x]( a.png )\n\nWords");
    const [first, words] = opened.content as [JSONContent, JSONContent];
    expect(closeBody([first, normalised(picture("b.png", true)), words], opened)).toBe(
      "![x]( a.png )\n![](b.png)\n\nWords",
    );
  });
  it("keeps neighbouring lists apart and loose lists loose", () => {
    const list = (type: string, ...items: JSONContent[][]) => ({
      type,
      ...(type === "orderedList" ? { attrs: { start: 1 } } : {}),
      content: items.map((content) => ({ type: "listItem", content })),
    });
    roundTrip(
      list("bulletList", [p("a")]),
      list("bulletList", [p("b")]),
      list("bulletList", [p("c")]),
      list("orderedList", [p("d")]),
      list("orderedList", [p("e")]),
    );
    expect(roundTrip(list("bulletList", [p("a"), p("more")], [p("b")]))).toBe(
      "- a\n\n  more\n\n- b",
    );
    roundTrip({
      type: "blockquote",
      content: [list("bulletList", [p("a")]), list("bulletList", [p("b")])],
    });
    roundTrip(list("bulletList", [{ type: "paragraph" }], [p("b")]));
    // A list that was stored with stars does not swallow a new one put after it.
    const opened = openBody("* star");
    const both = [...opened.content, normalised(list("bulletList", [p("new")]))];
    expect(closeBody(both, opened)).toBe("* star\n\n- new");
    const dashes = openBody("- dash");
    expect(closeBody([...dashes.content, ...both], dashes)).toContain("- dash\n\n* star\n\n- new");
  });
  it("leaves out what has nothing in it", () => {
    expect(
      closeBody(
        [
          { type: "paragraph" },
          p("  Words  ", { type: "hardBreak" }, " "),
          { type: "heading", attrs: { level: 2 } },
          { type: "blockquote", content: [{ type: "paragraph" }] },
          { type: "source" },
          { type: "bulletList", content: [{ type: "listItem", content: [{ type: "paragraph" }] }] },
          p({ type: "hardBreak" }),
          { type: "codeBlock" },
          p({ type: "hardBreak" }, "a"),
        ].map((node) => node),
        empty,
      ),
    ).toBe("Words\n\n-\n\n```\n\n```\n\na");
    expect(
      closeBody(
        [
          {
            type: "heading",
            attrs: { level: 2 },
            content: [text("a"), { type: "hardBreak" }, text("b #")],
          },
        ],
        empty,
      ),
    ).toBe("## a b \\#");
  });
  it("lets the author change a block kept as source", () => {
    const opened = openBody("Before\n\n| A |\n|---|\n| 1 |\n\nAfter");
    const nodes = opened.content.slice();
    nodes[1] = { type: "source", content: [text("| A |\n|---|\n| 2 |\n")] };
    expect(closeBody(nodes, opened)).toBe("Before\n\n| A |\n|---|\n| 2 |\n\nAfter");
  });
});

describe("links and pasted text", () => {
  it.each([
    ["example.org", "https://example.org/"],
    [" https://example.org/a ", "https://example.org/a"],
    ["me@example.org", "mailto:me@example.org"],
    ["mailto:me@example.org", "mailto:me@example.org"],
    ["../about/index.html", "../about/index.html"],
    ["example.org:8080/a", "https://example.org:8080/a"],
    ["javascript:evil()", undefined],
    ["two words", undefined],
    ["", undefined],
  ])("turns %j into %j", (typed, address) => expect(typedLink(typed)).toBe(address));
  it("refuses what the published page would drop", () => {
    expect(isSafeContentLink("https://example.org")).toBe(true);
    expect(isSafeContentLink("data:text/html,x")).toBe(false);
  });
  it("recognises Markdown among pasted text", () => {
    for (const yes of ["# Title", "a **b**", "- item", "3. three", "see [a](b)", "> q", "```\nx"])
      expect(looksLikeMarkdown(yes), yes).toBe(true);
    for (const no of ["Hello.", "2 * 3 * 4", "#tag", "a - b", "[1]"])
      expect(looksLikeMarkdown(no), no).toBe(false);
  });
  it("copes with unusual Markdown and half-empty blocks", () => {
    for (const odd of [
      "a &#0; b",
      "a &#xD800; b",
      "a &unknown; b",
      "[a <https://example.org>](https://b.example)",
      "![a [b] e](https://b.example/x.png)",
      "![](https://b.example/x.png)",
      "- [link]: x\n- ",
      "<strong></strong>",
    ]) {
      const opened = openBody(odd);
      expect(closeBody(opened.content, opened), odd).toBe(odd);
    }
    expect(openBody("![a [b] \\] e](https://b.example/x.png)").content[0]?.attrs?.alt).toBe(
      "a [b] ] e",
    );
    expect(openBody("![a<br>b](https://b.example/x.png)").content[0]?.attrs?.alt).toBe("a b");
    expect(
      closeBody([{ type: "blockquote" }, { type: "bulletList" }, { type: "heading" }], empty),
    ).toBe("");
    expect(closeBody([{ type: "bulletList", content: [{ type: "listItem" }] }], empty)).toBe("-");
  });
});
