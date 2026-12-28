// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
import { type RecipeData, type RecipeStore, recipeSubject } from "@jeswr/solid-recipe";
import type { PodSession } from "@/lib/session/pod-session";
import { isoDay, weekDays } from "../lib/recipes";
import type { DemoPicture } from "./pictures";

type SampleRecipe = RecipeData & { picture: DemoPicture };
const SAMPLES: SampleRecipe[] = [
  {
    picture: "tomato-bean-stew",
    name: "Roasted tomato & butter bean stew",
    description: "A cosy, one-pan supper with lemon, soft beans and a crunchy slice of toast.",
    author: "Rowan Finch (fictional)",
    recipeYield: "4 servings",
    category: "Dinner",
    cuisine: "Mediterranean",
    totalTime: "PT35M",
    prepTime: "PT10M",
    cookTime: "PT25M",
    keywords: ["One pot", "Vegetarian", "Weeknight"],
    favourite: true,
    rating: 5,
    calories: "420 kcal",
    ingredients: [
      "2 tbsp olive oil",
      "1 onion, finely chopped",
      "2 cloves garlic",
      "400 g chopped tomatoes",
      "2 tins butter beans, drained",
      "1/2 lemon",
      "4 slices sourdough",
    ],
    instructions: [
      "Warm the oil in a wide pan. Add the onion and cook gently for 8 minutes.",
      "Stir in the garlic, tomatoes and beans. Simmer for 20 minutes, stirring occasionally.",
      "Finish with lemon juice and a little seasoning. Serve with toasted sourdough.",
    ],
  },
  {
    picture: "lemon-herb-traybake",
    name: "Lemon & herb traybake",
    description: "Golden potatoes and colourful vegetables, with everything cooked on one tray.",
    author: "Rowan Finch (fictional)",
    recipeYield: "2 servings",
    category: "Dinner",
    cuisine: "British",
    totalTime: "PT50M",
    favourite: false,
    ingredients: [
      "500 g baby potatoes",
      "2 carrots",
      "1 courgette",
      "2 tbsp olive oil",
      "1 lemon",
      "1–2 tsp dried thyme",
    ],
    instructions: [
      "Heat the oven to 200°C. Halve the potatoes and chop the vegetables.",
      "Toss everything with oil, lemon zest and thyme on a large tray.",
      "Roast for 40 minutes, turning halfway, until golden and tender.",
    ],
  },
  {
    picture: "blueberry-pancakes",
    name: "Blueberry oat pancakes",
    description: "A slow weekend breakfast, lovely with yoghurt and a handful of berries.",
    author: "Mira Vale (fictional)",
    recipeYield: "8 pancakes",
    category: "Breakfast",
    cuisine: "American",
    totalTime: "PT20M",
    favourite: true,
    note: "Frozen berries work just as well. Make double and freeze half.",
    ingredients: [
      "1 1/2 cups rolled oats",
      "1 banana",
      "2 eggs",
      "½ cup milk",
      "1 tsp baking powder",
      "100 g blueberries",
    ],
    instructions: [
      "Blend the oats, banana, eggs, milk and baking powder into a thick batter.",
      "Fold in the blueberries. Rest for 5 minutes.",
      "Spoon into a lightly oiled pan. Cook for 2 minutes on each side.",
    ],
  },
  {
    picture: "sesame-noodles",
    name: "Sesame noodle salad",
    description: "Fresh, crisp and ready in the time it takes to cook the noodles.",
    recipeYield: "2 servings",
    category: "Lunch",
    cuisine: "Asian inspired",
    totalTime: "PT15M",
    favourite: false,
    ingredients: [
      "150 g noodles",
      "1 cucumber",
      "2 spring onions",
      "1 tbsp sesame oil",
      "2 tbsp soy sauce",
      "1 tbsp lime juice",
    ],
    instructions: [
      "Cook the noodles according to the packet, then rinse under cold water.",
      "Slice the cucumber and spring onions. Whisk the dressing ingredients together.",
      "Toss everything together and serve.",
    ],
  },
  {
    picture: "lentil-dal",
    name: "Red lentil dal",
    description:
      "Soft lentils with ginger and tomato, finished with spiced butter. It freezes well.",
    author: "Mira Vale (fictional)",
    recipeYield: "4 servings",
    category: "Dinner",
    cuisine: "Indian",
    prepTime: "PT10M",
    cookTime: "PT30M",
    totalTime: "PT40M",
    keywords: ["Freezes well", "One pot", "Vegetarian"],
    favourite: false,
    rating: 4,
    ingredients: [
      "300 g red lentils",
      "1 onion, finely chopped",
      "3 cloves garlic, crushed",
      "1 tbsp grated ginger",
      "400 g chopped tomatoes",
      "1 tsp turmeric",
      "For the top:",
      "30 g butter",
      "1 tsp cumin seeds",
      "4 tbsp natural yoghurt",
    ],
    instructions: [
      "Rinse the lentils until the water runs clear. Put them in a large pan with 1 litre of water and the turmeric, and bring to the boil.",
      "Add the onion, garlic, ginger and tomatoes. Simmer for 25 to 30 minutes, stirring now and then, until the lentils are soft.",
      "For the top:",
      "Melt the butter in a small pan. Fry the cumin seeds for 30 seconds, until they smell toasted.",
      "Pour the butter over the dal and swirl in the yoghurt.",
    ],
  },
  {
    picture: "pear-cake",
    name: "Chocolate & pear cake",
    description: "A dark, soft cake with pears baked into the top. Better still the next day.",
    author: "Rowan Finch (fictional)",
    recipeYield: "10 slices",
    category: "Dessert",
    cuisine: "French",
    prepTime: "PT25M",
    cookTime: "PT45M",
    totalTime: "PT1H10M",
    keywords: ["Baking", "Vegetarian"],
    favourite: false,
    ingredients: [
      "200 g dark chocolate",
      "150 g butter, plus extra for the tin",
      "4 eggs",
      "150 g caster sugar",
      "100 g ground almonds",
      "4 ripe pears",
      "20 g flaked almonds",
    ],
    instructions: [
      "Heat the oven to 180°C. Butter a 23 cm tin and line it with baking paper.",
      "Melt the chocolate and butter together, then leave to cool for 10 minutes.",
      "Whisk the eggs and sugar for 5 minutes, until pale and thick. Fold in the chocolate, then the ground almonds.",
      "Pour into the tin. Halve the pears and lay them on top with the flaked almonds.",
      "Bake for 45 minutes. The middle should still wobble a little. Cool in the tin.",
    ],
  },
];
export const SAMPLE_RECIPES: RecipeData[] = SAMPLES.map(({ picture: _, ...recipe }) => recipe);
const DAY = 86_400_000;
/** Earlier demos linked to photos on another website. */
const OLD_PICTURE = "https://images.unsplash.com/";
async function samplePicture(store: RecipeStore, name: DemoPicture): Promise<string> {
  const { PICTURES } = await import("./pictures");
  const bytes = Uint8Array.from(atob(PICTURES[name]), (char) => char.charCodeAt(0));
  return store.addPicture(new Blob([bytes], { type: "image/webp" }));
}
const pending = new WeakMap<typeof fetch, Promise<void>>();
export function ensureSample(
  session: PodSession,
  store: RecipeStore,
  now = new Date(),
): Promise<void> {
  if (session.mode !== "demo") return Promise.resolve();
  const existing = pending.get(session.fetch);
  if (existing) return existing;
  const task = (async () => {
    const current = await store.list();
    for (const record of current.recipes) {
      const sample = SAMPLES.find(({ name }) => name === record.data.name);
      if (sample && record.data.image?.startsWith(OLD_PICTURE))
        await store.update(record, {
          ...record.data,
          image: await samplePicture(store, sample.picture),
        });
    }
    if (current.recipes.length) return;
    const saved = [];
    for (const [index, { picture, ...recipe }] of SAMPLES.entries()) {
      const added = new Date(now.getTime() - index * 3 * DAY);
      saved.push(
        await store.create(
          {
            ...recipe,
            image: await samplePicture(store, picture),
            created: added,
            modified: added,
          },
          `sample-recipe-${index}.ttl`,
        ),
      );
    }
    const [stew, traybake, pancakes, noodles, dal] = saved;
    if (!stew || !traybake || !pancakes || !noodles || !dal)
      throw new Error("Missing demo recipes");
    await store.savePlan({
      name: weekDays(isoDay(now))[0] as string,
      monday: recipeSubject(stew.url),
      tuesdayLunch: [recipeSubject(noodles.url)],
      wednesday: recipeSubject(traybake.url),
      thursday: recipeSubject(dal.url),
      thursdayLunch: [recipeSubject(stew.url)],
      saturdayBreakfast: [recipeSubject(pancakes.url)],
    });
    await store.changeShoppingList([
      { op: "addItem", text: "2 pints milk" },
      { op: "addItem", text: "Washing-up liquid" },
    ]);
  })().catch((error: unknown) => {
    pending.delete(session.fetch);
    throw error;
  });
  pending.set(session.fetch, task);
  return task;
}
