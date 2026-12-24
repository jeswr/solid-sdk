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
}

const documentOf = ({ id }: { id: string }) => id.split("#")[0];

/** The same, once the document at `url` is deleted, perhaps by another app. */
export function withoutDocument(opened: readonly AppItems[], url: string): readonly AppItems[] {
  const kept = (item: LocalSearchItem) => documentOf(item) !== url;
  if (opened.every(({ items }) => items.every(kept))) return opened;
  return opened.map((entry) => ({ ...entry, items: entry.items.filter(kept) }));
}

/** Search what open apps have loaded, and what `base` knows about the rest of the storage. */
export function withAppItems(base: SearchSource, opened: readonly AppItems[]): SearchSource {
  if (!opened.length) return base;
  const own = new Map(opened.map(({ app, items }) => [app, createLocalSearchSource(items)]));
  return {
    async search(query, options) {
      const { scope } = options;
      const only = scope && own.get(scope);
      if (only) return only.search(query, options);
      if (scope) return base.search(query, options);
      const [rest, ...found] = await Promise.all([
        base.search(query, options),
        ...[...own.values()].map((source) => source.search(query, options)),
      ]);
      const mine = found.flatMap(({ results }) => results);
      const known = new Set(mine.map(documentOf));
      return {
        ...rest,
        results: rankResults(query, [
          ...mine,
          ...rest.results.filter((result) => !known.has(documentOf(result))),
        ]),
      };
    },
  };
}
