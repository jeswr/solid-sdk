// AUTHORED-BY Codex GPT-6.2 Sol
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { execFileSync } from "child_process";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { readdirSync, readFileSync } from "fs";
import { expect, it } from "vitest";

const root = new URL("../../", import.meta.url);

it("checks the embedded asset module for drift", () => {
  expect(() =>
    execFileSync(process.execPath, ["scripts/embed-package-files.mjs", "--check"], {
      cwd: root,
      stdio: "inherit",
    }),
  ).not.toThrow();
});

it("serves exactly the bundled contexts, ontology, shapes and mortgage profile", async () => {
  const { packageFile, packageText } = await import("../../src/platform/browser.js");
  const { packageFiles } = await import("../../src/platform/package-files.js");
  const expected = [
    "profiles/mortgage.json",
    "vocab/answerable.ttl",
    "vocab/answerable.shacl.ttl",
    ...readdirSync(new URL("vocab/context/", root))
      .filter((file) => /\.json(?:ld)?$/.test(file))
      .map((file) => `vocab/context/${file}`),
  ];
  expect(Object.keys(packageFiles).sort()).toEqual(expected.sort());
  for (const name of expected) {
    const bytes = readFileSync(new URL(name, root));
    expect(Buffer.from(packageFile(name)), name).toEqual(bytes);
    expect(packageText(name), name).toBe(bytes.toString("utf8"));
  }
  const name = "profiles/mortgage.json";
  packageFile(name).fill(0);
  expect(packageText(name)).toBe(readFileSync(new URL(name, root), "utf8"));
  for (const unknown of [
    "constructor",
    "__proto__",
    "",
    "package.json",
    "vocab/../profiles/mortgage.json",
  ]) {
    expect(() => packageFile(unknown)).toThrow();
    expect(() => packageText(unknown)).toThrow();
  }
});
