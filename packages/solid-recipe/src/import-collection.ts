// AUTHORED-BY Claude Opus 5.6
/**
 * Whole collections from other recipe apps, and this app's own download. Everything here reads
 * plain values that were already unpacked: no network, no DOM and nothing is run. Each recipe is
 * read by itself, so that one that can't be read never costs the others.
 */
import { durationFromMinutes, durationMinutes } from "./format.js";
import {
  duration,
  http,
  type JsonObject,
  list,
  object,
  prose,
  readRecipe,
  recipes,
  strings,
  text,
  tooLong,
} from "./import.js";
import { MAX_NOTE_LENGTH, type RecipeData, RecipeInputError, validateRecipe } from "./model.js";

/** A picture that came with a recipe: inside it, or in a file beside it. */
export type FoundPicture = { base64: string } | { path: string };
export interface FoundRecipe {
  data: RecipeData;
  picture?: FoundPicture;
  /** What the person should know before adding it, in short sentences. */
  problems: string[];
}
/** A recipe that couldn't be read at all. */
export interface UnreadRecipe {
  name: string;
  problem: string;
}
export interface FoundRecipes {
  recipes: FoundRecipe[];
  unread: UnreadRecipe[];
}

export const UNTITLED = "Untitled recipe";
/** The meals and courses that a recipe box filters by. What else an app calls a category is a tag. */
const COURSES = new Map(
  [
    ["Breakfast", "Breakfasts", "Brunch"],
    ["Lunch", "Lunches"],
    [
      "Dinner",
      "Dinners",
      "Main",
      "Mains",
      "Main course",
      "Main courses",
      "Main dish",
      "Main dishes",
    ],
    ["Side", "Sides", "Side dish", "Side dishes"],
    ["Soup", "Soups"],
    ["Salad", "Salads"],
    ["Dessert", "Desserts", "Pudding", "Puddings"],
    ["Baking", "Baked goods"],
    ["Snack", "Snacks"],
    ["Drink", "Drinks", "Beverage", "Beverages"],
  ].flatMap((names) => names.map((name) => [name.toLowerCase(), names[0] as string])),
);
function sortCategories(names: readonly string[]) {
  const split = names.flatMap((name) => name.split(",")).map((name) => name.trim());
  const tags = [...new Set(split.filter(Boolean))];
  const course = tags.find((name) => COURSES.has(name.toLowerCase()));
  return {
    category: course && COURSES.get(course.toLowerCase()),
    keywords: tags.filter((name) => name !== course),
  };
}

const NUMBERS: Record<string, number> = { "½": 0.5, "¼": 0.25, "¾": 0.75, "⅓": 1 / 3, "⅔": 2 / 3 };
const UNITS: readonly [RegExp, number][] = [
  [/^d/i, 1440],
  [/^(?:h|std)/i, 60],
  [/^m/i, 1],
  [/^s/i, 1 / 60],
];
/** "1 hr 30 min", "1½ hours", "1:30", "45" (minutes) or a duration such as "PT45M". */
export function cookingTime(value: unknown): string | undefined {
  const found = text(value)?.slice(0, 100);
  if (!found) return undefined;
  const standard = duration(found.toUpperCase());
  if (standard) return durationMinutes(standard) ? standard : undefined;
  const clock = /^(\d{1,2}):([0-5]\d)$/.exec(found);
  let minutes = clock ? Number(clock[1]) * 60 + Number(clock[2]) : 0;
  if (/^\d{1,5}$/.test(found)) minutes = Number(found);
  else if (!clock)
    for (const [, whole, part, unit] of found.matchAll(
      /(\d{1,5}(?:[.,]\d{1,3})?)?\s*([½¼¾⅓⅔])?\s*(\p{L}+)/gu,
    )) {
      const size = UNITS.find(([pattern]) => pattern.test(unit as string));
      if (size && (whole || part))
        minutes +=
          (Number((whole ?? "0").replace(",", ".")) + (part ? (NUMBERS[part] as number) : 0)) *
          size[1];
    }
  return minutes > 0 ? durationFromMinutes(minutes) : undefined;
}

