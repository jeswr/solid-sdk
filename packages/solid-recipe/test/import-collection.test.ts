// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import {
  cookingTime,
  fromRecipeKeeper,
  MAX_NOTE_LENGTH,
  type RecipeData,
  recipesFromJson,
  toSchemaOrgJsonLd,
} from "../src/index.js";

const only = (json: unknown) => {
  const { recipes, unread } = recipesFromJson(json);
  expect(unread).toEqual([]);
  expect(recipes).toHaveLength(1);
  return recipes[0] as (typeof recipes)[number];
};

describe("cooking times as other apps write them", () => {
  it.each([
    ["1 hr 30 min", "PT1H30M"],
    ["1½ hours", "PT1H30M"],
    ["1,5 Std.", "PT1H30M"],
    ["½ hour", "PT30M"],
    ["1:05", "PT1H5M"],
    ["45", "PT45M"],
    [20, "PT20M"],
    ["PT0H15M", "PT15M"],
    ["2 days", "PT48H"],
    ["90 seconds", "PT1M30S"],
    ["PT0S", undefined],
    ["0", undefined],
    ["overnight", undefined],
    ["about 3 eggs", undefined],
    ["", undefined],
    [undefined, undefined],
  ])("reads %s", (written, expected) => expect(cookingTime(written)).toBe(expected));
});

describe("Paprika", () => {
  const paprika = {
    name: "Barley broth",
    description: "Thick & warming",
    ingredients: "Broth:\n100 g pearl barley\n\n2 carrots",
    directions: "1. **Rinse** the barley.[photo:one]\n\n2. Simmer with [recipe:Stock] for 1 hour.",
    notes: "Better the next day.",
    nutritional_info: "Calories: 210\nFat: 3 g",
    prep_time: "10 min",
    cook_time: "1 hr",
    total_time: "overnight",
    difficulty: "Easy",
    servings: "4",
    rating: 5,
    source: "Nan",
    source_url: "",
    image_url: "https://pictures.example/broth.jpg",
    photo_data: "/9j/4AAQ",
    categories: ["Soups", "Winter, cheap"],
    created: "2024-03-01 18:30:00",
  };
  it("keeps everything, and puts what has no field of its own in the notes", () => {
    expect(only(paprika)).toEqual({
      picture: { base64: "/9j/4AAQ" },
      problems: [],
      data: {
        name: "Barley broth",
        description: "Thick & warming",
        author: "Nan",
        url: undefined,
        image: undefined,
        recipeYield: "4",
        prepTime: "PT10M",
        cookTime: "PT1H",
        totalTime: undefined,
        category: "Soup",
        keywords: ["Winter", "cheap"],
        ingredients: ["Broth:", "100 g pearl barley", "2 carrots"],
        instructions: ["Rinse the barley.", "Simmer with Stock for 1 hour."],
        calories: "210",
        rating: 5,
        favourite: false,
        created: new Date(2024, 2, 1, 18, 30),
        note: "Better the next day.\n\nDifficulty: Easy\n\nNutrition: Calories: 210\nFat: 3 g\n\nTotal time: overnight",
      },
    });
  });
  it("uses the web picture's address when the file holds no photo, and other photos", () => {
    const { photo_data: _, ...bare } = paprika;
    const { picture, data } = only({ ...bare, rating: 0, on_favorites: 1, created: "soon" });
    expect(picture).toBeUndefined();
    expect(data).toMatchObject({ image: "https://pictures.example/broth.jpg", favourite: true });
    expect([data.rating, data.created]).toEqual([undefined, undefined]);
    expect(only({ ...bare, photos: [{ data: "AAAA" }] }).picture).toEqual({ base64: "AAAA" });
  });
  it("tells a website's address and name from a person", () => {
    const source = (source: string, sourceUrl = "") => {
      const { url, author } = only({ ...paprika, source, source_url: sourceUrl }).data;
      return [url, author];
    };
    expect(source("soup.example", "https://soup.example/1")).toEqual([
      "https://soup.example/1",
      undefined,
    ]);
    expect(source("https://soup.example/2")).toEqual(["https://soup.example/2", undefined]);
    expect(source("Soup Weekly", "javascript:alert(1)")).toEqual([undefined, "Soup Weekly"]);
    expect(source("", "Page 12 of the red book")).toEqual([undefined, "Page 12 of the red book"]);
  });
});

