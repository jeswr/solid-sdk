// AUTHORED-BY Codex GPT-6.2 Sol
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { readFileSync } from "fs";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { isBuiltin } from "module";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { join, relative, resolve } from "path";
import ts from "typescript";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { fileURLToPath } from "url";
import { expect, it } from "vitest";

const src = fileURLToPath(new URL("../../src/", import.meta.url));
const browser = join(src, "platform/browser.ts");
const nodePlatform = join(src, "platform/index.ts");
// These loaders sit behind import() in source. The browser map also substitutes them
// so bundlers can resolve all lazy chunks without looking for the Node-only archives.
const lazyOnly = new Map([
  ["derive/adapters/sparq-aggregate.ts", "loads CommonJS aggregate glue with Node's createRequire"],
  ["derive/adapters/load-sparq-zk-query.ts", "loads a local archive with Node's module hooks"],
  ["derive/adapters/load-sparq-zk-result.ts", "loads a local archive with Node's module hooks"],
]);

it("maps each optional Node loader to the browser stub", async () => {
  const manifest: { browser: Record<string, string> } = JSON.parse(
    readFileSync(new URL("../../package.json", import.meta.url), "utf8"),
  );
  for (const file of lazyOnly.keys()) {
    expect(manifest.browser[`./dist/${file.replace(/\.ts$/, ".js")}`], file).toBe(
      "./dist/derive/adapters/browser-loaders.js",
    );
  }
  const { loadSparqAggregate, loadSparqZkQuery, loadSparqZkResult } = await import(
    "../../src/derive/adapters/browser-loaders.js"
  );
  for (const load of [loadSparqAggregate, loadSparqZkQuery, loadSparqZkResult]) {
    expect(load).toThrow("not available in a browser");
  }
});

function staticSpecifier(node: ts.Node): ts.Expression | undefined {
  if (ts.isImportDeclaration(node) && !node.importClause?.isTypeOnly) return node.moduleSpecifier;
  if (ts.isExportDeclaration(node) && !node.isTypeOnly) return node.moduleSpecifier;
  if (
    ts.isImportEqualsDeclaration(node) &&
    !node.isTypeOnly &&
    ts.isExternalModuleReference(node.moduleReference)
  ) {
    return node.moduleReference.expression;
  }
  if (
    ts.isCallExpression(node) &&
    ts.isIdentifier(node.expression) &&
    node.expression.text === "require"
  ) {
    return node.arguments[0];
  }
}

it("keeps Node built-ins out of the static imports of the browser platform and Errand entry points", () => {
  const pending = [
    browser,
    ...["index.ts", "runtime/agent.ts", "engine/run.ts"].map((file) => join(src, file)),
  ];
  const seen = new Set<string>();
  const violations: string[] = [];
  for (const file of pending) {
    if (seen.has(file)) continue;
    seen.add(file);
    const name = relative(src, file);
    const reason = lazyOnly.get(name);
    if (reason) violations.push(`${name} must be lazy because it ${reason}`);
    const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest);
    function visit(node: ts.Node) {
      let specifier = staticSpecifier(node);
      while (specifier && ts.isParenthesizedExpression(specifier)) specifier = specifier.expression;
      if (specifier) {
        const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
        const at = `${name}:${line + 1}`;
        if (!ts.isStringLiteralLike(specifier)) {
          violations.push(`${at}: cannot resolve the static module specifier`);
        } else if (isBuiltin(specifier.text) || specifier.text.startsWith("node:")) {
          violations.push(`${at}: Node built-in ${specifier.text}`);
        } else if (specifier.text.startsWith(".")) {
          const target = ts.resolveModuleName(
            specifier.text,
            file,
            { moduleResolution: ts.ModuleResolutionKind.Bundler },
            ts.sys,
          ).resolvedModule?.resolvedFileName;
          if (!target) violations.push(`${at}: cannot resolve ${specifier.text}`);
          else if (!target.endsWith(".json"))
            pending.push(resolve(target) === nodePlatform ? browser : resolve(target));
        }
        // Bare dependencies are resolved by the host bundler using their browser entry points.
        // Dynamic import() edges allow optional Node-only loaders to stay off this static graph.
      }
      ts.forEachChild(node, visit);
    }
    visit(source);
  }
  expect(violations).toEqual([]);
});
