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
const manifest: { browser: Record<string, string> } = JSON.parse(
  readFileSync(new URL("../../package.json", import.meta.url), "utf8"),
);
const sourceOf = (built: string) =>
  join(src, built.slice("./dist/".length).replace(/\.js$/, ".ts"));
/** The source file that a browser bundler reads in place of each mapped file. */
const browserMap = new Map(
  Object.entries(manifest.browser).map(([from, to]) => [sourceOf(from), sourceOf(to)]),
);
// These loaders sit behind import() in source. The browser map also substitutes them
// so bundlers can resolve all lazy chunks without looking for the Node-only archives.
const lazyOnly = new Map([
  ["derive/adapters/sparq-aggregate.ts", "loads CommonJS aggregate glue with Node's createRequire"],
  ["derive/adapters/load-sparq-zk-query.ts", "loads a local archive with Node's module hooks"],
  ["derive/adapters/load-sparq-zk-result.ts", "loads a local archive with Node's module hooks"],
]);

it("maps each optional Node loader to the browser stub", async () => {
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

it("maps the direct HTTP client loader to the entry without Node's network stack", () => {
  expect(browserMap.get(join(src, "bindings/direct-http-guarded-fetch.ts"))).toBe(
    join(src, "bindings/direct-http-guarded-fetch.browser.ts"),
  );
});

it("reads no key from a WebID document in a browser, where solid-vc would bring Node's fetch", async () => {
  expect(browserMap.get(join(src, "trust/roots/webid-key.ts"))).toBe(
    join(src, "trust/roots/webid-key.browser.ts"),
  );
  const { resolveWebIdKey } = await import("../../src/trust/roots/webid-key.browser.js");
  await expect(
    resolveWebIdKey("https://ada.example/card#me", "https://ada.example/card#key"),
  ).resolves.toBeUndefined();
});

function moduleSpecifier(node: ts.Node): { expression: ts.Expression; lazy: boolean } | undefined {
  const eager = (expression: ts.Expression | undefined) =>
    expression && { expression, lazy: false };
  if (ts.isImportDeclaration(node) && !node.importClause?.isTypeOnly)
    return eager(node.moduleSpecifier);
  if (ts.isExportDeclaration(node) && !node.isTypeOnly) return eager(node.moduleSpecifier);
  if (
    ts.isImportEqualsDeclaration(node) &&
    !node.isTypeOnly &&
    ts.isExternalModuleReference(node.moduleReference)
  )
    return eager(node.moduleReference.expression);
  if (!ts.isCallExpression(node) || !node.arguments[0]) return undefined;
  if (node.expression.kind === ts.SyntaxKind.ImportKeyword)
    return { expression: node.arguments[0], lazy: true };
  if (ts.isIdentifier(node.expression) && node.expression.text === "require")
    return eager(node.arguments[0]);
}

/** Every problem a browser bundler would meet, following static imports and import() calls. */
function browserProblems(
  entries: readonly string[],
  read = (file: string) => readFileSync(file, "utf8"),
) {
  const pending = [...entries];
  const seen = new Set<string>();
  const problems: string[] = [];
  for (const file of pending) {
    if (seen.has(file)) continue;
    seen.add(file);
    const name = relative(src, file);
    const source = ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest);
    function visit(node: ts.Node) {
      const found = moduleSpecifier(node);
      let specifier = found?.expression;
      while (specifier && ts.isParenthesizedExpression(specifier)) specifier = specifier.expression;
      if (specifier) {
        const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
        const at = `${name}:${line + 1}`;
        if (!ts.isStringLiteralLike(specifier)) {
          problems.push(`${at}: cannot resolve the module specifier`);
        } else if (isBuiltin(specifier.text) || specifier.text.startsWith("node:")) {
          problems.push(`${at}: Node built-in ${specifier.text}`);
        } else if (specifier.text.startsWith(".")) {
          const target = ts.resolveModuleName(
            specifier.text,
            file,
            { moduleResolution: ts.ModuleResolutionKind.Bundler },
            ts.sys,
          ).resolvedModule?.resolvedFileName;
          const reason = target && lazyOnly.get(relative(src, target));
          if (!target) problems.push(`${at}: cannot resolve ${specifier.text}`);
          else if (reason && !found?.lazy)
            problems.push(`${at}: ${specifier.text} must be lazy because it ${reason}`);
          else if (!target.endsWith(".json"))
            pending.push(browserMap.get(resolve(target)) ?? resolve(target));
        }
        // Bare dependencies are resolved by the host bundler using their browser entry points.
      }
      ts.forEachChild(node, visit);
    }
    visit(source);
  }
  return problems;
}

const entries = [
  browser,
  ...["index.ts", "runtime/agent.ts", "engine/run.ts", "host.ts"].map((file) => join(src, file)),
];

it("keeps Node built-ins out of everything the browser entry points import, at once or lazily", () => {
  expect(browserProblems(entries)).toEqual([]);
});

it("reports a Node built-in behind import() and an optional loader imported at once", () => {
  const file = join(src, "bindings/direct-http.ts");
  const problems = browserProblems([file], (path) =>
    path === file
      ? 'const load = () => import("fs");\nimport "../derive/adapters/sparq-aggregate.js";'
      : "",
  );
  expect(problems).toEqual([
    "bindings/direct-http.ts:1: Node built-in fs",
    expect.stringContaining("must be lazy because it loads CommonJS"),
  ]);
});
