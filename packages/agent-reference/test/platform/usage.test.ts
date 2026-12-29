// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-09-c)
import ts from "typescript";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { fileURLToPath } from "url";
import { expect, it } from "vitest";
import * as browser from "../../src/platform/browser.js";

const root = new URL("../../", import.meta.url);
const src = fileURLToPath(new URL("src/", root));
const encodings = ["utf8", "hex", "base64", "base64url"];
const digestEncodings = ["hex", "base64", "base64url"];

type Args = readonly ts.Expression[];
type Check = (args: Args, types: ts.TypeChecker) => boolean;

const arity =
  (min: number, max = min): Check =>
  (args) =>
    args.length >= min && args.length <= max && args.every((arg) => !ts.isSpreadElement(arg));

function literal(type: ts.Type, values: readonly string[]): boolean {
  if (type.isUnion()) return type.types.every((part) => literal(part, values));
  return type.isStringLiteral() && values.includes(type.value);
}

function encoding(types: ts.TypeChecker, arg: ts.Expression | undefined, values = encodings) {
  return arg === undefined || literal(types.getTypeAtLocation(arg), values);
}

function stringOrBytes(type: ts.Type, extra: readonly string[] = []): boolean {
  if (type.isUnion()) return type.types.every((part) => stringOrBytes(part, extra));
  return (
    (type.flags & (ts.TypeFlags.String | ts.TypeFlags.StringLiteral)) !== 0 ||
    ["Buffer", "Uint8Array", ...extra].includes(type.getSymbol()?.getName() ?? "")
  );
}

const from: Check = (args, types) =>
  arity(1, 2)(args, types) &&
  args[0] !== undefined &&
  stringOrBytes(types.getTypeAtLocation(args[0]), ["Array", "ReadonlyArray", "ArrayBuffer"]) &&
  encoding(types, args[1]);

const update: Check = (args, types) =>
  args[0] !== undefined &&
  arity(1, 2)(args, types) &&
  stringOrBytes(types.getTypeAtLocation(args[0])) &&
  encoding(types, args[1]);

const byteLength: Check = (args, types) =>
  arity(1, 2)(args, types) &&
  args[0] !== undefined &&
  stringOrBytes(types.getTypeAtLocation(args[0]), ["ArrayBuffer"]) &&
  encoding(types, args[1]);

function formats(arg: ts.Expression | undefined, fields: Record<string, string>) {
  if (!arg || !ts.isObjectLiteralExpression(arg)) return false;
  return Object.entries(fields).every(([name, value]) =>
    arg.properties.some(
      (property) =>
        ts.isPropertyAssignment(property) &&
        ts.isIdentifier(property.name) &&
        property.name.text === name &&
        ts.isStringLiteral(property.initializer) &&
        property.initializer.text === value,
    ),
  );
}

