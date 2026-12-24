// AUTHORED-BY Claude Opus 5.6
/** One recipe from a Paprika export, already unpacked. Nothing here runs or renders the input. */
import { durationFromMinutes } from "./format.js";
import { type RecipeData, validateRecipe } from "./model.js";
import { joinNotes } from "./notes.js";
import { findTimers } from "./timers.js";

/** Longer than any recipe, and short enough for every pattern here. */
const LONGEST = 200_000;
const MAX_LINES = 1900;

export interface PaprikaRecipe {
  data: RecipeData;
  /** Its picture, in base64, when the export holds one. */
  photo?: string | undefined;
}
/** "1 hr 20 min", "20 minutes" or a bare "20". */
function minutesOf(text: string | undefined): number | undefined {
  if (!text) return undefined;
  if (/^\d{1,4}$/.test(text)) return Number(text);
  const seconds = findTimers(text.slice(0, 200))[0]?.seconds;
  return seconds && seconds / 60;
}
function webAddress(text: string | undefined): string | undefined {
  if (!text || !URL.canParse(text)) return undefined;
  const url = new URL(text);
  return /^https?:$/.test(url.protocol) && !url.username && !url.password ? url.href : undefined;
}
/** Read one recipe of a Paprika export. Fields that make no sense are left out. */
export function fromPaprika(value: unknown): PaprikaRecipe {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw new TypeError("This isn't a Paprika recipe");
  const row = value as Record<string, unknown>;
  const text = (key: string) => {
    const found = row[key];
    return (typeof found === "string" && found.slice(0, LONGEST).trim()) || undefined;
  };
  const line = (key: string) => text(key)?.replace(/\s+/g, " ").slice(0, 1000);
  const lines = (key: string) =>
    (text(key) ?? "")
      .split(/\r?\n/)
      .map((entry) => entry.trim())
      .filter(Boolean)
      .slice(0, MAX_LINES);
  const name = line("name");
  if (!name || !("ingredients" in row || "directions" in row))
    throw new TypeError("This isn't a Paprika recipe");
  const time = (key: string) => {
    const minutes = minutesOf(line(key));
    return minutes === undefined ? undefined : durationFromMinutes(minutes);
  };
  const [prepTime, cookTime] = [time("prep_time"), time("cook_time")];
  const prepared = (minutesOf(line("prep_time")) ?? 0) + (minutesOf(line("cook_time")) ?? 0);
  const nutrition = lines("nutritional_info");
  const calories = /(\d{1,5})(?:\.\d+)?\s*k?cal\b|\bcalories:?\s*(\d{1,5})/i.exec(
    nutrition.join(" ").slice(0, 2000),
  );
  const only = calories && nutrition.join(" ").trim() === calories[0].trim();
  const stamp = line("created");
  const created = new Date(stamp?.replace(" ", "T") ?? "");
  const rating = Number(row.rating);
  const servings = line("servings");
  const data: RecipeData = {
    name: name.slice(0, 200),
    description: text("description"),
    image: webAddress(line("image_url")),
    url: webAddress(line("source_url")),
    author: line("source"),
    recipeYield: servings && /^\d+$/.test(servings) ? `${servings} servings` : servings,
    prepTime,
    cookTime,
    totalTime: time("total_time") ?? (prepared ? durationFromMinutes(prepared) : undefined),
    keywords: [
      ...new Set(
        (Array.isArray(row.categories) ? row.categories : [])
          .slice(0, 100)
          .flatMap((tag) => (typeof tag === "string" ? tag.split(",") : []))
          .map((tag) => tag.trim())
          .filter(Boolean),
      ),
    ],
    ingredients: lines("ingredients"),
    instructions: joinNotes(
      lines("directions"),
      [
        ...lines("notes"),
        ...(line("difficulty") ? [`Difficulty: ${line("difficulty")}`] : []),
        ...(only ? [] : nutrition),
      ].slice(0, 99),
    ),
    calories: calories ? `${calories[1] ?? calories[2]} kcal` : undefined,
    rating: rating >= 1 && rating <= 5 ? rating : undefined,
    favourite: row.on_favorites === true || row.on_favorites === 1,
    created: Number.isNaN(created.getTime()) ? undefined : created,
  };
  validateRecipe(data);
  const photo = row.photo_data;
  return { data, photo: typeof photo === "string" && photo ? photo : undefined };
}
