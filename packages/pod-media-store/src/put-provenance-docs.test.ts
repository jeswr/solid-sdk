// AUTHORED-BY GPT 6.2 Astra (Codex)
import { readFileSync } from "node:fs";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import type { PutOutcome } from "./types.js";

const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8")
  .split(/\n\s*\n/)
  .map((paragraph) => paragraph.replace(/\s+/g, " "));
const source = ts.createSourceFile(
  "types.ts",
  readFileSync(new URL("./types.ts", import.meta.url), "utf8"),
  ts.ScriptTarget.Latest,
  true,
);
const outcome = source.statements
  .filter(ts.isInterfaceDeclaration)
  .find((s) => s.name.text === "PutOutcome");

function optionalFieldDoc(name: keyof PutOutcome) {
  const field = outcome?.members
    .filter(ts.isPropertySignature)
    .find((p) => p.name.getText() === name);
  if (!field?.questionToken) throw new Error(`Expected optional PutOutcome.${name}`);
  return ts
    .getJSDocCommentsAndTags(field)
    .filter(ts.isJSDoc)
    .map((doc) => ts.getTextOfJSDocComment(doc.comment))
    .join(" ");
}

describe("public put provenance guidance", () => {
  it("documents the journal failure for both binary repair and shell filling", () => {
    const failure = readme.find((p) => /repair/i.test(p) && /shell/i.test(p) && /failed/i.test(p));
    expect(failure).toMatch(/`failed`\s*\/\s*`journal`/);
    expect(failure).toMatch(/withdraw.*pending delete/i);
  });

  it("keeps descriptionStatus optional and explains how to handle a missing status", () => {
    const doc = optionalFieldDoc("descriptionStatus");
    expect(doc).toMatch(/absent|missing|omit/i);
    expect(doc).toMatch(/not[-\s]+created/i);
  });

  it("documents why a mirror can retain a filled shell", () => {
    const guidance = readme.find((p) => /shell/i.test(p) && /mirror/i.test(p) && /delet/i.test(p));
    expect(guidance).toMatch(/no ownership/i);
    expect(guidance).toMatch(/retain|leave|keep/i);
  });

  it("documents the uncertainty in binaryCreated when a create response is lost", () => {
    const doc = optionalFieldDoc("binaryCreated");
    expect(doc).toMatch(/best[- ]effort/i);
    expect(doc).toMatch(/lost/i);
    expect(doc).toMatch(/false/);
  });
});
