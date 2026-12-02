// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.5
/**
 * PowerPoint export: hand-written OOXML (ECMA-376 PresentationML), zipped with fflate.
 *
 * What is exported: each slide's title, body text (both columns), speaker notes, image and
 * hidden flag, plus the deck's name, aspect ratio and theme colours. Markdown bodies become
 * plain paragraphs, bullets and numbered items; inline emphasis, links and code keep their text
 * only, and fenced code keeps its lines verbatim without the fences. Linked drawings are not
 * exported: `pptxExportWarning` tells the user which slides lose one. Every string passes
 * through `xmlText` before it reaches a part.
 */
import type { Deck, Slide } from "@jeswr/solid-slides";
import { strToU8, zipSync } from "fflate";

export interface PptxImage {
  bytes: Uint8Array;
  /** PowerPoint has no dependable WebP support, so only these three are embedded. */
  type: "image/png" | "image/jpeg" | "image/gif";
}
export const PPTX_TYPE =
  "application/vnd.openxmlformats-officedocument.presentationml.presentation";
const IMAGE_EXTENSIONS = { "image/png": "png", "image/jpeg": "jpeg", "image/gif": "gif" } as const;
export function isPptxImageType(type: string): type is PptxImage["type"] {
  return type in IMAGE_EXTENSIONS;
}

/**
 * Escapes text for XML content and attribute values, and replaces what XML 1.0 cannot carry
 * at all (control characters, unpaired surrogates, U+FFFE and U+FFFF) with U+FFFD.
 */
export function xmlText(value: string): string {
  let out = "";
  for (const char of value) {
    const code = char.codePointAt(0) as number;
    if (
      (code < 0x20 && code !== 0x9 && code !== 0xa && code !== 0xd) ||
      (code >= 0xd800 && code <= 0xdfff) ||
      code === 0xfffe ||
      code === 0xffff
    )
      out += "�";
    else if (char === "&") out += "&amp;";
    else if (char === "<") out += "&lt;";
    else if (char === ">") out += "&gt;";
    else if (char === '"') out += "&quot;";
    else if (char === "'") out += "&apos;";
    else out += char;
  }
  return out;
}

export interface PptxParagraph {
  text: string;
  bullet: boolean;
  level: number;
  bold: boolean;
  /** A numbered list item: PowerPoint numbers it, starting from `start` in its run. */
  numbered?: { style: "arabicPeriod" | "arabicParenR"; start: number };
}
// Emphasis markers count only at word edges, so `snake_case_name` and `2 * 3 * 4` keep theirs.
const STRONG = /(?<![\w*_])(\*\*|__)(?!\s)(.+?)(?<!\s)\1(?![\w*_])/g;
const EMPHASIS = /(?<![\w*_])(\*|_)(?!\s)(.+?)(?<!\s)\1(?![\w*_])/g;
const inline = (text: string) =>
  text
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(STRONG, "$2")
    .replace(EMPHASIS, "$2")
    .replace(/`([^`]+)`/g, "$1");
const FENCE = /^\s*(`{3,}|~{3,})/;
/**
 * Markdown reduced to the paragraphs PowerPoint text can hold: headings, bullets, numbered
 * items and plain lines. Lines inside a fenced code block are kept as they are.
 */
export function markdownParagraphs(markdown: string): PptxParagraph[] {
  const paragraphs: PptxParagraph[] = [];
  let fence: string | undefined;
  for (const line of markdown.replace(/\r\n?/g, "\n").split("\n")) {
    const marker = FENCE.exec(line)?.[1];
    if (marker && (!fence || (marker[0] === fence[0] && marker.length >= fence.length))) {
      fence = fence ? undefined : marker;
      continue;
    }
    if (!line.trim()) continue;
    if (fence) {
      paragraphs.push({ text: line, bullet: false, level: 0, bold: false });
      continue;
    }
    const item = /^(\s*)(?:[-*+]|(\d{1,9})([.)]))\s+(.*)$/.exec(line);
    const heading = /^\s*#{1,6}\s+(.*)$/.exec(line);
    const level = item
      ? Math.min(4, Math.floor((item[1] as string).replace(/\t/g, "  ").length / 2))
      : 0;
    const paragraph: PptxParagraph = {
      text: inline((item?.[4] ?? heading?.[1] ?? line.replace(/^\s*>\s?/, "")).trim()),
      bullet: Boolean(item),
      level,
      bold: Boolean(heading),
    };
    if (item?.[2]) {
      const style = item[3] === ")" ? "arabicParenR" : "arabicPeriod";
      // A run continues the numbering of the item before it at this level, past any nested
      // items; a new run starts where Markdown does, within the range PowerPoint accepts.
      const last = paragraphs.findLast((earlier) => earlier.level <= level);
      paragraph.numbered = {
        style,
        start:
          last?.numbered?.style === style && last.level === level
            ? last.numbered.start
            : Math.min(32767, Math.max(1, Number(item[2]))),
      };
    }
    paragraphs.push(paragraph);
  }
  return paragraphs;
}

