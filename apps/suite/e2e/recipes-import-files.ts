// AUTHORED-BY Claude Opus 5.6
/**
 * Made-up recipes in the files that other recipe apps write, for the import tests. The formats
 * follow what the apps, or programs that read their files, document.
 */
import { gzipSync, strToU8, zipSync } from "fflate";

/** A 1 by 1 PNG: enough for the browser to resize and store. */
export const PHOTO =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const photo = () => Uint8Array.from(Buffer.from(PHOTO, "base64"));
const json = (value: unknown) => strToU8(JSON.stringify(value));

export interface PaprikaRecipe {
  name: string;
  [field: string]: unknown;
}
export const paprikaRecipe = (recipe: PaprikaRecipe) => ({
  uid: "0A1B",
  ingredients: `100 g flour\n1 egg\n${recipe.name}`,
  directions: "Mix.\n\nBake for 20 minutes.",
  description: "",
  notes: "",
  nutritional_info: "",
  prep_time: "",
  cook_time: "",
  total_time: "",
  difficulty: "",
  servings: "",
  rating: 0,
  source: "",
  source_url: "",
  image_url: "",
  photo: null,
  photo_data: null,
  categories: [],
  created: "2023-05-06 07:08:09",
  ...recipe,
});
export const paprikaFile = (recipe: PaprikaRecipe) => gzipSync(json(paprikaRecipe(recipe)));
/** `broken` adds files that can't be read. */
export const paprikaCollection = (recipes: readonly PaprikaRecipe[], broken: string[] = []) =>
  zipSync({
    ...Object.fromEntries(
      recipes.map((recipe, index) => [
        `${recipe.name.replaceAll("/", "_")} ${index}.paprikarecipe`,
        paprikaFile(recipe),
      ]),
    ),
    ...Object.fromEntries(
      broken.map((name) => [`${name}.paprikarecipe`, paprikaFile({ name }).slice(0, 60)]),
    ),
  });

export const melaRecipe = (title: string, more: object = {}) => ({
  id: title,
  title,
  text: "",
  images: [PHOTO],
  link: "https://rice.example/lemon",
  yield: "Serves 2",
  prepTime: "",
  cookTime: "20 min",
  totalTime: "",
  ingredients: "# Rice\n200 g rice\n1 lemon",
  instructions: `Boil the rice.\nAdd the lemon.\nServe the ${title}.`,
  notes: "",
  nutrition: "",
  categories: ["Dinner", "Weeknight"],
  wantToCook: false,
  favorite: true,
  date: 700_000_000,
  ...more,
});
export const melaCollection = (titles: readonly string[]) =>
  zipSync(
    Object.fromEntries(titles.map((title) => [`${title}.melarecipe`, json(melaRecipe(title))])),
  );

const KEEPER = `<!DOCTYPE html><html><head><title>Recipes</title></head><body>
<div class="recipe-details"><table><tr><td>
<div class="recipe-photos-div"><img src="images/plum_0.jpg" class="recipe-photo"/></div>
<h2 itemprop="name">Plum jam</h2>
<meta content="0c1d" itemprop="recipeId"><meta content="True" itemprop="recipeIsFavourite">
<meta content="4" itemprop="recipeRating">
<div>Courses: <span itemprop="recipeCourse">Breakfast</span></div>
<div>Categories: <span>Preserves</span><meta content="Preserves" itemprop="recipeCategory"></div>
<div>Collections: <span itemprop="recipeCollection"></span></div>
<div>Source: <span itemprop="recipeSource"><a href="https://jam.example/plum">jam.example</a></span></div>
<div>Serving size: <span itemprop="recipeYield">4 jars</span></div>
<div>Preparation time: <span>15 mins</span><meta content="PT15M" itemprop="prepTime"></div>
<div>Cooking time: <span></span><meta content="PT0S" itemprop="cookTime"></div>
</td></tr></table>
<h3>Ingredients</h3><div itemprop="recipeIngredients"><p>1 kg plums</p><p></p><p>800 g sugar</p></div>
<h3>Directions</h3><div itemprop="recipeDirections"><p>1. Stone the plums.</p><p>2. Boil.</p></div>
<h3>Notes</h3><div itemprop="recipeNotes"><p>Sterilise the jars.</p></div>
</div>
<div class="recipe-details"><h2 itemprop="name">Quince paste</h2>
<div>Source: <span itemprop="recipeSource">Aunt Willow</span></div>
<div itemprop="recipeIngredients">2 quinces</div>
<div itemprop="recipeDirections"><p>Boil.</p><script>document.title = "ran"</script></div></div>
</body></html>`;
export const recipeKeeperCollection = () =>
  zipSync({ "recipes.html": strToU8(KEEPER), "images/plum_0.jpg": photo() });

export const schemaRecipe = (name: string, more: object = {}) => ({
  "@context": "http://schema.org",
  "@type": "Recipe",
  name,
  prepTime: "PT0H10M",
  recipeYield: 2,
  recipeIngredient: [`1 ${name.toLowerCase()}`],
  recipeInstructions: ["Warm it."],
  ...more,
});
export const nextcloudCollection = () =>
  zipSync({
    "Recipes/Beans/recipe.json": json(
      schemaRecipe("Beans", {
        image: "/Recipes/Beans/full.jpg",
        recipeCategory: "Side",
        keywords: "Quick,Cheap",
        dateCreated: "2024-01-02T03:04:05+0000",
      }),
    ),
    "Recipes/Beans/full.jpg": photo(),
    "Recipes/Beans/thumb.jpg": photo(),
    "Recipes/Peas/recipe.json": json(schemaRecipe("Peas", { image: "" })),
    "Recipes/Peas/full.jpg": photo(),
    "Recipes/.hidden.json": json(schemaRecipe("Hidden")),
  });
export const tandoorCollection = () =>
  zipSync({
    "12.zip": zipSync({
      "recipe.json": json({
        name: "Flat peas",
        keywords: [{ name: "Lunch" }],
        working_time: 10,
        waiting_time: 0,
        servings: 2,
        servings_text: "",
        source_url: null,
        steps: [
          {
            name: "",
            instruction: "Mash.",
            ingredients: [{ food: { name: "peas" }, unit: { name: "g" }, amount: "250.00" }],
          },
        ],
      }),
      "image.png": photo(),
    }),
  });
export const mealieFile = () =>
  zipSync({
    "oat-bake.json": json({
      name: "Oat bake",
      slug: "oat-bake",
      recipe_ingredient: [{ display: "200 g oats" }],
      recipe_instructions: [{ text: "Bake." }],
    }),
    "original.webp": photo(),
  });
