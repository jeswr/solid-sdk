// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import {
  findTimers,
  fromSchemaOrgJsonLd,
  importRecipe,
  recipeFromText,
  shoppingList,
} from "../src/index.js";
import { decodeEntities, htmlToText } from "../src/plain-text.js";

describe("plain text recipes", () => {
  it("reads headings, bullets, numbered steps, times and yield", () => {
    expect(
      recipeFromText(`Nan's leek soup
A bowl of soup for the first cold evening of the year.
Serves 4
Prep time: 10 mins
Cook: 1 hour 5 minutes
By Rowan Finch

Ingredients:
• 2 leeks, sliced
- 1.5 litres stock
For the top:
[ ] 1 handful chives

Method
1. Soften the leeks.
Step 2: Add the stock
3
Simmer for 1 hour.
Notes
Freezes well.`),
    ).toMatchObject({
      name: "Nan's leek soup",
      description: "A bowl of soup for the first cold evening of the year.",
      recipeYield: "Serves 4",
      prepTime: "PT10M",
      cookTime: "PT1H5M",
      author: "Rowan Finch",
      ingredients: ["2 leeks, sliced", "1.5 litres stock", "For the top:", "1 handful chives"],
      instructions: ["Soften the leeks.", "Add the stock", "Simmer for 1 hour."],
    });
  });
  it("copes with a copied page: menus, labels on their own lines and what follows the recipe", () => {
    const recipe = recipeFromText(`Skip to content
Tomato pasta
Ingredients
Method
Prep
10 mins
Yield
2
Ingredients
200g pasta
Directions
Boil the pasta.
Reviews
Lovely!`);
    expect(recipe).toMatchObject({
      name: "Tomato pasta",
      recipeYield: "2",
      prepTime: "PT10M",
      ingredients: ["200g pasta"],
      instructions: ["Boil the pasta."],
    });
  });
  it("works without headings", () => {
    expect(
      recipeFromText(
        "Toast\n2 slices bread\n10 g butter\nToast the bread until golden, then spread it with the butter.\nEat.",
      ),
    ).toMatchObject({
      name: "Toast",
      ingredients: ["2 slices bread", "10 g butter"],
      instructions: ["Toast the bread until golden, then spread it with the butter.", "Eat."],
    });
    expect(recipeFromText("Method\nStir.")).toMatchObject({
      name: "Untitled recipe",
      ingredients: [],
      instructions: ["Stir."],
    });
    expect(recipeFromText("Salad\nIngredients\nLeaves\nTime: soon").instructions).toEqual([]);
  });
  it("says what it needs when there is nothing to go on", () => {
    expect(() => recipeFromText("Hello there")).toThrow("Ingredients");
  });
});