/** Pixel size from a PNG, GIF or JPEG header; undefined when the bytes are not such an image. */
export function imageSize(image: PptxImage): { width: number; height: number } | undefined {
  const { bytes: b } = image;
  const be16 = (at: number) => ((b[at] as number) << 8) | (b[at + 1] as number);
  let size: { width: number; height: number } | undefined;
  if (image.type === "image/png") {
    if (b.length >= 24 && b[0] === 0x89 && b[1] === 0x50)
      size = { width: be16(16) * 65536 + be16(18), height: be16(20) * 65536 + be16(22) };
  } else if (image.type === "image/gif") {
    if (b.length >= 10 && b[0] === 0x47 && b[1] === 0x49)
      size = {
        width: (b[6] as number) | ((b[7] as number) << 8),
        height: (b[8] as number) | ((b[9] as number) << 8),
      };
  } else if (b[0] === 0xff && b[1] === 0xd8) {
    // Walk the JPEG segments to the first start-of-frame, which carries the dimensions.
    for (let at = 2; at + 9 <= b.length && b[at] === 0xff; at += 2 + be16(at + 2)) {
      const marker = b[at + 1] as number;
      if (
        marker >= 0xc0 &&
        marker <= 0xcf &&
        marker !== 0xc4 &&
        marker !== 0xc8 &&
        marker !== 0xcc
      ) {
        size = { width: be16(at + 7), height: be16(at + 5) };
        break;
      }
    }
  }
  return size && size.width > 0 && size.height > 0 ? size : undefined;
}

const NS =
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const DECLARATION = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PML = "application/vnd.openxmlformats-officedocument.presentationml";
const HEIGHT = 6858000;
const THEME_COLOURS: Record<Deck["theme"], { paper: string; ink: string; accent: string }> = {
  light: { paper: "FFFFFF", ink: "1F2933", accent: "2563EB" },
  dark: { paper: "111827", ink: "F9FAFB", accent: "60A5FA" },
  contrast: { paper: "000000", ink: "FFFFFF", accent: "FFD400" },
  warm: { paper: "FFF7ED", ink: "431407", accent: "C2410C" },
};
interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
const xfrm = (box: Box) =>
  `<a:xfrm><a:off x="${Math.round(box.x)}" y="${Math.round(box.y)}"/><a:ext cx="${Math.round(box.w)}" cy="${Math.round(box.h)}"/></a:xfrm>`;
const GROUP =
  '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';
const COLOUR_MAP =
  '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>';

