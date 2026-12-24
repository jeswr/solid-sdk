// AUTHORED-BY Claude Opus 5.6
import type { AppSlug } from "@jeswr/suite-ui";
import type { SearchSource } from "../lib/search-results";
import { createLocalSearchSource, type LocalSearchItem } from "./local-source";

/** Everything one app keeps for one account, as the app last loaded it. */
export interface AppItems {
  webId: string;
  app: AppSlug;
  items: readonly LocalSearchItem[];
}

/** Search what open apps have loaded, before what `base` knows about the rest of the storage. */
export function withAppItems(base: SearchSource, opened: readonly AppItems[]): SearchSource {
  if (!opened.length) return base;
  const own = new Map(opened.map(({ app, items }) => [app, createLocalSearchSource(items)]));
  const documentOf = ({ id }: { id: string }) => id.split("#")[0];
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
        results: [...mine, ...rest.results.filter((result) => !known.has(documentOf(result)))],
      };
    },
  };
}
