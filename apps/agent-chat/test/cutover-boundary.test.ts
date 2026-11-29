// AUTHORED-BY Codex GPT-6.2 Sol
import { readdirSync, readFileSync } from "node:fs";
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
    for (const node of file.statements) {
      if (!ts.isImportDeclaration(node) || !ts.isStringLiteral(node.moduleSpecifier)) continue;
      const from = node.moduleSpecifier.text;
      if (
        /(?:^|\/)parties\.[jt]s$/.test(from) ||
        (entry.startsWith("ui/") && from.includes("/host/"))
      )
        violations.push(entry);
      const bindings = node.importClause?.namedBindings;
      if (from === "@jeswr/agent-consent" && bindings && ts.isNamedImports(bindings)) {
        for (const specifier of bindings.elements) {
          const name = (specifier.propertyName ?? specifier.name).text;
          if (forbidden.has(name)) violations.push(`${entry}: ${name}`);
        }
      }
    }
  }
  expect(violations).toEqual([]);
});
