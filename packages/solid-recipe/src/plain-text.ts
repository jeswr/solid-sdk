// AUTHORED-BY Claude Opus 5.6
/** Turning copied pages and typed notes into a recipe. Nothing here runs or renders the input. */
import { durationFromMinutes } from "./format.js";
import { type RecipeData, RecipeInputError, validateRecipe } from "./model.js";
import { readMeasures } from "./quantity.js";
import { findTimers } from "./timers.js";

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ndash: "–",
  mdash: "—",
  hellip: "…",
  rsquo: "’",
  lsquo: "‘",
  rdquo: "”",
  ldquo: "“",
  deg: "°",
  frac12: "½",
  frac14: "¼",
  frac34: "¾",
  frac13: "⅓",
  frac23: "⅔",
  times: "×",
  eacute: "é",
  egrave: "è",
  agrave: "à",
  ccedil: "ç",
  icirc: "î",
  ntilde: "ñ",
  uuml: "ü",
  ouml: "ö",
  auml: "ä",
  pound: "£",
};
export function decodeEntities(text: string): string {
  return text.replace(
    /&(?:#(\d{1,7})|#x([\da-f]{1,6})|([a-z]\w{1,9}));/gi,
    (whole, dec, hex, name) => {
      if (name)
        return ENTITIES[name as string] ?? ENTITIES[(name as string).toLowerCase()] ?? whole;
      const code = dec ? Number(dec) : Number.parseInt(hex as string, 16);
      return code > 31 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff)
        ? String.fromCodePoint(code)
        : " ";
    },
  );
}

const SKIPPED = new Set([
  "script",
  "style",
  "svg",
  "nav",
  "footer",
  "head",
  "noscript",
  "template",
]);
const INLINE = new Set([
  "a",
  "abbr",
  "b",
  "em",
  "i",
  "mark",
  "small",
  "span",
  "strong",
  "sub",
  "sup",
  "u",
  "wbr",
  "time",
  "data",
  "font",
  "label",
]);
/**
 * The readable text of a page, one block per line. Every search starts where the last one ended
 * or ends the work, so a hostile page takes no longer than any other of its size.
 */
export function htmlToText(html: string): string {
  let text = "";
  for (let at = 0; at < html.length; ) {
    const open = html.indexOf("<", at);
    if (open < 0) {
      text += html.slice(at);
      break;
    }
    text += html.slice(at, open);
    const start = html.slice(open, open + 40);
    if (!/^<[a-z!?/]/i.test(start)) {
      // A lone "<" in prose. Looking for its ">" would read the whole page again for each one.
      text += "<";
      at = open + 1;
      continue;
    }
    const comment = start.startsWith("<!--");
    const close = html.indexOf(comment ? "-->" : ">", open);
    if (close < 0) break;
    at = close + (comment ? 3 : 1);
    const tag = /^<(\/?)([a-z][\w-]*)/i.exec(start);
    if (!tag) continue;
    const name = (tag[2] as string).toLowerCase();
    if (SKIPPED.has(name) && !tag[1]) {
      const end = new RegExp(`</${name}(?![\\w-])`, "gi");
      end.lastIndex = at;
      const last = end.test(html) ? html.indexOf(">", end.lastIndex) : -1;
      if (last < 0) break;
      at = last + 1;
    } else if (!INLINE.has(name)) text += "\n";
  }
  return decodeEntities(text)
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join("\n");
}

