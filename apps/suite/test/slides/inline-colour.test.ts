// AUTHORED-BY GPT-6.3 Astra
// @vitest-environment jsdom
import { newDeck, newSlide, type Slide, TEXT_COLOURS } from "@jeswr/solid-slides";
import { Editor } from "@tiptap/react";
import { strFromU8, unzipSync } from "fflate";
import { afterEach, expect, it } from "vitest";
import { readPptx } from "../../src/apps/slides/lib/import/pptx-read";
import { mergeDecks } from "../../src/apps/slides/lib/merge";
import { objectName } from "../../src/apps/slides/lib/objects";
import { deckToPptx } from "../../src/apps/slides/lib/pptx";
import { pointsOf } from "../../src/apps/slides/lib/reveal";
import { SlideText } from "../../src/apps/slides/lib/text/document";
import { slideTextExtensions } from "../../src/apps/slides/lib/text/extensions";
import { parseSlideMarkdown, writeSlideBlock } from "../../src/apps/slides/lib/text/markdown";
import { para, presentation, run, shape, slideXml, zip } from "./pptx-fixtures";

const { Blue, Yellow, Purple, White } = TEXT_COLOURS;
const blue = (words: string) => `<span style="color:${Blue}">${words}</span>`;
const yellow = (words: string) => `<mark style="background-color:${Yellow}">${words}</mark>`;
const deck = (body: string) => ({
  ...newDeck("Places", new Date(0)),
  slides: [{ ...newSlide("one"), title: "A day out", body }],
});
let editor: Editor;
function edit(markdown: string) {
  editor = new Editor({ extensions: slideTextExtensions() });
  const text = new SlideText(editor.schema);
  editor.commands.setContent({
    type: "doc",
    content: text.read(markdown).map((node) => node.toJSON()),
  });
  return () => text.write(editor.state.doc);
}
afterEach(() => editor?.destroy());

it("changes the ink and the highlight independently across bold words in a line", () => {
  const read = edit("A **blue** boat");
  editor.commands.setTextSelection({ from: 3, to: 12 });
  editor.commands.setMark("textColour", { colour: Blue });
  editor.commands.setMark("highlight", { colour: Yellow });
  expect(read()).toBe(`A ${yellow(blue("**blue** boat"))}`);
  expect(editor.getText()).toBe("A blue boat");
  editor.commands.unsetMark("textColour");
  expect(read()).toBe(`A ${yellow("**blue** boat")}`);
  editor.commands.unsetMark("highlight");
  expect(read()).toBe("A **blue** boat");
});

it.each([
  `${blue("First")} then ${yellow("second")}`,
  `## ${yellow(blue("Heavy **rain**"))}`,
  `- Wait\n- ${yellow("Go")}`,
  `| ${blue("Time")} | Where |\n| --- | --- |\n| ${yellow("**Today**")} | Here |`,
  `[${blue("https://a.example")}](https://a.example)`,
])("keeps editable colour through Markdown in %s", (source) => {
  const { blocks } = parseSlideMarkdown(source);
  for (const { node, raw } of blocks) {
    expect(node.type).not.toBe("verbatim");
    const written = writeSlideBlock(node) as string;
    expect(parseSlideMarkdown(written).blocks[0]?.node).toEqual(node);
    expect(written).toBe(raw);
  }
  const read = edit(source);
  expect(editor.getHTML()).toMatch(/<span|<mark/);
  expect(read()).toBe(source);
});

it("keeps unfamiliar styling verbatim without applying it to typed words", () => {
  for (const source of [
    '<span style="color:red">words</span>',
    `<span style="COLOR:${Blue}">words</span>`,
    `<mark style="Background-color:${White}">words</mark>`,
    `<span style="color:${Blue};display:none">words</span>`,
    `<mark style="background-color:${Purple}">words</span>`,
    blue(blue("nested")),
    `<mark style="background-color:${White}">unfinished`,
  ]) {
    expect(parseSlideMarkdown(source).blocks[0]?.node).toEqual({
      type: "verbatim",
      attrs: { source },
    });
  }
});

it("keeps independent changes and asks before combining incompatible colours on the same word", () => {
  const original = deck("Red boat in port");
  const local = deck(`${blue("Red")} boat in port`);
  expect(mergeDecks(original, local, deck("Red boat in harbour"))?.slides[0]?.body).toBe(
    `${blue("Red")} boat in harbour`,
  );
  expect(mergeDecks(original, local, deck(`${yellow("Red")} boat in port`))).toBeUndefined();
});

it("leaves an unrelated original block intact while merging colour and words", () => {
  const original = "<aside>Separate words</aside>\n\n";
  const first = deck(`${original}Red boat in port`);
  const local = deck(`${original}${blue("Red")} boat in port`);
  const other = deck(`${original}Red boat in harbour`);
  expect(mergeDecks(first, local, other)?.slides[0]?.body).toBe(
    `${original}${blue("Red")} boat in harbour`,
  );
});