it("reads Mela, with its headings and its dates", () => {
  const mela = {
    id: "1",
    title: "Lemon rice",
    text: "Quick",
    images: ["AAAA", "BBBB"],
    link: "https://rice.example/lemon",
    yield: "Serves 2",
    cookTime: "20 minutes",
    ingredients: "# Rice\n200 g rice\n1 lemon",
    instructions: "# Cook\nBoil the rice.\nAdd the lemon.",
    nutrition: "310 kcal",
    notes: "",
    categories: ["Dinner", "Weeknight"],
    favorite: true,
    date: 700_000_000,
  };
  expect(only(mela)).toMatchObject({
    picture: { base64: "AAAA" },
    data: {
      name: "Lemon rice",
      url: "https://rice.example/lemon",
      cookTime: "PT20M",
      ingredients: ["Rice:", "200 g rice", "1 lemon"],
      instructions: ["Cook:", "Boil the rice.", "Add the lemon."],
      calories: "310 kcal",
      category: "Dinner",
      keywords: ["Weeknight"],
      favourite: true,
      created: new Date("2023-03-08T20:26:40.000Z"),
      note: "Nutrition: 310 kcal",
    },
  });
  const { data, picture, problems } = only({ title: "", ingredients: "", instructions: "" });
  expect([data.name, picture, data.created]).toEqual(["Untitled recipe", undefined, undefined]);
  expect(problems).toEqual(["It has no name.", "It has no ingredients or method."]);
});

it("reads Tandoor's steps, amounts and headings", () => {
  const { data } = only({
    name: "Flat peas",
    description: "",
    keywords: [{ name: "Lunch" }, { name: "Green" }, {}],
    working_time: 10,
    waiting_time: 0,
    servings: 3,
    servings_text: "bowls",
    source_url: null,
    nutrition: { calories: "120.0" },
    steps: [
      {
        name: "Peas",
        instruction: "Cook {{ ingredients[1] }}{{ ingredients[9] }}.\nDrain.",
        ingredients: [
          { is_header: true, note: "Main" },
          { food: { name: "peas" }, unit: { name: "g" }, amount: "250.0000", note: "frozen" },
          { food: { name: "salt" }, unit: null, amount: "0", no_amount: true },
          { is_header: true, note: "" },
        ],
      },
      { name: "", instruction: "Mash.", ingredients: [null] },
      { name: "Nothing", instruction: "", ingredients: [] },
    ],
  });
  expect(data).toMatchObject({
    recipeYield: "3 bowls",
    prepTime: "PT10M",
    category: "Lunch",
    keywords: ["Green"],
    ingredients: ["Main:", "250 g peas, frozen", "salt"],
    instructions: ["Peas:", "Cook 250 g peas, frozen.", "Drain.", "Mash."],
    calories: "120.0 kcal",
  });
  expect(data.cookTime).toBeUndefined();
  const plain = only({
    name: "One step",
    servings: 2,
    steps: [{ name: "Do", instruction: "Eat." }],
  });
  expect(plain.data).toMatchObject({ recipeYield: "2 servings", instructions: ["Eat."] });
  expect(only({ name: "None", servings: 0, steps: [] }).data.recipeYield).toBeUndefined();
});

it("reads Mealie in both of its spellings", () => {
  const camel = only({
    name: "Oat bake",
    slug: "oat-bake",
    orgURL: "https://oats.example/bake",
    recipeServings: 6,
    recipeYield: "squares",
    totalTime: "40 minutes",
    recipeCategory: [{ name: "Baking" }],
    tags: [{ name: "Oats" }, "Easy", {}],
    rating: 4,
    dateAdded: "2024-05-06",
    recipeIngredient: [{ title: "Base", display: "200 g oats" }, { note: "honey" }, "1 egg"],
    recipeInstructions: [{ title: "", text: "Mix.\nBake." }],
    nutrition: { calories: "180" },
    notes: [{ title: "Tip", text: "Freeze it." }, "Loose note"],
  }).data;
  expect(camel).toMatchObject({
    url: "https://oats.example/bake",
    recipeYield: "6 squares",
    totalTime: "PT40M",
    category: "Baking",
    keywords: ["Oats", "Easy"],
    rating: 4,
    created: new Date("2024-05-06"),
    ingredients: ["Base:", "200 g oats", "honey", "1 egg"],
    instructions: ["Mix.", "Bake."],
    calories: "180",
    note: "Tip\nFreeze it.\n\nLoose note",
  });
  const snake = only([
    {
      name: "Oat bake",
      org_url: "https://oats.example/bake",
      recipe_yield: "6 squares",
      recipe_servings: 6,
      perform_time: "30 minutes",
      recipe_ingredient: [{ original_text: "200 g oats" }],
      recipe_instructions: [{ text: "Bake." }],
    },
  ]).data;
  expect(snake).toMatchObject({
    recipeYield: "6 squares",
    cookTime: "PT30M",
    ingredients: ["200 g oats"],
  });
  expect(
    only({ name: "A", recipeYieldQuantity: 3, recipeYield: "loaves", recipeIngredient: [] }).data
      .recipeYield,
  ).toBe("3 loaves");
  expect(only({ name: "A", recipeServings: 2, recipeIngredient: [] }).data.recipeYield).toBe(
    "2 servings",
  );
});