function paragraphXml(paragraph: PptxParagraph, size: number, centred: boolean): string {
  const { numbered } = paragraph;
  const marker = numbered
    ? `<a:buFont typeface="+mj-lt"/><a:buAutoNum type="${numbered.style}"${numbered.start === 1 ? "" : ` startAt="${numbered.start}"`}/>`
    : '<a:buFont typeface="Arial"/><a:buChar char="&#x2022;"/>';
  const properties = paragraph.bullet
    ? `<a:pPr marL="${342900 * (paragraph.level + 1)}" indent="-342900">${marker}</a:pPr>`
    : `<a:pPr${centred ? ' algn="ctr"' : ""}><a:buNone/></a:pPr>`;
  return `<a:p>${properties}<a:r><a:rPr lang="en-GB" sz="${size}"${paragraph.bold ? ' b="1"' : ""} dirty="0"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill></a:rPr><a:t>${xmlText(paragraph.text)}</a:t></a:r></a:p>`;
}
function textShape(
  id: number,
  name: string,
  placeholder: string,
  box: Box,
  paragraphs: PptxParagraph[],
  size: number,
  options: { centred?: boolean; anchor?: "t" | "ctr" } = {},
): string {
  const { centred = false, anchor = "t" } = options;
  return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr${placeholder ? '><a:spLocks noGrp="1"/></p:cNvSpPr>' : ' txBox="1"/>'}<p:nvPr>${placeholder}</p:nvPr></p:nvSpPr><p:spPr>${xfrm(box)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr wrap="square" anchor="${anchor}"><a:normAutofit/></a:bodyPr><a:lstStyle/>${
    paragraphs.map((paragraph) => paragraphXml(paragraph, size, centred)).join("") || "<a:p/>"
  }</p:txBody></p:sp>`;
}
const plain = (text: string, bold = false): PptxParagraph[] =>
  text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => ({ text: line, bullet: false, level: 0, bold }));

function slideXml(slide: Slide, width: number, picture: (Box & { alt: string }) | undefined) {
  const margin = width * 0.07;
  const inner = width - 2 * margin;
  const shapes: string[] = [];
  const title = slide.title ?? "";
  const centred = slide.layout === "title" || slide.layout === "section";
  const Title = '<p:ph type="title"/>';
  const Body = '<p:ph type="body" idx="1"/>';
  if (slide.layout !== "blank") {
    if (centred) {
      if (title)
        shapes.push(
          textShape(
            2,
            "Title",
            Title,
            { x: margin, y: HEIGHT * 0.3, w: inner, h: HEIGHT * 0.22 },
            plain(title, true),
            4400,
            { centred: true, anchor: "ctr" },
          ),
        );
      shapes.push(
        textShape(
          3,
          "Body",
          Body,
          { x: margin, y: HEIGHT * 0.54, w: inner, h: HEIGHT * 0.3 },
          markdownParagraphs(slide.body ?? ""),
          2000,
          { centred: true },
        ),
      );
    } else {
      if (title)
        shapes.push(
          textShape(
            2,
            "Title",
            Title,
            { x: margin, y: HEIGHT * 0.07, w: inner, h: HEIGHT * 0.16 },
            plain(title, true),
            3200,
            { anchor: "ctr" },
          ),
        );
      const top = HEIGHT * 0.25;
      const bottom = HEIGHT * 0.93;
      const columns = slide.layout === "two-column";
      // On an image slide the picture takes the upper part and the text sits beneath it.
      const textTop = picture ? HEIGHT * 0.72 : top;
      const first = columns ? (inner - margin / 2) / 2 : inner;
      shapes.push(
        textShape(
          3,
          "Body",
          Body,
          { x: margin, y: textTop, w: first, h: bottom - textTop },
          markdownParagraphs(slide.body ?? ""),
          2000,
        ),
      );
      if (columns)
        shapes.push(
          textShape(
            4,
            "Second column",
            "",
            { x: margin + first + margin / 2, y: top, w: first, h: bottom - top },
            markdownParagraphs(slide.secondBody ?? ""),
            2000,
          ),
        );
      if (picture)
        shapes.push(
          `<p:pic><p:nvPicPr><p:cNvPr id="5" name="Image" descr="${xmlText(picture.alt)}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rId3"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>${xfrm(picture)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`,
        );
    }
  }
  return `${DECLARATION}<p:sld ${NS}${slide.hidden ? ' show="0"' : ""}><p:cSld><p:spTree>${GROUP}${shapes.join("")}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`;
}
function notesXml(notes: string, number: number): string {
  return `${DECLARATION}<p:notes ${NS}><p:cSld><p:spTree>${GROUP}<p:sp><p:nvSpPr><p:cNvPr id="2" name="Slide image"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr><p:spPr/></p:sp>${textShape(3, "Notes", '<p:ph type="body" idx="1"/>', { x: 685800, y: 4400550, w: 5486400, h: 3600450 }, plain(notes), 1200)}<p:sp><p:nvSpPr><p:cNvPr id="4" name="Slide number"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldNum" sz="quarter" idx="10"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-GB"/><a:t>${number}</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:notes>`;
}
function themeXml(name: string, colours: (typeof THEME_COLOURS)[Deck["theme"]]): string {
  const schemeColour = (tag: string, value: string) =>
    `<a:${tag}><a:srgbClr val="${value}"/></a:${tag}>`;
  const fonts = '<a:latin typeface="Arial"/><a:ea typeface=""/><a:cs typeface=""/>';
  const fill = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>';
  const line = `<a:ln w="9525">${fill}</a:ln>`;
  const effect = "<a:effectStyle><a:effectLst/></a:effectStyle>";
  return `${DECLARATION}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="${xmlText(name)}"><a:themeElements><a:clrScheme name="${xmlText(name)}">${schemeColour("dk1", colours.ink)}${schemeColour("lt1", colours.paper)}${schemeColour("dk2", colours.ink)}${schemeColour("lt2", colours.paper)}${schemeColour("accent1", colours.accent)}${schemeColour("accent2", "7C3AED")}${schemeColour("accent3", "059669")}${schemeColour("accent4", "D97706")}${schemeColour("accent5", "DC2626")}${schemeColour("accent6", "0891B2")}${schemeColour("hlink", colours.accent)}${schemeColour("folHlink", "7C3AED")}</a:clrScheme><a:fontScheme name="Suite"><a:majorFont>${fonts}</a:majorFont><a:minorFont>${fonts}</a:minorFont></a:fontScheme><a:fmtScheme name="Suite"><a:fillStyleLst>${fill.repeat(3)}</a:fillStyleLst><a:lnStyleLst>${line.repeat(3)}</a:lnStyleLst><a:effectStyleLst>${effect.repeat(3)}</a:effectStyleLst><a:bgFillStyleLst>${fill.repeat(3)}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`;
}
const relationships = (entries: [type: string, target: string][]) =>
  `${DECLARATION}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${entries
    .map(
      ([type, target], index) =>
        `<Relationship Id="rId${index + 1}" Type="${type.includes(":") ? type : `${REL}/${type}`}" Target="${target}"/>`,
    )
    .join("")}</Relationships>`;
const BACKGROUND =
  '<p:bg><p:bgPr><a:solidFill><a:schemeClr val="bg1"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>';
const LEVEL_STYLE = (size: number) =>
  `<a:lvl1pPr><a:defRPr sz="${size}"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/></a:defRPr></a:lvl1pPr>`;

/** Largest box with the picture's proportions that fits the image area, centred in it. */
function fitInside(area: Box, size: { width: number; height: number }): Box {
  const scale = Math.min(area.w / size.width, area.h / size.height);
  const w = size.width * scale;
  const h = size.height * scale;
  return { x: area.x + (area.w - w) / 2, y: area.y + (area.h - h) / 2, w, h };
}

/**
 * Builds the .pptx file. `images` maps a slide's image URL to its bytes; an image-layout slide
 * whose image is missing from the map, or is not a readable PNG, JPEG or GIF, is exported
 * without its picture.
 */
export function deckToPptx(
  deck: Deck,
  images: ReadonlyMap<string, PptxImage> = new Map(),
): Uint8Array {
  const width = deck.aspectRatio === "4:3" ? 9144000 : 12192000;
  const slides = [...deck.slides].sort((a, b) => a.position - b.position);
  const margin = width * 0.07;
  const files: Record<string, Uint8Array> = {};
  const put = (path: string, xml: string) => {
    files[path] = strToU8(xml);
  };
  const media = new Map<string, string>();
  const mediaFiles: Record<string, Uint8Array> = {};
  const extensions = new Set<string>();
  const slideParts = slides.map((slide, index) => {
    const number = index + 1;
    const image = slide.layout === "image" && slide.image ? images.get(slide.image) : undefined;
    const size = image && imageSize(image);
    const rels: [string, string][] = [
      ["slideLayout", "../slideLayouts/slideLayout1.xml"],
      ["notesSlide", `../notesSlides/notesSlide${number}.xml`],
    ];
    let picture: (Box & { alt: string }) | undefined;
    if (image && size) {
      const url = slide.image as string;
      let name = media.get(url);
      if (!name) {
        const extension = IMAGE_EXTENSIONS[image.type];
        extensions.add(extension);
        name = `image${media.size + 1}.${extension}`;
        media.set(url, name);
        mediaFiles[`ppt/media/${name}`] = image.bytes;
      }
      rels.push(["image", `../media/${name}`]);
      picture = {
        ...fitInside(
          { x: margin, y: HEIGHT * 0.25, w: width - 2 * margin, h: HEIGHT * 0.45 },
          size,
        ),
        alt: slide.imageAlt ?? "",
      };
    }
    return { number, slide, rels, picture };
  });
  const colours = THEME_COLOURS[deck.theme];
  // The master and its one layout declare the title and body placeholders the slides fill.
  const placeholders =
    textShape(
      2,
      "Title",
      '<p:ph type="title"/>',
      { x: margin, y: HEIGHT * 0.07, w: width - 2 * margin, h: HEIGHT * 0.16 },
      [],
      3200,
      { anchor: "ctr" },
    ) +
    textShape(
      3,
      "Body",
      '<p:ph type="body" idx="1"/>',
      { x: margin, y: HEIGHT * 0.25, w: width - 2 * margin, h: HEIGHT * 0.68 },
      [],
      2000,
    );
  put(
    "[Content_Types].xml",
    `${DECLARATION}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${[
      ...extensions,
    ]
      .map((extension) => `<Default Extension="${extension}" ContentType="image/${extension}"/>`)
      .join(
        "",
      )}<Override PartName="/ppt/presentation.xml" ContentType="${PML}.presentation.main+xml"/><Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="${PML}.slideMaster+xml"/><Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="${PML}.slideLayout+xml"/><Override PartName="/ppt/notesMasters/notesMaster1.xml" ContentType="${PML}.notesMaster+xml"/><Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/><Override PartName="/ppt/theme/theme2.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>${slideParts
      .map(
        ({ number }) =>
          `<Override PartName="/ppt/slides/slide${number}.xml" ContentType="${PML}.slide+xml"/><Override PartName="/ppt/notesSlides/notesSlide${number}.xml" ContentType="${PML}.notesSlide+xml"/>`,
      )
      .join(
        "",
      )}<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`,
  );
  put(
    "_rels/.rels",
    relationships([
      ["officeDocument", "ppt/presentation.xml"],
      [
        "http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties",
        "docProps/core.xml",
      ],
    ]),
  );
  put(
    "docProps/core.xml",
    `${DECLARATION}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${xmlText(deck.name)}</dc:title>${deck.description ? `<dc:description>${xmlText(deck.description)}</dc:description>` : ""}<dcterms:created xsi:type="dcterms:W3CDTF">${deck.created.toISOString()}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${deck.modified.toISOString()}</dcterms:modified></cp:coreProperties>`,
  );
  // rId1 master, rId2 notes master, rId3 theme, then one per slide.
  put(
    "ppt/presentation.xml",
    `${DECLARATION}<p:presentation ${NS}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:notesMasterIdLst><p:notesMasterId r:id="rId2"/></p:notesMasterIdLst>${
      slideParts.length
        ? `<p:sldIdLst>${slideParts.map(({ number }) => `<p:sldId id="${255 + number}" r:id="rId${3 + number}"/>`).join("")}</p:sldIdLst>`
        : ""
    }<p:sldSz cx="${width}" cy="${HEIGHT}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`,
  );
  put(
    "ppt/_rels/presentation.xml.rels",
    relationships([
      ["slideMaster", "slideMasters/slideMaster1.xml"],
      ["notesMaster", "notesMasters/notesMaster1.xml"],
      ["theme", "theme/theme1.xml"],
      ...slideParts.map(({ number }): [string, string] => ["slide", `slides/slide${number}.xml`]),
    ]),
  );
  put("ppt/theme/theme1.xml", themeXml(`Suite ${deck.theme}`, colours));
  put("ppt/theme/theme2.xml", themeXml("Suite notes", THEME_COLOURS.light));
  put(
    "ppt/slideMasters/slideMaster1.xml",
    `${DECLARATION}<p:sldMaster ${NS}><p:cSld>${BACKGROUND}<p:spTree>${GROUP}${placeholders}</p:spTree></p:cSld>${COLOUR_MAP}<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle>${LEVEL_STYLE(3200)}</p:titleStyle><p:bodyStyle>${LEVEL_STYLE(2000)}</p:bodyStyle><p:otherStyle>${LEVEL_STYLE(1800)}</p:otherStyle></p:txStyles></p:sldMaster>`,
  );
  put(
    "ppt/slideMasters/_rels/slideMaster1.xml.rels",
    relationships([
      ["slideLayout", "../slideLayouts/slideLayout1.xml"],
      ["theme", "../theme/theme1.xml"],
    ]),
  );
  put(
    "ppt/slideLayouts/slideLayout1.xml",
    `${DECLARATION}<p:sldLayout ${NS} type="obj" preserve="1"><p:cSld name="Title and content"><p:spTree>${GROUP}${placeholders}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`,
  );
  put(
    "ppt/slideLayouts/_rels/slideLayout1.xml.rels",
    relationships([["slideMaster", "../slideMasters/slideMaster1.xml"]]),
  );
  put(
    "ppt/notesMasters/notesMaster1.xml",
    `${DECLARATION}<p:notesMaster ${NS}><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg><p:spTree>${GROUP}</p:spTree></p:cSld>${COLOUR_MAP}<p:notesStyle>${LEVEL_STYLE(1200)}</p:notesStyle></p:notesMaster>`,
  );
  put(
    "ppt/notesMasters/_rels/notesMaster1.xml.rels",
    relationships([["theme", "../theme/theme2.xml"]]),
  );
  for (const { number, slide, rels, picture } of slideParts) {
    put(`ppt/slides/slide${number}.xml`, slideXml(slide, width, picture));
    put(`ppt/slides/_rels/slide${number}.xml.rels`, relationships(rels));
    put(`ppt/notesSlides/notesSlide${number}.xml`, notesXml(slide.notes ?? "", number));
    put(
      `ppt/notesSlides/_rels/notesSlide${number}.xml.rels`,
      relationships([
        ["notesMaster", "../notesMasters/notesMaster1.xml"],
        ["slide", `../slides/slide${number}.xml`],
      ]),
    );
  }
  // The content types part leads the archive, as packages conventionally have it.
  return zipSync({ ...files, ...mediaFiles }, { level: 6 });
}

