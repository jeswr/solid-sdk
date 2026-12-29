// AUTHORED-BY Claude Opus 5.6
import type { DraftInput } from "../model";

/** Email apps and browsers cut or refuse longer links. */
export const MAILTO_LIMIT = 1900;

export type HandoffPart = "text" | "addresses" | "subject";
export interface Handoff {
  /** Opens the message in the person's own email app. */
  href: string;
  /** What didn't fit in the link, so the person has to paste it. */
  paste: HandoffPart[];
}
/** For an address or subject from outside: a line break in a mail header would start another one. */
export const oneLine = (value: string) => value.replace(/\p{Cc}+/gu, " ");

/** The link that opens a message in the device's email app, which delivers it. */
export function emailAppLink({ to, cc, bcc = [], subject, text }: DraftInput): Handoff {
  const people = (list: readonly string[]) => list.map(encodeURIComponent).join(",");
  const content: Record<HandoffPart, boolean> = {
    text: text !== "",
    addresses: to.length + cc.length + bcc.length > 0,
    subject: subject !== "",
  };
  const paste: HandoffPart[] = [];
  const link = () => {
    const has = (part: HandoffPart) => content[part] && !paste.includes(part);
    const query = [
      has("addresses") && cc.length ? `cc=${people(cc)}` : "",
      has("addresses") && bcc.length ? `bcc=${people(bcc)}` : "",
      has("subject") ? `subject=${encodeURIComponent(oneLine(subject).toWellFormed())}` : "",
      has("text")
        ? `body=${encodeURIComponent(text.toWellFormed().replace(/\r?\n/g, "\r\n"))}`
        : "",
    ].filter(Boolean);
    return `mailto:${has("addresses") ? people(to) : ""}${query.length ? `?${query.join("&")}` : ""}`;
  };
  // The text goes first, then the addresses; what is left out is named, never dropped silently.
  for (const part of ["text", "addresses", "subject"] as const)
    if (content[part] && link().length > MAILTO_LIMIT) paste.push(part);
  return { href: link(), paste };
}

/** Compose, addressed as a `mailto:` link asks; undefined for any other link. */
export function composeHref(link: string): string | undefined {
  if (!/^mailto:/i.test(link)) return undefined;
  const [people = "", query = ""] = link.slice("mailto:".length).split("?", 2);
  const decode = (value: string) => {
    try {
      return oneLine(decodeURIComponent(value));
    } catch {
      return "";
    }
  };
  const subject = query
    .split("&")
    .find((field) => /^subject=/i.test(field))
    ?.slice("subject=".length);
  const params = new URLSearchParams({ to: decode(people) });
  if (subject) params.set("subject", decode(subject));
  return `/mail/compose?${params}`;
}
