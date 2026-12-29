// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
import { normalizeDuration } from "./format.js";
import { type RecipeData, RecipeInputError, validateRecipe } from "./model.js";
import { htmlToText, recipeFromText } from "./plain-text.js";

export type JsonObject = Record<string, unknown>;
export function object(value: unknown): JsonObject | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as JsonObject)
    : undefined;
}
function raw(value: unknown): string | undefined {
  return typeof value === "string" && value.trim()
    ? value.trim()
    : typeof value === "number" && Number.isFinite(value)
      ? String(value)
      : undefined;
}
/** The longest text that is read from one field. What follows is left out before any searching. */
export const MAX_TEXT = 200_000;
/** A picture inside the text of an address, which is never searched. */
const PICTURE = /^data:image\//i;
export const tooLong = (value: unknown) =>
  typeof value === "string" && value.length > MAX_TEXT && !PICTURE.test(value);
/** Many sites put markup and entities inside their structured data. Lines stay separate. */
export function prose(value: unknown): string | undefined {
  const found = raw(value);
  if (!found || PICTURE.test(found)) return found;
  const kept = found.slice(0, MAX_TEXT);
  return (/[<&]/.test(kept) ? htmlToText(kept) : kept) || undefined;
}
export function text(value: unknown): string | undefined {
  return prose(value)?.replace(/\s+/g, " ");
}
export function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : value == null ? [] : [value];
}
export function strings(value: unknown): string[] {
  return list(value)
    .map(text)
    .filter((entry): entry is string => entry !== undefined);
}
export function http(value: unknown, base?: string): string | undefined {
  for (const entry of list(value)) {
    const row = object(entry);
    const address = raw(entry) ?? raw(row?.url) ?? raw(row?.contentUrl) ?? raw(row?.["@id"]);
    if (!address) continue;
    try {
      const url = new URL(address, base);
      if (["https:", "http:"].includes(url.protocol) && !url.username && !url.password)
        return url.href;
    } catch {
      /* Ignore unsafe or relative source URLs. */
    }
  }
  return undefined;
}
export function* recipes(json: unknown): Generator<JsonObject> {
  // Iterative, bounded traversal prevents pathological @graph nesting from exhausting the stack.
  const pending = [json];
  const seen = new Set<unknown>();
  for (let visited = 0; visited < pending.length && visited < 10000; visited++) {
    const value = pending[visited];
    if (seen.has(value)) continue;
    seen.add(value);
    if (Array.isArray(value)) {
      pending.push(...value.slice(0, Math.max(0, 10000 - pending.length)));
      continue;
    }
    const row = object(value);
    if (!row) continue;
    if (
      strings(row["@type"]).some((type) =>
        [
          "Recipe",
          "https://schema.org/Recipe",
          "http://schema.org/Recipe",
          "schema:Recipe",
        ].includes(type),
      )
    )
      yield row;
    if (row["@graph"]) pending.push(row["@graph"]);
    if (row.mainEntity) pending.push(row.mainEntity);
  }
}
function steps(value: unknown, depth = 0): string[] {
  if (depth > 30) throw new RecipeInputError("Recipe instructions are nested too deeply");
  const entries = list(value);
  const sections = entries.filter((entry) => object(entry)?.itemListElement !== undefined);
  return entries.flatMap((entry) => {
    const row = object(entry);
    if (row?.itemListElement !== undefined) {
      const inner = steps(row.itemListElement, depth + 1);
      // One section is the whole method; several need their names: "For the sauce:".
      const name = sections.length > 1 && text(row.name)?.replace(/:$/, "");
      return name && inner.length ? [`${name}:`, ...inner] : inner;
    }
    const content = prose(row?.text) ?? prose(entry) ?? prose(row?.name);
    return content
      ? content
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter(Boolean)
      : [];
  });
}
export function duration(value: unknown): string | undefined {
  const found = raw(value);
  if (!found) return undefined;
  const weeks = /^P(\d+)W$/.exec(found);
  const result = weeks ? `P${Number(weeks[1]) * 7}D` : found;
  return normalizeDuration(result);
}
/** Sites often give both "4" and "4 servings": keep the one that says what there are four of. */
function yields(value: unknown): string | undefined {
  const found = strings(value);
  const named = (entry: string) => /\p{L}/u.test(entry.slice(entry.search(/\d|$/)));
  return found.find(named) ?? (found.join(", ") || undefined);
}
/** `base` is the page's own address, for relative pictures and a missing source link. */
export function fromSchemaOrgJsonLd(json: unknown, base?: string): RecipeData {
  let firstError: unknown;
  for (const row of recipes(typeof json === "string" ? JSON.parse(json) : json)) {
    try {
      return readRecipe(row, base);
    } catch (error) {
      firstError ??= error;
    }
  }
  throw firstError ?? new RecipeInputError("No schema.org Recipe found");
}
export function readRecipe(row: JsonObject, base?: string): RecipeData {
  const name = text(row.name);
  if (!name) throw new RecipeInputError("The recipe needs a name");
  const recipe: RecipeData = {
    name,
    description: text(row.description),
    image: http(row.image, base),
    url: http(row.url, base) ?? http(row.mainEntityOfPage, base) ?? base,
    author:
      list(row.author)
        .map((author) => text(object(author)?.name) ?? text(author))
        .filter(Boolean)
        .join(", ") || undefined,
    recipeYield: yields(row.recipeYield),
    prepTime: duration(row.prepTime),
    cookTime: duration(row.cookTime),
    totalTime: duration(row.totalTime),
    category: strings(row.recipeCategory).join(", ") || undefined,
    cuisine: strings(row.recipeCuisine).join(", ") || undefined,
    keywords: strings(row.keywords)
      .flatMap((item) => item.split(","))
      .map((item) => item.trim())
      .filter(Boolean),
    ingredients: strings(row.recipeIngredient ?? row.ingredients),
    instructions: steps(row.recipeInstructions),
    calories: text(object(row.nutrition)?.calories),
    favourite: false,
  };
  validateRecipe(recipe);
  return recipe;
}

