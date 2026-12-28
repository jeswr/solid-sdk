// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-09-c)
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { globSync, readFileSync } from "fs";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { isBuiltin } from "module";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { dirname, join, resolve } from "path";
import ts from "typescript";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { fileURLToPath } from "url";
import { expect, it } from "vitest";

const src = fileURLToPath(new URL("../src/", import.meta.url));
const platformPath = join(src, "platform/index.js");
const nodeGlobals = new Set(["Buffer", "process"]);
// The agent layer guard exempts this one file's CommonJS loader (sparq's aggregate glue is
// CommonJS only), so it imports createRequire from "module" directly. Node-only, optional.
const directNodeImports = new Map([["derive/adapters/sparq-aggregate.ts", new Set(["module"])]]);

function moduleSpecifier(node: ts.Node): ts.Expression | undefined {
  if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return node.moduleSpecifier;
  if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
    return node.moduleReference.expression;
  }
  if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
    return node.argument.literal;
  }
  if (
    ts.isCallExpression(node) &&
    (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
      (ts.isIdentifier(node.expression) && node.expression.text === "require"))
  ) {
    return node.arguments[0];
  }
}

function platformImports(source: ts.SourceFile): Set<string> {
  const names = new Set<string>();
  for (const statement of source.statements) {
    if (
      !ts.isImportDeclaration(statement) ||
      !ts.isStringLiteral(statement.moduleSpecifier) ||
      !statement.moduleSpecifier.text.startsWith(".") ||
      resolve(dirname(source.fileName), statement.moduleSpecifier.text) !== platformPath
    ) {
      continue;
    }
    const clause = statement.importClause;
    const bindings = clause?.namedBindings;
    if (clause?.isTypeOnly || !bindings || !ts.isNamedImports(bindings)) continue;
    for (const specifier of bindings.elements) {
      if (
        !specifier.isTypeOnly &&
        (specifier.propertyName ?? specifier.name).text === specifier.name.text
      ) {
        names.add(specifier.name.text);
      }
    }
  }
  return names;
}

it("routes Node imports and globals through the platform module", () => {
  const violations: string[] = [];
  const files = globSync("**/*.ts", { cwd: src, exclude: ["platform/**", "**/*.test.ts"] });
  for (const file of files.sort()) {
    const path = join(src, file);
    const source = ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest);
    const imported = platformImports(source);
    const reported = new Set<string>();
    const report = (node: ts.Node, message: string) => {
      const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
      violations.push(`${file}:${line + 1}: ${message}`);
    };
    const visit = (node: ts.Node) => {
      let specifier = moduleSpecifier(node);
      while (specifier && ts.isParenthesizedExpression(specifier)) specifier = specifier.expression;
      if (
        specifier &&
        ts.isStringLiteralLike(specifier) &&
        isBuiltin(specifier.text) &&
        !directNodeImports.get(file)?.has(specifier.text)
      ) {
        report(specifier, `direct Node import ${specifier.text}`);
      }
      if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
        const receiver = node.expression;
        const property = ts.isPropertyAccessExpression(node) ? node.name : node.argumentExpression;
        if (
          ((ts.isIdentifier(receiver) && receiver.text === "process") ||
            (ts.isPropertyAccessExpression(receiver) && receiver.name.text === "process")) &&
          (ts.isIdentifier(property) || ts.isStringLiteralLike(property)) &&
          property.text === "getBuiltinModule"
        ) {
          report(node, "process.getBuiltinModule bypasses the platform module");
        }
      }
      if (
        ts.isIdentifier(node) &&
        nodeGlobals.has(node.text) &&
        !imported.has(node.text) &&
        !reported.has(node.text)
      ) {
        report(node, `${node.text} must be imported from the platform module`);
        reported.add(node.text);
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  expect(violations).toEqual([]);
});

it("re-exports the Node objects by identity", async () => {
  const { packageFile, packageText, ...nodeExports } = await import("../src/platform/index.js");
  const expected: Record<string, unknown> = { process };
  const modules = {
    async_hooks: ["AsyncLocalStorage"],
    buffer: ["Buffer"],
    child_process: ["spawnSync"],
    crypto: [
      "createHash",
      "createHmac",
      "createPrivateKey",
      "createPublicKey",
      "randomBytes",
      "randomUUID",
      "sign",
      "timingSafeEqual",
    ],
    fs: [
      "appendFileSync",
      "chmodSync",
      "closeSync",
      "existsSync",
      "fstatSync",
      "fsyncSync",
      "linkSync",
      "lstatSync",
      "mkdirSync",
      "openSync",
      "readFileSync",
      "readSync",
      "readdirSync",
      "renameSync",
      "rmSync",
      "truncateSync",
      "unlinkSync",
      "writeFileSync",
      "writeSync",
    ],
    "fs/promises": ["open"],
    http: ["createServer"],
    module: ["registerHooks"],
    os: ["hostname"],
    path: ["basename", "dirname", "join", "resolve", "sep"],
    url: ["fileURLToPath", "pathToFileURL"],
    util: ["isDeepStrictEqual"],
    zlib: ["gunzipSync", "gzipSync"],
  };
  for (const [module, names] of Object.entries(modules)) {
    const builtin = process.getBuiltinModule(module);
    if (!builtin) throw new Error(`No Node built-in module named ${module}`);
    for (const name of names) expected[name] = Reflect.get(builtin, name);
  }
  expect(Object.keys(nodeExports).sort()).toEqual(Object.keys(expected).sort());
  for (const [name, value] of Object.entries(nodeExports)) {
    expect(value, name).toBe(expected[name]);
  }
  expect(packageFile).toBeTypeOf("function");
  expect(packageText).toBeTypeOf("function");
});

it("reads the exact bytes and UTF-8 text of the bundled vocabulary and contexts", async () => {
  const { packageFile, packageText } = await import("../src/platform/index.js");
  const root = new URL("../", import.meta.url);
  const files = [
    "vocab/answerable.ttl",
    "vocab/answerable.shacl.ttl",
    ...globSync(["*.json", "*.jsonld"], {
      cwd: fileURLToPath(new URL("vocab/context/", root)),
    }).map((file) => `vocab/context/${file}`),
  ];
  for (const name of files) {
    const bytes = readFileSync(new URL(name, root));
    expect(packageFile(name), name).toStrictEqual(bytes);
    expect(packageText(name), name).toBe(bytes.toString("utf8"));
  }
});
