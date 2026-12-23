// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import { fromSchemaOrgJsonLd, importRecipe, recipeFromText } from "../src/index.js";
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
    expect(decodeEntities("&frac12; &#189; &#xBD; &unknown; &#0; caf&eacute;")).toBe(
      "½ ½ ½ &unknown;   café",
    );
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
