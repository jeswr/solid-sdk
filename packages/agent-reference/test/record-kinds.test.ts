// AUTHORED-BY Claude Opus 5.6
/**
 * Every kind of entry the code writes says whether it belongs to a conversation. A new kind
 * fails here until it is listed in src/mechanisms/record-kinds.ts.
 */
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { readdirSync, readFileSync } from "fs";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { join } from "path";
import ts from "typescript";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { fileURLToPath } from "url";
import { describe, expect, it } from "vitest";
import { isGateOwned, recordKind } from "../src/mechanisms/record-kinds.js";
import { REQUIRED_TYPED_RECORDS } from "../src/model/store/record.js";

const root = fileURLToPath(new URL("../", import.meta.url));

/** Values of `type` in lower case that name something other than a record entry. */
const NOT_RECORDS = new Set([
  // Replies of a handler, parked work and events of a conversation.
  ...["accept", "counter", "deliver", "effect", "invoke", "none", "propose", "receipt", "refuse"],
  ...["message", "release", "release-message", "reply", "unsupported"],
  ...["agreement-requirements", "approval-pending", "approval-resolved", "expire"],
  // Policy rules, statements, content slots and values in other formats.
  ...["account", "authorization", "code-mapping", "permission", "pkcs8", "prohibition"],
  ...["code", "date", "identifier", "iri", "number", "object", "string", "term", "text"],
  ...["spt", "total", "x402-onchain-order"],
]);
/** Folders with a wire schema, a model or a test harness, none of which writes a record. */
const SKIPPED = /^(generated|scenarios|eval)\/|^engine\/(schema|compile)|\.test\.ts$/;

/** Every string that a `type` member, or the first argument of a `record` call, can have. */
function typesIn(path: string): string[] {
  const text = readFileSync(`${root}src/${path}`, "utf8");
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
  const found: string[] = [];
  const strings = (node: ts.Node): void => {
    if (ts.isStringLiteralLike(node)) found.push(node.text);
    else if (ts.isConditionalExpression(node)) {
      strings(node.whenTrue);
      strings(node.whenFalse);
    } else if (ts.isAsExpression(node) || ts.isParenthesizedExpression(node))
      strings(node.expression);
  };
  const visit = (node: ts.Node): void => {
    if (ts.isPropertyAssignment(node) && node.name.getText() === "type") strings(node.initializer);
    if (
      ts.isCallExpression(node) &&
      /(\.record|noteSupport|#decide)$/.test(node.expression.getText())
    )
      for (const argument of node.arguments.slice(0, 2)) strings(argument);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found.filter((type) => /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(type));
}

describe("the kinds of record entry", () => {
  const written = readdirSync(`${root}src`, { recursive: true })
    .map(String)
    .filter((path) => path.endsWith(".ts") && !SKIPPED.test(path))
    .flatMap((path) => typesIn(path).map((type) => [type, path] as const));

  it("are each classified", () => {
    const missing = written.filter(
      ([type]) => recordKind(type) === undefined && !NOT_RECORDS.has(type),
    );
    expect(missing).toEqual([]);
    for (const type of REQUIRED_TYPED_RECORDS.keys()) expect(recordKind(type), type).toBeDefined();
    // The scan reads the code: it finds the common kinds, and one behind each odd call.
    const types = new Set(written.map(([type]) => type));
    for (const type of ["message-in", "requester-role-unknown", "access-recheck", "query-counted"])
      expect(types).toContain(type);
    expect([...NOT_RECORDS].filter((type) => recordKind(type) || !types.has(type))).toEqual([]);
  });

  it("are the ones in the committed records too", () => {
    const linked = join(root, "traces", "linked");
    const found = new Set<string>();
    for (const file of readdirSync(linked))
      for (const [, type] of readFileSync(`${linked}/${file}`, "utf8").matchAll(
        /recordType[^\n]{0,80}?\\?"([a-z][a-z0-9-]+)\\?"/g,
      ))
        found.add(String(type));
    expect(found.size).toBeGreaterThan(20);
    expect([...found].filter((type) => recordKind(type) === undefined)).toEqual([]);
  });

  it("that place or let go of other entries belong to the gate", () => {
    for (const type of ["closed-locally", "agreement-ended", "forum-claim-closed", "message-in"])
      expect(isGateOwned(type)).toBe(true);
    for (const type of ["content-appraisal", "fulfilment-assessment", "of-a-domain"])
      expect(isGateOwned(type)).toBe(false);
  });
});
