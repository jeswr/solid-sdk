// AUTHORED-BY Codex GPT-6.2 Sol
import { resolve, sep } from "node:path";
import ts from "typescript";
import { expect, it } from "vitest";

const dir = resolve("src/engine/host");
const workspacePackages = resolve("../../packages") + sep;
const enginePath = /[/\\]agent-reference[/\\]/;
const engineSpecifier = /^@jeswr\/agent-reference(?:\/|$)/;
const config = ts.readConfigFile("tsconfig.json", ts.sys.readFile);
const { options } = ts.parseJsonConfigFileContent(config.config, ts.sys, process.cwd());

function imports(file: string) {
  const code = ts.sys.readFile(file);
  if (code === undefined) throw new Error(`Cannot read ${file}`);
  const source = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true);
  const specifiers: string[] = [];
  function visit(node: ts.Node) {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      if (node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier))
        specifiers.push(node.moduleSpecifier.text);
    } else if (
      ts.isImportEqualsDeclaration(node) &&
      ts.isExternalModuleReference(node.moduleReference)
    ) {
      const target = node.moduleReference.expression;
      if (target && ts.isStringLiteral(target)) specifiers.push(target.text);
    } else if (
      ts.isCallExpression(node) &&
      (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(node.expression) && node.expression.text === "require"))
    ) {
      const [target] = node.arguments;
      if (!target || !ts.isStringLiteral(target)) throw new Error(`Dynamic import in ${file}`);
      specifiers.push(target.text);
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
      const { literal } = node.argument;
      if (ts.isStringLiteral(literal)) specifiers.push(literal.text);
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return specifiers;
}

it("keeps the core-facing tool surface separate from runtime and host internals", () => {
  const tools = resolve(dir, "tools.ts");
  const core = resolve("src/engine/core.ts");
  const seen = new Set<string>();
  function walk(file: string) {
    if (seen.has(file)) return;
    seen.add(file);
    expect(file).not.toMatch(enginePath);
    if (file !== tools) expect(file.startsWith(dir)).toBe(false);
    for (const specifier of imports(file)) {
      expect(specifier).not.toMatch(engineSpecifier);
      const target = ts.resolveModuleName(specifier, file, options, ts.sys).resolvedModule;
      if (target) {
        const resolved = ts.sys.realpath?.(target.resolvedFileName) ?? target.resolvedFileName;
        expect(resolved).not.toMatch(enginePath);
        if (!target.isExternalLibraryImport || resolved.startsWith(workspacePackages))
          walk(resolved);
      } else {
        expect(specifier.startsWith(".")).toBe(false);
      }
    }
  }
  walk(tools);
  walk(core);
});

it("limits engine imports to the host entry and the worker's x402 payer API", () => {
  const payer = "@jeswr/agent-reference/settlement/x402/browser-payer";
  const payerFiles = ["networked-world.ts", "real-payment-storage.ts", "real-wallet.ts"].map(
    (file) => resolve(dir, file),
  );
  for (const file of ts.sys.readDirectory(dir, [".ts"])) {
    const referenced = imports(file).filter((specifier) => {
      const target = ts.resolveModuleName(specifier, file, options, ts.sys).resolvedModule;
      return engineSpecifier.test(specifier) || enginePath.test(target?.resolvedFileName ?? "");
    });
    for (const specifier of referenced) {
      const allowed = payerFiles.includes(file)
        ? ["@jeswr/agent-reference/host", payer]
        : ["@jeswr/agent-reference/host"];
      expect(allowed, file).toContain(specifier);
    }
  }
});
