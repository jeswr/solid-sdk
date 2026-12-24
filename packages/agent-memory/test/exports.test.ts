// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6

import * as entry0 from "@jeswr/agent-memory";
import * as entry2 from "@jeswr/agent-memory/contract";
import * as entry1 from "@jeswr/agent-memory/testing";
// biome-ignore lint/style/useNodejsImportProtocol: agent imports allow only bare package names or relative paths
import { existsSync, readFileSync } from "fs";
// biome-ignore lint/style/useNodejsImportProtocol: agent imports allow only bare package names or relative paths
import { fileURLToPath } from "url";
import { expect, it } from "vitest";

const manifest = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const modules: Record<string, object> = {
  ".": entry0,
  "./testing": entry1,
  "./contract": entry2,
};
const entries = Object.entries(manifest.exports) as [string, { types: string; default: string }][];

it("declares the root and testing entry points on Node >=24", () => {
  expect(Object.keys(modules)).toEqual(Object.keys(manifest.exports));
  expect(manifest.exports).toHaveProperty(".");
  expect(manifest.exports).toHaveProperty("./testing");
  expect(manifest.type).toBe("module");
  expect(manifest.engines.node).toBe(">=24");
});

it.each(entries)("resolves %s with the implemented memory entry points", (subpath, target) => {
  expect(existsSync(fileURLToPath(new URL(`../${target.types}`, import.meta.url)))).toBe(true);
  const entry = new URL(`../${target.default}`, import.meta.url);
  const specifier = manifest.name + (subpath === "." ? "" : subpath.slice(1));
  expect(import.meta.resolve(specifier)).toBe(entry.href);
  const values = Object.keys(modules[subpath] ?? {}).sort();
  if (subpath === "./contract")
    expect(values).toEqual(expect.arrayContaining(["memoryTermsDigest", "readOwnerMemory"]));
  else
    expect(values).toEqual(
      subpath === "."
        ? ["DEFAULT_MEMORY_SCOPE", "createAgentMemory"]
        : ["createMemoryApprovalQueue"],
    );
});
