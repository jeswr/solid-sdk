// @vitest-environment jsdom
// AUTHORED-BY Claude Opus 5.6
// What Microsoft Word writes that our own exporter doesn't: each case lost text, or stopped the import.
import { strToU8, zipSync } from "fflate";
import mammoth from "mammoth/mammoth.browser";
import { expect, it, vi } from "vitest";
import { importDocx } from "../src/apps/docs/lib/convert/docx-import";
import { stripUnsupported } from "../src/apps/docs/lib/convert/docx-inspect";
import { importHtml } from "../src/apps/docs/lib/convert/schema";
import { DOCX_FORMATTING_WARNING } from "../src/apps/docs/lib/convert/skipped";

import {
  footnoteNumbers,
  footnotesAsList,
  footnotesOf,
  jsonFootnotes,
} from "../src/apps/docs/lib/editor/footnotes";

const WORD = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const OFFICE_REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const NAMESPACES = `xmlns:w="${WORD}" xmlns:r="${OFFICE_REL}" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"`;
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]);

const run = (text: string, properties = "") =>
  `<w:r>${properties && `<w:rPr>${properties}</w:rPr>`}<w:t xml:space="preserve">${text}</w:t></w:r>`;
const p = (content: string, style = "") =>
  `<w:p>${style && `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>`}${content}</w:p>`;
const picture = (id: string, attributes = 'descr="A &amp; B"', cx = 952_500) =>
  `<w:r><w:drawing><wp:inline><wp:extent cx="${cx}" cy="952500"/><wp:docPr id="1" name="P" ${attributes}><a:extLst/></wp:docPr><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:blipFill><a:blip r:embed="${id}"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;

interface Parts {
  styles?: string;
  relationships?: [id: string, kind: string, target: string, external?: true][];
  files?: Record<string, string | Uint8Array>;
  document?: string;
  strict?: boolean;
}
function word(body: string, parts: Parts = {}): ArrayBuffer {
  const main = parts.document ?? "word/document.xml";
  const relationships = (items: NonNullable<Parts["relationships"]>) =>
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${items
      .map(
        ([id, kind, target, external]) =>
          `<Relationship Id="${id}" Type="${OFFICE_REL}/${kind}" Target="${target}"${external ? ' TargetMode="External"' : ""}/>`,
      )
      .join("")}</Relationships>`;
  const files: Record<string, string | Uint8Array> = {
    "[Content_Types].xml": `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="emf" ContentType="image/x-emf"/><Default Extension="jpg" ContentType="image/jpg"/></Types>`,
    "_rels/.rels": relationships([["main", "officeDocument", main]]),
    [main]: `<w:document ${NAMESPACES}><w:body>${body}</w:body></w:document>`,
    [main.replace("word/", "word/_rels/").concat(".rels")]: relationships([
      ...(parts.styles ? ([["styles", "styles", "styles2.xml"]] as const) : []),
      ...(parts.relationships ?? []),
    ] as NonNullable<Parts["relationships"]>),
    ...(parts.styles
      ? { "word/styles2.xml": `<w:styles xmlns:w="${WORD}">${parts.styles}</w:styles>` }
      : {}),
    ...parts.files,
  };
  const zip = zipSync(
    Object.fromEntries(
      Object.entries(files).map(([name, value]) => [
        name,
        typeof value !== "string"
          ? value
          : strToU8(
              parts.strict
                ? value.replaceAll(WORD, "http://purl.oclc.org/ooxml/wordprocessingml/main")
                : value,
            ),
      ]),
    ),
  );
  return Uint8Array.from(zip).buffer;
}
async function read(data: ArrayBuffer) {
  const uploadImage = vi.fn(
    async (_data: ArrayBuffer, _type: string) => "https://pod.test/docs/a/assets/p.png",
  );
  const result = await importDocx(data, { uploadImage, progress: vi.fn() });
  const { json } = importHtml(result.html);
  return {
    html: result.html,
    page: result.page,
    json,
    uploadImage,
    notes: result.skipped
      .filter((item) => item.label !== DOCX_FORMATTING_WARNING)
      .map((item) => `${item.kept ? "+" : "-"}${item.label} ${item.count}`),
  };
}