describe("page source", () => {
  it("turns markup into lines, without scripts, menus or runaway tags", () => {
    expect(
      htmlToText(
        "<!-- <p>no</p> --><head><title>x</title></head><nav>Menu</nav><p>Mix <b>well</b> &amp; rest<br>2 &lt; 3</p><script>bad()</script>a < b<?x?><li>One</li>",
      ),
    ).toBe("Mix well & rest\n2 < 3\na < b\nOne");
    expect(htmlToText("ok<nav>never closed")).toBe("ok");
    expect(htmlToText("ok<!-- never closed")).toBe("ok");
    expect(htmlToText("ok<nav>a < b")).toBe("ok");
    expect(htmlToText("ok<script>if (a < b) go()</script >on<nav></navy></nav")).toBe("okon");
    // A comparison or a tag name inside a script used to hide the end of the script.
    expect(htmlToText("<script>x = '<a'</script><p>1 < 2")).toBe("1 < 2");
    expect(decodeEntities("&frac12; &#189; &#xBD; &unknown; &#0; caf&eacute;")).toBe(
      "½ ½ ½ &unknown;   café",
    );
  });
  // Most of these took seconds to minutes at this size: the work grew with the square of it.
  it.each([
    ["lone < before one >", () => htmlToText(`${"< ".repeat(2_400_000)}>`)],
    ["unfinished tags", () => htmlToText("<a".repeat(2_400_000))],
    ["unfinished ends of a menu", () => htmlToText(`<nav>${"</nav".repeat(900_000)}`)],
    [
      "many headings above and below a long list",
      () =>
        expect(() =>
          recipeFromText(
            `Soup\nIngredients\n${"1 egg\n".repeat(1900)}${"Ingredients\n".repeat(3000)}`,
          ),
        ).toThrow("Too many recipe lines"),
    ],
    [
      "a very long line of times",
      () => findTimers(Array.from({ length: 40_000 }, (_, i) => `${i + 5} sec`).join(" ")),
    ],
    [
      "a yield that is all digits",
      () => fromSchemaOrgJsonLd({ "@type": "Recipe", name: "x", recipeYield: "1".repeat(300_000) }),
    ],
    [
      "an ingredient that is all brackets",
      () => shoppingList([{ from: "x", line: "(".repeat(300_000) }]),
    ],
  ])("reads a hostile page in a moment: %s", (_, work) => {
    // This thread's own time: the other test files share the machine.
    const start = process.threadCpuUsage();
    work();
    const { user, system } = process.threadCpuUsage(start);
    expect((user + system) / 1000).toBeLessThan(2000);
  });
  it("falls back to the words on a page without structured data", () => {
    expect(
      importRecipe(
        "<html><h1>Soup</h1><h2>Ingredients</h2><ul><li>2 leeks</li></ul><h2>Method</h2><p>Boil.</p></html>",
        "https://example.org/soup",
      ),
    ).toMatchObject({
      name: "Soup",
      url: "https://example.org/soup",
      ingredients: ["2 leeks"],
      instructions: ["Boil."],
    });
    expect(importRecipe("Soup\nMethod\nBoil.").name).toBe("Soup");
  });
  it("cleans markup in structured data, names sections and resolves the page's own links", () => {
    expect(
      fromSchemaOrgJsonLd(
        {
          "@type": "Recipe",
          name: "Mac &amp; cheese",
          image: "/mac.jpg",
          recipeYield: ["4", "4 servings"],
          ingredients: ["200g&nbsp;pasta"],
          recipeInstructions: [
            {
              "@type": "HowToSection",
              name: "Sauce:",
              itemListElement: ["<p>Melt.</p><p>Stir.</p>"],
            },
            { "@type": "HowToSection", name: "Bake", itemListElement: [{ text: "Bake." }] },
          ],
        },
        "https://example.org/recipes/mac",
      ),
    ).toMatchObject({
      name: "Mac & cheese",
      image: "https://example.org/mac.jpg",
      url: "https://example.org/recipes/mac",
      recipeYield: "4 servings",
      ingredients: ["200g pasta"],
      instructions: ["Sauce:", "Melt.", "Stir.", "Bake:", "Bake."],
    });
  });
});

it("keeps the steps that go on after a note in the middle of the method", () => {
  const read = (method: string) =>
    recipeFromText(`Bread\nIngredients\n500 g flour\nMethod\n${method}`).instructions;
  expect(read("1. Mix.\nNote:\nIt is sticky.\n2. Bake.\nNotes\nFreezes well.")).toEqual([
    "Mix.",
    "Note:",
    "It is sticky.",
    "Bake.",
  ]);
  expect(read("1. Mix.\nNote\n1. Sift it.\n2. Rest it.\n3. Bake.")).toEqual(["Mix."]);
  expect(read("1. Mix.\n2. Rest.\nNote\n1. Cover it.\n3. Bake.")).toContain("Bake.");
  // The number can have a line to itself, with or without a word.
  for (const [one, two] of [
    ["Step 1", "Step 2"],
    ["Step 1", "2"],
    ["1", "2"],
    ["1.", "2."],
  ])
    expect(read(`${one}\nMix.\nNote\nIt is sticky.\n${two}\nBake.`)).toEqual([
      "Mix.",
      "Note",
      "It is sticky.",
      "Bake.",
    ]);
  // Notes may have more numbers of their own than there were steps before them.
  expect(read("1. Mix.\n2. Rest.\nNotes\n1. a\n2. b\n3. c\n3. Bake.\n4. Cool.")).toContain("Bake.");
  // Neither ratings nor numbered comments are steps.
  expect(read("1\nMix.\n2\nBake.\nReviews\n5\nLovely!\n3\nToo dry.")).toEqual(["Mix.", "Bake."]);
  expect(read("1. Mix.\n2. Bake.\nComments\n4. Ann\n3. Bob")).toEqual(["Mix.", "Bake."]);
  // A rating isn't a step.
  expect(read("1. Mix.\nReviews\n2\nLovely!")).toEqual(["Mix."]);
  // Notes with numbers of their own, and a method without any, still end there.
  expect(read("1. Mix.\n2. Bake.\nNotes\n1. Freezes well.\n2. Keeps.")).toEqual(["Mix.", "Bake."]);
  expect(read("Mix.\nBake.\nNotes\nFreezes well.")).toEqual(["Mix.", "Bake."]);
});
