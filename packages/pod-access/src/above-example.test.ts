// AUTHORED-BY Claude Opus 5.6
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { expect, test } from "vitest";

// The documented wiring gave TS2322: `auth.accessAboveStorage?.(…)` is a promise or `undefined`, and
// SignedInAbove wanted a promise. Vitest does not check types, so this runs the compiler.

const file = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const WIRING = "(root, signal) => auth.accessAboveStorage?.(root, { signal })";

/** What `tsc` says about `source` as a module of this package, with this package's settings. */
function typeErrors(source: string): string[] {
  const config = ts.getParsedCommandLineOfConfigFile(
    file("../tsconfig.json"),
    { noEmit: true },
    { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => {} },
  )!;
  const name = file("./documented-example.ts");
  const host = ts.createCompilerHost(config.options);
  const { getSourceFile, fileExists, readFile } = host;
  host.fileExists = (path) => path === name || fileExists(path);
  host.readFile = (path) => (path === name ? source : readFile(path));
  host.getSourceFile = (path, ...rest) =>
    path === name
      ? ts.createSourceFile(path, source, ts.ScriptTarget.Latest)
      : getSourceFile(path, ...rest);
  const program = ts.createProgram([name], config.options, host);
  return ts
    .getPreEmitDiagnostics(program, program.getSourceFile(name))
    .map(({ messageText }) => ts.flattenDiagnosticMessageText(messageText, "\n"));
}

/** The names the examples use; `auth` has the shape of pod-auth's `PodAuth` (an optional call). */
const module = (body: string) => `
import { checkOwnerOnlyAuto, type OwnerOnlyOptions, type SignedInAbove } from "./index.js";
declare const { storage, url, ownerWebId, signal, publicFetch }: Required<OwnerOnlyOptions>;
declare const auth: {
  accessAboveStorage?(
    storage: string,
    options?: { signal?: AbortSignal | undefined },
  ): Promise<"closed" | "open" | "none" | "unknown">;
};
${body}
export {};`;

test("the documented signedInAbove wiring compiles, word for word", () => {
  const readme = readFileSync(file("../README.md"), "utf8");
  const example = readme
    .split("```")
    .find((block) => block.startsWith("ts\n") && block.includes("signedInAbove:"))!
    .slice(3);
  expect(example).toContain(WIRING);
  for (const path of ["../SKILL.md", "./owner-only.ts"])
    expect(readFileSync(file(path), "utf8")).toContain(WIRING);
  expect(typeErrors(module(example))).toEqual([]);
  // The compiler really ran, and only pod-auth's answers fit.
  expect(typeErrors(module('export const wrong: SignedInAbove = () => "closed";'))).toHaveLength(1);
}, 60_000);
