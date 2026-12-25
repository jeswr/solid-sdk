// AUTHORED-BY Claude Opus 5.6
/**
 * The few inline styles formatted mail keeps. Each declaration is written again from a value that
 * matches its whole pattern. No pattern admits a function other than rgb() and rgba(), nor a
 * quote, an escape, a comment or a custom property, so no style can load anything or leave its box.
 */
const LENGTH = String.raw`\d{1,4}(?:\.\d{1,3})?(?:px|pt|em|rem|%)?`;
const CHANNEL = String.raw`\d{1,3}(?:\.\d{1,3})?%?`;
const COLOUR = String.raw`(?:#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})|[a-z]{3,20}|rgba?\(${CHANNEL}(?:, ?${CHANNEL}){2}(?:, ?(?:0|1|0?\.\d{1,4}))?\))`;
const EDGE = String.raw`(?:\d{1,2}(?:\.\d{1,2})?(?:px|pt)?|none|solid|dashed|dotted|double|thin|medium|thick|${COLOUR})`;
const whole = (pattern: string) => new RegExp(`^(?:${pattern})$`);

const colour = whole(COLOUR);
const padding = whole(LENGTH);
const border = whole(`${EDGE}(?: ${EDGE}){0,2}`);
const SIDES = ["", "-top", "-right", "-bottom", "-left"];
const VALUES = new Map<string, RegExp>([
  ["color", colour],
  ["background-color", colour],
  ["font-weight", whole("normal|bold|bolder|lighter|[1-9]00")],
  [
    "font-size",
    whole(
      String.raw`\d{1,2}(?:\.\d{1,3})?(?:px|pt|em|rem)|\d{1,3}%|(?:x{1,2}-)?(?:small|large)|medium|smaller|larger`,
    ),
  ],
  ["font-style", whole("normal|italic|oblique")],
  ["text-align", whole("left|right|center|justify|start|end")],
  ["width", whole(`${LENGTH}|auto`)],
  ...SIDES.map(
    (side) => [`padding${side}`, side ? padding : whole(`${LENGTH}(?: ${LENGTH}){0,3}`)] as const,
  ),
  ...SIDES.map((side) => [`border${side}`, border] as const),
]);
/** Longer than any real style attribute; the rest of a message still shows. */
const MAX_STYLE = 4096;

/** The safe declarations of a `style` attribute, or undefined when none is left. */
export function safeStyle(value: string | undefined): string | undefined {
  if (!value || value.length > MAX_STYLE) return undefined;
  const kept = value.split(";").flatMap((declaration) => {
    const colon = declaration.indexOf(":");
    const name = declaration.slice(0, Math.max(0, colon)).trim().toLowerCase();
    const text = declaration
      .slice(colon + 1)
      .replace(/!\s*important\s*$/i, "")
      .trim()
      .replace(/\s+/g, " ")
      .toLowerCase();
    // The shorthand is how most mail sets a plain colour; with anything more it is left out.
    const property = name === "background" ? "background-color" : name;
    return VALUES.get(property)?.test(text) ? [`${property}:${text}`] : [];
  });
  return kept.length ? kept.join(";") : undefined;
}

const SIZE = /^\d{1,4}%?$/;
const LAYOUT = new Map<string, RegExp>([
  ["width", SIZE],
  ["height", SIZE],
  ["border", /^\d{1,2}$/],
  ["cellpadding", /^\d{1,3}$/],
  ["cellspacing", /^\d{1,3}$/],
  ["align", /^(?:left|right|center|justify)$/i],
  ["valign", /^(?:top|middle|bottom|baseline)$/i],
  ["bgcolor", /^#?[\da-z]{3,20}$/i],
]);
/** The older attributes that lay out tables, which mail still relies on. */
export const LAYOUT_ATTRIBUTES = [...LAYOUT.keys()];
export function safeLayout(attributes: Record<string, string>): Record<string, string> {
  return Object.fromEntries(
    LAYOUT_ATTRIBUTES.flatMap((name) => {
      const value = attributes[name]?.trim();
      return value && LAYOUT.get(name)?.test(value) ? [[name, value]] : [];
    }),
  );
}
