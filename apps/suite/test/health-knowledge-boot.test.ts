// AUTHORED-BY Claude Opus 5.5
// sst-fz07: /health/knowledge skips the Health boot owner-only storage check. That is safe only
// while the route does no pod I/O, so this test fails as soon as the knowledge view gains pod
// access while the skip is still in place.
import { readdir, readFile } from "node:fs/promises";
import { expect, it } from "vitest";

const health = new URL("../src/apps/health/", import.meta.url);
const POD_ACCESS: [RegExp, string][] = [
  [/\bfetch\s*\(/, "a fetch call"],
  [/\.fetch\b/, "the session's fetch"],
  [/\bstorageUrl\b/, "the storage root"],
  [/\.subscribe\s*\(/, "pod change notifications"],
  [/createHealthDataStore|createHealthStore/, "the Health pod store"],
  [/["']@jeswr\/(?:fetch-rdf|pod-access|storage-client)["'/]/, "a pod client"],
  [/["']\.\.\/lib\/(?:data|model)\//, "Health's pod data layer"],
  [/\buseHealthResource\b/, "a Health pod resource"],
];

async function knowledgeSources() {
  const files = [
    ...(await readdir(new URL("components/", health)))
      .filter((file) => /^knowledge-.*\.tsx$/.test(file))
      .map((file) => `components/${file}`),
    ...(await readdir(new URL("lib/knowledge/", health))).map((file) => `lib/knowledge/${file}`),
    "state/knowledge-context.tsx",
  ];
  return Promise.all(
    files.map(async (file) => ({ file, source: await readFile(new URL(file, health), "utf8") })),
  );
}

it("keeps the knowledge view free of pod I/O while it skips the boot storage check", async () => {
  const app = await readFile(new URL("components/health-app.tsx", health), "utf8");
  const skipsBoot = app.includes("enabled={!knowledge}");
  // Once the route runs the boot check, the knowledge view may read the pod: drop this test then.
  expect(skipsBoot, "the knowledge route no longer skips the boot check").toBe(true);
  const sources = await knowledgeSources();
  expect(sources.length).toBeGreaterThan(5);
  for (const { file, source } of sources)
    for (const [pattern, label] of POD_ACCESS)
      expect(pattern.test(source), `${file} uses ${label}; add the boot check first`).toBe(false);
});

it("hands the knowledge provider only the session's mode and WebID", async () => {
  const view = await readFile(new URL("components/knowledge-view.tsx", health), "utf8");
  expect(view).toContain("session={{ mode: session.mode, webId: session.webId }}");
  const context = await readFile(new URL("state/knowledge-context.tsx", health), "utf8");
  expect(context).toContain('Pick<PodSession, "mode" | "webId">');
});
