// AUTHORED-BY Claude Opus 5.6
import { appendFileSync } from "node:fs";
import { expect, it } from "vitest";
import { buildDemoStory } from "../src/lib/demo-pod/story";
it("builds", async () => {
  const t = performance.now();
  const snapshot = await buildDemoStory(Date.now());
  appendFileSync("/tmp/w/story.txt", `${performance.now() - t}ms ${snapshot.resources.length}\n${snapshot.resources.map(([u, r]) => `${new Date(r.modified).toISOString()} ${r.body.length} ${u}`).join("\n")}`);
  expect(snapshot.resources.length).toBeGreaterThan(100);
}, 60000);
