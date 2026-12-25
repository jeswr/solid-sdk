// AUTHORED-BY Claude Opus 5.6
/** Hand-made PowerPoint files that imitate how different apps write them. */
import { strToU8, type Zippable, zipSync } from "fflate";

export const P = "http://schemas.openxmlformats.org/presentationml/2006/main";
const A = "http://schemas.openxmlformats.org/drawingml/2006/main";
const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const NS = `xmlns:p="${P}" xmlns:a="${A}" xmlns:r="${R}" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"`;
export const PNG = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAoAAAAFCAIAAADzBuo/AAAAFklEQVR4nGNk+M+ABzDhkxxWuqzhPwAyBgIJ8o0QmgAAAABJRU5ErkJggg==",
  ),
  (char) => char.charCodeAt(0),
);
export type Files = Record<string, string | Uint8Array>;
export const zip = (files: Files, level: 0 | 6 = 6) =>
  zipSync(
    Object.fromEntries(
      Object.entries(files).map(([name, value]) => [
        name,
        typeof value === "string" ? strToU8(value) : value,
      ]),
    ) as Zippable,
    { level },
  );

export type Rel = [id: string, type: string, target: string, external?: boolean];
export const rels = (entries: Rel[]) =>
  `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${entries
    .map(
      ([id, type, target, external]) =>
        `<Relationship Id="${id}" Type="${R}/${type}" Target="${target}"${external ? ' TargetMode="External"' : ""}/>`,
    )
    .join("")}</Relationships>`;

export const xfrm = (x: number, y: number, w: number, h: number) =>
  `<a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${w}" cy="${h}"/></a:xfrm>`;
export const run = (text: string, look = "") => `<a:r>${look}<a:t>${text}</a:t></a:r>`;
export const para = (content: string, look = "") => `<a:p>${look}${content}</a:p>`;
/** `ph` is a placeholder's attributes; without it the shape is a text box. */
export const shape = (
  ph: string | undefined,
  paragraphs: string,
  { place = "", list = "", fill = "" } = {},
) =>
  `<p:sp><p:nvSpPr><p:cNvPr id="2" name="Shape"/><p:cNvSpPr${ph === undefined ? ' txBox="1"' : ""}/><p:nvPr>${ph === undefined ? "" : `<p:ph ${ph}/>`}</p:nvPr></p:nvSpPr><p:spPr>${place}${fill}</p:spPr><p:txBody><a:bodyPr/><a:lstStyle>${list}</a:lstStyle>${paragraphs}</p:txBody></p:sp>`;
export const pic = (blip: string, { place = "", alt = "", nv = "", fill = "" } = {}) =>
  `<p:pic><p:nvPicPr><p:cNvPr id="5" name="Picture" descr="${alt}"/><p:cNvPicPr/><p:nvPr>${nv}</p:nvPr></p:nvPicPr><p:blipFill><a:blip ${blip}/>${fill}</p:blipFill><p:spPr>${place}</p:spPr></p:pic>`;
export const frame = (uri: string) =>
  `<p:graphicFrame><p:nvGraphicFramePr/><p:xfrm/><a:graphic><a:graphicData uri="${uri}"/></a:graphic></p:graphicFrame>`;
/** A table: each row is its cells' own XML, from `cell`. */
export const cell = (paragraphs: string, attrs = "") =>
  `<a:tc ${attrs}><a:txBody><a:bodyPr/><a:lstStyle/>${paragraphs}</a:txBody><a:tcPr/></a:tc>`;
export const table = (rows: string[], place = "") =>
  `<p:graphicFrame><p:nvGraphicFramePr/>${place.replaceAll("a:xfrm", "p:xfrm")}<a:graphic><a:graphicData uri="${A}/table"><a:tbl><a:tblGrid/>${rows.map((row) => `<a:tr>${row}</a:tr>`).join("")}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`;
export const tree = (shapes: string) => `<p:spTree><p:nvGrpSpPr/><p:grpSpPr/>${shapes}</p:spTree>`;
export const slideXml = (shapes: string, { attrs = "", bg = "", after = "" } = {}) =>
  `<p:sld ${NS} ${attrs}><p:cSld>${bg}${tree(shapes)}</p:cSld>${after}</p:sld>`;

export interface FixtureSlide {
  /** The part's own number, which need not follow the order of the slides. */
  number: number;
  xml: string;
  rels?: Rel[];
  layout?: string;
  notes?: string;
}
/** A slide layout by its type, with the places of its placeholders. */
export const LAYOUTS: Record<string, string> = {
  title:
    shape('type="ctrTitle"', "", { place: xfrm(1524000, 1122363, 9144000, 2387600) }) +
    shape('type="subTitle" idx="1"', "", {
      place: xfrm(1524000, 3602038, 9144000, 1655762),
      list: "<a:lvl1pPr><a:buNone/></a:lvl1pPr>",
    }) +
    shape(undefined, para(run("Printed on every title slide"))),
  obj: shape('type="title"', "") + shape('idx="1"', ""),
  twoObj:
    shape('type="title"', "") +
    shape('sz="half" idx="1"', "", { place: xfrm(838200, 1825625, 5181600, 4351338) }) +
    shape('sz="half" idx="2"', "", { place: xfrm(6172200, 1825625, 5181600, 4351338) }),
  blank: "",
};
const BULLETS = [1, 2, 3]
  .map((level) => `<a:lvl${level}pPr><a:buFont/><a:buChar char="•"/></a:lvl${level}pPr>`)
  .join("");
