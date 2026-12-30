// AUTHORED-BY Claude Opus 5.6
import { parseRdfSync } from "@jeswr/fetch-rdf";
import type { Store } from "n3";
import type { Context, Finding } from "../model.ts";
import { FORMAL } from "../names.ts";

const STATUS = "http://www.w3.org/2003/06/sw-vocab-status/ns#term_status";

/** Whether a rule still waits for its independent review. A figure and an export must refuse it. */
export const isTesting = (data: Store, rule: string) =>
  data.getObjects(rule, STATUS, null).some((status) => status.value === "testing");

/** Uses of a rule under test in a graph other than the clauses and the rules themselves. */
export function usesUnderTest(context: Context): Finding[] {
  return context
    .list(`${FORMAL}/**/*.ttl`)
    .filter((path) => !/\/(rules|clauses)\/|\/answerable-[^/]*$|\.shacl\.ttl$/.test(path))
    .flatMap((where) => {
      const used = new Set(
        [...parseRdfSync(context.read(where))].map(({ object }) => object.value),
      );
      return [...used]
        .filter((rule) => isTesting(context.data, rule))
        .map((rule) => ({ where, what: `uses ${rule}, which has not passed its review` }));
    });
}
