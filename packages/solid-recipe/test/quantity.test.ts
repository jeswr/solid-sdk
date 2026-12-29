// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
import { describe, expect, it } from "vitest";
import {
  aisleOf,
  convertTemperatures,
  findTimers,
  formatIngredient,
  formatNumber,
  formatSeconds,
  ingredientsInStep,
  isHeading,
  parseYield,
  shoppingLine,
  shoppingList,
} from "../src/index.js";

describe("quantities", () => {
  it.each([
    ["1 1/2 cups rolled oats", { factor: 1 }, "1½ cups rolled oats"],
    ["1kg/2lb 4oz chicken", { factor: 2 }, "2kg/4lb 8oz chicken"],
    ["1kg/2lb 4oz chicken", { units: "metric" }, "1kg chicken"],
    ["1kg/2lb 4oz chicken", { units: "us" }, "2lb 4oz chicken"],
    ["500 g potatoes", { factor: 3 }, "1.5 kg potatoes"],
    ["100 g flour", { factor: 1 / 3 }, "33.3 g flour"],
    ["1 tsp salt", { factor: 6 }, "2 tbsp salt"],
    ["1 tin beans", { factor: 2 }, "2 tins beans"],
    ["1 pint milk", { factor: 2 }, "2 pints milk"],
    ["2 punnets strawberries", { factor: 0.5 }, "1 punnet strawberries"],
    ["1 onion, finely chopped", { factor: 2 }, "2 onions, finely chopped"],
    ["2 spring onions", { factor: 0.5 }, "1 spring onion"],
    ["1 thumb-sized piece ginger", { factor: 2 }, "2 thumb-sized piece ginger"],
    ["7-inch pastry case", { factor: 2 }, "7-inch pastry case"],
    ["1 tbsp plus 1 tsp oil", { factor: 2 }, "2 tbsp plus 2 tsp oil"],
    ["8 oz cheese", { units: "metric" }, "225 g cheese"],
    ["1 cup milk", { units: "metric" }, "235 ml milk"],
    ["2 fl oz cream", { units: "metric" }, "59 ml cream"],
    ["200 g butter", { units: "us" }, "7 oz butter"],
    ["500 ml stock", { units: "us" }, "2⅛ cups stock"],
    ["30 ml vinegar", { units: "us" }, "2 tbsp vinegar"],
    ["2 tbsp oil", { units: "metric" }, "2 tbsp oil"],
    ["2 eggs", { units: "us" }, "2 eggs"],
    ["To taste", { factor: 2, units: "us" }, "To taste"],
  ] as const)("%s with %o is %s", (line, options, result) =>
    expect(formatIngredient(line, options)).toBe(result));
  it("writes numbers the way a cook says them", () => {
    expect([1.25, 0.333, 1.2, 4.99, 0.1].map((value) => formatNumber(value))).toEqual([
      "1¼",
      "⅓",
      "1¼",
      "5",
      "0.1",
    ]);
  });
  it("converts oven temperatures unless both are given", () => {
    expect(convertTemperatures("Heat to 200°C (180C fan).", "us")).toBe(
      "Heat to 400°F (350°F fan).",
    );
    expect(convertTemperatures("Bake at 350 °F", "metric")).toBe("Bake at 180°C");
    expect(convertTemperatures("Heat to 200C/400F", "us")).toBe("Heat to 200C/400F");
    expect(convertTemperatures("Cook to 70°C", "us")).toBe("Cook to 158°F");
    expect(convertTemperatures("Cook to 160F", "metric")).toBe("Cook to 71°C");
    expect(convertTemperatures("Heat to 200°C")).toBe("Heat to 200°C");
  });
  it("recognises the lines that name a part of the recipe", () => {
    expect(
      ["For the sauce:", "Topping:", "2 eggs:", "Mix well. Then:", "Salt"].map(isHeading),
    ).toEqual([true, true, false, false, false]);
  });
});

describe("yields", () => {
  it.each([
    ["4 servings", 4, 6, "6 servings"],
    ["Serves 4", 4, 1, "1 serving"],
    ["4", 4, 2, "2 servings"],
    ["Serves 4 people", 4, 5, "5 servings"],
    ["Makes 12 muffins", 12, 1, "1 muffin"],
    ["8 pancakes", 8, 16, "16 pancakes"],
    ["Serves 4-6", 4, 4, "4 to 6 servings"],
    ["2 large loaves", 2, 3, "3 large loaves"],
  ])("%s", (text, count, next, label) => {
    const found = parseYield(text);
    expect(found?.count).toBe(count);
    expect(found?.label(next)).toBe(label);
  });
  it.each([undefined, "", "a crowd", "0 servings", "1/2 loaf"])("does not guess at %s", (text) =>
    expect(parseYield(text)).toBeUndefined());
});

