// @vitest-environment jsdom
// AUTHORED-BY Claude Opus 5.6
import { getSchema, type JSONContent } from "@tiptap/react";
import { Packer } from "docx";
import { openArrayBuffer } from "mammoth/lib/zipfile";
import { describe, expect, it } from "vitest";
import { Doc } from "yjs";
import { convertImport } from "../src/apps/docs/editor/import-document";
import { toDocx } from "../src/apps/docs/lib/convert/docx-export";
import { descendants, readXml } from "../src/apps/docs/lib/convert/docx-xml";
import { exportMarkdown, importMarkdown } from "../src/apps/docs/lib/convert/markdown";
import { importHtml, normaliseDestinations } from "../src/apps/docs/lib/convert/schema";
import { thumbnailLines } from "../src/apps/docs/lib/convert/thumbnail";
import {
  EMPTY_NOTE,
  embedFootnotes,
  footnoteHref,
  footnoteId,
  footnoteMap,
  footnoteNumbers,
  footnoteSigns,
  footnotesAsList,
  footnotesFromHtml,
  footnotesOf,
  jsonFootnotes,
  jsonWords,
  newFootnoteId,
  normaliseNote,
  noteExtensions,
  readNote,
  SIGN,
  takeFootnotes,
  tidySigns,
  withFootnotes,
  withoutSigns,
  wordsOf,
  writeFootnotes,
  writeNote,
} from "../src/apps/docs/lib/editor/footnotes";
import { parseDocumentHtml } from "../src/apps/docs/lib/editor/parse-html";
import type { PodSession } from "../src/lib/session/pod-session";

const link = (href: string) => ({ type: "link", attrs: { href } });
const t = (text: string, ...marks: object[]): JSONContent =>
  ({ type: "text", text, ...(marks.length ? { marks } : {}) }) as JSONContent;
const p = (...content: JSONContent[]): JSONContent => ({
  type: "paragraph",
  ...(content.length ? { content } : {}),
});
const sign = (id: string, ...marks: object[]) => t(SIGN, link(footnoteHref(id)), ...marks);
const doc = (content: JSONContent[], footnotes?: Record<string, JSONContent[]>): JSONContent => ({
  type: "doc",
  content,
  ...(footnotes ? { footnotes } : {}),
});
/** The text with each sign as its note's words in brackets. */
const read = (json: JSONContent): string[] => {
  const show = (node: JSONContent): string => {
    const id = jsonFootnotes(node)[0];
    if (node.text !== undefined)
      return id ? `{${(footnotesOf(json)[id] ?? []).map(jsonWords).join("/")}}` : node.text;
    return (node.content ?? []).map(show).join("");
  };
  return (tidySigns(json).content ?? []).map(show);
};