it("reads the parts of a Recipe Keeper page", () => {
  expect(
    fromRecipeKeeper({
      name: ["Plum jam"],
      recipeIsFavourite: ["True"],
      recipeRating: ["3"],
      recipeCourse: ["Breakfast"],
      recipeCategory: ["Preserves"],
      recipeCollection: ["Summer"],
      recipeSource: ["https://jam.example/plum"],
      recipeYield: ["4 jars"],
      prepTime: ["PT15M"],
      cookTime: ["PT0S"],
      recipeIngredients: ["1 kg plums", "800 g sugar"],
      recipeDirections: ["1. Stone the plums.", "2. Boil."],
      recipeNotes: ["Sterilise the jars.", "Label them."],
      recipeNutCalories: ["45"],
      photo: ["images/plum.jpg"],
    }),
  ).toMatchObject({
    picture: { path: "images/plum.jpg" },
    problems: [],
    data: {
      name: "Plum jam",
      url: "https://jam.example/plum",
      category: "Breakfast",
      keywords: ["Preserves", "Summer"],
      prepTime: "PT15M",
      cookTime: undefined,
      ingredients: ["1 kg plums", "800 g sugar"],
      instructions: ["Stone the plums.", "Boil."],
      note: "Sterilise the jars.\nLabel them.",
      calories: "45 kcal",
      rating: 3,
      favourite: true,
    },
  });
  expect(fromRecipeKeeper({}).data).toMatchObject({ name: "Untitled recipe", favourite: false });
});