const isAddress = (value: string) => /^https?:\/\//i.test(value) && URL.canParse(value);
/** Apps keep a website's address, its name or a person's name in one "source" field. */
function readSource(address: unknown, name: unknown): Pick<RecipeData, "url" | "author"> {
  const [link, label] = [text(address), text(name)];
  const url = http(link) ?? (label && isAddress(label) ? http(label) : undefined);
  const person = [label, link].find(
    (value) => value && !isAddress(value) && !/^\S+\.\S+$/.test(value),
  );
  return { url, author: person };
}
/**
 * One line per item. Headings, written "# Sauce" or "## Sauce" by some apps, become "Sauce:".
 * Every pattern has a limit, so that a long line costs no more than its length.
 */
function lines(value: unknown): string[] {
  return (Array.isArray(value) ? value : [value])
    .map(prose)
    .join("\n")
    .split(/\r?\n/)
    .map((line) =>
      line
        .replace(/\[photo:[^\]]{0,300}\]/gi, "")
        .replace(/\[(?:recipe|url):([^\]]{0,2000})\]/gi, "$1")
        .replace(/\*\*([^*]{1,2000})\*\*/g, "$1")
        .replace(/\s+/g, " ")
        .trim(),
    )
    .map((line) =>
      /^#{1,6} ?[^# ]/.test(line) ? `${line.replace(/^#{1,6} ?/, "").replace(/ ?:$/, "")}:` : line,
    )
    .filter(Boolean);
}
/** The app numbers the steps itself. */
function steps(value: unknown): string[] {
  const found = lines(value);
  const numbered = found.filter((line) => /^\d{1,3}[.)]\s/.test(line));
  return /^1[.)]\s/.test(numbered[0] ?? "")
    ? found.map((line) => line.replace(/^\d{1,3}[.)]\s+/, ""))
    : found;
}
function rating(value: unknown): number | undefined {
  const stars = Number(text(value));
  return stars > 0 && stars <= 5 ? stars : undefined;
}
function date(value: unknown): Date | undefined {
  const found = text(value);
  if (!found) return undefined;
  // "2024-03-01 18:30:00" is on the clock of the device that wrote it.
  const read = new Date(/^\d{4}-\d\d-\d\d \d/.test(found) ? found.replace(" ", "T") : found);
  return read.getTime() > 0 && read.getTime() < 8.64e15 / 1000 ? read : undefined;
}
const calories = (value: unknown) =>
  /\d[\d.,]{0,15}\s{0,5}(?:k?cal\b|calories)/i.exec(prose(value) ?? "")?.[0] ??
  /calories\W{0,3}(\d[\d.,]{0,15})/i.exec(prose(value) ?? "")?.[1];

interface Fields
  extends Partial<Omit<RecipeData, "ingredients" | "instructions">>,
    Pick<RecipeData, "ingredients" | "instructions"> {
  picture?: FoundPicture | undefined;
  /** What the recipe model has no field for goes under the notes, so that nothing is lost. */
  extra?: Record<string, string | undefined>;
}
function found({ picture, extra = {}, ...fields }: Fields): FoundRecipe {
  const problems: string[] = [];
  const more = Object.entries(extra).flatMap(([label, value]) => {
    const kept = prose(value);
    return kept ? [`${label}: ${kept}`] : [];
  });
  let note = [fields.note?.trim(), ...more].filter(Boolean).join("\n\n") || undefined;
  if (note && note.length > MAX_NOTE_LENGTH) {
    note = note.slice(0, MAX_NOTE_LENGTH);
    problems.push("Its notes are too long, so the end is left out.");
  }
  const data: RecipeData = {
    keywords: [],
    favourite: false,
    ...(fields as RecipeData),
    name: fields.name || UNTITLED,
    note,
  };
  validateRecipe(data);
  if (!fields.name) problems.push("It has no name.");
  if (!data.ingredients.length && !data.instructions.length)
    problems.push("It has no ingredients or method.");
  return { data, ...(picture && { picture }), problems };
}
const inline = (value: unknown): FoundPicture | undefined =>
  typeof value === "string" && value ? { base64: value } : undefined;
/** Times that say something other than how long, such as "overnight". */
const otherTime = (value: unknown) =>
  cookingTime(value) || !/\p{L}/u.test(text(value) ?? "") ? undefined : text(value);

