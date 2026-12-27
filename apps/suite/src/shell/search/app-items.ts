// AUTHORED-BY Claude Opus 5.6
import type { AppSlug } from "@jeswr/suite-ui";
import { rankResults } from "../lib/search-rank";
import type { SearchSource } from "../lib/search-results";
import { createLocalSearchSource, type LocalSearchItem } from "./local-source";

/** Everything one app keeps for one account, as the app last loaded it. */
export interface AppItems {
  webId: string;
  app: AppSlug;
  items: readonly LocalSearchItem[];
  /**
   * These add to what a search finds in the storage: items kept elsewhere, and names that the
   * index may lack because the document is large, out of reach or not saved yet.
   */
  extra?: boolean;
}

const documentOf = ({ id }: { id: string }) => id.split("#")[0];

/** The same, once the document at `url` is deleted, perhaps by another app. */
export function withoutDocument(opened: readonly AppItems[], url: string): readonly AppItems[] {
  const kept = (item: LocalSearchItem) => documentOf(item) !== url;
  if (opened.every(({ items }) => items.every(kept))) return opened;
  return opened.map((entry) => ({ ...entry, items: entry.items.filter(kept) }));
}

const sources = new WeakMap<AppItems["items"], SearchSource>();
/** One index for each list, also when the rest of the storage is read again. */
function sourceOf(items: AppItems["items"]): SearchSource {
  let source = sources.get(items);
  if (!source) {
    source = createLocalSearchSource(items);
    sources.set(items, source);
  }
  return source;
}

/** Search what open apps have loaded, and what `base` knows about the rest of the storage. */
export function withAppItems(base: SearchSource, opened: readonly AppItems[]): SearchSource {
  if (!opened.length) return base;
  const own = opened.map(({ app, items, extra }) => ({
    app,
    extra,
    source: sourceOf(items),
  }));
  return {
    async search(query, options) {
      const { scope } = options;
      const asked = own.filter(({ app }) => !scope || app === scope);
      const only = scope && asked.find(({ extra }) => !extra);
      if (only) return only.source.search(query, options);
      const [rest, ...found] = await Promise.all([
        base.search(query, options),
        // Already the ones asked for. Drive lists documents that belong to other apps.
        ...asked.map(({ source }) => source.search(query, { signal: options.signal })),
      ]);
      const from = (extra: boolean) =>
        found.flatMap(({ results }, position) =>
          !!asked[position]?.extra === extra ? results : [],
        );
      const mine = from(false);
      const known = new Set(mine.map(documentOf));
      const stored = rest.results.filter((result) => !known.has(documentOf(result)));
      const listed = new Set([...known, ...stored.map(documentOf)]);
      const others = from(true).filter((result) => !listed.has(documentOf(result)));
      return { ...rest, results: rankResults(query, [...mine, ...stored, ...others]) };
    },
  };
}