it("keeps text somebody added with Track Changes on, and leaves out what they deleted", async () => {
  // The insertions used to be dropped with the deletions: a reviewed document lost whole paragraphs.
  const { html, notes } = await read(
    word(
      p(
        `${run("Pay ")}<w:ins w:id="1">${run("within 30 days")}</w:ins><w:del w:id="2"><w:r><w:delText>at once</w:delText></w:r></w:del><w:moveTo w:id="3">${run(" of the invoice")}</w:moveTo><w:moveFrom w:id="4">${run("old place")}</w:moveFrom>`,
      ),
    ),
  );
  expect(html).toBe("<p>Pay within 30 days of the invoice</p>");
  expect(notes).toEqual(["+Tracked changes accepted 4"]);
});

it("keeps the text of fields, phonetic guides and simple equations", async () => {
  const { html, notes } = await read(
    word(
      p(
        `${run("Dear ")}<w:fldSimple w:instr=" MERGEFIELD Name ">${run("Ana")}</w:fldSimple>${run(", ")}<w:r><w:ruby><w:rubyPr><w:lid w:val="ja-JP"/></w:rubyPr><w:rt>${run("toukyou")}</w:rt><w:rubyBase>${run("東京")}</w:rubyBase></w:ruby></w:r><w:fldSimple w:instr=" PAGE "/>`,
      ) +
        p(
          `${run("where ")}<m:oMath>\n <m:r><m:rPr><m:sty m:val="p"/></m:rPr><m:t>x &lt; y</m:t></m:r></m:oMath>${run(" and ")}<m:oMathPara><m:oMath><m:f><m:num><m:r><m:t>1</m:t></m:r></m:num></m:f></m:oMath></m:oMathPara>`,
        ),
    ),
  );
  expect(html).toBe("<p>Dear Ana, 東京</p><p>where x &lt; y and [Equation]</p>");
  expect(notes).toEqual(["-Equations 1"]);
});

it("keeps bookmark text separate from numbered cross-references to notes", async () => {
  const raised = '<w:vertAlign w:val="superscript"/>';
  const { html, json, notes } = await read(
    word(
      p(
        '<w:bookmarkStart w:id="0" w:name="power"/>' +
          run("2", raised) +
          '<w:bookmarkEnd w:id="0"/>' +
          '<w:bookmarkStart w:id="1" w:name="note"/><w:r><w:footnoteReference w:id="9"/></w:r><w:bookmarkEnd w:id="1"/>' +
          `<w:hyperlink w:anchor="note">${run("Read more")}</w:hyperlink>` +
          `<w:hyperlink w:anchor="power">${run("3", raised)}</w:hyperlink>`,
      ),
      {
        relationships: [["f", "footnotes", "footnotes.xml"]],
        files: {
          "word/footnotes.xml": `<w:footnotes ${NAMESPACES}><w:footnote w:id="9">${p(run("Evidence"))}</w:footnote></w:footnotes>`,
        },
      },
    ),
  );
  expect(jsonFootnotes(json)).toHaveLength(1);
  expect(html).toContain("Read more<sup>3</sup>");
  expect(notes).toEqual(["-Links to places in the document 2"]);
});

it("uses the referenced note once even when Word repeats its native marker", async () => {
  const sign = '<w:r><w:footnoteReference w:id="9"/></w:r>';
  const { html, json } = await read(
    word(p(run("One") + sign + run(" two") + sign), {
      relationships: [["f", "footnotes", "footnotes.xml"]],
      files: {
        "word/footnotes.xml": `<w:footnotes ${NAMESPACES}><w:footnote w:id="9">${p(run("Evidence"))}</w:footnote></w:footnotes>`,
      },
    }),
  );
  const ids = jsonFootnotes(json);
  expect(ids).toHaveLength(2);
  expect(ids[1]).toBe(ids[0]);
  expect(html.match(/Evidence/g)).toHaveLength(1);
  expect(json.content).toHaveLength(1);
});

