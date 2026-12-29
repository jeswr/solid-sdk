// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6

import { entities, type RecipeData as GeneratedRecipe } from "./generated/model.js";

export { type MealPlanData, parseMealPlan, serializeMealPlan } from "./meal-plan.js";
export { DAYS, type Day } from "./meals.js";

export const RECIPE_CLASS = "http://schema.org/Recipe";
export const MEAL_PLAN_CLASS = "https://jeswr.org/ns/recipe#MealPlan";
/** The longest notes a recipe can hold, in characters. */
export const MAX_NOTE_LENGTH = 10_000;

type OptionalRecipeFields = Omit<
  GeneratedRecipe,
  "name" | "ingredients" | "instructions" | "orderedIngredients" | "orderedInstructions"
>;
export type RecipeData = {
  [Key in keyof OptionalRecipeFields]: OptionalRecipeFields[Key] | undefined;
} & {
  name: string;
  ingredients: string[];
  instructions: string[];
};

/** Something about a recipe that the person can put right, in words for them. */
export class RecipeInputError extends TypeError {
  override name = "RecipeInputError";
}

/** RDF sets do not preserve order or duplicates. Prefix each literal before generation. */
export function encodeOrdered(lines: readonly string[]): string[] {
  if (lines.length > 2000) throw new RecipeInputError("Too many recipe lines (maximum 2,000)");
  return lines.map((line, index) => `${String(index).padStart(6, "0")}:${line}`);
}

/** Invalid private copies return undefined; callers must use the standard text instead. */
export function decodeOrdered(lines: readonly string[]): string[] | undefined {
  // The generator rejects this prefix pattern; contiguity and the read cap are domain policy.
  if (lines.length > 2000 || lines.some((line) => !/^\d{6}:/.test(line))) return undefined;
  const sorted = [...lines].sort();
  if (sorted.some((line, index) => !line.startsWith(`${String(index).padStart(6, "0")}:`)))
    return undefined;
  return sorted.map((line) => line.slice(7));
}

/** Trust private ordering only while it agrees with schema.org-only writers. */
function reconcileOrdered(standard: string[] = [], ordered: string[] = []): string[] {
  const decoded = decodeOrdered(ordered);
  const standardValues = new Set(standard);
  return decoded &&
    new Set(decoded).size === standardValues.size &&
    decoded.every((line) => standardValues.has(line))
    ? decoded
    : standard;
}

export function toGenerated(data: RecipeData): GeneratedRecipe {
  return {
    ...data,
    orderedIngredients: encodeOrdered(data.ingredients),
    orderedInstructions: encodeOrdered(data.instructions),
  };
}
export function validateRecipe(data: RecipeData): void {
  const url = "https://recipe.invalid/check";
  const raw = toGenerated(data);
  const parsed = entities.Recipe.parse(url, entities.Recipe.build(url, raw));
  if (!parsed || !data.name.trim()) throw new RecipeInputError("Give your recipe a name");
  if (data.note !== undefined && data.note.length > MAX_NOTE_LENGTH)
    throw new RecipeInputError(
      `Keep your notes to ${MAX_NOTE_LENGTH.toLocaleString("en")} characters`,
    );
  // Optional invalid values otherwise drop silently in the runtime. A form must report them.
  for (const key of [
    "image",
    "url",
    "prepTime",
    "cookTime",
    "totalTime",
    "rating",
    "created",
    "modified",
  ] as const) {
    if (data[key] !== undefined && parsed[key] === undefined)
      throw new RecipeInputError(`Check the recipe ${key}`);
  }
}
export async function serializeRecipe(url: string, data: RecipeData): Promise<string> {
  validateRecipe(data);
  return entities.Recipe.serialize(url, toGenerated(data));
}
export async function parseRecipe(
  url: string,
  body: string,
  contentType = "text/turtle",
): Promise<RecipeData | undefined> {
  return fromGenerated(await entities.Recipe.parseDocument(url, body, contentType));
}

export function fromGenerated(data: GeneratedRecipe | undefined): RecipeData | undefined {
  const { orderedIngredients, orderedInstructions, ...plain } = data ?? {};
  return data
    ? {
        ...plain,
        name: data.name,
        ingredients: reconcileOrdered(data.ingredients, orderedIngredients),
        instructions: reconcileOrdered(data.instructions, orderedInstructions),
        ...(data.note !== undefined && { note: data.note.slice(0, MAX_NOTE_LENGTH) }),
      }
    : undefined;
}
export const recipeSubject = entities.Recipe.subject;