describe("signs and notes", () => {
  it("has an address that never answers and a name of its own for each", () => {
    expect(new URL(footnoteHref("a")).hostname).toMatch(/\.invalid$/);
    expect(footnoteId(footnoteHref("a1"))).toBe("a1");
    for (const other of [undefined, null, "https://example.org/#a", "https://footnote.invalid/#"])
      expect(footnoteId(other)).toBeUndefined();
    expect(newFootnoteId()).not.toBe(newFootnoteId());
  });
  it("tells a sign from words that go on in its link", () => {
    const json = doc([
      p(t(`a${SIGN}b${SIGN}`, link(footnoteHref("x"))), t("c", link(footnoteHref("x"))), t(SIGN)),
    ]);
    const node = getSchema(noteExtensions).nodeFromJSON(json);
    expect(footnoteSigns(node)).toEqual({
      signs: [{ id: "x", from: 2 }],
      stray: [
        { from: 1, to: 2 },
        { from: 3, to: 6 },
      ],
    });
    expect(wordsOf(node)).toBe(`ab${SIGN}c${SIGN}`);
    expect(tidySigns(json).content?.[0]?.content?.map(({ marks }) => marks?.length ?? 0)).toEqual([
      0, 1, 0, 0, 0,
    ]);
    expect(jsonWords(withoutSigns(json))).toBe(`ab${SIGN}c${SIGN}`);
    expect(withoutSigns(p())).toEqual(p());
  });
  it("reads adjoining references with the same link as separate signs to one note", () => {
    const joined = SIGN.repeat(2);
    const source = doc([p(t("A"), t(joined, link(footnoteHref("x"))), t("B"))]);
    const node = getSchema(noteExtensions).nodeFromJSON(source);
    expect(footnoteSigns(node)).toEqual({
      signs: [
        { id: "x", from: 2 },
        { id: "x", from: 3 },
      ],
      stray: [],
    });
    expect(wordsOf(node)).toBe("AB");
    expect(jsonWords(source)).toBe("AB");
    expect(jsonFootnotes(source)).toEqual(["x", "x"]);
    expect(jsonFootnotes(t("Only words", link(footnoteHref("x"))))).toEqual([]);
    expect(tidySigns(source)).toEqual(doc([p(t("A"), sign("x"), sign("x"), t("B"))]));
    const html = embedFootnotes(`<p>A<a href="${footnoteHref("x")}">${joined}</a>B</p>`, {
      x: [p(t("Extra"))],
    });
    expect(html.match(/role="doc-noteref"/g)).toHaveLength(2);
    expect(html.match(/id="fnref-x"/g)).toHaveLength(1);
    expect(html).not.toContain(SIGN);
    expect(exportMarkdown(source)).toBe("A[^1][^1]B\n\n[^1]:");
  });
  it("detaches ordinary words left in a reference after the sign is removed", () => {
    const schema = getSchema(noteExtensions);
    const paragraph = p(t("Line", link(footnoteHref("a"))));
    expect(footnoteSigns(schema.nodeFromJSON(doc([paragraph])))).toEqual({
      signs: [],
      stray: [{ from: 1, to: 5 }],
    });
    expect(footnotesAsList(sign("a")).content?.map(({ type }) => type)).toEqual([
      "horizontalRule",
      "orderedList",
    ]);
  });
  it("gives two signs to one note the same number", () => {
    expect([...footnoteNumbers(["b", "a", "b"])]).toEqual([
      ["b", 1],
      ["a", 2],
    ]);
  });
  it("keeps paragraphs with basic formatting and links in a note, and the words of the rest", () => {
    expect(
      normaliseNote([
        {
          type: "bulletList",
          content: [
            {
              type: "listItem",
              content: [
                p(
                  t("One ", { type: "bold" }, { type: "textStyle", attrs: { color: "red" } }),
                  t("two", link("https://example.org/a b")),
                  t("three", link("javascript:alert(1)")),
                  { type: "hardBreak" },
                  { type: "chip", attrs: { label: "Ana" } },
                  { type: "chip", attrs: {} },
                  { type: "image", attrs: {} },
                  sign("x"),
                ),
              ],
            },
          ],
        },
        p(),
        { type: "horizontalRule" },
      ]),
    ).toMatchObject([
      p(
        t("One ", { type: "bold" }),
        t("two", link("https://example.org/a%20b")),
        t("three"),
        { type: "hardBreak" },
        t("Ana"),
      ),
      p(),
    ]);
    expect(normaliseNote([])).toEqual(EMPTY_NOTE);
  });
  it("keeps a note’s picture caption and each surrounding paragraph in reading order", () => {
    const address = "https://pod.example/diagram";
    const page = "https://pod.example/guide";
    const image = {
      type: "image",
      attrs: {
        alt: "Route",
        title: "Route",
        caption: "Turn left",
        src: address,
        link: { href: page },
      },
    };
    const note = normaliseNote([
      { type: "blockquote", content: [p(t("Start")), image, p(t("End"))] },
    ]);
    expect(note.map(jsonWords)).toEqual([
      "Start",
      "Route (Turn left) https://pod.example/guide",
      "End",
    ]);
    expect(note[1]?.content).toMatchObject([
      t("Route (Turn left)", link(address)),
      t(" "),
      t(page, link(page)),
    ]);
    expect(normaliseNote([{ type: "image" }])).toEqual(EMPTY_NOTE);
  });
  it("reads pictures and text inside an unfamiliar inline wrapper in order", () => {
    const address = "https://pod.example/diagram";
    const note = normaliseNote([
      p(
        t("See "),
        {
          type: "inlineGroup",
          content: [
            { type: "image", attrs: { alt: "Diagram", src: address } },
            { type: "marker" },
            t(" for directions"),
          ],
        },
        t("."),
      ),
    ]);
    expect(note.map(jsonWords)).toEqual(["See Diagram for directions."]);
    expect(note[0]?.content?.[1]).toMatchObject(t("Diagram", link(address)));
  });
  it("shares notes beside the text and reads the ones that signs name", () => {
    const shared = new Doc();
    writeFootnotes(shared, { a: [p(t("One"))], b: [p(t("Two"))] });
    expect(withFootnotes(doc([p(sign("b")), p(sign("gone"))]), shared).footnotes).toEqual({
      b: [p(t("Two"))],
    });
    const plain = doc([p(t("No notes"))]);
    expect(withFootnotes(plain, shared)).toBe(plain);
    writeNote(shared, "a", []);
    expect(readNote(shared, "a")).toEqual(EMPTY_NOTE);
    footnoteMap(shared).set("odd", "text");
    expect(readNote(shared, "odd")).toBeUndefined();
  });
  it("lists the notes after a line where a document is only shown", () => {
    const json = doc([p(t("a"), sign("a"), sign("b"))], { a: [p(t("One"))] });
    expect(footnotesAsList(json).content?.map(({ type }) => type)).toEqual([
      "paragraph",
      "horizontalRule",
      "orderedList",
    ]);
    expect(footnotesAsList(doc([p()], {}))).toEqual(doc([p()]));
    expect(footnotesAsList({ type: "doc" })).toEqual({ type: "doc" });
  });
});

