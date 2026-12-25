// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
/** Recognise whole candidates first. A rejected URL must not turn into a link to its username. */
const CONTACT =
  /(?<![\p{L}\p{N}_@.+/:-])(?:(?:https?:\/\/|www\.)[^\s<>"']+|[\w.+%-]{1,64}@[\w.-]{1,253}(?![\w?@+-])|[+(]?\d[\d ()\u00a0.-]{4,30}\d(?![\p{L}\p{N}_]))/giu;

function destination(text: string, before: string): string | undefined {
  if (/^(?:https?:\/\/|www\.)/i.test(text)) {
    if (/[\\\p{Cc}\p{Cf}]|%0[ad]/iu.test(text)) return;
    try {
      const url = new URL(/^www\./i.test(text) ? `https://${text}` : text);
      return url.username || url.password ? undefined : url.href;
    } catch {
      return;
    }
  }
  if (text.includes("@")) {
    if (
      text.includes("..") ||
      !/^[\w+-][\w.+%-]*(?<!\.)@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(text)
    )
      return;
    return `mailto:${text.replaceAll("%", "%25")}`;
  }
  // Avoid offering to call a date, an IP address or a policy or booking number.
  if (
    /^(?:\d{4}[.-]\d{1,2}[.-]\d{1,2}|\d{1,2}[.-]\d{1,2}[.-]\d{4}|\d{1,3}(?:\.\d{1,3}){3})$/.test(
      text,
    ) ||
    /\b(?:policy|claim|booking|card|account|ref|reference|id)(?: (?:number|no\.?))?[ :#-]*$/i.test(
      before,
    )
  )
    return;
  const dial = text.replace(/^(\+\d{1,3})[ \u00a0]*\(0\)/, "$1").replace(/[^\d+]/g, "");
  return /^\+?\d{7,15}$/.test(dial) ? `tel:${dial}` : undefined;
}

interface Part {
  offset: number;
  text: string;
  href?: string;
}
/** Keep the note exactly as written, with links only on contact details. */
export function noteLinks(note: string): Part[] {
  const parts: Part[] = [];
  let offset = 0;
  for (const match of note.matchAll(CONTACT)) {
    let text = match[0].replace(/[.,!;:]+$/, "");
    if (text.endsWith(")") && !text.includes("(")) text = text.slice(0, -1);
    const start = match.index;
    const href = destination(text, note.slice(Math.max(0, start - 48), start));
    if (!href) continue;
    if (start > offset) parts.push({ offset, text: note.slice(offset, start) });
    parts.push({ offset: start, text, href });
    offset = start + text.length;
  }
  if (offset < note.length) parts.push({ offset, text: note.slice(offset) });
  return parts;
}
