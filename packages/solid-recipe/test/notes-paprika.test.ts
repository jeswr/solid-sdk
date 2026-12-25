// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import {
  durationMinutes,
  fromPaprika,
  joinNotes,
  recipeFromText,
  recipesFromSchemaOrgJsonLd,
  splitNotes,
} from "../src/index.js";

describe("notes", () => {
  it("are the last part of the method, and come out of it again", () => {
    const joined = joinNotes(["Mix", "Bake"], ["Less salt", " ", "Next time: add lemon:"]);
    expect(joined).toEqual(["Mix", "Bake", "Notes:", "Less salt", "Next time: add lemon:"]);
    expect(splitNotes(joined)).toEqual({
      method: ["Mix", "Bake"],
      notes: ["Less salt", "Next time: add lemon:"],
    });
  });
  it("keep the method as it was when there are none", () => {
    expect(joinNotes(["Mix"], [])).toEqual(["Mix"]);
    expect(splitNotes(["Notes: use a big pan"])).toEqual({
      method: ["Notes: use a big pan"],
      notes: [],
    });
  });
  it("start at the exact heading this app writes, so other lines like it stay steps", () => {
    const steps = ["Mix", "Note:", "notes:", "My notes:", "Notes", "Bake"];
    expect(splitNotes(steps)).toEqual({ method: steps, notes: [] });
    expect(joinNotes(steps, ["New"])).toEqual([...steps, "Notes:", "New"]);
  });
  it("never take steps with them when the method has a Notes: line of its own", () => {
    const method = ["Mix", "Notes:", "Chill", "Bake"];
    for (const notes of [["Less salt"], ["Less salt", "More lemon"], []]) {
      const joined = joinNotes(method, notes);
      expect(splitNotes(joined)).toEqual({ method, notes });
      // Changing the notes, taking them away and doing so again leaves every step.
      const cleared = joinNotes(splitNotes(joined).method, []);
      expect(joinNotes(splitNotes(cleared).method, [])).toEqual(cleared);
      expect(splitNotes(cleared)).toEqual({ method, notes: [] });
    }
  });
});

describe("Paprika", () => {
  const row = {
    uid: "A",
    name: "Lentil  soup",
    ingredients: "200 g lentils\r\n\r\n1 onion",
    directions: "Chop.\nSimmer for 20 minutes.",
    description: "Warming",
    notes: "Freezes well",
    nutritional_info: "Calories: 320\nFat 4 g",
    servings: "4",
    prep_time: "10 mins",
    cook_time: "1 hr 20 min",
    total_time: "",
    difficulty: "Easy",
    source: "Aunt May",
    source_url: "https://recipes.example/lentil",
    image_url: "https://recipes.example/lentil.jpg",
    photo_data: "AAAA",
    rating: 4,
    categories: ["Soup", "Winter, Soup"],
    created: "2024-02-03 10:11:12",
  };
  it("keeps everything a recipe there holds", () => {
    const { data, photo } = fromPaprika(row);
    expect(photo).toBe("AAAA");
    expect(data).toMatchObject({
      name: "Lentil soup",
      ingredients: ["200 g lentils", "1 onion"],
      instructions: [
        "Chop.",
        "Simmer for 20 minutes.",
        "Notes:",
        "Freezes well",
        "Difficulty: Easy",
        "Calories: 320",
        "Fat 4 g",
      ],
      recipeYield: "4 servings",
      author: "Aunt May",
      url: "https://recipes.example/lentil",
      image: "https://recipes.example/lentil.jpg",
      calories: "320 kcal",
      rating: 4,
      keywords: ["Soup", "Winter"],
      favourite: false,
    });
    expect(durationMinutes(data.prepTime as string)).toBe(10);
    expect(durationMinutes(data.cookTime as string)).toBe(80);
    expect(durationMinutes(data.totalTime as string)).toBe(90);
    expect(data.created?.getFullYear()).toBe(2024);
  });
  it("leaves out what makes no sense", () => {
    const { data, photo } = fromPaprika({
      name: "Toast",
      ingredients: null,
      directions: "Toast the bread",
      nutritional_info: "90 kcal",
      servings: "a few",
      prep_time: "5",
      cook_time: "until brown",
      source_url: "javascript:alert(1)",
      image_url: "nowhere",
      rating: 0,
      categories: [3],
      created: "yesterday",
      photo_data: null,
      on_favorites: 1,
    });
    expect(data).toMatchObject({
      ingredients: [],
      instructions: ["Toast the bread"],
      calories: "90 kcal",
      recipeYield: "a few",
      prepTime: "PT5M",
      keywords: [],
      favourite: true,
    });
    for (const key of ["url", "image", "rating", "created", "cookTime"] as const)
      expect(data[key]).toBeUndefined();
    expect(photo).toBeUndefined();
  });
  it("refuses anything else", () => {
    for (const value of [null, [], "x", { name: "No recipe" }, { ingredients: "1 egg" }])
      expect(() => fromPaprika(value)).toThrow("This isn't a Paprika recipe");
  });
});

it("reads every recipe in a file of schema.org recipes", () => {
  const recipe = (name: string) => ({ "@type": "Recipe", name, recipeIngredient: ["1 egg"] });
  expect(
    recipesFromSchemaOrgJsonLd([recipe("A"), { "@type": "Recipe" }, recipe("B")]).map(
      ({ name }) => name,
    ),
  ).toEqual(["A", "B"]);
  expect(() => recipesFromSchemaOrgJsonLd([{ "@type": "Recipe" }])).toThrow("needs a name");
  expect(() => recipesFromSchemaOrgJsonLd("[]")).toThrow("No schema.org Recipe found");
});

it("takes a copied notes part under any of its usual headings once, as notes", () => {
  for (const heading of ["Note:", "My notes:", "Cook's Notes", "Recipe notes"])
    expect(
      recipeFromText(`Soup\nIngredients\n2 leeks\nMethod\nSimmer.\n${heading}\nFreezes well.`)
        .instructions,
    ).toEqual(["Simmer.", "Notes:", "Freezes well."]);
});

it("keeps the notes of a copied recipe, and not what the page puts after them", () => {
  const { instructions } = recipeFromText(
    "Soup\nIngredients\n2 leeks\nMethod\n1. Simmer.\nNutrition\n90 kcal\nNotes\n- Freezes well.\n3 comments\nLovely!",
  );
  expect(instructions).toEqual(["Simmer.", "Notes:", "Freezes well."]);
});