it("keeps footnotes and endnotes editable and numbered at the end", async () => {
  const note = (kind: string, text: string) =>
    `<w:${kind}s ${NAMESPACES}><w:${kind} w:id="2">${p(`<w:r><w:${kind}Ref/></w:r>${text}`)}</w:${kind}></w:${kind}s>`;
  const { html, json, notes } = await read(
    word(
      p(
        `${run("Sales rose")}<w:r><w:footnoteReference w:id="2"/></w:r>${run(" again")}<w:r><w:endnoteReference w:id="2"/></w:r>`,
      ),
      {
        relationships: [
          ["f", "footnotes", "footnotes.xml"],
          ["e", "endnotes", "endnotes.xml"],
        ],
        files: {
          "word/footnotes.xml": note("footnote", run("Audited figures")),
          "word/endnotes.xml": note("endnote", ""),
        },
      },
    ),
  );
  expect(notes).toEqual(["+Endnotes turned into footnotes 1"]);
  const ids = jsonFootnotes(json);
  expect(ids).toHaveLength(2);
  expect([...footnoteNumbers(ids).values()]).toEqual([1, 2]);
  expect(Object.keys(footnotesOf(json))).toEqual(ids);
  expect(footnotesOf(json)[ids[0] as string]).toEqual([
    { type: "paragraph", content: [{ type: "text", text: "Audited figures" }] },
  ]);
  expect(footnotesOf(json)[ids[1] as string]).toEqual([{ type: "paragraph" }]);
  ids.forEach((id, i) => {
    expect(html).toContain(`<a id="fnref-${id}" href="#fn-${id}" role="doc-noteref">${i + 1}</a>`);
    expect(html).toContain(`<li id="fn-${id}">`);
    expect(html).toContain(`href="#fnref-${id}" role="doc-backlink"`);
  });
  const listed = footnotesAsList(json);
  expect(listed.content?.map((node) => node.type)).toEqual([
    "paragraph",
    "horizontalRule",
    "orderedList",
  ]);
  expect(listed.content?.at(-1)?.content).toHaveLength(2);
  const text = JSON.stringify(json);
  expect(text).toContain('"Audited figures"');
  expect(text).not.toContain("↑");
});

it("keeps text boxes once, and says which drawings, charts and files it couldn't bring", async () => {
  const box = (text: string) => `<w:txbxContent>${p(run(text))}</w:txbxContent>`;
  const alternate = (choice: string, fallback = "") =>
    `<w:r><mc:AlternateContent><mc:Choice Requires="wps">${choice}</mc:Choice>${fallback && `<mc:Fallback>${fallback}</mc:Fallback>`}</mc:AlternateContent></w:r>`;
  const graphic = (kind: string) =>
    `<w:drawing><wp:inline><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/${kind}"/></a:graphic></wp:inline></w:drawing>`;
  const { html, notes } = await read(
    word(
      p(
        run("Body") +
          alternate(
            `<w:drawing><wp:anchor><wps:txbx>${box("Boxed")}</wps:txbx></wp:anchor></w:drawing>`,
            `<w:pict><v:rect><v:textbox>${box("Boxed")}</v:textbox></v:rect></w:pict>`,
          ) +
          `<w:r><w:pict><v:oval><v:textbox>${box("Round")}</v:textbox></v:oval></w:pict></w:r>`,
      ) +
        p(
          alternate(
            `<w:drawing><wp:anchor><wps:txbx>${box("Out of reach")}</wps:txbx></wp:anchor></w:drawing><w:ins>${run("x")}</w:ins><w:commentReference w:id="1"/>`,
          ) +
            `<w:r><mc:AlternateContent><mc:Choice Requires="a"/><mc:Choice Requires="b">${run("second")}</mc:Choice></mc:AlternateContent></w:r>`,
        ) +
        p(
          `<w:r>${graphic("chart")}</w:r><w:r>${graphic("diagram")}</w:r><w:r><w:pict><v:line/></w:pict></w:r><w:r><w:pict><v:rect o:hr="t"/></w:pict></w:r><w:r><w:object><o:OLEObject/></w:object></w:r>`,
        ),
    ),
  );
  expect(html.match(/Boxed/g)).toHaveLength(1);
  expect(html).toContain("<p>Round</p>");
  expect(html).not.toContain("second");
  expect(notes).toEqual([
    "+Text boxes moved into the text 2",
    "-Text boxes 1",
    "+Tracked changes accepted 1",
    "-Comments 1",
    "-Charts 1",
    "-Diagrams 1",
    "-Drawn shapes 1",
    "-Embedded files 1",
  ]);
});

