// AUTHORED-BY Codex
import {
  colour,
  fontFamily,
  fontSize,
  lineHeight,
  paragraphSpace,
  textAlignment,
  textColour,
} from "../editor/styles";
import { WORD } from "./docx-xml";

const direct = (element: Element | null | undefined, name: string) =>
  Array.from(element?.children ?? []).find(
    (child) => child.namespaceURI === WORD && child.localName === name,
  );
const value = (element: Element | undefined, key = "val") => element?.getAttributeNS(WORD, key);
const ALIGNMENTS: Record<string, string> = {
  start: "left",
  left: "left",
  center: "center",
  right: "right",
  end: "right",
  both: "justify",
  distribute: "justify",
};

/** Formatting a style can switch on, which mammoth reads only from the run itself. */
const TOGGLES = ["b", "i", "u", "strike", "caps", "vertAlign"];
/** Paragraph styles whose look the editor's own blocks already carry. */
const BLOCK_STYLE =
  /^(?:heading|title$|(?:intense )?quote$|code$|caption$|suite |horizontal rule$|list continuation|indented$|task )/i;
/** Word's highlighter colours, other than the yellow that is the editor's own highlight. */
const HIGHLIGHTS: Record<string, string> = {
  green: "00ff00",
  cyan: "00ffff",
  magenta: "ff00ff",
  blue: "0000ff",
  red: "ff0000",
  darkBlue: "000080",
  darkCyan: "008080",
  darkGreen: "008000",
  darkMagenta: "800080",
  darkRed: "800000",
  darkYellow: "808000",
  darkGray: "808080",
  lightGray: "c0c0c0",
  black: "000000",
};