function fromPaprika(row: JsonObject): FoundRecipe {
  const picture = inline(row.photo_data) ?? inline(object(list(row.photos)[0])?.data);
  const nutrition = prose(row.nutritional_info);
  return found({
    name: text(row.name),
    description: text(row.description),
    ...readSource(row.source_url, row.source),
    image: picture ? undefined : http(row.image_url),
    picture,
    recipeYield: text(row.servings),
    prepTime: cookingTime(row.prep_time),
    cookTime: cookingTime(row.cook_time),
    totalTime: cookingTime(row.total_time),
    ...sortCategories(strings(row.categories)),
    ingredients: lines(row.ingredients),
    instructions: steps(row.directions),
    calories: calories(nutrition),
    rating: rating(row.rating),
    favourite: row.on_favorites === true || row.on_favorites === 1,
    created: date(row.created),
    note: prose(row.notes),
    extra: {
      Difficulty: text(row.difficulty),
      Nutrition: nutrition,
      "Prep time": otherTime(row.prep_time),
      "Cooking time": otherTime(row.cook_time),
      "Total time": otherTime(row.total_time),
    },
  });
}

const SWIFT_EPOCH = Date.UTC(2001, 0, 1);
function fromMela(row: JsonObject): FoundRecipe {
  const nutrition = prose(row.nutrition);
  return found({
    name: text(row.title),
    description: text(row.text),
    ...readSource(row.link, undefined),
    picture: inline(list(row.images)[0]),
    recipeYield: text(row.yield),
    prepTime: cookingTime(row.prepTime),
    cookTime: cookingTime(row.cookTime),
    totalTime: cookingTime(row.totalTime),
    ...sortCategories(strings(row.categories)),
    ingredients: lines(row.ingredients),
    instructions: steps(row.instructions),
    calories: calories(nutrition),
    favourite: row.favorite === true,
    // Seconds since 2001, the way Apple's platforms count.
    created:
      typeof row.date === "number"
        ? date(new Date(SWIFT_EPOCH + Math.min(row.date, 1e10) * 1000).toISOString())
        : undefined,
    note: prose(row.notes),
    extra: {
      Nutrition: nutrition,
      "Prep time": otherTime(row.prepTime),
      "Cooking time": otherTime(row.cookTime),
      "Total time": otherTime(row.totalTime),
    },
  });
}

function fromTandoor(row: JsonObject): FoundRecipe {
  const named = (value: unknown) => text(object(value)?.name);
  const parts = list(row.steps)
    .map(object)
    .filter((step): step is JsonObject => step !== undefined);
  const ingredient = (value: unknown) => {
    const item = object(value) ?? {};
    const note = text(item.note);
    if (item.is_header === true) return note ? `${note.replace(/:$/, "")}:` : "";
    const amount = item.no_amount === true ? 0 : Math.round(Number(item.amount) * 1000) / 1000;
    return [amount || "", amount ? named(item.unit) : "", named(item.food)]
      .filter(Boolean)
      .join(" ")
      .concat(note ? `, ${note}` : "");
  };
  const servings = Number(row.servings);
  return found({
    name: text(row.name),
    description: text(row.description),
    url: http(row.source_url),
    recipeYield: servings > 0 ? `${servings} ${text(row.servings_text) ?? "servings"}` : undefined,
    prepTime: cookingTime(row.working_time),
    cookTime: cookingTime(row.waiting_time),
    ...sortCategories(list(row.keywords).flatMap((word) => named(word) ?? [])),
    ingredients: parts.flatMap((step) => list(step.ingredients).map(ingredient)).filter(Boolean),
    instructions: parts.flatMap((step) => {
      const own = list(step.ingredients).map(ingredient);
      // A step can name its ingredients by their place in the list.
      const method = prose(step.instruction)?.replace(
        /\{\{\s*ingredients\[(\d{1,3})\]\s*\}\}/g,
        (_, index) => own[Number(index)] ?? "",
      );
      const name = parts.length > 1 && text(step.name);
      return [...(name && method ? [`${name.replace(/:$/, "")}:`] : []), ...steps(method)];
    }),
    calories: calories(`${text(object(row.nutrition)?.calories) ?? ""} kcal`),
  });
}