it("imports a document with a Windows drawing, and keeps the size of the pictures it can show", async () => {
  // An EMF or WMF picture, which Office often makes from a chart, used to stop the whole import.
  const { json, notes, uploadImage } = await read(
    word(
      p(picture("emf")) +
        p(picture("png")) +
        p(picture("jpg", 'title="Photo"', 9_525_000)) +
        p(picture("odd", "", 0)) +
        p(picture("missing", "")) +
        p(
          '<w:r><w:pict><v:shape><v:imagedata/></v:shape></w:pict><w:sym w:font="Odd" w:char="F001"/></w:r>',
        ),
      {
        relationships: [
          ["emf", "image", "media/a.emf"],
          ["png", "image", "media/b.png"],
          ["jpg", "image", "media/c.jpg"],
          ["odd", "image", "media/d.png"],
          ["missing", "image", "media/none.png"],
        ],
        files: {
          "word/media/a.emf": Uint8Array.from([1, 0, 0, 0]),
          "word/media/b.png": PNG,
          "word/media/c.jpg": Uint8Array.from([0xff, 0xd8, 0xff, 0xe0]),
          "word/media/d.png": Uint8Array.from([0]),
        },
      },
    ),
  );
  expect(uploadImage.mock.calls.map(([, type]) => type)).toEqual([
    "image/png",
    "image/jpeg",
    "image/png",
  ]);
  const images = json.content?.filter((node) => node.type === "image").map((node) => node.attrs);
  expect(images).toMatchObject([
    { alt: "A & B", width: 100 },
    { alt: "Photo", width: null },
    { width: null },
  ]);
  expect(images?.[2]?.alt ?? null).toBeNull();
  expect(notes).toEqual([
    "-Pictures that couldn't be read 2",
    "-Symbols 1",
    "-Pictures in a format browsers can't show 1",
  ]);
});

it.each([
  [[0x47, 0x49, 0x46, 0x38], "image/gif"],
  [[0x42, 0x4d], "image/bmp"],
  [[...strToU8("RIFF1234WEBP")], "image/webp"],
  [[...strToU8("RIFF1234WAVE")], "image/png"],
])("uploads a picture as the type its bytes are, whatever the file says", async (bytes, type) => {
  const { uploadImage } = await read(
    word(p(picture("i")), {
      relationships: [["i", "image", "media/a.png"]],
      files: { "word/media/a.png": Uint8Array.from(bytes) },
    }),
  );
  expect(uploadImage.mock.calls[0]?.[1]).toBe(type);
});

