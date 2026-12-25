// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
import {
  DAYS,
  durationFromMinutes,
  durationMinutes,
  formatDuration,
  meals,
  type PlanRecord,
  type RecipeData,
  type RecipeRecord,
  recipeSubject,
  validateRecipe,
} from "@jeswr/solid-recipe";
import { dateLocale, formatDays } from "@/lib/dates";

export type RecipeSort = "newest" | "name" | "quickest" | "rating";
export interface RecipeFilter {
  query: string;
  category: string;
  cuisine: string;
  tag: string;
  favourites: boolean;
  /** Ready in at most this many minutes; 0 for any time. */
  within: number;
  sort: RecipeSort;
}
const minutes = (data: RecipeData) =>
  durationMinutes(data.totalTime ?? "") ?? (sumTimes(data) || Number.POSITIVE_INFINITY);
const sumTimes = (data: RecipeData) =>
  (durationMinutes(data.prepTime ?? "") ?? 0) + (durationMinutes(data.cookTime ?? "") ?? 0);
/** The time to show on a card: the total, or prep and cooking together. */
export function totalTime(data: RecipeData): string {
  return (
    formatDuration(data.totalTime) ||
    (sumTimes(data) ? formatDuration(durationFromMinutes(sumTimes(data))) : "")
  );
}
const ORDER: Record<RecipeSort, (a: RecipeData, b: RecipeData) => number> = {
  name: () => 0,
  newest: (a, b) => (b.created?.getTime() ?? 0) - (a.created?.getTime() ?? 0),
  quickest: (a, b) => minutes(a) - minutes(b) || 0,
  rating: (a, b) => (b.rating ?? -1) - (a.rating ?? -1),
};
export function filterRecipes(
  recipes: readonly RecipeRecord[],
  { query, category, cuisine, tag, favourites, within, sort }: RecipeFilter,
): RecipeRecord[] {
  const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  return recipes
    .filter(
      ({ data }) =>
        (!category || data.category === category) &&
        (!cuisine || data.cuisine === cuisine) &&
        (!tag || data.keywords?.includes(tag)) &&
        (!favourites || data.favourite) &&
        (!within || minutes(data) <= within) &&
        terms.every((term) =>
          [
            data.name,
            data.description,
            data.author,
            data.category,
            data.cuisine,
            data.note,
            ...(data.keywords ?? []),
            ...data.ingredients,
          ]
            .join(" ")
            .toLowerCase()
            .includes(term),
        ),
    )
    .sort((a, b) => ORDER[sort](a.data, b.data) || a.data.name.localeCompare(b.data.name));
}
/** The values of one field across the box, for a filter menu. */
export function facet(
  recipes: readonly RecipeRecord[],
  field: "category" | "cuisine" | "keywords",
): string[] {
  const values = recipes.flatMap(({ data }) => data[field] ?? []);
  return [...new Set(values)].sort((a, b) => a.localeCompare(b));
}

const DAY_MS = 86_400_000;
export function isoDay(date: Date): string {
  return new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()))
    .toISOString()
    .slice(0, 10);
}
/** The seven days, Monday first, of the week that holds `day` ("YYYY-MM-DD"). */
export function weekDays(day: string, offset = 0): string[] {
  const start = new Date(`${day}T00:00:00Z`);
  start.setUTCDate(start.getUTCDate() - ((start.getUTCDay() + 6) % 7) + offset * 7);
  return Array.from({ length: 7 }, (_, index) =>
    new Date(start.getTime() + index * DAY_MS).toISOString().slice(0, 10),
  );
}
// Days are written the reader's own way; the examples are British. Tests name a locale.
const say = (day: string, options: Intl.DateTimeFormatOptions, locale = dateLocale()) =>
  new Date(`${day}T00:00:00Z`)
    .toLocaleDateString(locale, { ...options, timeZone: "UTC" })
    // "Fri, 8 Jan" reads better in a line of text without its comma.
    .replace(/^(\p{L}+), (?=\d)/u, "$1 ");
/** "Fri 8 Jan" */
export const shortDay = (day: string, locale = dateLocale()) =>
  say(day, { weekday: "short", day: "numeric", month: "short" }, locale);