/** Read native Word properties before Mammoth drops colour, shading and spacing. */
export function docxStyles(document: Document, definitions: Document) {
  const styles = new Map<string, Element>();
  const paragraphStyles = new Map<string, Element>();
  for (const style of definitions.getElementsByTagNameNS(WORD, "style")) {
    const id = value(style, "styleId");
    if (id && !styles.has(id)) styles.set(id, style);
    if (id && value(style, "type") === "paragraph" && !paragraphStyles.has(id))
      paragraphStyles.set(id, style);
  }
  const inherited = (
    id: string | null | undefined,
    kind: string,
    seen = new Set<string>(),
  ): Element[] => {
    if (!id || seen.has(id)) return [];
    seen.add(id);
    const style = styles.get(id);
    if (!style) return [];
    const properties = direct(style, kind);
    return [
      ...inherited(value(direct(style, "basedOn")), kind, seen),
      ...(properties ? [properties] : []),
    ];
  };
  function css(properties: Element[], paragraph: boolean) {
    const result = new Map<string, string>();
    const set = (name: string, safe: string | null) => {
      if (safe) result.set(name, safe);
    };
    for (const props of properties) {
      if (paragraph) {
        const spacing = direct(props, "spacing");
        if (value(spacing, "lineRule") !== "exact" && value(spacing, "lineRule") !== "atLeast") {
          const line = value(spacing, "line");
          if (line) set("line-height", lineHeight(String(Number(line) / 240)));
        }
        for (const [word, property] of [
          ["before", "margin-top"],
          ["after", "margin-bottom"],
        ]) {
          const space = value(spacing, word);
          if (space) set(property as string, paragraphSpace(`${Number(space) / 20}pt`));
        }
        const alignment = value(direct(props, "jc"));
        if (alignment) set("text-align", textAlignment(ALIGNMENTS[alignment]));
      } else {
        set("font-family", fontFamily(value(direct(props, "rFonts"), "ascii")));
        const size = value(direct(props, "sz"));
        if (size) set("font-size", fontSize(`${Number(size) / 2}pt`));
        const ink = value(direct(props, "color"));
        // Explicit black or "auto" resets an inherited colour to the default ink.
        if (ink) {
          const safe = textColour(`#${ink}`);
          if (safe) result.set("color", safe);
          else if (ink === "auto" || colour(`#${ink}`)) result.delete("color");
        }
        const fill = value(direct(props, "shd"), "fill");
        if (fill) set("background-color", colour(`#${fill}`));
        const marker = HIGHLIGHTS[value(direct(props, "highlight")) ?? ""];
        if (marker) set("background-color", colour(`#${marker}`));
      }
    }
    return [...result].map(([name, safe]) => `${name}: ${safe}`).join("; ");
  }
  const paragraph = (element: Element) => {
    const props = direct(element, "pPr");
    return css(
      [...inherited(value(direct(props, "pStyle")), "pPr"), ...(props ? [props] : [])],
      true,
    );
  };
  /** The name a paragraph style is recognised by: its own, or the heading it builds on. */
  const styleName = (id: string | null | undefined) => {
    const own = direct(paragraphStyles.get(id ?? ""), "name");
    if (BLOCK_STYLE.test(value(own) ?? "")) return own;
    const seen = new Set<string>();
    for (let next = id ?? null; next && !seen.has(next); ) {
      seen.add(next);
      const name = direct(paragraphStyles.get(next), "name");
      if (/^heading \d$/i.test(value(name) ?? "")) return name;
      next = value(direct(paragraphStyles.get(next), "basedOn")) ?? null;
    }
    return own;
  };
  const runs = new Map<string, { styleId: string | null; css: string }>();
  const prefix = `SuiteRun${crypto.randomUUID()}`;
  // A snapshot: this loop edits both documents, and a live list is searched again after each edit.
  for (const run of Array.from(document.getElementsByTagNameNS(WORD, "r"))) {
    let props = direct(run, "rPr");
    if (!props) {
      props = document.createElementNS(WORD, "w:rPr");
      run.prepend(props);
    }
    let reference = direct(props, "rStyle");
    const styleId = value(reference) ?? null;
    const name = direct(styles.get(styleId ?? ""), "name");
    const paragraphProps = direct(run.closest("p"), "pPr");
    // Code runs and code blocks carry their own font and shading through the code mark/node;
    // reading those as text styles would add a spurious highlight to every code span. The
    // import style map recognises inline code by its style name, so match the name here.
    if (value(name) === "Inline Code" || value(direct(paragraphProps, "pStyle")) === "Code")
      continue;
    const paragraphStyle = value(direct(paragraphProps, "pStyle"));
    const looks = [
      ...(BLOCK_STYLE.test(value(styleName(paragraphStyle)) ?? "")
        ? []
        : inherited(paragraphStyle, "rPr")),
      ...(styleId === "Hyperlink" ? [] : inherited(styleId, "rPr")),
    ];
    for (const toggle of TOGGLES) {
      const set = looks.map((look) => direct(look, toggle)).findLast(Boolean);
      if (set && !direct(props, toggle)) props.append(document.importNode(set, true));
    }
    // Paragraph styles (headings, titles) and the Hyperlink character style are carried by the
    // block type and link mark; only the run's own formatting and other character styles become text styles.
    const safe = css([...(styleId === "Hyperlink" ? [] : inherited(styleId, "rPr")), props], false);
    if (HIGHLIGHTS[value(direct(props, "highlight")) ?? ""]) direct(props, "highlight")?.remove();
    if (!safe) continue;
    const id = `${prefix}${runs.size}`;
    runs.set(id, { styleId, css: safe });
    if (!reference) {
      reference = document.createElementNS(WORD, "w:rStyle");
      props.prepend(reference);
    }
    reference.setAttributeNS(WORD, "w:val", id);
    const alias = definitions.createElementNS(WORD, "w:style");
    alias.setAttributeNS(WORD, "w:type", "character");
    alias.setAttributeNS(WORD, "w:styleId", id);
    // Keep the style name: name-based import rules (hyperlinks, task markers) still apply.
    if (name) alias.append(name.cloneNode(true));
    definitions.documentElement.append(alias);
  }
  return { paragraph, runs, styleName };
}
