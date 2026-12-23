// AUTHORED-BY Codex GPT-6.1-Sol
import { execFile } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { generateModel } from "@jeswr/federation-codegen";
import { expect, test } from "vitest";

const cwd = fileURLToPath(new URL("..", import.meta.url));

test("reads the shapes of the Concord release it is pinned to", async () => {
  await promisify(execFile)("pnpm", ["run", "concord", "check"], { cwd });
});

test("regenerates every committed artifact byte-for-byte through the package codegen script", async () => {
  const output = mkdtempSync(join(tmpdir(), "ldp-container-codegen-"));
  try {
    await promisify(execFile)("pnpm", ["run", "codegen", "--out", output], {
      cwd,
    });
    const committed = new URL("../src/generated/", import.meta.url);
    const files = readdirSync(committed).sort();
    expect(files).toContain("codegen.lock.json");
    expect(readdirSync(output).sort()).toEqual(files);
    for (const name of files) {
      expect(readFileSync(join(output, name)), `${name} drifted; run pnpm run codegen`).toEqual(
        readFileSync(new URL(name, committed)),
      );
    }
  } finally {
    rmSync(output, { recursive: true, force: true });
  }
});

test("pins the documented closed-admission limitation for an explicit rdf:type property shape", () => {
  const input = new URL("../codegen/", import.meta.url);
  const shapes = readFileSync(new URL("shapes.ttl", input), "utf8");
  const reservedField = `
    sh:property [
      sh:path <http://www.w3.org/1999/02/22-rdf-syntax-ns#type> ;
      sh:nodeKind sh:IRI ; sh:minCount 0
    ] ;`;
  expect(() =>
    generateModel({
      ontologyTtl: readFileSync(new URL("concord/ontology.ttl", input), "utf8"),
      shapesTtl: shapes.replace(
        "sh:targetClass <http://www.w3.org/ns/ldp#Resource>;",
        `sh:targetClass <http://www.w3.org/ns/ldp#Resource>;${reservedField}`,
      ),
      config: JSON.parse(readFileSync(new URL("../codegen.config.json", import.meta.url), "utf8")),
    }),
  ).toThrow(/\[invalid-read-alias\].*rdf:type is a reserved structural predicate/);
});
