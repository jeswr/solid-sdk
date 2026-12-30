#!/usr/bin/env node
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
/**
 * Run in a package's folder:
 *   concord-models pull <source>   take a release: its address or path without the ending, such
 *                                  as https://<concord>/def/journal/1.0.0 or ./journal
 *   concord-models sync            remake codegen/shapes.ttl, and codegen/ontology.ttl if the release
 *                                  has rule classes, from the pinned release
 *   concord-models check           fail if one of those files or the copied release was edited
 *   concord-models federation-codegen --out <dir> [--release <source>] [--check | --update-lock]
 */
import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { generate } from "./model.ts";
import { check, pull, type Source, sync } from "./release.ts";

function sourceOf(from: string): Source {
  if (!/^[a-z]+:\/\//i.test(from)) return (ending) => readFile(from + ending, "utf8");
  if (!from.startsWith("https://")) throw new Error("A release is taken over https");
  return async (ending) => {
    const response = await fetch(from + ending);
    if (!response.ok) throw new Error(`${from + ending} answered ${response.status}`);
    return response.text();
  };
}

const [command, from] = process.argv.slice(2);
try {
  if (command === "pull" && from) {
    const { ontology, version } = await pull(process.cwd(), sourceOf(from));
    console.log(`Pinned ${ontology} ${version}`);
  } else if (command === "sync") sync(process.cwd());
  else if (command === "check") check(process.cwd());
  else if (command === "federation-codegen") {
    const { values } = parseArgs({
      args: process.argv.slice(3),
      options: {
        out: { type: "string", default: "src/generated" },
        release: { type: "string" },
        check: { type: "boolean" },
        lock: { type: "string" },
        "update-lock": { type: "boolean" },
      },
    });
    await generate(
      process.cwd(),
      values,
      values.release === undefined ? undefined : sourceOf(values.release),
    );
  } else throw new Error("Use: concord-models pull <source> | sync | check | federation-codegen");
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
