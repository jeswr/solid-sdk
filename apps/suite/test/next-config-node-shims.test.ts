// AUTHORED-BY Claude Opus 5.5
// sst-21o7: the browser `node:` shims apply to pkg-memory only, and Health loads the `/testing`
// fixtures behind a dynamic import for demo sessions.
import { readdir, readFile } from "node:fs/promises";
import { expect, it } from "vitest";
import { browserNodeShims } from "../next.config";

const shim = "/app/src/lib/browser-node-crypto.ts";
function replace(request: string, context: string) {
  const resource = { request, context };
  browserNodeShims(shim)(resource);
  return resource.request;
}

it("maps pkg-memory's node:crypto and node:url to the browser shims", () => {
  for (const context of [
    "/repo/packages/pkg-memory/dist",
    "/repo/node_modules/@jeswr/pkg-memory/dist",
    "C:\\repo\\packages\\pkg-memory\\dist",
  ]) {
    expect(replace("node:crypto", context)).toBe(shim);
    expect(replace("node:url", context)).toBe("url");
  }
});

it("leaves every other importer's node: request alone so the build refuses it", () => {
  for (const context of [
    "/repo/packages/pod-auth/dist",
    "/repo/apps/suite/src/apps/health/lib",
    "/repo/packages/pkg-memory-extra/dist",
    "/repo/node_modules/some-lib",
  ]) {
    expect(replace("node:crypto", context)).toBe("node:crypto");
    expect(replace("node:url", context)).toBe("node:url");
  }
  const resource: { request: string; context?: string } = { request: "node:crypto" };
  browserNodeShims(shim)(resource);
  expect(resource.request).toBe("node:crypto");
});

it("imports `/testing` entry points in Health only from the demo module, loaded on demand", async () => {
  const root = new URL("../src/apps/health/", import.meta.url);
  const files = (await readdir(root, { recursive: true })).filter((file) => /\.tsx?$/.test(file));
  const importers: string[] = [];
  const staticDemo: string[] = [];
  const memoryTesting: string[] = [];
  for (const file of files) {
    const source = await readFile(new URL(file, root), "utf8");
    if (/["']@jeswr\/[\w-]+\/testing["']/.test(source)) importers.push(file);
    // pkg-memory's demo fixtures come from its non-testing `./demo` entry point.
    if (/["']@jeswr\/pkg-memory\/testing["']/.test(source)) memoryTesting.push(file);
    if (/^import[^;]*["'][./]*lib\/knowledge\/demo["']/m.test(source)) staticDemo.push(file);
  }
  expect(importers).toEqual(["lib/knowledge/demo.ts"]);
  expect(memoryTesting).toEqual([]);
  expect(staticDemo).toEqual([]);
  const context = await readFile(new URL("state/knowledge-context.tsx", root), "utf8");
  expect(context).toContain('import("../lib/knowledge/demo")');
});