describe("HTML", () => {
  const html = `<p>One<a href="${footnoteHref("a")}">${SIGN}</a> two<a href="${footnoteHref("b")}">${SIGN}</a><a href="${footnoteHref("a")}">${SIGN}</a><a href="${footnoteHref("a")}">x</a></p>`;
  it("numbers the signs, links them to the notes and back, and reads them again", () => {
    const notes = { a: [p(t("First")), p(t("More", { type: "bold" }))], b: [p()] };
    const written = embedFootnotes(html, notes);
    expect(written).toContain(
      'One<sup><a id="fnref-a" href="#fn-a" role="doc-noteref">1</a></sup>',
    );
    expect(written).toContain('<sup><a href="#fn-a" role="doc-noteref">1</a></sup>x</p>');
    expect(written).toContain(
      '<section data-footnotes="" role="doc-endnotes"><hr><ol><li id="fn-a">',
    );
    const schema = getSchema(noteExtensions);
    const back = parseDocumentHtml(written, noteExtensions);
    expect(schema.nodeFromJSON(back).childCount).toBe(1);
    expect(footnotesOf(back)).toEqual(notes);
    expect(jsonFootnotes(back)).toEqual(["a", "b", "a"]);
    const shared = new Doc();
    writeFootnotes(shared, notes);
    expect(embedFootnotes(html, shared)).toBe(written);
    // A sign whose note is missing still has its number.
    expect(embedFootnotes(html, {})).not.toContain("<section");
    expect(parseDocumentHtml("<p>Plain</p>", noteExtensions).footnotes).toBeUndefined();
  });
  it.each([
    [
      "Word",
      '<p>Text<a style="mso-footnote-id:ftn1" href="#_ftn1" name="_ftnref1" title=""><span><span>[1]</span></span></a></p><div style="mso-element:footnote-list"><br><hr><div style="mso-element:footnote" id="ftn1"><p><a style="mso-footnote-id:ftn1" href="#_ftnref1" name="_ftn1" title=""><span>[1]</span></a> The note</p></div></div>',
    ],
    [
      "Google Docs",
      '<p>Text<sup><a href="#ftnt1" id="ftnt_ref1">[1]</a></sup></p><hr><div><p><a href="#ftnt_ref1" id="ftnt1">[1]</a><span>&nbsp;The note</span></p></div>',
    ],
    [
      "GitHub",
      '<p>Text<sup><a href="#user-content-fn-1" id="user-content-fnref-1" data-footnote-ref>1</a></sup></p><section data-footnotes><h2>Footnotes</h2><ol><li id="user-content-fn-1"><p>The note <a href="#user-content-fnref-1" data-footnote-backref>↩</a></p></li></ol></section>',
    ],
    [
      "Pandoc",
      '<p>Text<a href="#fn1" class="footnote-ref" id="fnref1" role="doc-noteref"><sup>1</sup></a></p><section class="footnotes"><hr /><ol><li id="fn1" role="doc-endnote"><p>The note<a href="#fnref1">↩︎</a></p></li></ol></section>',
    ],
  ])("reads the footnotes of a page from %s", (_, source) => {
    const { json } = importHtml(source);
    expect(read(json)[0]).toBe("Text{The note}");
    expect(jsonWords(json)).not.toContain("The note");
    expect(jsonWords(json)).not.toContain("[1]");
  });
  it("shows just the text around footnotes in document previews", () => {
    const written = embedFootnotes(html, { a: [p(t("Extra"))], b: [p(t("Also extra"))] });
    expect(thumbnailLines(written)).toEqual(["One twox"]);
  });
  it("keeps a note with a picture and uses the first named target for a text note", () => {
    const body = new DOMParser().parseFromString(
      '<p><sup><a id="r" href="#n%">1</a></sup><sup><a id="s" href="#photo">2</a></sup></p>' +
        '<section id="n%">First<a href="#r">↩</a></section><span id="n%">Later</span>' +
        '<aside id="photo"><img alt="Winter"/><a href="#s">↩</a></aside>',
      "text/html",
    ).body;
    expect([...takeFootnotes(body).values()]).toEqual(["First"]);
    expect(body.textContent).toContain("Later");
    expect(body.querySelector("aside img")?.getAttribute("alt")).toBe("Winter");
    expect(footnotesFromHtml(new Map([["x", ""]]), () => ({ type: "doc" }))).toEqual({
      x: EMPTY_NOTE,
    });
    expect(normaliseDestinations({ type: "chip" }, [])).toEqual({ type: "text", text: "" });
  });
  it("keeps numbered navigation with a written return link on the page", () => {
    const root = document.createElement("div");
    root.innerHTML =
      '<p><a id="chapter" href="#fees">1</a></p><p id="fees">Details <a href="#chapter">Read the full schedule</a></p>';
    const before = root.innerHTML;
    expect(takeFootnotes(root).size).toBe(0);
    expect(root.innerHTML).toBe(before);
  });
  it.each([
    "Back",
    "1",
    "↑",
  ])("keeps a chapter number linked to a section and its %s navigation", (returnLabel) => {
    const root = document.createElement("div");
    root.innerHTML = `<p>Chapter <a href="#fees" id="chapter">1</a></p><p id="fees">Tuition fees <a href="#chapter">${returnLabel}</a></p>`;
    const before = root.innerHTML;
    expect(takeFootnotes(root).size).toBe(0);
    expect(root.innerHTML).toBe(before);
  });
  it("keeps return prose alongside the arrow in a numbered note", () => {
    const root = document.createElement("div");
    root.innerHTML =
      '<p><sup><a id="source" href="#note">1</a></sup></p><ol><li id="note">See <a href="#source">the full schedule</a> <a href="#source">↩</a></li></ol>';
    expect([...takeFootnotes(root).values()]).toEqual([
      'See <a href="#source">the full schedule</a>',
    ]);
  });
  it("keeps reciprocal navigation links and the words around them in the text", () => {
    const root = document.createElement("div");
    root.innerHTML =
      '<p><a id="one" href="#two">Next</a></p><p id="two">A chapter <a href="#one">Previous</a></p>';
    const before = root.innerHTML;
    expect(takeFootnotes(root).size).toBe(0);
    expect(root.innerHTML).toBe(before);
  });
  it("keeps pictures, page breaks and neighbouring empty notes beside an imported note", () => {
    const root = document.createElement("div");
    root.innerHTML =
      '<p>Text<sup><sup><a id="a" href="#first">1</a></sup></sup><sup><a id="b" href="#second">2</a></sup></p><div><img alt="Plan"><hr data-kind="page-break"><ol><li id="first"><p>One<a href="#a">↩</a></p></li><li id="second"><p><a href="#b">↩</a></p></li></ol></div>';
    const taken = takeFootnotes(root);
    expect([...taken.values()]).toEqual(["<p>One</p>", "<p></p>"]);
    expect(root.querySelector("img")?.getAttribute("alt")).toBe("Plan");
    expect(root.querySelector("hr")?.dataset.kind).toBe("page-break");
    expect(root.querySelector("sup")).toBeNull();
  });
  it("leaves other links inside a page alone", () => {
    const root = document.createElement("div");
    root.innerHTML =
      '<p><a href="#top">Up</a><a href="#later">Down</a><a href="#%zz">Odd</a></p><p id="later">Later</p>';
    const before = root.innerHTML;
    expect(takeFootnotes(root).size).toBe(0);
    expect(root.innerHTML).toBe(before);
    root.innerHTML = '<p><a href="#fn-x" role="doc-noteref">1</a></p>';
    takeFootnotes(root);
    expect(root.querySelector("a")?.textContent).toBe(SIGN);
  });
});

