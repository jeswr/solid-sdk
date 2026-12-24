// AUTHORED-BY Claude Opus 5.6
const apple = typeof navigator !== "undefined" && /Mac|iP(hone|ad|od)/.test(navigator.platform);
/** A shortcut as this keyboard names it: "Ctrl Shift S", or "⌘⇧S" on a Mac. */
export const shortcutKeys = (keys: string) =>
  apple
    ? keys.replace("Ctrl ", "⌘").replace("Shift ", "⇧").replace("Alt ", "⌥").replaceAll(" ", "")
    : keys;