describe("schema.org collections", () => {
  it("reads several recipes, and names the ones that can't be read", () => {
    const { recipes, unread } = recipesFromJson([
      {
        "@type": "Recipe",
        name: "Beans",
        image: "/Recipes/Beans/full.jpg",
        recipeCategory: "Side dish, Pulses",
        keywords: "Quick",
        recipeIngredient: ["## Beans", "1 tin beans"],
        recipeInstructions: ["1. Warm them."],
        dateCreated: "2024-01-02T03:04:05+0000",
        review: { reviewRating: { ratingValue: 1 } },
      },
      { "@type": "Recipe", name: "Nested", recipeInstructions: nested(40) },
      { "@type": "Recipe", image: { url: "data:image/png;base64,AAAA" }, recipeCategory: "Odd" },
      { "@type": "Recipe", name: "Web", image: ["https://pictures.example/web.jpg"] },
    ]);
    expect(recipes[0]).toMatchObject({
      picture: { path: "/Recipes/Beans/full.jpg" },
      data: {
        category: "Side",
        keywords: ["Pulses", "Quick"],
        ingredients: ["Beans:", "1 tin beans"],
        instructions: ["Warm them."],
        created: new Date("2024-01-02T03:04:05Z"),
      },
    });
    // A website's review is somebody else's rating.
    expect(recipes[0]?.data.rating).toBeUndefined();
    expect(recipes[1]).toMatchObject({
      picture: { base64: "AAAA" },
      data: { name: "Untitled recipe", category: "Odd" },
    });
    expect(recipes[2]?.picture).toBeUndefined();
    expect(unread).toEqual([
      { name: "Nested", problem: "Recipe instructions are nested too deeply" },
    ]);
  });
  function nested(depth: number): unknown {
    return depth ? [{ itemListElement: nested(depth - 1) }] : ["Stir."];
  }
  it("finds nothing in other data, and names what is broken in a list without types", () => {
    expect(recipesFromJson({ version: 3 })).toEqual({ recipes: [], unread: [] });
    expect(recipesFromJson([null, "text", 4])).toEqual({ recipes: [], unread: [] });
    const many = Array.from({ length: 2001 }, () => "a line").join("\n");
    expect(recipesFromJson([{ ingredients: many, directions: "" }]).unread).toEqual([
      { name: "Untitled recipe", problem: "Too many recipe lines (maximum 2,000)" },
    ]);
  });
  it("says when notes had to be cut", () => {
    const { data, problems } = only({ name: "A", directions: "B", notes: "n".repeat(20_000) });
    expect(data.note).toHaveLength(MAX_NOTE_LENGTH);
    expect(problems).toEqual(["Its notes are too long, so the end is left out."]);
  });
  it("reads its own download back whole", () => {
    const full: RecipeData = {
      name: "Rye & seed loaf",
      description: "Dense",
      url: "https://bread.example/rye",
      author: "Rowan Finch",
      recipeYield: "1 loaf",
      prepTime: "PT20M",
      cookTime: "PT1H",
      totalTime: "PT3H",
      category: "Bread, slow",
      cuisine: "Danish",
      keywords: ["Rye", "Seeds"],
      ingredients: ["For the dough:", "500 g rye flour", "500 g rye flour"],
      instructions: ["1. Mix.", "Rest < 1 day."],
      calories: "190 kcal",
      rating: 4,
      favourite: true,
      created: new Date("2024-02-03T04:05:06Z"),
      note: "  Two lines\n\nand <spaces> & marks",
    };
    const plain: RecipeData = {
      name: "Toast",
      image: "https://pictures.example/toast.jpg",
      keywords: [],
      ingredients: [],
      instructions: ["Toast it."],
      favourite: false,
    };
    const file = JSON.parse(JSON.stringify(toSchemaOrgJsonLd([full, plain], ["pictures/1.webp"])));
    const { recipes } = recipesFromJson(file);
    expect(recipes[0]?.picture).toEqual({ path: "pictures/1.webp" });
    expect(recipes[0]?.data).toEqual({ ...full, image: undefined, note: full.note?.trim() });
    expect(recipes[1]?.data).toMatchObject(plain);
    expect(recipes[1]?.data.rating).toBeUndefined();
  });
});

describe("text that is made to be slow", () => {
  const long = (part: string, length = 400_000) => part.repeat(Math.ceil(length / part.length));
  const mela = (row: object) =>
    recipesFromJson({ title: "Bread", ingredients: "1 egg", instructions: "Bake", ...row });
  it.each([
    ["photos that never close", { instructions: long("[photo:") }],
    ["links that never close", { instructions: long("[recipe:") }],
    ["stars", { instructions: long("*") }],
    ["open bold text", { instructions: long("** a") }],
    ["a heading of spaces", { instructions: `# a${long(" ")}b` }],
    ["a long number", { nutrition: long("1") }],
    ["numbers apart", { nutrition: `1${long(" ")}` }],
    ["tags that never close", { notes: long("<b") }],
  ])("takes %s in its stride, and says that the end is left out", (_name, row) => {
    const start = performance.now();
    const { recipes, unread } = mela(row);
    // Without limits each of these takes many seconds.
    expect(performance.now() - start).toBeLessThan(1_500);
    expect(recipes[0]?.problems ?? unread[0]?.problem).toBeTruthy();
  });
  it("says so for a long line in a list too, and never for a photo", () => {
    const text = (row: object) => mela(row).recipes[0]?.problems;
    const cut = "It is very long, so the end is left out.";
    expect(text({ text: long("a ") })).toEqual([cut]);
    expect(text({ ingredients: ["1 egg", long("a ")] })).toEqual([cut]);
    expect(text({ images: [long("a")] })).toEqual([]);
    const own = {
      "@type": "Recipe",
      name: "Bread",
      recipeIngredient: ["1 egg"],
      recipeInstructions: [{ text: long("b ") }],
      image: `data:image/png;base64,${long("a")}`,
    };
    const [recipe] = recipesFromJson(own).recipes;
    expect(recipe?.problems).toEqual([cut]);
    expect(recipe?.picture).toEqual({ base64: long("a") });
  });
});
it("says in plain words when a recipe can't be read at all", () => {
  const odd = { title: "Old", ingredients: "1 egg", instructions: "Bake", date: -1e300 };
  expect(recipesFromJson(odd).unread).toEqual([{ name: "Old", problem: "It couldn't be read." }]);
});
