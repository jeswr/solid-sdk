// AUTHORED-BY Claude Opus 5.6

/**
 * Whether pasted plain text is Markdown rather than prose that happens to use a dash or a hash.
 * One heading, code fence or table divider settles it; a list needs two items.
 */
export function looksLikeMarkdown(text: string): boolean {
  const lines = text.split(/\r?\n/);
  if (lines.length < 2) return false;
  let items = 0;
  for (const line of lines) {
    if (/^#{1,6} \S/.test(line) || /^```/.test(line)) return true;
    if (/^\s*\|?(?:\s*:?-{3,}:?\s*\|)+\s*(?::?-{3,}:?\s*)?$/.test(line)) return true;
    if (/^\s*(?:[-*+]|\d+[.)]) \S/.test(line) && ++items === 2) return true;
  }
  return false;
}
