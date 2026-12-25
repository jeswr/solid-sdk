// AUTHORED-BY Claude Opus 5.6
/** None, then light to dark. */
export type SkinTone = 0 | 1 | 2 | 3 | 4 | 5;
export const SKIN_TONES: readonly { tone: SkinTone; name: string }[] = [
  { tone: 0, name: "Default" },
  { tone: 1, name: "Light" },
  { tone: 2, name: "Medium-light" },
  { tone: 3, name: "Medium" },
  { tone: 4, name: "Medium-dark" },
  { tone: 5, name: "Dark" },
];
const JOINER = "\u200d";
const PICTURE = "\ufe0f";

/** An emoji of a person or a hand in a skin tone. Everyone in a couple or family gets the same. */
export function applyTone(emoji: string, tone: SkinTone): string {
  if (!tone) return emoji;
  const modifier = String.fromCodePoint(0x1f3fa + tone);
  return emoji
    .split(JOINER)
    .map((part, _index, parts) =>
      // The hands two people hold have no tone of their own.
      parts.length > 1 && part === "🤝"
        ? part
        : part.replace(/^(\p{Emoji_Modifier_Base})\ufe0f?/u, `$1${modifier}`),
    )
    .join(JOINER);
}

/** The woman and the man of an emoji that shows a person of neither: 🏃 has 🏃‍♀️ and 🏃‍♂️. */
export function genders(emoji: string, name: string): { emoji: string; name: string }[] {
  const joined = emoji.startsWith(`🧑${JOINER}`);
  return (
    [
      ["woman", "women", "👩", "♀"],
      ["man", "men", "👨", "♂"],
    ] as const
  ).map(([one, many, person, sign]) => ({
    emoji: joined ? emoji.replace("🧑", person) : `${emoji}${JOINER}${sign}${PICTURE}`,
    name: name.startsWith("person")
      ? name.replace("person", one)
      : name.startsWith("people")
        ? name.replace("people", many)
        : `${one} ${name}`,
  }));
}
