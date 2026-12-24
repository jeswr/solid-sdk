// AUTHORED-BY Claude Opus 5.6
/** Which recipes of a collection are in the box already, so that importing twice adds nothing. */
import type { RecipeData } from "@jeswr/solid-recipe";

const plain = (text: string | undefined) =>
  (text ?? "").normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
/** An address without the parts that change between visits and visitors. */
const source = (url: string | undefined) =>
  plain(url)
    .replace(/^https?:\/\/(?:www\.)?/, "")
    .replace(/[?#].*$/, "")
    .replace(/\/$/, "");
const keys = ({ name, url, ingredients, instructions }: RecipeData) => [
  // Two people's pancakes can share a name, so that alone says nothing.
  ...(source(url) ? [JSON.stringify(["name", plain(name), source(url)])] : []),
  // Pancakes and batter puddings share their ingredients, so the method has to be the same too.
  ...(ingredients.length
    ? [JSON.stringify([ingredients.map(plain), instructions.map(plain)])]
    : instructions.length
      ? [JSON.stringify([plain(name), instructions.map(plain)])]
      : []),
];

export type Known = "box" | "file";
/**
 * For each recipe: "box" when the box holds it (the same name and source, or the same
 * ingredients and method), "file" when an earlier one in the collection is the same, or undefined.
 */
export function knownAlready(
  found: readonly RecipeData[],
  box: readonly RecipeData[],
): (Known | undefined)[] {
  const inBox = new Set(box.flatMap(keys));
  const inFile = new Set<string>();
  return found.map((data) => {
    const own = keys(data);
    const known = own.some((key) => inBox.has(key))
      ? "box"
      : own.some((key) => inFile.has(key))
        ? "file"
        : undefined;
    for (const key of own) inFile.add(key);
    return known;
  });
}