const calls: Record<string, Check> = {
  "Buffer.from": from,
  "Buffer.byteLength": byteLength,
  "Buffer.alloc": arity(1, 2),
  "Buffer.allocUnsafe": arity(1),
  "Buffer.concat": arity(1, 2),
  "Buffer.isBuffer": arity(1),
  "Buffer#toString": (args, types) => arity(0, 3)(args, types) && encoding(types, args[0]),
  "Buffer#equals": arity(1),
  "Buffer#slice": arity(0, 2),
  "Buffer#subarray": arity(0, 2),
  "Hash#update": update,
  "Hmac#update": update,
  "Hash#digest": (args, types) =>
    arity(0, 1)(args, types) && encoding(types, args[0], digestEncodings),
  "Hmac#digest": (args, types) =>
    arity(0, 1)(args, types) && encoding(types, args[0], digestEncodings),
  "AsyncLocalStorage#exit": arity(1),
  "AsyncLocalStorage#run": arity(2),
  "AsyncLocalStorage#getStore": arity(0),
  "KeyObject#export": (args, types) =>
    arity(1)(args, types) &&
    (formats(args[0], { format: "jwk" }) || formats(args[0], { format: "der", type: "spki" })),
  createHash: (args, types) => arity(1)(args, types) && encoding(types, args[0], ["sha256"]),
  createHmac: (args, types) =>
    arity(2)(args, types) &&
    encoding(types, args[0], ["sha256"]) &&
    args[1] !== undefined &&
    stringOrBytes(types.getTypeAtLocation(args[1])),
  createPrivateKey: (args, types) =>
    arity(1)(args, types) && formats(args[0], { format: "der", type: "pkcs8" }),
  createPublicKey: (args, types) =>
    arity(1)(args, types) &&
    args[0] !== undefined &&
    receiverType(types.getTypeAtLocation(args[0])) === "KeyObject",
  sign: (args, types) =>
    arity(3)(args, types) &&
    args[0]?.kind === ts.SyntaxKind.NullKeyword &&
    args[1] !== undefined &&
    ["Buffer", "Uint8Array"].includes(
      types.getTypeAtLocation(args[1]).getSymbol()?.getName() ?? "",
    ) &&
    args[2] !== undefined &&
    receiverType(types.getTypeAtLocation(args[2])) === "KeyObject",
  randomBytes: arity(1),
  randomUUID: arity(0),
  timingSafeEqual: arity(2),
  gzipSync: arity(1),
  gunzipSync: (args, types) =>
    arity(1, 2)(args, types) &&
    (args.length === 1 ||
      (args[1] !== undefined &&
        ts.isObjectLiteralExpression(args[1]) &&
        args[1].properties.length === 1 &&
        args[1].properties[0]?.name?.getText() === "maxOutputLength")),
  isDeepStrictEqual: arity(2),
  AsyncLocalStorage: arity(0),
  packageFile: arity(1),
  packageText: arity(1),
};

// Intentional throwing platform exports. Their use in a browser execution is tested separately.
const nodeOnly = new Set([
  "basename",
  "dirname",
  "join",
  "appendFileSync",
  "chmodSync",
  "closeSync",
  "createServer",
  "existsSync",
  "fileURLToPath",
  "fstatSync",
  "fsyncSync",
  "hostname",
  "linkSync",
  "lstatSync",
  "mkdirSync",
  "open",
  "openSync",
  "pathToFileURL",
  "readFileSync",
  "readdirSync",
  "readSync",
  "registerHooks",
  "renameSync",
  "resolve",
  "rmSync",
  "spawnSync",
  "unlinkSync",
  "writeFileSync",
  "writeSync",
]);

const receiverTypes = new Set(["Buffer", "Hash", "Hmac", "AsyncLocalStorage", "KeyObject"]);
const trackedFactories = new Set(["createHash", "createHmac"]);

function receiverType(type: ts.Type): string | undefined {
  if (type.isUnionOrIntersection()) {
    for (const part of type.types) {
      const name = receiverType(part);
      if (name) return name;
    }
  }
  const symbol = type.getSymbol();
  if (
    symbol &&
    receiverTypes.has(symbol.name) &&
    symbol.declarations?.some((declaration) =>
      declaration.getSourceFile().fileName.includes("/@types/node/"),
    )
  )
    return symbol.name;
}

