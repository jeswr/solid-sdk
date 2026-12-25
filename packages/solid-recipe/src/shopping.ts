// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
import {
  formatAmount,
  isHeading,
  plural,
  readMeasures,
  singular,
  type UnitFamily,
} from "./quantity.js";

/** The parts of a shop, in the order most people walk them. */
export const AISLES = [
  "Fruit and vegetables",
  "Meat and fish",
  "Dairy and eggs",
  "Bakery",
  "Tins, jars and dry goods",
  "Herbs, spices and oils",
  "Everything else",
] as const;
export type Aisle = (typeof AISLES)[number];

export interface ShoppingSource {
  /** The recipe this line is for. */
  from: string;
  line: string;
  factor?: number;
}
export interface ShoppingItem {
  /** Stable while the item and its amount stay the same, so a tick does not outlive a change. */
  key: string;
  name: string;
  /** "900 g", "2 tbsp + 100 ml", or empty when no recipe gives an amount. */
  amount: string;
  aisle: Aisle;
  from: string[];
}

// Ordered: "tomato purée" is a jar, "coconut milk" is a tin, "black pepper" is a spice.
const KEYWORDS: readonly (readonly [Aisle, RegExp])[] = [
  [
    "Tins, jars and dry goods",
    /\b(tins?|cans?|jars?|canned|tinned|dried (?:fruit|apricot|cranberr|mushroom|yeast)|stock|passata|pur[eé]e|paste|chopped tomato|plum tomato|coconut milk|coconut cream|(?:butter|kidney|black|cannellini|haricot|borlotti|baked|pinto) bean|chickpea|lentil|peanut butter|jam|honey|syrup|ketchup|mustard|mayonnaise|pesto|olive(?![\s-]+oils?\b)|caper|cornflour|flour|sugar|yeast|baking powder|bicarbonate|baking soda|cocoa|chocolate|raisin|sultana|oats?|rice|pasta|spaghetti|penne|macaroni|lasagne|noodles?|couscous|quinoa|bulgur|breadcrumb|cereal|almond|walnut|pecan|cashew|peanut|pistachio|hazelnut|pine nut|seeds?|tahini|coffee|tea|wine|gelatine|desiccated)(?:e?s)?\b/,
  ],
  [
    "Herbs, spices and oils",
    /\b(oils?|vinegar|soy sauce|fish sauce|worcestershire|sriracha|sauce|salt|black pepper|white pepper|peppercorn|ground pepper|pepper$|cumin|paprika|turmeric|cinnamon|nutmeg|cloves$|cardamom|chilli (?:flakes|powder)|chili (?:flakes|powder)|curry powder|garam masala|dried \w+|bay lea|oregano|vanilla|spice|seasoning|ground (?:coriander|ginger|cumin|almond)|coriander seed|mustard seed|five.spice)\w*\b/,
  ],
  [
    "Bakery",
    /\b(bread|sourdough|baguette|ciabatta|rolls?|buns?|pitt?a|naan|tortilla|wraps?|bagel|brioche|croissant|focaccia|flatbread)s?\b/,
  ],
  [
    "Meat and fish",
    /\b(chicken|beef|pork|lamb|turkey|duck|bacon|ham|sausage|chorizo|pancetta|prosciutto|mince|steak|salmon|tuna|cod|haddock|prawn|shrimp|mackerel|trout|mussel|anchov|squid|fish)\w*\b/,
  ],
  [
    "Dairy and eggs",
    /\b(milk|butter|cream|cheese|cheddar|parmesan|mozzarella|feta|ricotta|halloumi|mascarpone|yogh?urt|cr[eè]me fra[iî]che|eggs?|tofu|ghee)\b/,
  ],
  [
    "Fruit and vegetables",
    /\b(onion|shallot|garlic|leek|potato|carrot|celery|celeriac|courgette|zucchini|aubergine|eggplant|pepper|cucumber|tomato|lettuce|salad|spinach|kale|cabbage|chard|rocket|broccoli|cauliflower|bean|pea|sprout|asparagus|mushroom|pumpkin|squash|sweetcorn|corn|beetroot|radish|parsnip|turnip|swede|fennel|avocado|chilli|chili|ginger|lemon|lime|orange|apple|pear|banana|berr|blueberr|raspberr|strawberr|blackberr|grape|cherr|peach|plum|mango|pineapple|melon|rhubarb|fig|date|pomegranate|basil|parsley|coriander|cilantro|mint|thyme|rosemary|sage|dill|chive|tarragon|herb|pak choi|lemongrass)\w*\b/,
  ],
];
export function aisleOf(name: string): Aisle {
  const text = name.toLowerCase();
  return KEYWORDS.find(([, words]) => words.test(text))?.[0] ?? "Everything else";
}