const text = doc(
  [
    {
      type: "heading",
      attrs: { level: 1 },
      content: [t("Plan"), sign("h")],
    },
    p(t("Sales", { type: "bold" }), sign("a", { type: "bold" }), t(" rose"), sign("b"), t(".")),
    {
      type: "bulletList",
      content: [{ type: "listItem", content: [p(t("Item"), sign("a"))] }],
    },
  ],
  {
    h: [p(t("On the title"))],
    a: [
      p(t("Audited", { type: "bold" }), t(" figures"), t("!", link("https://example.org/a"))),
      p(t("Two")),
    ],
    b: [p()],
  },
);
const session = { fetch: globalThis.fetch } as PodSession;
const upload = async () => "https://pod.test/a.png";

describe("Word", () => {
  it("keeps the number of a reference whose text has not yet arrived", async () => {
    const waiting = doc([p(t("DOCSFOOTNOTE"), sign("pending"))]);
    expect(exportMarkdown(waiting)).toBe("DOCSFOOTNOTE[^1]\n\n[^1]:");
    const blob = await Packer.toBlob(await toDocx(waiting, upload as never));
    const bytes = await blob.arrayBuffer();
    const file = Object.assign(new File([bytes], "waiting.docx"), {
      arrayBuffer: async () => bytes,
    });
    const back = await convertImport(file, session, upload, () => {});
    expect(read(back.json)).toEqual(["DOCSFOOTNOTE{}"]);
  });
  it("keeps repeated Word references on one editable note and numbers the next note once", async () => {
    const { json } = importMarkdown(
      "Fact[^a] again[^a]. More[^b].\n\n[^a]: Evidence\n\n[^b]: Evidence",
      "facts.md",
      "editable",
    );
    const bytes = await Packer.toArrayBuffer(await toDocx(json, upload as never));
    const file = Object.assign(new File([bytes], "facts.docx"), { arrayBuffer: async () => bytes });
    const back = await convertImport(file, session, upload, () => {});
    const ids = jsonFootnotes(back.json);
    const numbers = footnoteNumbers(ids);
    expect(ids.map((id) => numbers.get(id))).toEqual([1, 1, 2]);
    expect(Object.keys(footnotesOf(back.json))).toEqual([ids[0], ids[2]]);
    const shared = new Doc();
    writeFootnotes(shared, footnotesOf(back.json));
    writeNote(shared, ids[0] as string, [p(t("Revised"))]);
    expect(read(withFootnotes(back.json, shared))).toEqual([
      "Fact{Revised} again{Revised}. More{Evidence}.",
    ]);
    expect(back.skipped.map(({ label }) => label)).toEqual([
      "Some formatting may differ from the original",
    ]);
    const zip = await openArrayBuffer(bytes);
    const main = readXml(await zip.read("word/document.xml", "utf-8"));
    const notes = readXml(await zip.read("word/footnotes.xml", "utf-8"));
    expect(descendants(notes, "footnote").filter((item) => Number(item.attrs.id) > 0)).toHaveLength(
      2,
    );
    expect(descendants(main, "footnoteReference").map((ref) => ref.attrs.id)).toEqual(["1", "2"]);
    const bookmark = descendants(main, "bookmarkStart")[0];
    expect(bookmark?.attrs.name).toBeTruthy();
    const [repeated] = descendants(main, "fldSimple");
    if (!repeated) throw new Error("A repeated note needs a cross-reference");
    expect(repeated.attrs.instr).toContain(`NOTEREF ${bookmark?.attrs.name}`);
    expect(descendants(repeated, "t")[0]?.text).toBe("1");
  });
  it("keeps consecutive signs to a shared note beside the next number through Word", async () => {
    const source = doc([p(t("Survey"), sign("a"), sign("a"), sign("b"))], {
      a: [p(t("Response"))],
      b: [p(t("Method"))],
    });
    const bytes = await Packer.toArrayBuffer(await toDocx(source, upload as never));
    const file = Object.assign(new File([bytes], "survey.docx"), {
      arrayBuffer: async () => bytes,
    });
    const result = await convertImport(file, session, upload, () => {});
    expect(read(result.json)).toEqual(["Survey{Response}{Response}{Method}"]);
    expect(result.html.match(/role="doc-noteref"/g)).toHaveLength(3);
  });
  it("writes Word's own footnotes and reads them back", async () => {
    const blob = await Packer.toBlob(await toDocx(text, upload as never));
    const bytes = await blob.arrayBuffer();
    const file = Object.assign(new File([bytes], "plan.docx"), { arrayBuffer: async () => bytes });
    const back = await convertImport(file, session, upload, () => {});
    expect(read(back.json)).toEqual([
      "Plan{On the title}",
      "Sales{Audited figures!/Two} rose{}.",
      "Item{Audited figures!/Two}",
    ]);
    const marks = Object.values(footnotesOf(back.json))
      .flat()
      .flatMap(({ content }) => content ?? [])
      .flatMap(({ marks }) => marks?.map(({ type }) => type) ?? []);
    expect(new Set(marks)).toEqual(new Set(["bold", "link"]));
    expect(back.skipped.filter(({ kept }) => kept)).toEqual([]);
    expect(back.html).toContain('role="doc-endnotes"');
    const ids = jsonFootnotes(back.json);
    expect(ids[3]).toBe(ids[1]);
    expect(new Set(ids).size).toBe(3);
  });
});