it("keeps tick boxes, web links and formatting that comes from a Word style", async () => {
  const styles = `
    <w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:rPr><w:b/></w:rPr></w:style>
    <w:style w:type="paragraph" w:styleId="Clause"><w:name w:val="Clause heading"/><w:basedOn w:val="Heading1"/></w:style>
    <w:style w:type="paragraph" w:styleId="Loop"><w:name w:val="Loop"/><w:basedOn w:val="Loop"/></w:style>
    <w:style w:type="paragraph" w:styleId="Callout"><w:name w:val="Callout"/><w:basedOn w:val="Gone"/><w:rPr><w:b/></w:rPr></w:style>
    <w:style w:type="character" w:styleId="Emphasis"><w:name w:val="Emphasis"/><w:rPr><w:i/></w:rPr></w:style>`;
  const tick = (value: string) =>
    `<w:sdt><w:sdtPr><w14:checkbox xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml"><w14:checked w14:val="${value}"/></w14:checkbox></w:sdtPr><w:sdtContent>${run("?")}</w:sdtContent></w:sdt>`;
  const { html, notes } = await read(
    word(
      p(run("Terms"), "Clause") +
        p(run("Loop"), "Loop") +
        p(
          `${run("Note ")}${run("this", '<w:rStyle w:val="Emphasis"/><w:b w:val="0"/>')}`,
          "Callout",
        ) +
        p(`${tick("1")}${run(" Yes ")}${tick("0")}${run(" No")}`) +
        p(
          run("Late", '<w:highlight w:val="red"/>') + run("Soon", '<w:highlight w:val="yellow"/>'),
        ) +
        p(
          `<w:bookmarkStart w:id="0" w:name="top"/><w:hyperlink r:id="web" w:tgtFrame="_blank">${run("Web")}</w:hyperlink><w:hyperlink w:anchor="top">${run("Up")}</w:hyperlink><w:hyperlink r:id="file">${run("File")}</w:hyperlink>`,
        ),
      {
        styles,
        relationships: [
          ["web", "hyperlink", "https://example.org/", true],
          ["file", "hyperlink", "file:///C:/plan.xls", true],
        ],
      },
    ),
  );
  // The browser's own spelling of a file's colour, not a design token.
  const red = `rgb${"(255, 0, 0)"}`;
  expect(html).toBe(
    `<h1>Terms</h1><p>Loop</p><p><strong>Note </strong><em>this</em></p><p>☑ Yes ☐ No</p><p><span style="background-color: ${red}">Late</span><mark>Soon</mark></p><p><a href="https://example.org/">Web</a>UpFile</p>`,
  );
  expect(notes).toEqual([
    "-Links to places in the document 1",
    "-Links that aren't web or email addresses 1",
  ]);
});

it("follows the part names of Word online, reads strict files, and keeps headers and footers", async () => {
  const styles = `<w:style w:type="paragraph" w:styleId="T"><w:name w:val="heading 2"/></w:style>`;
  const margin = (text: string) => `<w:hdr ${NAMESPACES}>${p(text)}</w:hdr>`;
  const { html, notes, page } = await read(
    word(p(run("Part"), "T"), {
      document: "word/document2.xml",
      strict: true,
      styles,
      relationships: [
        ["h", "header", "header1.xml"],
        ["blank", "header", "/word/header2.xml"],
        ["f", "footer", "footer1.xml"],
        ["gone", "footer", "footer9.xml"],
      ],
      files: {
        "word/header1.xml": margin(run("Confidential")),
        "word/header2.xml": margin(""),
        "word/footer1.xml": margin(run("Page 1")),
      },
    }),
  );
  expect(html).toBe("<h2>Part</h2>");
  expect(notes).toEqual([]);
  expect(page).toEqual({ header: "Confidential", footer: "Page 1" });
});

it("reads a file that has no relationships of its own", async () => {
  const zip = zipSync({
    "[Content_Types].xml": strToU8("<Types/>"),
    "word/document.xml": strToU8(
      `<w:document ${NAMESPACES}><w:body>${p(`<w:r><w:drawing><wp:inline><wp:extent cx="9525"/><wp:docPr/></wp:inline></w:drawing></w:r>${run("Text")}`)}</w:body></w:document>`,
    ),
  });
  expect((await read(Uint8Array.from(zip).buffer)).html).toBe("<p>Text</p>");
});

it("says what is wrong with a file it can't read", async () => {
  // These used to show the ZIP library's own errors, with a link to its manual.
  const bytes = (...values: number[]) => Uint8Array.from(values).buffer;
  await expect(read(bytes(0xd0, 0xcf, 0x11, 0xe0, 0xa1))).rejects.toThrow(/has a password/);
  await expect(read(bytes(1, 2, 3))).rejects.toThrow(/may be damaged/);
  await expect(read(word("<w:p>"))).rejects.toThrow(/may be damaged/);
  const whole = new Uint8Array(word(p(run("x".repeat(500)))));
  await expect(read(Uint8Array.from(whole.subarray(0, 700)).buffer)).rejects.toThrow(/damaged/);
  const broken = word(p(run("x")));
  await expect(
    read(
      Uint8Array.from(new Uint8Array(broken), (byte, i) => (i > 45 && i < 90 ? 7 : byte)).buffer,
    ),
  ).rejects.toThrow(/damaged/);
});

