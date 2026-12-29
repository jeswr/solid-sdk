// AUTHORED-BY Claude Opus 5.6
import { trimLinkEnd } from "@/apps/chat/lib/text/links";

export interface TextPart {
  text: string;
  /** An absolute http, https or mailto address; plain text has none. */
  href?: string;
}

// Characters that don't show, such as a change of writing direction, end an address.
const URL_CHARS = String.raw`[^\s<>"\\\p{Cc}\p{Cf}]`;
const LABEL = "[a-z0-9-]{1,63}";
const CANDIDATE = new RegExp(
  [
    String.raw`(?<![\p{L}\p{N}])https?://${URL_CHARS}+`,
    String.raw`(?<![\p{L}\p{N}.@/-])www\.${LABEL}\.${URL_CHARS}+`,
    String.raw`(?<![\p{L}\p{N}._%+-])[a-z0-9][a-z0-9._%+-]{0,63}@(?:${LABEL}\.){1,8}[a-z]{2,63}(?![\p{L}\p{N}-])`,
  ].join("|"),
  "giu",
);
const CLOSING = /['’”»*|….,!?;:]+$/u;
/** Longer addresses stay text: nobody can read them, and trimming them takes too long. */
const MAX_LINK = 2048;

/** Leaves out the punctuation of the sentence around an address, and a bracket it didn't open. */
function trimmed(value: string): string {
  let url = value;
  for (let round = 0; round < 4; round++) url = trimLinkEnd(url.replace(CLOSING, ""));
  return url;
}
function webPart(written: string): TextPart | undefined {
  let url: URL;
  try {
    url = new URL(/^www\./i.test(written) ? `https://${written}` : written);
  } catch {
    return undefined;
  }
  // `https://bank.example@other.example` goes to the second name: it stays text.
  if (url.username || url.password) return undefined;
  const host = /^(?:https?:\/\/)?([^/?#:]*)/i.exec(written)?.[1]?.toLowerCase();
  // A name in look-alike letters or another spelling is shown as the address it opens.
  return { text: host === url.hostname ? written : url.href, href: url.href };
}

/** Splits plain text into text and links. The texts read as the message was written. */
export function linkParts(text: string): TextPart[] {
  const parts: TextPart[] = [];
  let from = 0;
  for (const match of text.matchAll(CANDIDATE)) {
    const found = match[0];
    if (found.length > MAX_LINK) continue;
    const web = /^(?:https?:|www\.)/i.test(found);
    const written = web ? trimmed(found) : found;
    const link = web
      ? webPart(written)
      : { text: found, href: `mailto:${encodeURIComponent(found).replace("%40", "@")}` };
    if (!link) continue;
    if (match.index > from) parts.push({ text: text.slice(from, match.index) });
    parts.push(link);
    from = match.index + written.length;
  }
  if (from < text.length) parts.push({ text: text.slice(from) });
  return parts;
}
