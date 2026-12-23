// AUTHORED-BY Claude Opus 5.6
import type { DraftInput } from "../model";

/** Email apps and browsers cut or refuse longer links. */
export const MAILTO_LIMIT = 1900;

export interface Handoff {
  /** Opens the message in the person's own email app. */
  href: string;
  /** The text didn't fit in the link, so the person has to paste it. */
  paste: boolean;
}

/** The link that opens a message in the device's email app, which delivers it. */
export function emailAppLink({ to, cc, subject, text }: DraftInput): Handoff {
  const people = (list: readonly string[]) => list.map(encodeURIComponent).join(",");
  const link = (body: string) => {
    const query = [
      cc.length ? `cc=${people(cc)}` : "",
      subject ? `subject=${encodeURIComponent(subject.toWellFormed())}` : "",
      body ? `body=${encodeURIComponent(body.toWellFormed().replace(/\r?\n/g, "\r\n"))}` : "",
    ].filter(Boolean);
    return `mailto:${people(to)}${query.length ? `?${query.join("&")}` : ""}`;
  };
  const whole = link(text);
  return whole.length <= MAILTO_LIMIT
    ? { href: whole, paste: false }
    : { href: link(""), paste: true };
}

/** Compose, addressed as a `mailto:` link asks; undefined for any other link. */
export function composeHref(link: string): string | undefined {
  if (!/^mailto:/i.test(link)) return undefined;
  const [people = "", query = ""] = link.slice("mailto:".length).split("?", 2);
  const decode = (value: string) => {
    try {
      return decodeURIComponent(value);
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
