// AUTHORED-BY Claude Opus 5.6
/**
 * One short line of text written by someone else (a site or a profile), safe to show beside
 * the extension's own words. Control, line-break and text-direction characters are removed,
 * because they could reorder or hide what follows. The two joiners that emoji and several
 * scripts need are kept.
 */
export function plainText(value: string, maxLength: number): string {
  const line = value
    .replace(/(?![\u200c\u200d])[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const characters = [...line];
  return characters.length > maxLength
    ? `${characters
        .slice(0, maxLength - 1)
        .join('')
        .trimEnd()}…`
    : line;
}
