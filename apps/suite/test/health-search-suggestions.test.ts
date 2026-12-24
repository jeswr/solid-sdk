// AUTHORED-BY Claude Opus 5.6
import { expect, it } from "vitest";
import { ensureSample } from "../src/apps/health/demo/sample";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { runSearch, type SearchOutcome } from "../src/shell/lib/search-run";
import { createPodSearchSource } from "../src/shell/search/pod-source";

const ROOT = "https://health-suggestions.test/";
const OWNER = `${ROOT}profile#me`;

it("suggests only what opens on its own page, or as an entry on its list", async () => {
  const pod = createDemoPod({ root: ROOT });
  await ensureSample({
    mode: "demo",
    webId: OWNER,
    displayName: "Alice",
    storageUrl: ROOT,
    fetch: pod.fetch,
    subscribe: pod.subscribe,
    reset: async () => {},
  });
  const source = createPodSearchSource(ROOT, pod.fetch, OWNER);
  const find = async (query: string) => {
    let last: SearchOutcome | undefined;
    await runSearch(
      source,
      query,
      { scope: "health", signal: new AbortController().signal },
      (outcome) => {
        last = outcome;
      },
    );
    if (last?.kind !== "results") throw new Error("Search failed");
    return last.results;
  };
  for (const letter of "aeiou")
    for (const { title, href } of await find(letter)) {
      expect(href, title).toMatch(
        /^\/health\/(?:w\/.|(?:medications|conditions|immunisations)\?open=.)/,
      );
    }
  expect((await find("hay fever")).map(({ title }) => title)).toContain("Hay fever");
  source.dispose();
}, 60_000);
