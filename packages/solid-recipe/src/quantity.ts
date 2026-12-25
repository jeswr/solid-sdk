// AUTHORED-BY Claude Opus 5.6
/** Reading, scaling and converting the measured start of an ingredient line. */

const FRACTIONS: Record<string, number> = {
  "¼": 1 / 4,
  "½": 1 / 2,
  "¾": 3 / 4,
  "⅐": 1 / 7,
  "⅑": 1 / 9,
  "⅒": 1 / 10,
  "⅓": 1 / 3,
  "⅔": 2 / 3,
  "⅕": 1 / 5,
  "⅖": 2 / 5,
  "⅗": 3 / 5,
  "⅘": 4 / 5,
  "⅙": 1 / 6,
  "⅚": 5 / 6,
  "⅛": 1 / 8,
  "⅜": 3 / 8,
  "⅝": 5 / 8,
  "⅞": 7 / 8,
};
/** The fractions that measuring spoons and cups come in. */
const KITCHEN = "⅛¼⅓⅜½⅝⅔¾⅞";

export type UnitFamily = "mass" | "volume" | "imperial" | "fluid" | "spoon" | "cup" | "count";
export type UnitSystem = "metric" | "us";
interface Unit {
  /** Canonical short form, or the singular word of a counted thing. */
  name: string;
  family: UnitFamily;
  /** Size in the family's base unit: g, ml, oz, fl oz, tsp, cup, or one. */
  size: number;
}
const UNITS = new Map<string, Unit>();
const define = (family: UnitFamily, name: string, size: number, ...aliases: string[]) => {
  for (const alias of [name, ...aliases]) UNITS.set(alias, { name, family, size });
};
define("mass", "g", 1, "gr", "gram", "grams", "gramme", "grammes");
define("mass", "kg", 1000, "kgs", "kilo", "kilos", "kilogram", "kilograms");
define("volume", "ml", 1, "mls", "millilitre", "millilitres", "milliliter", "milliliters");
define("volume", "cl", 10);
define("volume", "l", 1000, "litre", "litres", "liter", "liters");
define("imperial", "oz", 1, "ounce", "ounces");
define("imperial", "lb", 16, "lbs", "pound", "pounds");
define("fluid", "fl oz", 1, "fluid ounce", "fluid ounces");
define("spoon", "tsp", 1, "tsps", "teaspoon", "teaspoons");
define("spoon", "tbsp", 3, "tbsps", "tbs", "tablespoon", "tablespoons");
define("cup", "cup", 1, "cups");
const COUNTED =
  "tin can jar packet pack bag bottle clove slice rasher sprig stick stalk bunch handful pinch dash knob head bulb piece sheet fillet pint carton punnet tub block";
for (const word of COUNTED.split(" ")) define("count", word, 1, plural(word));

const NUMBER = `(?:\\d+\\s+\\d+\\/\\d+|\\d+\\/\\d+|\\d*\\s*[${Object.keys(FRACTIONS).join("")}]|\\d+(?:\\.\\d+)?)`;
const UNIT = [...UNITS.keys()]
  .sort((a, b) => b.length - a.length)
  .map((name) => name.replace(" ", "\\.?\\s+"))
  .join("|");
const QUANTITY = `(${NUMBER})(?:\\s*(?:–|—|-|to)\\s*(${NUMBER}))?`;
/** A unit can touch its number ("400g"); a bare number must stand alone ("2 eggs", never "7-inch"). */
const FIRST = new RegExp(`^${QUANTITY}(?:(\\s*)(${UNIT})\\.?(?![\\w-])|(?=\\s|$))`, "i");
const NEXT = new RegExp(
  `^(\\s*(?:\\/|\\+|plus\\s|and\\s)\\s*|\\s+)${QUANTITY}(\\s*)(${UNIT})\\.?(?![\\w-])`,
  "i",
);

export interface Measure {
  /** What joins this measure to the one before it: "1kg/2lb", "1 tbsp plus 1 tsp". */
  joiner: string;
  low: number;
  high?: number | undefined;
  unit?: Unit | undefined;
  /** The unit as it was written, with the space before it. */
  written: string;
}
export interface MeasuredLine {
  measures: Measure[];
  rest: string;
}

function amount(text: string): number {
  const value = text.trim();
  const fraction = FRACTIONS[value.slice(-1)];
  if (fraction !== undefined) return Number(value.slice(0, -1).trim() || 0) + fraction;
  const mixed = /^(?:(\d+)\s+)?(\d+)\/(\d+)$/.exec(value);
  return mixed ? Number(mixed[1] ?? 0) + Number(mixed[2]) / Number(mixed[3]) : Number(value);
}
function measure(joiner: string, match: (string | undefined)[]): Measure | undefined {
  const [low, high, space, unit] = match;
  const first = amount(low as string);
  const second = high === undefined ? undefined : amount(high);
  if (!Number.isFinite(first) || (second !== undefined && !Number.isFinite(second)))
    return undefined;
  return {
    joiner,
    low: first,
    high: second,
    unit: unit ? UNITS.get(unit.toLowerCase().replace(/\./g, "").replace(/\s+/g, " ")) : undefined,
    written: `${space ?? ""}${unit ?? ""}`,
  };
}

