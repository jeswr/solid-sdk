// biome-ignore-all lint/style/useNodejsImportProtocol: agent layer requires bare module specifiers
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6

import * as entry0 from "@jeswr/agent-credentials";
import * as cli from "@jeswr/agent-credentials/cli";
import * as matrix from "@jeswr/agent-credentials/matrix";
import * as google from "@jeswr/agent-credentials/providers/google";
import * as microsoft from "@jeswr/agent-credentials/providers/microsoft";
import * as setup from "@jeswr/agent-credentials/providers/setup";
import * as slack from "@jeswr/agent-credentials/slack";
import * as entry1 from "@jeswr/agent-credentials/testing";
import { existsSync, readFileSync } from "fs";
import { fileURLToPath } from "url";
import { expect, it } from "vitest";

const manifest = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const modules: Record<string, object> = {
  ".": entry0,
  "./testing": entry1,
  "./cli": cli,
  "./providers/google": google,
  "./providers/microsoft": microsoft,
  "./providers/setup": setup,
  "./matrix": matrix,
  "./slack": slack,
};
const entries = Object.entries(manifest.exports) as [string, { types: string; default: string }][];

it("declares the root and testing entry points on Node >=24", () => {
  expect(Object.keys(modules)).toEqual(Object.keys(manifest.exports));
  expect(manifest.exports).toHaveProperty(".");
  expect(manifest.exports).toHaveProperty("./testing");
  expect(manifest.type).toBe("module");
  expect(manifest.engines.node).toBe(">=24");
});

it.each(entries)("resolves %s to its built entry point", (subpath, target) => {
  expect(existsSync(fileURLToPath(new URL(`../${target.types}`, import.meta.url)))).toBe(true);
  const entry = new URL(`../${target.default}`, import.meta.url);
  const specifier = manifest.name + (subpath === "." ? "" : subpath.slice(1));
  expect(import.meta.resolve(specifier)).toBe(entry.href);
  expect(Object.getOwnPropertyNames(modules[subpath]).length).toBeGreaterThan(0);
});