const SIZES =
  "fresh|freshly|finely|roughly|thinly|coarsely|small|medium|medium-sized|large|big|ripe|heaped|level|good-quality|free-range";
/** What to buy: without the size, the preparation and the parts only the cook needs. */
function shoppingName(rest: string): string {
  let name = rest
    .replace(/\([^)]*\)/g, " ")
    .replace(/,.*$/, "")
    .replace(
      /\s+(?:to (?:serve|taste|garnish|finish)|for (?:serving|dusting|greasing|frying|garnish\w*|brushing|the \w+)|plus (?:extra|more).*|or to taste)\b.*$/i,
      "",
    )
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^(?:of|a pinch of|a handful of|a splash of|a drizzle of|a knob of|some)\s+/i, "");
  // "finely chopped onion" is an onion; "chopped tomatoes" come in a tin, so they stay.
  name = name.replace(
    /^(?:finely|roughly|thinly|coarsely|freshly)\s+(?:\w+ed|ground)\s+/i,
    (words) => (/ground/i.test(words) ? "ground " : ""),
  );
  for (let previous = ""; previous !== name; ) {
    previous = name;
    name = name.replace(new RegExp(`^(?:${SIZES})\\s+`, "i"), "");
  }
  return name;
}
const words = (name: string, change: (word: string) => string) =>
  name.replace(/[^\s]+$/, (last) => change(last));

interface Amount {
  family: UnitFamily;
  low: number;
  word?: string | undefined;
}
/** Longer than any ingredient. What follows is a pasted page, which the patterns here are slow on. */
const LONGEST = 500;
function read(whole: string): { name: string; amounts: Amount[]; size?: string | undefined } {
  const line = whole.slice(0, LONGEST);
  const measured = readMeasures(line);
  if (!measured) return { name: shoppingName(line), amounts: [] };
  // "2 x 400g tins chopped tomatoes": two of a given size.
  const [first] = measured.measures;
  const times = /^\s*(?:x|×)\s*/i.exec(measured.rest);
  if (times && first && !first.unit) {
    const inner = readMeasures(measured.rest.slice(times[0].length));
    const unit = inner?.measures[0]?.unit;
    if (inner && unit) {
      const box = /^\s*(tins?|cans?|jars?|packets?|packs?|bags?|bottles?)\b\s*/i.exec(inner.rest);
      const word = `${formatAmount(unit.family, (inner.measures[0]?.low ?? 1) * unit.size)}${box ? ` ${singular((box[1] as string).toLowerCase())}` : ""}`;
      return {
        name: shoppingName(inner.rest.slice(box?.[0].length ?? 0)),
        amounts: [{ family: "count", low: first.high ?? first.low, word }],
      };
    }
  }
  const amounts: Amount[] = [];
  for (const item of measured.measures) {
    if (item.joiner.trim() === "/") break; // The same amount again, in other units.
    amounts.push({
      family: item.unit?.family ?? "count",
      // Shop for the top of a range.
      low: (item.high ?? item.low) * (item.unit?.size ?? 1),
      word: item.unit?.family === "count" ? item.unit.name : undefined,
    });
  }
  // "1 (400 g) tin beans" and "1 14-ounce can" put the size before the container.
  const box = /^\s*\([^)]*\)\s*(tins?|cans?|jars?|packets?|packs?|bags?)\b/i.exec(measured.rest);
  if (box && amounts[0] && !first?.unit)
    amounts[0].word = singular((box[1] as string).toLowerCase());
  return {
    name: shoppingName(box ? measured.rest.slice(box[0].length) : measured.rest),
    amounts,
  };
}
const NOT_SHOPPING =
  /^(?:(?:cold|warm|hot|boiling|iced|just-boiled|tap) )?water$|^ice(?: cubes)?$/i;