describe("Markdown", () => {
  it("keeps the document’s reference links in editable notes through import and export", async () => {
    const source =
      "Tip[^a].\n\n[^a]: See [terms][link].\n\n[link]: https://host.example/conditions";
    const file = Object.assign(new File([source], "terms.md"), { text: async () => source });
    const result = await convertImport(file, session, upload, () => {});
    expect(read(result.json)).toEqual(["Tip{See terms.}."]);
    expect(result.skipped).toEqual([]);
    expect(result.html).toContain('href="https://host.example/conditions"');
    const exported = exportMarkdown(result.json);
    expect(exported).toContain("[terms](https://host.example/conditions)");
    const { json } = importMarkdown(exported, "again.md", "editable");
    expect(Object.values(footnotesOf(json))).toEqual(Object.values(footnotesOf(result.json)));
  });

  it("shares link labels with notes, including short links, emphasis and pictures", () => {
    const source = [
      "[Terms]: https://host.example/first",
      "Check [terms] here[^a] and here[^b].",
      "[^a]: *[Terms][]* and [terms]",
      "[^b]: [Read][TERMS] ![Route][map]",
      "[map]: https://host.example/route.png",
      "[terms]: https://host.example/later",
    ].join("\n\n");
    const { json, skipped } = importMarkdown(source, "check.md", "editable");
    expect(read(json)).toEqual(["Check terms here{Terms and terms} and here{Read Route}."]);
    const markdown = exportMarkdown(json);
    expect(markdown.match(/(?:\]\(|href=")https:\/\/host\.example\/first/g)).toHaveLength(4);
    const again = importMarkdown(markdown, "again.md", "editable");
    expect(read(again.json)).toEqual(read(json));
    expect(Object.values(footnotesOf(again.json))).toEqual(Object.values(footnotesOf(json)));
    expect(markdown).not.toContain("https://host.example/later");
    expect(markdown).toContain("[Route](https://host.example/route.png)");
    expect(skipped).toEqual([{ label: "Footnote pictures kept as links", count: 1, kept: true }]);
  });

  it("keeps a repeated link definition with its block and the first address in the note", () => {
    const source = [
      "Look[^a].",
      "[^a]: Here [A]",
      "[a]: https://host.example/first",
      "[a]: https://host.example/second",
      "[a]: https://host.example/third",
    ].join("\n\n");
    const { json } = importMarkdown(source, "guide.md", "editable");
    expect(read(json)).toEqual(["Look{Here A}."]);
    expect(exportMarkdown(json)).toContain("[A](https://host.example/first)");
  });

  it("keeps paragraph breaks inside a note before a following link definition", () => {
    const source = "Look[^a].\n\n[^a]: One\n\n    Two [a]\n[a]:\n  https://host.example/guide";
    const { json } = importMarkdown(source, "guide.md", "editable");
    expect(read(json)).toEqual(["Look{One/Two a}."]);
    expect(exportMarkdown(json)).toContain("[a](https://host.example/guide)");
  });

  it("resolves an unindented link definition directly after a footnote", () => {
    const source = "Note[^a] [rules][r].\n\n[^a]: [Terms][r]\n[r]: https://host.example/terms";
    const { json, skipped } = importMarkdown(source, "terms.md", "editable");
    expect(read(json)).toEqual(["Note{Terms} rules."]);
    expect(exportMarkdown(json).match(/https:\/\/host\.example\/terms/g)).toHaveLength(2);
    expect(skipped).toEqual([]);
  });

  it("keeps literal and nested signs distinct from reference links inside a note", () => {
    const source = [
      "One[^a] two[^b]",
      "[^a]: Keep [^b] and `[text][r]`, follow [terms][r].",
      "[^b]: Other",
      "[r]: https://host.example/guide",
    ].join("\n\n");
    const { json, skipped } = importMarkdown(source, "notes.md", "editable");
    expect(read(json)).toEqual(["One{Keep [^b] and [text][r], follow terms.} two{Other}"]);
    expect(skipped).toEqual([]);
  });

  it("checks reference destinations in notes and scopes each definition to its own file", () => {
    const source = "Fact[^a]\n\n[^a]: [Read][doc] and ![Key][key]";
    const unsafe = importMarkdown(
      `${source}\n\n[doc]: javascript:open()\n\n[key]: file:///map`,
      "unsafe.md",
      "editable",
    );
    expect(read(unsafe.json)).toEqual(["Fact{Read and Key}"]);
    expect(unsafe.skipped).toEqual([
      { label: "Unsupported marks", count: 1 },
      { label: "Unsafe images", count: 1 },
    ]);
    expect(JSON.stringify(footnotesOf(unsafe.json))).not.toMatch(/href|javascript|file:/);
    const other = importMarkdown(source, "other.md", "editable");
    expect(read(other.json)).toEqual(["Fact{[Read][doc] and ![Key][key]}"]);
    expect(other.skipped).toEqual([]);
  });

  it("keeps footnote picture descriptions and links through file import, saving and export", async () => {
    const source = "Fact[^a].\n\n[^a]: ![Drawing a plan](https://pod.example/plan.png)";
    const file = Object.assign(new File([source], "plan.md"), { text: async () => source });
    const result = await convertImport(file, session, upload, () => {});
    expect(read(result.json)).toEqual(["Fact{Drawing a plan}."]);
    expect(result.skipped).toEqual([
      { label: "Footnote pictures kept as links", count: 1, kept: true },
    ]);
    expect(result.html).toContain('href="https://pod.example/plan.png"');
    expect(result.html).not.toContain("<img");
    const saved = new Doc();
    writeFootnotes(saved, footnotesOf(result.json));
    const markdown = exportMarkdown(withFootnotes(result.json, saved));
    expect(markdown).toContain("[^1]: [Drawing a plan](https://pod.example/plan.png)");
    expect(read(importMarkdown(markdown, "again.md", "editable").json)).toEqual(read(result.json));
    const bytes = await Packer.toArrayBuffer(await toDocx(result.json, upload as never));
    const word = Object.assign(new File([bytes], "plan.docx"), { arrayBuffer: async () => bytes });
    const reopened = await convertImport(word, session, upload, () => {});
    expect(read(reopened.json)).toEqual(read(result.json));
    expect(reopened.html).toContain('href="https://pod.example/plan.png"');
    expect(reopened.skipped.map(({ label }) => label)).toEqual([
      "Some formatting may differ from the original",
    ]);
  });

  it("recognises the link protections written by the editor and reports other attributes", () => {
    const source =
      '<p><a href="https://pod.example/plan.png" target="_blank" rel="noopener noreferrer">Plan</a></p>';
    const { json, skipped } = importHtml(source);
    expect(skipped).toEqual([]);
    expect(json.content?.[0]?.content?.[0]?.marks?.[0]?.attrs).toMatchObject({
      href: "https://pod.example/plan.png",
      target: "_blank",
      rel: "noopener noreferrer",
    });
    for (const changed of [
      source.replace("noopener noreferrer", "opener"),
      source.replace("_blank", "preview"),
    ]) {
      const other = importHtml(changed);
      expect(other.skipped).toEqual([{ label: "Unsupported attributes", count: 2 }]);
      expect(other.json).toEqual(json);
    }
  });

  it("keeps pictures in place among the words of a note and counts each link once", () => {
    const source = [
      "Route[^a] and bus[^b]",
      '[^a]: Take ![the **path**](https://pod.example/path "West") to ![](https://pod.example/exit).',
      '[^b]: <img src="https://pod.example/bus" alt="Bus stop">',
    ].join("\n\n");
    const { json, skipped } = importMarkdown(source, "map.md", "editable");
    expect(read(json)).toEqual(["Route{Take the path (West) to Picture.} and bus{Bus stop}"]);
    expect(skipped).toEqual([{ label: "Footnote pictures kept as links", count: 3, kept: true }]);
    const markdown = exportMarkdown(json);
    for (const address of ["path", "exit", "bus"])
      expect(markdown).toContain(`https://pod.example/${address}`);
  });

  it("keeps descriptions as ordinary words when a note cannot link to the picture", () => {
    const source = "Text[^a]\n\n[^a]: ![Diagram](javascript:alert(1)) and ![Sketch](../file.png)";
    const { json, skipped } = importMarkdown(source, "notes.md", "editable");
    expect(read(json)).toEqual(["Text{Diagram and Sketch}"]);
    expect(skipped).toEqual([{ label: "Unsafe images", count: 2 }]);
    expect(JSON.stringify(footnotesOf(json))).not.toMatch(/javascript:|file\.png|href/);
  });
  it("keeps the title of a picture without a label and the words of an unsafe HTML picture", () => {
    const source =
      'View[^a] and key[^b]\n\n[^a]: ![](https://pod.example/map "Map")\n\n[^b]: <img src="javascript:bad()" alt="Map key"> <img title="Scale" src="bad">';
    const { json, skipped } = importMarkdown(source, "view.md", "editable");
    expect(read(json)).toEqual(["View{Map} and key{Map key Scale}"]);
    expect(skipped).toEqual([
      { label: "Footnote pictures kept as links", count: 1, kept: true },
      { label: "Unsafe images", count: 2 },
    ]);
    const written = exportMarkdown(json);
    expect(written).toContain("[Map](https://pod.example/map)");
    expect(written).not.toContain("javascript");
  });

  it("keeps the picture address and the destination wrapped around it in a note", () => {
    const { json, skipped } = importMarkdown(
      'Route[^x]\n\n[^x]: [![Map](https://pod.example/map.png)](https://pod.example/guide "Guide")',
      "map.md",
      "editable",
    );
    const exported = exportMarkdown(json);
    expect(exported).toContain("[Map](https://pod.example/map.png)");
    expect(exported).toContain("[Guide](https://pod.example/guide)");
    expect(skipped).toEqual([{ label: "Footnote pictures kept as links", count: 1, kept: true }]);
  });

  it("leaves line breaks in HTML beside a Markdown sign in place", () => {
    const source = "<p>First<br>Last[^a]</p>\n\n[^a]: More";
    const { json } = importMarkdown(source, "notes.md", "editable");
    expect(read(json)).toEqual(["FirstLast{More}"]);
    expect(json.content?.[0]?.content?.[1]?.type).toBe("hardBreak");
  });
  it("keeps a colon after a reference in the sentence and its definition in the note", async () => {
    const source = "Fact[^a]: here\n\n[^a]: Hello";
    const file = Object.assign(new File([source], "notes.md"), { text: async () => source });
    const { json, skipped } = await convertImport(file, session, upload, () => {});
    expect(read(json)).toEqual(["Fact{Hello}: here"]);
    expect(skipped).toEqual([]);
    expect(read(importMarkdown(exportMarkdown(json), "again.md", "editable").json)).toEqual(
      read(json),
    );
    expect(read(importMarkdown(source, "body.md").json)).toEqual(["Fact[^a]: here", "[^a]: Hello"]);
  });

  it("recognises colons beside repeated references in containers and keeps unpaired signs literal", () => {
    const source = [
      "> One[^x]: first",
      "- Two[^x]:second",
      "Unused[^y]: here",
      "`Code[^z]: sample`",
      "[^x]: Rule",
      "[^z]: Keep this",
    ].join("\n\n");
    const { json, skipped } = importMarkdown(source, "list.md", "editable");
    expect(read(json)).toEqual([
      "One{Rule}: first",
      "Two{Rule}:second",
      "Unused[^y]: here",
      "Code[^z]: sample",
      "[^z]: Keep this",
    ]);
    expect(new Set(jsonFootnotes(json)).size).toBe(1);
    expect(skipped).toEqual([{ label: "Footnotes preserved as text", count: 1 }]);
  });

  it("keeps both definitions in the text when a note label is ambiguous", () => {
    const source = "Plan[^a] and notes[^b]\n\n[^a]: Earlier\n\n[^a]: Later\n\n[^b]: Confirmed";
    const { json } = importMarkdown(source, "notes.md", "editable");
    expect(read(json)).toEqual(["Plan[^a] and notes{Confirmed}", "[^a]: Earlier", "[^a]: Later"]);
  });
  it("keeps a matching reference and its definition in text and imports them as one editable note in a file", async () => {
    const source = "The route[^a].\n\n[^a]: Check the **map**.";
    const body = importMarkdown(source, "plan.md");
    expect(read(body.json)).toEqual(["The route[^a].", "[^a]: Check the map."]);
    expect(footnotesOf(body.json)).toEqual({});
    const file = Object.assign(new File([source], "plan.md"), { text: async () => source });
    const result = await convertImport(file, session, upload, () => {});
    expect(read(result.json)).toEqual(["The route{Check the map.}."]);
    expect(result.skipped).toEqual([]);
    expect(result.html).toContain('role="doc-endnotes"');
  });
  it("writes [^1] with the notes at the end and reads them back", () => {
    const markdown = exportMarkdown(text);
    expect(markdown).toBe(
      "# Plan[^1]\n\n**Sales[^2]**&#32;rose[^3]\\.\n\n- Item[^2]\n\n[^1]: On the title\n\n[^2]: **Audited**&#32;figures[\\!](https://example.org/a)\n\n    Two\n\n[^3]:",
    );
    const { json, skipped } = importMarkdown(markdown, "plan.md", "editable");
    expect(skipped).toEqual([]);
    expect(read(json)).toEqual(read(text));
  });
  it("reads notes in any order, over several lines, in quotes, lists and tables", () => {
    const { json, skipped } = importMarkdown(
      "[^b]: Second\n    note\ncontinued\n\n    New *paragraph*\n[^a]: First\n\nOne[^a] two[^b] and[^a]\n\n> Quoted[^q]\n>\n> [^q]: In the quote\n\n| A[^t] | B |\n|---|---|\n| 1 | <span>x[^t]</span> |\n\n[^t]: In a table\n",
      "a.md",
      "editable",
    );
    expect(skipped).toEqual([]);
    expect(read(json)).toEqual([
      "One{First} two{Second\nnote\ncontinued/New paragraph} and{First}",
      "Quoted{In the quote}",
      "A{In a table}B1x{In a table}",
    ]);
  });
  it("keeps what is only a sign, only a note or a piece of code as text", () => {
    const { json, skipped } = importMarkdown(
      "Alone[^1] `[^2]`\n\n[^2]: Kept\n\n[^3]: Also kept\n\n<p>[^4] <code>[^5]</code> [^9]</p>\n\n[^4]: Four\n\n[^5]: Five\n",
      "a.md",
      "editable",
    );
    expect(read(json).join("|")).toBe(
      "Alone[^1] [^2]|[^2]: Kept|[^3]: Also kept|{Four} [^5] [^9]|[^5]: Five",
    );
    expect(skipped).toEqual([{ label: "Footnotes preserved as text", count: 3 }]);
  });
});