/**
 * Loads the pictures an export needs: one read per distinct image on an image-layout slide.
 * Images that fail to load or are in a format PowerPoint cannot embed are counted in `skipped`.
 */
export async function collectPptxImages(
  deck: Deck,
  read: (url: string) => Promise<Blob>,
): Promise<{ images: Map<string, PptxImage>; skipped: number }> {
  const urls = new Set(
    deck.slides.flatMap((slide) => (slide.layout === "image" && slide.image ? [slide.image] : [])),
  );
  const images = new Map<string, PptxImage>();
  await Promise.all(
    [...urls].map(async (url) => {
      try {
        const blob = await read(url);
        const image = { bytes: new Uint8Array(await blob.arrayBuffer()), type: blob.type };
        if (isPptxImageType(image.type) && imageSize(image as PptxImage))
          images.set(url, image as PptxImage);
      } catch {
        // Counted below: the export goes ahead without this picture.
      }
    }),
  );
  return { images, skipped: urls.size - images.size };
}
/**
 * What the PowerPoint file leaves out, as one sentence or two for the export toast: images in a
 * format PowerPoint export cannot embed (or that failed to load), and slides whose linked
 * drawing is not exported. Undefined when nothing was left out.
 */
export function pptxExportWarning(deck: Deck, skippedImages: number): string | undefined {
  const drawings = deck.slides.filter((slide) => slide.drawing).length;
  const parts: string[] = [];
  if (skippedImages)
    parts.push(
      `${skippedImages === 1 ? "1 image couldn't" : `${skippedImages} images couldn't`} be included. PowerPoint export supports PNG, JPEG and GIF images.`,
    );
  if (drawings)
    parts.push(
      `${drawings === 1 ? "1 slide's drawing isn't" : `${drawings} slides' drawings aren't`} included. Linked drawings aren't exported to PowerPoint.`,
    );
  return parts.length ? parts.join(" ") : undefined;
}