it("checks engine calls and platform imports against the browser platform's supported shapes", () => {
  const configPath = fileURLToPath(new URL("tsconfig.build.json", root));
  const parsed = ts.getParsedCommandLineOfConfigFile(
    configPath,
    {},
    {
      ...ts.sys,
      onUnRecoverableConfigFileDiagnostic: (error) => {
        throw new Error(String(error.messageText));
      },
    },
  );
  if (!parsed) throw new Error("Cannot read agent-reference compiler options");
  const program = ts.createProgram(parsed.fileNames, parsed.options);
  const types = program.getTypeChecker();
  const problems: string[] = [];
  const seen = new Set<string>();
  const exports = new Set(Object.keys(browser));

  for (const file of program.getSourceFiles()) {
    if (!file.fileName.startsWith(src) || file.fileName.startsWith(`${src}platform/`)) continue;
    const bindings = new Map<ts.Symbol | undefined, string>();
    const report = (node: ts.Node, message: string) => {
      const { line } = file.getLineAndCharacterOfPosition(node.getStart(file));
      problems.push(`${file.fileName.slice(src.length)}:${line + 1} ${message}`);
    };
    for (const statement of file.statements) {
      if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier))
        continue;
      if (!statement.moduleSpecifier.text.endsWith("/platform/index.js")) continue;
      const named = statement.importClause?.namedBindings;
      if (!named || !ts.isNamedImports(named)) {
        report(statement, "use named platform imports");
        continue;
      }
      for (const entry of named.elements) {
        const name = (entry.propertyName ?? entry.name).text;
        if (!exports.has(name)) report(entry, `unknown platform export ${name}`);
        else if (
          !(name in calls || nodeOnly.has(name) || ["Buffer", "process", "sep"].includes(name))
        )
          report(entry, `unclassified platform export ${name}`);
        bindings.set(types.getSymbolAtLocation(entry.name), name);
      }
    }

    function imported(node: ts.Expression) {
      return ts.isIdentifier(node) ? bindings.get(types.getSymbolAtLocation(node)) : undefined;
    }

    function check(node: ts.Node, shape: string, args: Args) {
      seen.add(shape);
      if (!Object.hasOwn(calls, shape) || !calls[shape]?.(args, types)) {
        report(node, `unsupported browser call ${shape}: ${node.getText(file)}`);
      }
    }

    function visit(node: ts.Node) {
      if (ts.isIdentifier(node)) {
        const name = imported(node);
        const parent = node.parent;
        if (
          name &&
          !ts.isImportSpecifier(parent) &&
          ((trackedFactories.has(name) &&
            !(ts.isCallExpression(parent) && parent.expression === node)) ||
            (name === "Buffer" &&
              !ts.isTypeReferenceNode(parent) &&
              !(
                (ts.isPropertyAccessExpression(parent) || ts.isElementAccessExpression(parent)) &&
                parent.expression === node
              )))
        ) {
          report(node, `call or access ${name} directly so its browser usage can be checked`);
        }
      }
      if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
        const name = imported(node.expression);
        const args = node.arguments ?? [];
        if (name && !nodeOnly.has(name)) check(node, name, args);
      }
      if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
        const target = imported(node.expression);
        const receiver = target ?? receiverType(types.getTypeAtLocation(node.expression));
        if (receiver && (receiver !== target || ["Buffer", "process"].includes(receiver))) {
          const property = ts.isPropertyAccessExpression(node) ? node.name.text : undefined;
          const method = ts.isCallExpression(node.parent) && node.parent.expression === node;
          if (method) {
            const shape = `${receiver}${target ? "." : "#"}${property ?? "[computed]"}`;
            if (!(shape === "process.kill" && file.fileName === `${src}store/state.ts`))
              check(node.parent, shape, node.parent.arguments);
          } else if (
            receiver === "Buffer" &&
            target === "Buffer" &&
            !(property === "compare" && file.fileName === `${src}wire/store-quads.ts`)
          )
            report(node, `unsupported browser Buffer reference: ${node.getText(file)}`);
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(file);
  }

  // Ensure the compiler resolved the engine's Node-side types, including chained method calls.
  expect([...seen]).toEqual(
    expect.arrayContaining([
      "Buffer.from",
      "Buffer#toString",
      "Buffer#equals",
      "Buffer#subarray",
      "Hash#update",
      "Hash#digest",
      "Hmac#update",
      "Hmac#digest",
      "AsyncLocalStorage#run",
      "KeyObject#export",
    ]),
  );
  expect(problems).toEqual([]);
});