describe("step timers", () => {
  it.each([
    ["Add the onion and cook gently for 8 minutes.", [["8 min", 480, "Cook"]]],
    [
      "Simmer for 20-25 mins. Rest for 1 hour.",
      [
        ["20 to 25 min", 1200, "Simmer"],
        ["1 hr", 3600, "Rest"],
      ],
    ],
    ["Bake for 1 hr and 15 minutes", [["1 hr 15 min", 4500, "Bake"]]],
    [
      "Prove for 1½ hours, then half an hour more",
      [
        ["1 hr 30 min", 5400, "Prove"],
        ["30 min", 1800, "Prove"],
      ],
    ],
    ["Leave for an hour and a half", [["1 hr 30 min", 5400, "Leave"]]],
    ["Chill for 1/2 an hour", [["30 min", 1800, "Chill"]]],
    ["Fry for two minutes on each side, two minutes", [["2 min", 120, "Fry"]]],
    ["Microwave for 45 seconds", [["45 sec", 45, "Microwave"]]],
    [
      "After 50 minutes to 1 hour",
      [
        ["50 min", 3000, undefined],
        ["1 hr", 3600, undefined],
      ],
    ],
    ["Whisk for 1 to 2 hours", [["1 to 2 hr", 3600, "Whisk"]]],
    ["Cook the noodles, then rinse under cold water. Halve 400 g potatoes.", []],
    ["Soak for 48 hours", []],
  ])("%s", (step, expected) =>
    expect(findTimers(step as string).map((t) => [t.duration, t.seconds, t.action])).toEqual(
      expected,
    ));
  it("formats seconds", () => expect(formatSeconds(0)).toBe("0 sec"));
});

describe("shopping list", () => {
  const list = (...lines: (string | [string, number])[]) =>
    shoppingList(
      lines.map((entry, index) =>
        typeof entry === "string"
          ? { line: entry, from: `R${index}` }
          : { line: entry[0], factor: entry[1], from: `R${index}` },
      ),
    ).map(shoppingLine);
  it.each([
    [["400 g flour", "1 kg flour"], ["1.4 kg flour"]],
    [["2 tbsp olive oil", ["2 tbsp olive oil", 2]], ["6 tbsp olive oil"]],
    [["1 tsp salt", "1 tbsp salt"], ["4 tsp salt"]],
    [["1 onion, finely chopped", "2 large onions", "1 finely chopped onion"], ["4 onions"]],
    [["1/2 lemon", "1 lemon"], ["1½ lemons"]],
    [["½ lemon"], ["½ lemon"]],
    [["2 tins butter beans, drained", "1 tin butter beans"], ["3 tins butter beans"]],
    [
      ["2 x 400g tins chopped tomatoes", "1 x 400g tin chopped tomatoes"],
      ["3 × 400 g tin chopped tomatoes"],
    ],
    [["1 (14 oz) can chickpeas", "2 cans chickpeas"], ["3 cans chickpeas"]],
    [["100 ml olive oil", "2 tbsp olive oil"], ["100 ml + 2 tbsp olive oil"]],
    [["1kg/2lb 4oz chicken thighs"], ["1 kg chicken thighs"]],
    [["1–2 tsp dried thyme"], ["2 tsp dried thyme"]],
    [["4 cloves garlic", "2 cloves garlic, crushed"], ["6 cloves garlic"]],
    [["1 cup milk", "½ cup milk"], ["1½ cups milk"]],
    [["8 oz steak", "8 oz steak"], ["1 lb steak"]],
    [["A pinch of salt", "1 pinch salt", "Salt to taste"], ["salt"]],
    [["200 ml boiling water", "Water", "For the sauce:", "", "2"], []],
    [
      ["2 fl oz cream", "1 litre stock", "500 ml stock"],
      ["2 fl oz cream", "1.5 litres stock"],
    ],
    [["freshly ground black pepper"], ["ground black pepper"]],
  ])("%j", (lines, expected) => expect(list(...(lines as string[]))).toEqual(expected));
  it("groups by the part of the shop and says which recipes need it", () => {
    const items = shoppingList([
      { line: "2 eggs", from: "Pancakes" },
      { line: "1 banana", from: "Pancakes" },
      { line: "400 g chopped tomatoes", from: "Stew" },
      { line: "4 slices sourdough", from: "Stew" },
      { line: "1 egg", from: "Stew" },
      { line: "1 egg", from: "Stew" },
      { line: "2 tbsp soy sauce", from: "Salad" },
      { line: "300 g salmon", from: "Salad" },
      { line: "1 star anise", from: "Salad" },
    ]);
    expect(items.map(({ name, aisle }) => [name, aisle])).toEqual([
      ["banana", "Fruit and vegetables"],
      ["salmon", "Meat and fish"],
      ["eggs", "Dairy and eggs"],
      ["sourdough", "Bakery"],
      ["chopped tomatoes", "Tins, jars and dry goods"],
      ["soy sauce", "Herbs, spices and oils"],
      ["star anise", "Everything else"],
    ]);
    expect(items[2]).toMatchObject({ amount: "4", from: ["Pancakes", "Stew"] });
  });
  it("puts olive oil with oils and leaves olives and tins in their own aisle", () => {
    for (const line of ["olive oil", "Extra virgin olive oil", "250 ml olive oil", "olive-oil"])
      expect(aisleOf(line)).toBe("Herbs, spices and oils");
    for (const line of ["olives", "black olives", "olive paste", "tinned tuna in olive oil"])
      expect(aisleOf(line)).toBe("Tins, jars and dry goods");
    expect(shoppingList([{ line: "2 tbsp olive oil", from: "Soup" }])[0]?.aisle).toBe(
      "Herbs, spices and oils",
    );
  });
  it("finds the ingredients a step uses", () => {
    const ingredients = [
      "For the stew:",
      "2 tbsp olive oil",
      "1 onion, finely chopped",
      "2 tins butter beans",
      "1/2 lemon",
      "2",
    ];
    expect(ingredientsInStep("Warm the oil. Add the onions.", ingredients)).toEqual([1, 2]);
    expect(ingredientsInStep("Stir in the beans.", ingredients)).toEqual([3]);
    expect(ingredientsInStep("Serve.", ingredients)).toEqual([]);
  });
});