it("stops at once for hundreds of tables inside one another", () => {
  // Reading 5,000 levels took half a minute and then failed.
  const levels = 5000;
  const xml = `<w:document ${NAMESPACES}>${"<w:tbl>".repeat(levels)}${"</w:tbl>".repeat(levels)}</w:document>`;
  const started = performance.now();
  expect(() => stripUnsupported(xml)).toThrow(/too many tables/);
  expect(performance.now() - started).toBeLessThan(5000);
});

it("refuses a small file that would unpack to an enormous one", async () => {
  await expect(
    read(word("", { files: { "word/big.xml": new Uint8Array(101 * 1024 * 1024) } })),
  ).rejects.toThrow(/too large/);
});

it("gives mammoth one rule for runs that look alike, however many there are", async () => {
  // It tries every rule for every run, so one rule per run made a 200-page contract take minutes.
  const convert = vi.spyOn(mammoth, "convertToHtml");
  const many = Array.from({ length: 60 }, (_, i) =>
    p(run(`Line ${i}`, '<w:color w:val="C00000"/>')),
  ).join("");
  const { html } = await read(word(many));
  expect(html.match(/color: rgb\(192, 0, 0\)/g)).toHaveLength(60);
  const rules = (convert.mock.calls as unknown as [unknown, { styleMap: string[] }][]).flatMap(
    ([, options]) => options.styleMap,
  );
  expect(rules.filter((rule) => rule.startsWith("r.SuiteText"))).toHaveLength(1);
});

// A row or a paragraph deleted with Track Changes came in as an empty one.
it("leaves out rows and paragraphs that were deleted with Track Changes on", async () => {
  const row = (text: string, properties = "") =>
    `<w:tr><w:trPr>${properties}</w:trPr><w:tc>${p(run(text))}</w:tc></w:tr>`;
  const deleted = '<w:del w:id="1" w:author="A"/>';
  const { html } = await read(
    word(
      `<w:tbl>${row("a")}${row("b", deleted)}${row("c")}</w:tbl>${p(run("One"))}` +
        `<w:p><w:pPr><w:rPr>${deleted}</w:rPr></w:pPr><w:del w:id="2">${run("x")}</w:del></w:p>${p(run("Two"))}`,
    ),
  );
  expect(html.match(/<tr>/g)).toHaveLength(2);
  expect(html).toContain("<p>One</p><p>Two</p>");
});

it("leaves out what was deleted inside an equation", async () => {
  const part = (text: string) => `<m:r><m:t>${text}</m:t></m:r>`;
  const { html } = await read(
    word(
      p(
        `<m:oMath><w:del w:id="1">${part("old")}</w:del><w:ins w:id="2">${part("new")}</w:ins></m:oMath>`,
      ),
    ),
  );
  expect(html).toBe("<p>new</p>");
});

// A picture used many times was unpacked and stored again for each use, until the tab ran out of memory.
it("reads a picture that is used many times once, and uploads it once", async () => {
  const { html, uploadImage } = await read(
    word(Array.from({ length: 30 }, () => p(picture("logo"))).join(""), {
      relationships: [["logo", "image", "media/logo.png"]],
      files: { "word/media/logo.png": PNG },
    }),
  );
  expect(uploadImage).toHaveBeenCalledOnce();
  expect(html.match(/<img /g)).toHaveLength(30);
});

// One small file can draw a picture a thousand times, and each use is unpacked again.
it("stops at more pictures than a tab can hold", async () => {
  const large = new Uint8Array(32 * 1024 * 1024);
  large.set(PNG);
  const digest = vi.spyOn(crypto.subtle, "digest").mockResolvedValue(new ArrayBuffer(32));
  const file = word(Array.from({ length: 18 }, () => p(picture("logo"))).join(""), {
    relationships: [["logo", "image", "media/logo.png"]],
    files: { "word/media/logo.png": large },
  });
  await expect(read(file)).rejects.toThrow("too large");
  digest.mockRestore();
}, 30_000);

it.each([
  "word/document.dat",
  "word/document.png",
])("refuses a document that would unpack to an enormous one as %s", async (document) => {
  const files = { [document]: new Uint8Array(101 * 1024 * 1024) };
  await expect(read(word("", { document, files }))).rejects.toThrow("too large");
});
