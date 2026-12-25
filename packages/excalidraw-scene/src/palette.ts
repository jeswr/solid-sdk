// AUTHORED-BY Codex (GPT-6.1 Sol)
/** Fixed, portable scene colours shared by drawing editors and embeds. */
export const SCENE_PALETTE = [
  { name: "Ink", hex: "#202124" },
  { name: "Ocean", hex: "#1971c2" },
  { name: "Leaf", hex: "#2f9e44" },
  { name: "Berry", hex: "#9c36b5" },
  { name: "Coral", hex: "#e03131" },
  { name: "Sunshine", hex: "#f08c00" },
] as const;
/** Light fills that keep Ink text readable, for shapes and sticky notes. */
export const SCENE_FILLS = [
  { name: "White", hex: "#ffffff" },
  { name: "Grey", hex: "#e9ecef" },
  { name: "Blue", hex: "#a5d8ff" },
  { name: "Green", hex: "#b2f2bb" },
  { name: "Purple", hex: "#eebefa" },
  { name: "Red", hex: "#ffc9c9" },
  { name: "Yellow", hex: "#ffec99" },
] as const;
/** The usual sticky-note yellow, one of the fills. */
export const SCENE_NOTE_FILL = "#ffec99";
/** Strong enough to show through at half strength, for a highlighter. */
export const SCENE_HIGHLIGHTS = [
  { name: "Yellow", hex: "#ffd43b" },
  { name: "Green", hex: "#69db7c" },
  { name: "Blue", hex: "#4dabf7" },
  { name: "Pink", hex: "#f783ac" },
  { name: "Orange", hex: "#ffa94d" },
] as const;
/** Colours for the board itself. All are light, so Ink reads on each; the first is the default. */
export const SCENE_BACKGROUNDS = [
  { name: "White", hex: "#ffffff" },
  { name: "Grey", hex: "#f1f3f5" },
  { name: "Cream", hex: "#fff9db" },
  { name: "Mist", hex: "#e7f5ff" },
] as const;
/** What a colour picker shows for a value it cannot display. */
export const SCENE_BLACK = "#000000";
