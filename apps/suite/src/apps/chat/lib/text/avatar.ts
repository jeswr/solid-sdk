// AUTHORED-BY Claude Opus 5.6
/** How many colour pairs `chat.css` defines for `data-tone`. */
export const AVATAR_TONES = 10;

/** A stable tone for a person's or a room's address: the same on every device and visit. */
export function avatarTone(id: string): number {
  let hash = 5381;
  for (const character of id) hash = (hash * 33 + (character.codePointAt(0) as number)) >>> 0;
  return hash % AVATAR_TONES;
}

/**
 * One or two capitals for a name: its first and last words, leaving out anything in brackets
 * (the host `personLabel` adds). A name with no letters or digits shows its first character.
 */
export function initials(name: string): string {
  const words = name.replace(/\([^)]*\)/g, " ").match(/[\p{L}\p{N}][^\s]*/gu) ?? [];
  const letters = words.length > 1 ? [words[0], words[words.length - 1]] : words;
  return (
    letters
      .map((word) => [...(word as string)][0])
      .join("")
      .toUpperCase() ||
    [...name.trim()][0] ||
    "?"
  );
}
