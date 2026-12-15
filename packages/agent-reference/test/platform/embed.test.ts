// AUTHORED-BY Codex GPT-6.2 Sol
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { execFileSync } from "child_process";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { globSync, readdirSync, readFileSync } from "fs";
import ts from "typescript";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { fileURLToPath } from "url";
import { expect, it } from "vitest";
import { packageFiles } from "../../src/platform/package-files.js";

const root = new URL("../../", import.meta.url);

it("checks the embedded asset module for drift", () => {
  expect(() =>
    execFileSync(process.execPath, ["scripts/embed-package-files.mjs", "--check"], {
      cwd: root,
      stdio: "inherit",
    }),
  ).not.toThrow();
});

it("requires literal package file names from the generator's embed list", () => {
  const src = new URL("src/", root);
  const violations: string[] = [];
  const readers = new Set(["packageFile", "packageText"]);
  for (const file of globSync("**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}", {
    cwd: fileURLToPath(src),
  }).sort()) {
    const source = ts.createSourceFile(
      file,
      readFileSync(new URL(file, src), "utf8"),
      ts.ScriptTarget.Latest,
    );
    const names = new Set(readers);
    for (const statement of source.statements) {
      if (!ts.isImportDeclaration(statement)) continue;
      const bindings = statement.importClause?.namedBindings;
      if (bindings && ts.isNamedImports(bindings)) {
        for (const binding of bindings.elements) {
          if (readers.has((binding.propertyName ?? binding.name).text))
            names.add(binding.name.text);
        }
      }
    }
    function visit(node: ts.Node) {
      if (ts.isCallExpression(node)) {
        let callee: ts.Expression = node.expression;
        while (ts.isParenthesizedExpression(callee)) callee = callee.expression;
        const name = ts.isIdentifier(callee)
          ? callee.text
          : ts.isPropertyAccessExpression(callee)
            ? callee.name.text
            : ts.isElementAccessExpression(callee) &&
                ts.isStringLiteralLike(callee.argumentExpression)
              ? callee.argumentExpression.text
              : undefined;
        if (name && names.has(name)) {
          const arg = node.arguments[0];
          const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
          if (!arg || !ts.isStringLiteralLike(arg)) {
            violations.push(`${file}:${line + 1}: ${name} requires a string literal`);
          } else if (!Object.hasOwn(packageFiles, arg.text)) {
            // The drift test verifies these generated keys against the script's list.
            violations.push(`${file}:${line + 1}: ${arg.text} is missing from the embed list`);
          }
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(source);
  }
  expect(violations).toEqual([]);
});

it("serves exactly the bundled contexts, ontology, shapes and mortgage profile", async () => {
  const { packageFile, packageText } = await import("../../src/platform/browser.js");
  const expected = [
    "profiles/mortgage.json",
    // Stored records map reason codes through the published registry (SF-9).
    "vocab/answerable-registries.ttl",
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
