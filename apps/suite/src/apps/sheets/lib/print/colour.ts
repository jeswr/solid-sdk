// AUTHORED-BY Claude Opus 5.6
/** A colour as the app writes them, `#hex` or `rgb()`; undefined for any other text. */
export const plainColour = (value: unknown): string | undefined =>
  typeof value === "string" &&
  /^(?:#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})|rgba?\([\d\s.,%/]+\))$/i.test(value.trim())
    ? value.trim()
    : undefined;