it("exports real run colours and highlights and keeps the box colour separate on return", () => {
  const body = `${yellow(blue("Here"))} and ${yellow("there")}`;
  const data = deck(body);
  const bytes = deckToPptx(
    {
      ...data,
      slides: [
        {
          ...(data.slides[0] as Slide),
          objects: [
            {
              id: "test",
              x: 80,
              y: 290,
              width: 600,
              height: 150,
              text: `${body} too`,
              textColour: Purple,
              textSize: 22,
            },
          ],
        },
      ],
    },
    new Map(),
  );
  const xml = strFromU8(unzipSync(bytes)["ppt/slides/slide1.xml"] as Uint8Array);
  expect(xml).toContain('<a:solidFill><a:srgbClr val="2457C5"/></a:solidFill>');
  expect(xml).toContain('<a:highlight><a:srgbClr val="FFF176"/></a:highlight>');
  const slide = readPptx(bytes, "Talk.pptx").deck.slides[0];
  expect(slide?.body).toBe(body);
  expect(slide?.objects?.[0]).toMatchObject({ text: `${body} too`, textColour: Purple });
});

it("pastes valid word colours while keeping other styles out of the editor", () => {
  const read = edit("Start");
  editor.commands.setContent(
    `<p><mark data-sld-colour="${Yellow}" style="position:absolute"><span data-sld-colour="${Blue}">Safe</span></mark> <span data-sld-colour="black">plain</span></p>`,
  );
  expect(read()).toBe(`${yellow(blue("Safe"))} plain`);
  const copy = editor.getHTML();
  expect(copy).not.toMatch(/position|absolute|black/);
  editor.commands.setContent(copy);
  expect(read()).toBe(`${yellow(blue("Safe"))} plain`);
  editor.commands.selectAll();
  for (const colour of [null, `${Blue};opacity:0`]) {
    editor.commands.setMark("textColour", { colour });
    expect(read()).toBe(`${yellow("Safe")} plain`);
    expect(editor.getHTML()).not.toContain("opacity");
  }
});

it("keeps plain words and markers intact when the chosen style is unknown", () => {
  const source = "<span>ordinary</span>";
  expect(parseSlideMarkdown(source).blocks[0]?.node).toEqual({
    type: "verbatim",
    attrs: { source },
  });
  expect(parseSlideMarkdown("<mark>plain</mark>").blocks[0]?.node.type).toBe("verbatim");
  const plain = writeSlideBlock({
    type: "paragraph",
    content: [{ type: "text", text: "Plain", marks: [{ type: "highlight" }] }],
  });
  expect(plain).toBe("Plain");
  const original = deck("A walk in the park");
  expect(
    mergeDecks(
      original,
      deck(`${blue("A walk")} in the park`),
      deck(`A ${yellow("walk in the park")}`),
    ),
  ).toBeUndefined();
});

it("keeps a loose line together and each coloured list item on its own click", () => {
  expect(
    pointsOf(
      `<div>${blue("Sea")} and ${yellow("sand")}</div>\n\n- ${blue("Wind")}\n- ${yellow("Waves")}`,
    ),
  ).toBe(3);
});

it("names a text box and a table by their words for screen readers", () => {
  const box = { id: "box", x: 12, y: 21, width: 600, height: 90 };
  expect(objectName({ ...box, text: `${yellow(blue("One"))} more` })).toBe("Text box: One more");
  expect(objectName({ ...box, text: `| ${blue("One")} | ${yellow("Two")} |\n| --- | --- |` })).toBe(
    "Table: One Two",
  );
});

it("keeps inline code colours across a PowerPoint line break", () => {
  const words = `${blue("`abc`")}  \n${yellow("`123`")}`;
  const slide = readPptx(deckToPptx(deck(words), new Map()), "Talk.pptx").deck.slides[0];
  expect(slide?.body).toBe(words);
});

it("keeps explicit colours from other PowerPoint files and accepts only six hex digits", () => {
  const paint = (ink: string, highlight: string) =>
    `<a:rPr><a:solidFill><a:srgbClr val="${ink}"/></a:solidFill><a:highlight><a:srgbClr val="${highlight}"/></a:highlight></a:rPr>`;
  const line = para(
    run("Here", paint("2457C5", "FFF176")) +
      run(" and there", paint("bad", "ffffff;position:absolute")),
    "<a:pPr><a:buNone/></a:pPr>",
  );
  const xml = slideXml(shape('type="title"', para(run("Location"))) + shape('idx="1"', line));
  const data = zip(presentation([{ number: 1, layout: "obj", xml }]));
  const [slide] = readPptx(data, "Location.pptx").deck.slides;
  expect(slide?.body).toBe(`${yellow(blue("Here"))} and there`);
});