export function presentation(
  slides: FixtureSlide[],
  { size = '<p:sldSz cx="12192000" cy="6858000"/>', extra = {} as Files } = {},
): Files {
  const layouts = Object.keys(LAYOUTS);
  const files: Files = {
    "[Content_Types].xml": "<Types/>",
    "_rels/.rels": rels([["rId1", "officeDocument", "ppt/presentation.xml"]]),
    "ppt/presentation.xml": `<p:presentation ${NS}><p:sldIdLst>${slides.map(({ number }, at) => `<p:sldId id="${256 + at}" r:id="slide${number}"/>`).join("")}</p:sldIdLst>${size}</p:presentation>`,
    "ppt/_rels/presentation.xml.rels": rels([
      ["rId1", "slideMaster", "slideMasters/slideMaster1.xml"],
      ...slides.map(({ number }): Rel => [`slide${number}`, "slide", `slides/slide${number}.xml`]),
    ]),
    "ppt/slideMasters/slideMaster1.xml": `<p:sldMaster ${NS}><p:cSld>${tree(
      shape('type="title"', "", { place: xfrm(838200, 365125, 10515600, 1325563) }) +
        shape('type="body" idx="1"', "", { place: xfrm(838200, 1825625, 10515600, 4351338) }) +
        shape('type="ftr" idx="3"', ""),
    )}</p:cSld><p:txStyles><p:titleStyle/><p:bodyStyle>${BULLETS}</p:bodyStyle></p:txStyles></p:sldMaster>`,
  };
  layouts.forEach((type, at) => {
    files[`ppt/slideLayouts/slideLayout${at + 1}.xml`] =
      `<p:sldLayout ${NS} type="${type}"><p:cSld>${tree(LAYOUTS[type] as string)}</p:cSld></p:sldLayout>`;
    files[`ppt/slideLayouts/_rels/slideLayout${at + 1}.xml.rels`] = rels([
      ["rId1", "slideMaster", "../slideMasters/slideMaster1.xml"],
    ]);
  });
  for (const { number, xml, rels: more = [], layout, notes } of slides) {
    files[`ppt/slides/slide${number}.xml`] = xml;
    files[`ppt/slides/_rels/slide${number}.xml.rels`] = rels([
      ...(layout
        ? [
            [
              "layout",
              "slideLayout",
              `../slideLayouts/slideLayout${layouts.indexOf(layout) + 1}.xml`,
            ] as Rel,
          ]
        : []),
      ...(notes === undefined
        ? []
        : [["notes", "notesSlide", `/ppt/notesSlides/notesSlide${number}.xml`] as Rel]),
      ...more,
    ]);
    if (notes !== undefined)
      files[`ppt/notesSlides/notesSlide${number}.xml`] =
        `<p:notes ${NS}><p:cSld>${tree(`${shape('type="sldImg"', "")}${shape('type="body" idx="1"', notes)}${shape('type="sldNum" idx="10"', para(run("7")))}`)}</p:cSld></p:notes>`;
  }
  return { ...files, ...extra };
}
/** A small presentation as PowerPoint writes it: parts out of order, most looks inherited. */
export const powerPointFile = () =>
  presentation(
    [
      {
        number: 3,
        layout: "title",
        xml: slideXml(
          shape('type="ctrTitle"', para(run("Harbour ") + run("map"))) +
            shape('type="subTitle" idx="1"', para(run("Spring plan"))),
        ),
        notes: para(run("Say hello")) + para("") + para(run("Then begin")),
      },
      {
        number: 1,
        layout: "obj",
        xml: slideXml(
          shape('type="title"', para(run("What we do"))) +
            shape(
              'idx="1"',
              para(run("Survey ") + run("every", '<a:rPr b="1" i="1"/>') + run(" pier")) +
                para(run("On foot"), '<a:pPr lvl="1"/>') +
                para(run("See "), "").replace(
                  "</a:p>",
                  `${run("the map", '<a:rPr><a:hlinkClick r:id="map"/></a:rPr>')}</a:p>`,
                ) +
                para(run("First"), '<a:pPr><a:buAutoNum type="arabicPeriod"/></a:pPr>') +
                para(run("Second"), '<a:pPr><a:buAutoNum type="arabicPeriod"/></a:pPr>') +
                para(run("Thank you"), "<a:pPr><a:buNone/></a:pPr>") +
                para(""),
            ) +
            shape('type="sldNum" idx="12"', para(run("2"))) +
            table([
              cell(para(run("Pier"))) + cell(para(run("Length"))),
              cell(para(run("North"))) + cell(para(run("90 m"))),
            ]) +
            `<mc:AlternateContent><mc:Choice Requires="cx1">${frame("http://schemas.microsoft.com/office/drawing/2014/chartex")}</mc:Choice><mc:Fallback>${shape(undefined, para(run("This chart isn't available")))}</mc:Fallback></mc:AlternateContent>`,
          {
            attrs: 'show="0"',
            after:
              '<p:transition><p:fade/></p:transition><p:timing><p:tnLst><p:par><p:cTn presetClass="entr"/></p:par></p:tnLst></p:timing>',
          },
        ),
        rels: [["map", "hyperlink", "https://example.org/map", true]],
      },
      {
        number: 2,
        layout: "obj",
        xml: slideXml(
          shape('type="title"', para(run("The pier"))) +
            shape('idx="1"', para(run("Built in 1902"))) +
            pic('r:embed="photo"', {
              alt: "A long pier",
              place: xfrm(6172200, 1825625, 5181600, 4351338),
            }),
        ),
        rels: [["photo", "image", "../media/image1.png"]],
      },
    ],
    { extra: { "ppt/media/image1.png": PNG } },
  );