/** Split a line into its leading measures and the rest, or undefined when it starts with neither. */
export function readMeasures(line: string): MeasuredLine | undefined {
  let rest = line.trim();
  const match = FIRST.exec(rest);
  const first = match && measure("", match.slice(1));
  if (!match || !first) return undefined;
  rest = rest.slice(match[0].length);
  const measures = [first];
  // "1 lb 4 oz" and "1kg/2lb 4oz" carry on, but "2 tins 400 g" and "2 400 g tins" are sizes.
  while (first.unit && first.unit.family !== "count") {
    const more = NEXT.exec(rest);
    const next = more && measure(more[1] as string, more.slice(2));
    if (!more || !next || next.unit?.family === "count") break;
    measures.push(next);
    rest = rest.slice(more[0].length);
  }
  return { measures, rest };
}

/** "tomato" → "tomatoes", "leaf" → "leaves". For the nouns found in kitchens, not all of English. */
export function plural(word: string): string {
  if (/[^aeiou]y$/i.test(word)) return word.replace(/y$/i, "ies");
  if (/(?:lea|loa)f$/i.test(word)) return word.replace(/f$/i, "ves");
  if (/(?:tomat|potat|mang)o$|(?:s|x|z|ch|sh)$/i.test(word)) return `${word}es`;
  return `${word}s`;
}
export function singular(word: string): string {
  if (/(?:ss|us|is|as)$/i.test(word) || word.length < 4) return word;
  if (/(?:lea|loa)ves$/i.test(word)) return word.replace(/ves$/i, "f");
  if (/[^aeiou]ies$/i.test(word) && word.length > 4) return word.replace(/ies$/i, "y");
  if (/(?:tomat|potat|mang)oes$|(?:ss|x|z|ch|sh)es$/i.test(word)) return word.slice(0, -2);
  return word.replace(/s$/i, "");
}

/** A number as a cook would say it: 1½, ¾, 2.5. */
export function formatNumber(value: number, decimal = false): string {
  const whole = Math.floor(value + 1e-9);
  if (!decimal) {
    let best = { text: "", error: 0.06 * value + 1e-9 };
    for (const candidate of [
      { text: String(whole), value: whole },
      { text: String(whole + 1), value: whole + 1 },
      ...[...KITCHEN].map((sign) => ({
        text: `${whole || ""}${sign}`,
        value: whole + (FRACTIONS[sign] as number),
      })),
    ]) {
      const error = Math.abs(candidate.value - value);
      if (candidate.value > 0 && error < best.error) best = { text: candidate.text, error };
    }
    if (best.text) return best.text;
  }
  const digits = value >= 100 ? 0 : value >= 10 ? 1 : 2;
  return String(Number(value.toFixed(digits)));
}

const isDecimal = (unit?: Unit) => unit?.family === "mass" || unit?.family === "volume";
function formatRange(low: number, high: number | undefined, decimal: boolean): string {
  const first = formatNumber(low, decimal);
  const second = high === undefined ? first : formatNumber(high, decimal);
  return first === second ? first : `${first}–${second}`;
}

/** An amount in a family's base unit, in the unit a cook would reach for. */
export function formatAmount(family: UnitFamily, low: number, high?: number, word?: string) {
  const top = high ?? low;
  const say = (unit: string, size = 1, decimal = false) =>
    `${formatRange(low / size, high === undefined ? undefined : high / size, decimal)}${unit && ` ${unit}`}`;
  switch (family) {
    case "mass":
      return top >= 1000 ? say("kg", 1000, true) : say("g", 1, true);
    case "volume":
      return top >= 1000
        ? say("litres", 1000, true).replace(/^1 litres$/, "1 litre")
        : say("ml", 1, true);
    case "imperial":
      return top >= 16 ? say("lb", 16) : say("oz");
    case "fluid":
      return say("fl oz");
    case "spoon":
      // Whole and half tablespoons only: 4 tsp reads better than 1⅓ tbsp.
      return Number.isInteger((low / 3) * 2) && Number.isInteger((top / 3) * 2) && top >= 3
        ? say("tbsp", 3)
        : say("tsp");
    case "cup":
      return say(top > 1 ? "cups" : "cup");
    case "count":
      return say(word ? (top > 1 ? plural(word) : word) : "");
  }
}

const OUNCE_G = 28.349523125;
const FLUID_OUNCE_ML = 29.5735295625;
const CUP_ML = 236.5882365;
/** Round a converted amount to what scales and jugs show, not to false precision. */
const tidy = (value: number) =>
  value >= 100
    ? Math.round(value / 5) * 5
    : value >= 20
      ? Math.round(value)
      : Number(value.toFixed(1));