const INGREDIENTS =
  /^(?:the )?ingredients?\b(?! substitut)[^.]{0,24}$|^(?:you(?:'|’)ll need|you will need|what you need)\s*:?$/i;
const METHOD =
  /^(?:(?:the )?(?:method|directions|instructions|preparation|steps|cooking instructions)|how to (?:make|cook|prepare)\b.{0,40}|what to do)\s*:?$/i;
const END =
  /^(?:(?:recipe |cook(?:'|’)?s )?(?:notes?|tips?)|nutrition\b.{0,40}|.{0,12}reviews?|(?:\d+ )?comments?|related\b.{0,30}|you (?:may|might) also like|more recipes.{0,30}|did you make this.{0,20}|share this.{0,20}|advertisement|equipment|leave a (?:reply|comment))\s*:?$/i;
const NOISE =
  /^(?:skip to .*|menu|search|log ?in|sign ?in|sign up|subscribe|home|recipes|print|save|share|jump to recipe|advertisement|pin|rate)$/i;
const BULLET = /^(?:[•·▢□☐◦‣*–—]|-(?=\s)|\[[ x]?\])\s*/;
const STEP = /^(?:step\s*)?\d{1,2}\s*(?:[.):](?!\d)\s*|$)|^step\s*\d{1,2}\s*/i;
const LABELS = [
  ["prepTime", /^(?:prep(?:aration)?)(?: time)?\b\s*[:-]?\s*/i],
  ["cookTime", /^cook(?:ing)?(?: time)?\b\s*[:-]?\s*/i],
  ["totalTime", /^(?:total(?: time)?|ready in|time)\b\s*[:-]?\s*/i],
  ["recipeYield", /^(?=(?:serves|makes)\b)|^(?:servings?|yields?|portions)\b\s*[:-]?\s*/i],
  ["author", /^(?:recipe )?by\s+/i],
] as const;

/** Whether the numbered steps go on after a line such as "Notes": what counts on from the step
 * before it is the method, and notes with numbers of their own start again at 1. */
function goesOn(lines: readonly string[], at: number): boolean {
  // A number by itself may be a rating or a count, unless the steps are numbered that way.
  const alone = /^(?:step\s*)?\d+$/i;
  const before = lines.slice(0, at).filter((line) => STEP.test(line));
  const bare = alone.test(before.at(-1) ?? "");
  const numbers = (part: readonly string[]) =>
    part.flatMap((line) => {
      const step = STEP.exec(line)?.[0];
      return step && (bare || !/^\d+$/.test(line)) ? [Number(step.match(/\d+/)?.[0])] : [];
    });
  const last = numbers(before).at(-1);
  if (last === undefined) return false;
  const after = numbers(lines.slice(at + 1));
  // Counting up from the notes' own numbers, or down from a higher one, isn't going on.
  const next = after.findIndex((number, i) => number === last + 1 && after[i - 1] !== last);
  const other = after.findIndex((number, i) => number > last + 1 && after[i - 1] !== number - 1);
  return next >= 0 && (other < 0 || next < other);
}

/**
 * Read a recipe someone typed or copied: a title, then ingredients and method under their
 * headings. Without headings, the lines that start with an amount are the ingredients.
 */
export function recipeFromText(source: string): RecipeData {
  const lines = source
    .slice(0, 500_000)
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter((line) => line && !NOISE.test(line))
    .slice(0, 5000);
  const strip = (line: string) => line.replace(BULLET, "").trim();
  // Copied pages often list the word in a menu first: use the heading that has amounts below it.
  const heads = lines.flatMap((line, index) => (INGREDIENTS.test(line) ? [index] : []));
  const amountsBelow = (index: number) => {
    const end = lines.findIndex(
      (line, next) => next > index && (METHOD.test(line) || INGREDIENTS.test(line)),
    );
    return lines
      .slice(index + 1, end < 0 ? undefined : end)
      .filter((line) => readMeasures(strip(line))).length;
  };
  let start = -1;
  let most = -1;
  for (const index of heads) {
    const amounts = amountsBelow(index);
    if (amounts > most) [start, most] = [index, amounts];
  }
  let from = start + 1;
  if (start < 0) {
    start = lines.findIndex(
      (line, index) => index > 0 && readMeasures(strip(line)) && !STEP.test(line),
    );
    from = start;
  }
  let method = lines.findIndex((line, index) => index > start && METHOD.test(line));
  let steps = method + 1;
  if (method < 0 && start >= 0 && !heads.length) {
    // No headings at all: the method starts at the first line that is a sentence.
    method = lines.findIndex(
      (line, index) =>
        index > start && !readMeasures(strip(line)) && (STEP.test(line) || line.length > 45),
    );
    steps = method;
  }
  if (start < 0 && method < 0)
    throw new RecipeInputError(
      "Couldn't find the ingredients or the method. Put “Ingredients” and “Method” on their own lines above each part.",
    );
  const section = (first: number, last: number) => {
    const part = lines.slice(first, last < 0 ? undefined : last);
    const end = part.findIndex((line, index) => END.test(line) && !goesOn(part, index));
    return end < 0 ? part : part.slice(0, end);
  };
  const top = lines.slice(0, start >= 0 ? start : method);
  const data: RecipeData = {
    name: "",
    ingredients: start < 0 ? [] : section(from, method).map(strip).filter(Boolean),
    instructions:
      method < 0
        ? []
        : section(steps, -1)
            .map((line) => strip(line.replace(STEP, "")))
            .filter(Boolean),
    keywords: [],
    favourite: false,
  };
  const prose: string[] = [];
  for (let index = 0; index < top.length; index++) {
    const line = top[index] as string;
    const label = index > 0 ? LABELS.find(([, pattern]) => pattern.test(line)) : undefined;
    if (!label || line.length > 60) {
      prose.push(line);
      continue;
    }
    const [key, pattern] = label;
    // The value may follow on the next line, as it does when copied from a page.
    const text = line.replace(pattern, "") || (top[++index] ?? "");
    if (key === "recipeYield" || key === "author") data[key] = text;
    else {
      const seconds = findTimers(text.slice(0, 200))[0]?.seconds;
      if (seconds) data[key] = durationFromMinutes(seconds / 60);
    }
  }
  data.name = (prose[0] ?? "").replace(/^#+\s*/, "").slice(0, 200) || "Untitled recipe";
  data.description = prose.slice(1).find((line) => line.length > 30);
  validateRecipe(data);
  return data;
}
