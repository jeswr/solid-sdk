// AUTHORED-BY Claude Opus 5.6
import type { ChipRef } from "@jeswr/suite-sdk/chips/core";
import { getDemoPod } from "./browser";
import type { DemoSeedFile } from "./pod";
import { buildDemoSeed, DEMO_ROOT } from "./seed";
import { drivePaths } from "./story/drive";
import { LINKS, PEOPLE, REPLACED } from "./story/facts";

/**
 * What demo search lists. A demo saved before it had a story keeps its own items, and an item
 * that has been deleted since is left out.
 */
export async function demoSearchSeed(): Promise<Pick<DemoSeedFile, "path" | "search">[]> {
  const [pod, seed] = await Promise.all([getDemoPod(), buildDemoSeed(Date.now())]);
  const present = (iri: string) => pod.has(iri.split("#")[0] as string);
  const kept = seed.filter(({ path }) => present(new URL(path, DEMO_ROOT).href));
  if (!present(LINKS.brief.iri)) return kept;
  const people = Object.values(PEOPLE).map(
    ({ webId, name }): ChipRef => ({ iri: webId, kind: "person", label: name }),
  );
  return [
    ...kept.filter(({ path }) => !REPLACED.test(path) && !path.startsWith("drive/")),
    ...drivePaths(Date.now()).filter(({ path }) => present(new URL(path, DEMO_ROOT).href)),
    ...[...Object.values(LINKS).filter(({ iri }) => present(iri)), ...people].map((search) => ({
      path: search.iri.replace(DEMO_ROOT, ""),
      search,
    })),
  ];
}
