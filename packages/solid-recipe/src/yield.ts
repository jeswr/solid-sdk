// AUTHORED-BY Claude Opus 5.6
import { formatNumber, plural, singular } from "./quantity.js";

export interface RecipeYield {
  count: number;
  /** The yield for another number of them: "6 servings", "1 pancake". */
  label(count: number): string;
}

/** Understand "4 servings", "Serves 4 to 6", "Makes 12 muffins", "8 pancakes" and a bare "4". */
export function parseYield(text: string | undefined): RecipeYield | undefined {
  const match =
    /^\s*(?:serves|makes|yields?|for)?[\s:]*(\d{1,3})(?:\s*(?:–|—|-|to)\s*(\d{1,3}))?\s*(.*)$/i.exec(
      text ?? "",
    );
  const count = Number(match?.[1]);
  if (!match || !count) return undefined;
  const top = match[2];
  let noun = (match[3] as string).trim();
  if (/^[/.\d]/.test(noun)) return undefined;
  if (!noun || /^(?:people|persons?|portions?|servings?)\b/i.test(noun)) noun = "servings";
  const [word = "", ...rest] = noun.split(" ");
  const suffix = rest.length ? ` ${rest.join(" ")}` : "";
  return {
    count,
    label(next) {
      if (top && next === count) return `${count} to ${top} ${noun}`;
      // Longer names ("large loaves") are left alone rather than guessed at.
      const name = suffix ? noun : next > 1 ? plural(singular(word)) : singular(word);
      return `${formatNumber(next)} ${name}`;
    },
  };
}
