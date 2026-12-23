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