/** A pinch of this and a dash of that never add up to an amount worth writing down. */
const TRACE = new Set(["pinch", "dash"]);

/**
 * One line per thing to buy, across every recipe. Amounts are added when their units match
 * (g with kg, tsp with tbsp, tins with tins); otherwise both are kept: "2 tbsp + 100 ml".
 */
export function shoppingList(sources: readonly ShoppingSource[]): ShoppingItem[] {
  const items = new Map<
    string,
    { name: string; plural?: string; totals: Map<string, Amount>; from: Set<string> }
  >();
  for (const { line, from, factor = 1 } of sources) {
    if (!line.trim() || isHeading(line)) continue;
    const { name, amounts } = read(line);
    if (!name || NOT_SHOPPING.test(name)) continue;
    const id = words(name.toLowerCase(), singular);
    let item = items.get(id);
    if (!item) {
      item = { name, totals: new Map(), from: new Set() };
      items.set(id, item);
    }
    if (words(name, singular) !== name) item.plural ??= name;
    item.from.add(from);
    for (const amount of amounts) {
      if (amount.word && TRACE.has(amount.word)) continue;
      const total = `${amount.family}:${amount.word ?? ""}`;
      item.totals.set(total, {
        ...amount,
        low: (item.totals.get(total)?.low ?? 0) + amount.low * factor,
      });
    }
  }
  return [...items]
    .map(([id, { name, plural: many, totals, from }]) => {
      const amounts = [...totals.values()];
      const amount = amounts
        .map(({ family, low, word }) =>
          word && /^\d/.test(word)
            ? `${formatAmount("count", low)} × ${word}`
            : formatAmount(family, low, undefined, word),
        )
        .join(" + ");
      const loose = amounts.find((entry) => entry.family === "count" && !entry.word);
      const label = many ?? (loose && loose.low > 1 ? words(name, (word) => plural(word)) : name);
      return {
        key: `${id}|${amount}`,
        name: loose && loose.low <= 1 && amounts.length === 1 ? words(label, singular) : label,
        amount,
        aisle: aisleOf(
          `${label}${amounts.some((entry) => /tin|can|jar/.test(entry.word ?? "")) ? " tin" : ""}`,
        ),
        from: [...from],
      };
    })
    .sort(
      (a, b) => AISLES.indexOf(a.aisle) - AISLES.indexOf(b.aisle) || a.name.localeCompare(b.name),
    );
}

/** "2 tbsp olive oil", ready to copy or to become a task. */
export function shoppingLine({ name, amount }: Pick<ShoppingItem, "name" | "amount">): string {
  return amount ? `${amount} ${name}` : name;
}

/** The ingredient lines a step mentions, so a cook need not look away to find the amount. */
export function ingredientsInStep(step: string, ingredients: readonly string[]): number[] {
  const text = ` ${step
    .toLowerCase()
    .replace(/[^\p{L}\s]/gu, " ")
    .split(/\s+/)
    .map(singular)
    .join(" ")} `;
  return ingredients.flatMap((line, index) => {
    if (isHeading(line)) return [];
    const name = read(line)
      .name.toLowerCase()
      .replace(/[^\p{L}\s]/gu, " ");
    const parts = name
      .split(/\s+/)
      .map(singular)
      .filter((word) => word.length > 2);
    const noun = parts.at(-1);
    if (!noun) return [];
    // The whole name, or the word that says what it is: "beans" for "butter beans".
    return text.includes(` ${parts.join(" ")} `) || text.includes(` ${noun} `) ? [index] : [];
  });
}
