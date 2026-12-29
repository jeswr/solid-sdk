// AUTHORED-BY Codex GPT-6.2 Sol
import { readdirSync, readFileSync } from "node:fs";
import { sep } from "node:path";
import ts from "typescript";
import { expect, it } from "vitest";

it("keeps the old gate out of Errand and routes UI access through Engine", () => {
  const src = new URL("../src/", import.meta.url);
  const forbidden = new Set([
    "evaluateAction",
    "checkSpend",
    "ruleUsage",
    "signRecord",
    "verifyRecord",
    "actionDigest",
    "checkResponse",
  ]);
  const violations: string[] = [];
  for (const entry of readdirSync(src, { recursive: true, encoding: "utf8" })) {
    if (!/\.tsx?$/.test(entry)) continue;
    const file = ts.createSourceFile(
      entry,
      readFileSync(new URL(entry, src), "utf8"),
      ts.ScriptTarget.Latest,
    );
    const checkModule = (
      specifier: ts.Expression | undefined,
      names?: readonly (ts.ImportSpecifier | ts.ExportSpecifier)[],
    ) => {
      if (!specifier || !ts.isStringLiteralLike(specifier)) return;
      const from = specifier.text;
      if (
        /(?:^|\/)parties(?:\.[jt]s)?$/.test(from) ||
        (entry.startsWith(`ui${sep}`) &&
          (/(?:^|\/)host(?:\/|$)/.test(from) || /^@jeswr\/agent-reference(?:\/|$)/.test(from)))
      )
        violations.push(`${entry}: ${from}`);
      if (from !== "@jeswr/agent-consent") return;
      if (names === undefined) {
        violations.push(`${entry}: unrestricted access to ${from}`);
        return;
      }
      for (const binding of names) {
        const name = (binding.propertyName ?? binding.name).text;
        if (forbidden.has(name)) violations.push(`${entry}: ${name}`);
      }
    };
    const visit = (node: ts.Node): void => {
      if (ts.isImportDeclaration(node)) {
        const bindings = node.importClause?.namedBindings;
        const names =
          bindings && ts.isNamespaceImport(bindings) ? undefined : (bindings?.elements ?? []);
        checkModule(node.moduleSpecifier, names);
      } else if (ts.isExportDeclaration(node)) {
        const bindings = node.exportClause;
        checkModule(
          node.moduleSpecifier,
          bindings && ts.isNamedExports(bindings) ? bindings.elements : undefined,
        );
      } else if (
        ts.isCallExpression(node) &&
        node.expression.kind === ts.SyntaxKind.ImportKeyword
      ) {
        checkModule(node.arguments[0]);
      } else if (
        ts.isImportEqualsDeclaration(node) &&
        ts.isExternalModuleReference(node.moduleReference)
      ) {
        checkModule(node.moduleReference.expression);
      } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
        checkModule(node.argument.literal);
      }
      ts.forEachChild(node, visit);
    };
    visit(file);
  }
  expect(violations).toEqual([]);
});
