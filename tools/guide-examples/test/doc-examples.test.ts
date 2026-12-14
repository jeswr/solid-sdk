// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
import { globSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { checkExamples } from "../../../scripts/check-sdk-skill-examples.mjs";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const sdkSkills = [
  "storage-capabilities",
  "storage-client",
  "pod-auth",
  "pod-notifications",
  "pod-access",
];
const routes = {
  "build-solid-app": sdkSkills,
  "lws-vs-solid": sdkSkills,
  "solid-notifications": ["pod-notifications"],
  "solid-reactive-authentication": ["pod-auth"],
};

it("routes app authors and legacy integrations to the colocated SDK skills", () => {
  for (const [skill, targets] of Object.entries(routes)) {
    const source = readFileSync(join(root, "skills", skill, "SKILL.md"), "utf8");
    for (const target of targets) {
      expect(source, skill).toContain(`(../../packages/${target}/SKILL.md)`);
    }
  }
});

it("typechecks the guide and the SDK skills it teaches against public declarations", () => {
  const chapters = globSync("docs/guide/*.md", { cwd: root });
  expect(chapters).toContain(join("docs", "guide", "02-first-app.md"));
  const result = checkExamples([
    ...chapters.map((file) => join(root, file)),
    ...Object.keys(routes).map((name) => join(root, "skills", name, "SKILL.md")),
    ...sdkSkills.map((name) => join(root, "packages", name, "SKILL.md")),
  ]);
  expect(result.examples).toBeGreaterThan(0);
  expect(result.diagnostics).toEqual([]);
});