function fromMealie(row: JsonObject): FoundRecipe {
  // The two ways to export write the same names in camelCase and in snake_case.
  const get = (name: string) =>
    row[name] ?? row[name.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`)];
  const headed = (value: unknown, line: (item: JsonObject) => unknown) =>
    list(value).flatMap((entry) => {
      const item = object(entry);
      if (!item) return lines(entry);
      const title = text(item.title)?.replace(/:$/, "");
      return [...(title ? [`${title}:`] : []), ...lines(line(item))];
    });
  const amount = Number(get("recipeServings")) || Number(get("recipeYieldQuantity"));
  const made = text(get("recipeYield"));
  const names = (value: unknown) =>
    list(value).flatMap((entry) => text(object(entry)?.name) ?? text(entry) ?? []);
  return found({
    name: text(row.name),
    description: text(row.description),
    url: http(row.orgURL ?? row.org_url),
    recipeYield: amount && !/\d/.test(made ?? "") ? `${amount} ${made ?? "servings"}` : made,
    prepTime: cookingTime(get("prepTime")),
    cookTime: cookingTime(get("performTime") ?? get("cookTime")),
    totalTime: cookingTime(get("totalTime")),
    ...sortCategories([...names(get("recipeCategory")), ...names(row.tags)]),
    ingredients: headed(
      get("recipeIngredient"),
      (item) => item.display || item.originalText || item.original_text || item.note,
    ),
    instructions: headed(get("recipeInstructions"), (item) => item.text),
    calories: text(object(row.nutrition)?.calories),
    rating: rating(row.rating),
    created: date(get("createdAt") ?? get("dateAdded")),
    note:
      list(row.notes)
        .map((entry) => {
          const item = object(entry);
          return [text(item?.title), prose(item?.text) ?? prose(entry)].filter(Boolean).join("\n");
        })
        .join("\n\n") || undefined,
  });
}

/** Written in every recipe that this app downloads. */
const OWN = "recipe:favourite";
function fromSchemaOrg(row: JsonObject, own: boolean): FoundRecipe {
  const data = readRecipe({ ...row, name: text(row.name) ?? UNTITLED });
  const address = strings(list(row.image).map((image) => object(image)?.url ?? image))[0];
  const encoded = address && /^data:image\/[\w.+-]+;base64,/i.exec(address)?.[0];
  const { category, keywords } = sortCategories(strings(row.recipeCategory));
  return found({
    ...data,
    name: text(row.name),
    picture:
      address && !data.image
        ? encoded
          ? { base64: address.slice(encoded.length) }
          : { path: address }
        : undefined,
    ...(own
      ? {
          rating: rating(object(object(row.review)?.reviewRating)?.ratingValue),
          favourite: row[OWN] === true,
          note: typeof row["recipe:note"] === "string" ? row["recipe:note"] : undefined,
        }
      : {
          category: category ?? data.category,
          keywords: [...new Set([...(category ? keywords : []), ...(data.keywords as string[])])],
          // Nextcloud Cookbook marks a heading with "##".
          ingredients: lines(data.ingredients),
          instructions: steps(data.instructions),
        }),
    created: date(row.dateCreated),
  });
}

/** Whether some of a recipe's text was longer than what is read of one field. */
function hasLongText({ photo_data, photos, images, ...row }: JsonObject): boolean {
  return Object.values(row).some(
    (value) =>
      tooLong(value) ||
      list(value).some(
        (entry) => tooLong(entry) || Object.values(object(entry) ?? {}).some(tooLong),
      ),
  );
}
function readOne(row: JsonObject): FoundRecipe {
  if (typeof row.directions === "string" || typeof row.photo_data === "string")
    return fromPaprika(row);
  if (Array.isArray(row.steps)) return fromTandoor(row);
  if (typeof row.title === "string" || typeof row.instructions === "string") return fromMela(row);
  return fromMealie(row);
}
/**
 * Every recipe in parsed JSON: schema.org data (Nextcloud Cookbook, websites, this app's own
 * download), or the files of Paprika, Mela, Tandoor and Mealie, alone or in a list.
 */
export function recipesFromJson(json: unknown): FoundRecipes {
  const result: FoundRecipes = { recipes: [], unread: [] };
  const read = (row: JsonObject, name: unknown, one: () => FoundRecipe) => {
    try {
      const recipe = one();
      if (hasLongText(row)) recipe.problems.push("It is very long, so the end is left out.");
      result.recipes.push(recipe);
    } catch (error) {
      result.unread.push({
        name: text(name) ?? UNTITLED,
        problem: error instanceof RecipeInputError ? error.message : "It couldn't be read.",
      });
    }
  };
  let known = 0;
  for (const row of recipes(json)) {
    known++;
    read(row, row.name, () => fromSchemaOrg(row, OWN in row));
  }
  if (known) return result;
  for (const entry of list(json)) {
    const row = object(entry);
    // Settings and lists of other things have none of these.
    if (
      row &&
      [
        "ingredients",
        "directions",
        "instructions",
        "steps",
        "recipeIngredient",
        "recipe_ingredient",
      ].some((key) => key in row)
    )
      read(row, row.name ?? row.title, () => readOne(row));
  }
  return result;
}

/** What a Recipe Keeper page says about one recipe, by the name of each marked part. */
export type RecipeKeeperFields = Readonly<Record<string, readonly string[] | undefined>>;
export function fromRecipeKeeper(fields: RecipeKeeperFields): FoundRecipe {
  const one = (name: string) => text(fields[name]?.[0]);
  const all = (name: string) => [...(fields[name] ?? [])];
  const { category, keywords } = sortCategories([
    ...all("recipeCourse"),
    ...all("recipeCategory"),
    ...all("recipeCollection"),
  ]);
  const photo = one("photo");
  return found({
    name: one("name"),
    ...readSource(undefined, one("recipeSource")),
    picture: photo ? { path: photo } : undefined,
    recipeYield: one("recipeYield"),
    prepTime: cookingTime(one("prepTime")),
    cookTime: cookingTime(one("cookTime")),
    category,
    keywords,
    ingredients: lines(all("recipeIngredients")),
    instructions: steps(all("recipeDirections")),
    calories: Number(one("recipeNutCalories")) > 0 ? `${one("recipeNutCalories")} kcal` : undefined,
    rating: rating(one("recipeRating")),
    favourite: /^true$/i.test(one("recipeIsFavourite") ?? ""),
    note: all("recipeNotes").join("\n") || undefined,
  });
}

/**
 * Recipes as one schema.org JSON-LD document that other apps read and `recipesFromJson` reads
 * back whole. `pictures` names the file that holds a recipe's picture, by the recipe's place.
 */
export function toSchemaOrgJsonLd(
  data: readonly RecipeData[],
  pictures: readonly (string | undefined)[] = [],
): JsonObject {
  return {
    "@context": ["https://schema.org", { recipe: "https://jeswr.org/ns/recipe#" }],
    "@graph": data.map((recipe, index) => ({
      "@type": "Recipe",
      name: recipe.name,
      description: recipe.description,
      image: pictures[index] ?? recipe.image,
      url: recipe.url,
      author: recipe.author && { "@type": "Person", name: recipe.author },
      recipeYield: recipe.recipeYield,
      prepTime: recipe.prepTime,
      cookTime: recipe.cookTime,
      totalTime: recipe.totalTime,
      recipeCategory: recipe.category,
      recipeCuisine: recipe.cuisine,
      keywords: recipe.keywords,
      recipeIngredient: recipe.ingredients,
      recipeInstructions: recipe.instructions.map((line) => ({ "@type": "HowToStep", text: line })),
      nutrition: recipe.calories && {
        "@type": "NutritionInformation",
        calories: recipe.calories,
      },
      review: recipe.rating && {
        "@type": "Review",
        reviewRating: { "@type": "Rating", ratingValue: recipe.rating, bestRating: 5 },
      },
      dateCreated: recipe.created?.toISOString(),
      dateModified: recipe.modified?.toISOString(),
      [OWN]: recipe.favourite === true,
      "recipe:note": recipe.note,
    })),
  };
}
