// AUTHORED-BY Claude Opus 5.6
/** Every emoji Chat offers. It is large, so only the full picker, itself loaded on demand, imports it. */
import { EMOJI_GROUPS, FLAG_REGIONS } from "./data";
import { genders } from "./variants";

export interface Emoji {
  emoji: string;
  name: string;
  /** Other words it is found by. */
  words: readonly string[];
  /** Whether it can be shown in a skin tone. */
  toned: boolean;
}
export interface EmojiGroup {
  label: string;
  emoji: readonly Emoji[];
}

function readEntry(entry: string): Emoji[] {
  const space = entry.indexOf(" ");
  const marked = entry.slice(0, space);
  // The keycap emoji start with a mark's character, but none ends in one.
  const emoji = marked.replace(/[*=]+$/, "");
  const marks = marked.slice(emoji.length);
  const [name = "", words = ""] = entry.slice(space + 1).split("|");
  const toned = marks.includes("*");
  const first = { emoji, name, words: words ? words.split(" ") : [], toned };
  if (!marks.includes("=")) return [first];
  return [first, ...genders(emoji, name).map((variant) => ({ ...first, ...variant }))];
}
/** What people call a country whose two letters or full name they would not type. */
const ALSO: Readonly<Record<string, readonly string[]>> = {
  GB: ["uk", "britain", "british"],
  US: ["usa", "america", "american"],
  AE: ["uae"],
};
function readFlag(region: string, names: Intl.DisplayNames): Emoji {
  const letters = [...region].map((letter) => letter.charCodeAt(0) + 0x1f1a5);
  return {
    emoji: String.fromCodePoint(...letters),
    name: `flag: ${names.of(region)}`,
    words: [region.toLowerCase(), ...(ALSO[region] ?? [])],
    toned: false,
  };
}
let groups: readonly EmojiGroup[] | undefined;
/** The emoji by category, in Unicode's order for a picker. Worked out once. */
export function emojiGroups(): readonly EmojiGroup[] {
  if (!groups) {
    const names = new Intl.DisplayNames("en-GB", { type: "region" });
    groups = EMOJI_GROUPS.map(([label, entries]) => ({
      label,
      emoji: [
        ...entries.split("\n").flatMap(readEntry),
        ...(label === "Flags"
          ? FLAG_REGIONS.split(" ")
              .map((region) => readFlag(region, names))
              .sort((a, b) => a.name.localeCompare(b.name))
          : []),
      ],
    }));
  }
  return groups;
}

const split = (text: string): string[] =>
  text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .split(/[^\p{L}\p{N}+-]+/u)
    .filter(Boolean);
/** How well one emoji answers a word: the start of its name, then its name, then its other words. */
function score({ name, words }: Emoji, wanted: string): number {
  const named = split(name);
  if (named[0] === wanted) return 5;
  if (named.includes(wanted)) return 4;
  if (words.includes(wanted)) return 3;
  if (named.some((word) => word.startsWith(wanted))) return 2;
  return words.some((word) => word.startsWith(wanted)) ? 1 : 0;
}
/** The emoji that every word of `query` fits, the closest first; an emoji itself finds itself. */
export function searchEmoji(query: string): Emoji[] {
  const all = emojiGroups().flatMap(({ emoji }) => emoji);
  const typed = query.trim();
  const same = all.filter(({ emoji }) => emoji === typed);
  if (same.length) return same;
  const wanted = split(query);
  if (!wanted.length) return [];
  return all
    .map((emoji) => {
      const scores = wanted.map((word) => score(emoji, word));
      return { emoji, score: scores.includes(0) ? 0 : scores.reduce((sum, each) => sum + each) };
    })
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)
    .map(({ emoji }) => emoji);
}
export { applyTone, SKIN_TONES, type SkinTone } from "./variants";
