// AUTHORED-BY Claude Opus 5.6
import { httpIriOrUndefined } from "@jeswr/solid-bookmark";
import type { BookmarkItem } from "./library";

const bareHost = /^[\p{L}\p{N}-]+(\.[\p{L}\p{N}-]+)*\.\p{L}{2,}(:\d+)?([/?#]\S*)?$/u;

/** The site a link belongs to, as people write it. */
export function siteName(url: string): string {
  return new URL(url).host.replace(/^www\./, "");
}

/**
 * A pasted or typed link, with any `#tags` written after it. Undefined for anything else, so
 * ordinary text is never saved as a link. With `strict`, the link must name its scheme.
 */
export function parseQuickAdd(
  text: string,
  { strict = false }: { strict?: boolean } = {},
): { url: string; tags: string[] } | undefined {
  const [link = "", ...rest] = text.trim().split(/\s+/);
  if (rest.some((word) => !/^#./.test(word))) return undefined;
  const url = httpIriOrUndefined(!strict && bareHost.test(link) ? `https://${link}` : link);
  return url ? { url, tags: rest.map((word) => word.slice(1)) } : undefined;
}

/** Route names that say nothing about the page. */
const ROUTES = /^(index|home|default|watch|item|items|post|posts|article|articles|view|status)$/i;

/** A readable first title from the address alone: nothing is requested from the site. */
export function guessTitle(url: string): string {
  const site = siteName(url);
  const names = new URL(url).pathname
    .split("/")
    .reverse()
    .map((part) => {
      try {
        return decodeURIComponent(part)
          .replace(/\.(html?|php|aspx?|pdf|md)$/i, "")
          .replace(/[-_+\s]+/g, " ")
          .trim();
      } catch {
        return "";
      }
    });
  const capital = (text: string) => text.charAt(0).toLocaleUpperCase("en-GB") + text.slice(1);
  // Two words read as a title; ids and dates don't.
  const phrase = names.find((name) => /\p{L}{2}.* .*\p{L}{2}/u.test(name));
  if (phrase) return capital(phrase);
  const last = names.find(Boolean);
  return last && /^\p{L}{3,}$/u.test(last) && !ROUTES.test(last)
    ? `${capital(last)} (${site})`
    : site;
}

/** The same for two addresses of one page: scheme, `www.`, a final slash, tracking tags, the order
 * of the query and `#top` don't count. Other fragments do: they can name a part worth saving. */
export function linkKey(url: string): string {
  const parsed = new URL(url);
  for (const name of [...parsed.searchParams.keys()])
    if (/^(utm_.+|fbclid|gclid)$/i.test(name)) parsed.searchParams.delete(name);
  parsed.searchParams.sort();
  const path = parsed.pathname.replace(/\/+$/, "");
  return `${siteName(url)}${path}?${parsed.searchParams}${parsed.hash.replace(/^#top$/i, "")}`;
}
export function findSaved(items: readonly BookmarkItem[], url: string): BookmarkItem | undefined {
  const wanted = linkKey(url);
  return items.find((item) => linkKey(item.data.url) === wanted);
}

/** Twelve of the suite's app colours, about 30 degrees apart so no two look like the same site. */
const TILE_COLOURS = [
  "events",
  "ask",
  "bookmarks",
  "notes",
  "wallet",
  "tasks",
  "insights",
  "publish",
  "drive",
  "docs",
  "media",
  "music",
] as const;

/** One letter and colour for a site, the same every time, made without asking the site for an icon. */
export function siteTile(url: string): { letter: string; colour: string } {
  const site = siteName(url);
  let hash = 7;
  for (const character of site) hash = (hash * 31 + (character.codePointAt(0) as number)) % 9973;
  return {
    letter: (site.match(/[\p{L}\p{N}]/u)?.[0] ?? "?").toLocaleUpperCase("en-GB"),
    colour: TILE_COLOURS[hash % TILE_COLOURS.length] as string,
  };
}
