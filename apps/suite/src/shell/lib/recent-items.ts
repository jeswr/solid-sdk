// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
/**
 * The local recent-items index behind `/offline` (02-suite-shell §10): the pages an account
 * opened in this browser, newest first. Titles and same-origin paths only — never document
 * contents, query strings or fragments.
 */
import { catalogs, createSuiteI18n } from "@jeswr/suite-i18n";
import { z } from "zod";
import { appForPath, appRegistry } from "./registry";

export interface RecentItem {
  title: string;
  href: string;
  viewedAt: string;
}

export const RECENT_LIMIT = 20;
export const RECENT_ITEMS_PREFIX = "suite.recent.v1.";
export const recentItemsKey = (accountId: string) => `${RECENT_ITEMS_PREFIX}${accountId}`;

/** Forget only browsing history; pending changes are the account's only unsent copy. */
export function clearRecentItems(
  storage: Pick<Storage, "length" | "key" | "removeItem">,
  accountId?: string,
): void {
  if (accountId !== undefined) {
    storage.removeItem(recentItemsKey(accountId));
    return;
  }
  for (let index = storage.length - 1; index >= 0; index--) {
    const key = storage.key(index);
    if (key?.startsWith(RECENT_ITEMS_PREFIX)) storage.removeItem(key);
  }
}

/** Only offer navigation when this device can actually answer it from a page cache. */
export async function savedRecentItems(
  items: RecentItem[],
  cacheStorage: Pick<CacheStorage, "keys" | "match">,
): Promise<RecentItem[]> {
  try {
    const names = (await cacheStorage.keys()).filter(
      (name) => name.startsWith("suite-pages-") || name.startsWith("app-shell-"),
    );
    const saved = await Promise.all(
      items.map(async (item) =>
        (
          await Promise.all(names.map((cacheName) => cacheStorage.match(item.href, { cacheName })))
        ).some(Boolean),
      ),
    );
    return items.filter((_, index) => saved[index]);
  } catch {
    return [];
  }
}

/** Pages that are not "something you've viewed": sign-in, the fallback itself, fixtures. */
const EXCLUDED = ["/offline", "/signin", "/signup", "/welcome", "/onboarding", "/auth", "/dev"];

/** A same-origin path with no query, fragment, backslash, control character or `//`. */
export function isRecordablePath(href: string): boolean {
  if (!href.startsWith("/") || href.includes("//") || /[?#\\\s\p{Cc}]/u.test(href)) return false;
  if (href.startsWith("/_next/") || href.startsWith("/api/")) return false;
  return !EXCLUDED.some((prefix) => href === prefix || href.startsWith(`${prefix}/`));
}

const itemSchema = z.object({
  title: z.string().trim().min(1).max(120),
  href: z.string().refine(isRecordablePath),
  viewedAt: z.iso.datetime({ offset: true }),
});

/** Every app's name, in English and in each language the suite has. */
const names = new Map(
  appRegistry.map(({ slug, name }) => [slug, new Set([name])] as [string, Set<string>]),
);
for (const locale of Object.keys(catalogs)) {
  const { t } = createSuiteI18n(locale);
  for (const { slug } of appRegistry) names.get(slug)?.add(t(`apps.${slug}`));
}
const isNameOf = (slug: string, title: string) => !!names.get(slug)?.has(title);

const SUITE = " · Solid Suite";
/** "Launch plan · Docs · Solid Suite" is "Launch plan"; a page with no name has its app's. */
function pageName({ title, href }: Pick<RecentItem, "title" | "href">): string {
  // The suite's name alone says nothing about the page.
  if (` · ${title}` === SUITE) return "";
  if (!title.endsWith(SUITE)) return title;
  const parts = title.slice(0, -SUITE.length).split(" · ");
  const last = parts.at(-1) as string;
  if (!appRegistry.some(({ slug }) => isNameOf(slug, last))) return parts.join(" · ");
  if (parts.length > 1) return parts.slice(0, -1).join(" · ");
  // Named after another app: a page in Home's frame, such as Permissions.
  const app = appForPath(href);
  return app && !isNameOf(app.slug, last) ? app.name : last;
}
/** Whether a page has no name of its own, only its app's. */
export function isAppName({ title, href }: Pick<RecentItem, "title" | "href">): boolean {
  const app = appForPath(href);
  return !!app && isNameOf(app.slug, title);
}
/** One entry a page, and one for all the pages of an app that have no name of their own. */
function withoutRepeats(items: readonly RecentItem[]): RecentItem[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    const keys = [item.href, ...(isAppName(item) ? [`${appForPath(item.href)?.slug}:`] : [])];
    if (keys.some((key) => seen.has(key))) return false;
    for (const key of keys) seen.add(key);
    return true;
  });
}

export function parseRecentItems(raw: string | null): RecentItem[] {
  let values: unknown;
  try {
    values = JSON.parse(raw ?? "[]");
  } catch {
    return [];
  }
  if (!Array.isArray(values)) return [];
  return withoutRepeats(
    values.flatMap((value) => {
      const parsed = itemSchema.safeParse(value);
      const title = parsed.success && pageName(parsed.data);
      return title ? [{ ...(parsed.data as RecentItem), title }] : [];
    }),
  ).slice(0, RECENT_LIMIT);
}

/** Move (or add) the page to the front; unrecordable pages leave the list unchanged. */
export function recordRecentItem(
  list: readonly RecentItem[],
  page: { title: string; href: string },
  now: Date,
  limit = RECENT_LIMIT,
): RecentItem[] {
  const title = pageName({ title: page.title.trim(), href: page.href }).slice(0, 120);
  if (!title || !isRecordablePath(page.href)) return [...list];
  return withoutRepeats([{ title, href: page.href, viewedAt: now.toISOString() }, ...list]).slice(
    0,
    limit,
  );
}