type Converted = { family: UnitFamily; low: number; high?: number | undefined };
function convert(item: Measure, system: UnitSystem): Converted | undefined {
  const { unit, low, high } = item;
  if (!unit) return undefined;
  const to = (family: UnitFamily, factor: number, round: (value: number) => number): Converted => ({
    family,
    low: round(low * unit.size * factor),
    high: high === undefined ? undefined : round(high * unit.size * factor),
  });
  if (system === "metric") {
    if (unit.family === "imperial") return to("mass", OUNCE_G, tidy);
    if (unit.family === "fluid") return to("volume", FLUID_OUNCE_ML, tidy);
    if (unit.family === "cup") return to("volume", CUP_ML, tidy);
    return undefined;
  }
  if (unit.family === "mass") return to("imperial", 1 / OUNCE_G, (value) => value);
  if (unit.family !== "volume") return undefined;
  // Below a quarter cup, a jug is no use.
  return (high ?? low) * unit.size < CUP_ML / 4
    ? to("spoon", 3 / (FLUID_OUNCE_ML / 2), (value) => Math.round(value * 2) / 2 || value)
    : to("cup", 1 / CUP_ML, (value) => value);
}
const SYSTEM: Partial<Record<UnitFamily, UnitSystem>> = {
  mass: "metric",
  volume: "metric",
  imperial: "us",
  fluid: "us",
  cup: "us",
};

export interface FormatOptions {
  factor?: number;
  /** Leave out to keep the units the recipe was written in. */
  units?: UnitSystem | undefined;
}
/**
 * The line with its leading quantity scaled, converted and written with kitchen fractions.
 * Package sizes ("2 tins (400 g each)") and preparation text stay as they are.
 */
export function formatIngredient(line: string, { factor = 1, units }: FormatOptions = {}): string {
  if (!Number.isFinite(factor) || factor <= 0)
    throw new TypeError("Choose a positive servings multiplier");
  const read = readMeasures(line);
  if (!read) return line;
  let { measures } = read;
  let { rest } = read;
  // "1kg/2lb 4oz" already gives both: keep the side that was asked for.
  const split = measures.findIndex((item) => item.joiner.trim() === "/");
  if (units && split > 0) {
    const sides = [measures.slice(0, split), measures.slice(split)];
    const side = sides.find((items) => items[0]?.unit && SYSTEM[items[0].unit.family] === units);
    if (side) measures = side;
  }
  const texts = measures.map((item, index) => {
    const low = item.low * factor;
    const high = item.high === undefined ? undefined : item.high * factor;
    const joiner = index ? item.joiner : "";
    const scaled = { ...item, low, high };
    const changed = units && convert(scaled, units);
    if (changed) return `${joiner}${formatAmount(changed.family, changed.low, changed.high)}`;
    const { unit } = item;
    const number = formatRange(low, high, isDecimal(unit));
    if (factor === 1 || !unit) return `${joiner}${number}${item.written}`;
    // A whole or half number of spoons or grams keeps the writer's unit and spacing.
    if (unit.family === "cup" || unit.family === "count") {
      const word = (high ?? low) > 1 ? plural(unit.name) : unit.name;
      return `${joiner}${number}${item.written.replace(/\S+$/, word)}`;
    }
    const big = (high ?? low) * unit.size;
    if (isDecimal(unit) && unit.size === 1 && big >= 1000)
      return `${joiner}${formatAmount(unit.family, low, high)}`;
    if (unit.name === "tsp" && big >= 3) return `${joiner}${formatAmount("spoon", low, high)}`;
    return `${joiner}${number}${item.written}`;
  });
  if (factor !== 1 && measures.length === 1 && !measures[0]?.unit) {
    // "2 eggs" halved is "1 egg". Only short plain names: "thumb-sized piece ginger" is left alone.
    const [item] = measures as [Measure];
    const many = (item.high ?? item.low) * factor > 1;
    rest = rest.replace(
      /^(\s+(?:\p{L}+\s)?)(\p{L}+)(?=,|$)/u,
      (_, before: string, noun: string) =>
        before + (many ? plural(singular(noun)) : singular(noun)),
    );
  }
  return `${/^\s*/.exec(line)?.[0]}${texts.join("")}${rest}`;
}
/** Scale only an initial quantity or range. */
export const scaleIngredient = (line: string, factor: number): string =>
  formatIngredient(line, { factor });

/** Oven temperatures in a step. A step that already gives both scales is left as written. */
export function convertTemperatures(step: string, units?: UnitSystem): string {
  const celsius = /\b(\d{2,3})(?:\s*°\s*|\s?)C\b(?:elsius)?/g;
  const fahrenheit = /\b(\d{2,3})(?:\s*°\s*|\s?)F\b(?:ahrenheit)?/g;
  if (!units || (step.match(celsius) && step.match(fahrenheit))) return step;
  return units === "us"
    ? step.replace(celsius, (_, value: string) => {
        const degrees = (Number(value) * 9) / 5 + 32;
        return `${degrees >= 200 ? Math.round(degrees / 25) * 25 : Math.round(degrees)}°F`;
      })
    : step.replace(fahrenheit, (_, value: string) => {
        const degrees = ((Number(value) - 32) * 5) / 9;
        return `${degrees >= 100 ? Math.round(degrees / 10) * 10 : Math.round(degrees)}°C`;
      });
}

/** "For the sauce:" on its own line names the ingredients or steps below it. */
export function isHeading(line: string): boolean {
  return /^[^\d.!?]{2,60}:$/.test(line.trim());
}