/** "Friday 8 January" */
export const longDay = (day: string, locale = dateLocale()) =>
  say(day, { weekday: "long", day: "numeric", month: "long" }, locale);
/** "Friday", or "Fri" */
export const weekdayName = (day: string, weekday: "long" | "short", locale = dateLocale()) =>
  say(day, { weekday }, locale);
/** "8 Jan" */
export const dayAndMonth = (day: string, locale = dateLocale()) =>
  say(day, { day: "numeric", month: "short" }, locale);
/** "21–27 Dec 2026" */
export const weekLabel = (days: readonly string[], locale = dateLocale()) =>
  formatDays(days[0] as string, days[6] as string, locale);
/** A recipe still being saved has no address yet, so no plan can point at it. */
export const subjectOf = ({ url }: Pick<RecipeRecord, "url">): string | undefined =>
  url.startsWith("local:") ? undefined : recipeSubject(url);
/** The days a recipe is planned for, in date order, each once, from every week's plan. */
export function plannedDays(plans: readonly PlanRecord[], subject: string): string[] {
  return plans
    .flatMap(({ data }) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(data.name)) return [];
      const days = weekDays(data.name);
      return meals(data).flatMap(({ day, recipe }) =>
        recipe === subject ? [days[DAYS.indexOf(day)] as string] : [],
      );
    })
    .filter((day, index, all) => all.indexOf(day) === index)
    .sort();
}
/** "Mon 21 Dec, Thu 24 Dec and 2 more days" */
export function listDays(days: readonly string[], locale = dateLocale()): string {
  const shown = days.slice(0, 3).map((day) => shortDay(day, locale));
  const more = days.length - shown.length;
  if (more) shown.push(`${more} more ${more === 1 ? "day" : "days"}`);
  return shown.length > 1
    ? `${shown.slice(0, -1).join(", ")} and ${shown.at(-1)}`
    : (shown[0] ?? "");
}
/** The total to show in the form: only one that prep and cooking don't already explain. */
export function ownTotal(data: RecipeData | undefined): number | undefined {
  const total = durationMinutes(data?.totalTime ?? "");
  return data && total !== sumTimes(data) ? total : undefined;
}
export function recipeFromForm(
  form: FormData,
  original?: RecipeData,
  now = new Date(),
): RecipeData {
  const get = (key: string) => String(form.get(key) ?? "").trim();
  const optional = (key: string) => get(key) || undefined;
  const time = (key: string) => {
    const raw = get(key);
    if (!raw) return undefined;
    const minutes = Number(raw);
    if (!Number.isFinite(minutes) || minutes < 0)
      throw new TypeError("Enter a cooking time in minutes, zero or more");
    return durationFromMinutes(minutes);
  };
  const lines = (key: string) =>
    get(key)
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
  const data: RecipeData = {
    name: get("name"),
    description: optional("description"),
    image: optional("image"),
    url: optional("url"),
    author: optional("author"),
    recipeYield: optional("recipeYield"),
    prepTime: time("prepTime"),
    cookTime: time("cookTime"),
    totalTime: time("totalTime"),
    category: optional("category"),
    cuisine: optional("cuisine"),
    ingredients: lines("ingredients"),
    instructions: lines("instructions"),
    note: get("note").replace(/\r\n?/g, "\n") || undefined,
    keywords: get("keywords")
      .split(",")
      .map((tag) => tag.trim())
      .filter(Boolean),
    calories: optional("calories"),
    rating: get("rating") ? Number(get("rating")) : undefined,
    favourite: original?.favourite ?? false,
    created: original?.created ?? now,
    modified: now,
  };
  // Prep and cooking give the total unless the cook wrote another one, say for resting time.
  const total = sumTimes(data);
  if (!data.totalTime && total) data.totalTime = durationFromMinutes(total);
  validateRecipe(data);
  return data;
}

/** What to call a copy: "Soup (copy)", then "Soup (copy 2)", also for a copy of a copy. */
export function copyName(name: string, names: readonly string[]): string {
  const base = name.replace(/ \(copy(?: \d+)?\)$/, "");
  const taken = new Set(names);
  let copy = `${base} (copy)`;
  for (let count = 2; taken.has(copy); count++) copy = `${base} (copy ${count})`;
  return copy;
}