/** Read JSON only. No DOM insertion, script execution, remote contexts or network access. */
export function extractRecipeJsonLd(html: string): unknown[] {
  if (html.length > 5_000_000) throw new RecipeInputError("Paste a page smaller than 5 MB");
  const result: unknown[] = [];
  // Script raw-text ends at its first closing tag. Quoted attributes may contain '>'.
  const opening = /<script\b/gi;
  const closing = /<\/script\s*>/gi;
  let cursor = 0;
  while (cursor < html.length) {
    opening.lastIndex = cursor;
    const start = opening.exec(html);
    if (!start) break;
    const attributeStart = opening.lastIndex;
    let end = attributeStart;
    let quote = "";
    for (; end < html.length; end++) {
      const char = html[end];
      if (quote) {
        if (char === quote) quote = "";
      } else if (char === '"' || char === "'") quote = char;
      else if (char === ">") break;
    }
    if (end === html.length) break;
    closing.lastIndex = end + 1;
    const close = closing.exec(html);
    if (!close) break; // An unclosed raw-text script consumes the rest of the page.
    cursor = closing.lastIndex;
    const attributes = html.slice(attributeStart, end);
    const type = /(?:^|\s)type\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i.exec(attributes);
    if ((type?.[1] ?? type?.[2] ?? type?.[3] ?? "").trim().toLowerCase() !== "application/ld+json")
      continue;
    try {
      result.push(JSON.parse(html.slice(end + 1, close.index).replace(/^\s*<!--|-->\s*$/g, "")));
    } catch {
      /* A broken block must not hide a later valid recipe. */
    }
  }
  return result;
}
/**
 * Read a recipe from page source, Recipe JSON-LD or plain text, whichever `source` is.
 * `page` is the address it came from, when known.
 */
export function importRecipe(source: string, page?: string): RecipeData {
  if (source.length > 5_000_000) throw new RecipeInputError("Paste a page smaller than 5 MB");
  const start = source.trim().charAt(0);
  if (start === "{" || start === "[") return fromSchemaOrgJsonLd(source, page);
  if (start !== "<") return { ...recipeFromText(source), url: page };
  for (const block of extractRecipeJsonLd(source)) {
    try {
      return fromSchemaOrgJsonLd(block, page);
    } catch {
      /* Try the next structured-data block. */
    }
  }
  try {
    return { ...recipeFromText(htmlToText(source)), url: page };
  } catch {
    throw new RecipeInputError(
      "No recipe found. Copy the recipe's text from the page and paste that.",
    );
  }
}
