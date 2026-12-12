// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 4.8
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  type CodegenConfig,
  compileManifest,
  isCompositeConfig,
  owlRdfsAdapter,
  parseShapes,
  parseTurtle,
} from "../../src/index.js";

const here = dirname(fileURLToPath(import.meta.url));
const packageDir = join(here, "..", "..", "..", "solid-bookmark");
const baseConfig = JSON.parse(
  readFileSync(join(packageDir, "codegen.config.json"), "utf8"),
) as CodegenConfig;
const shapes = parseShapes(
  readFileSync(join(packageDir, "bookmark.shacl.ttl"), "utf8"),
  baseConfig.shapesBase,
  owlRdfsAdapter.adapt(parseTurtle(readFileSync(join(packageDir, "bookmark.ttl"), "utf8"))),
);

describe("compileManifest — config validation", () => {
  it("rejects a spare flat entity without a corresponding shape", () => {
    const config = structuredClone(baseConfig);
    config.entities.push({
      name: "Lost",
      targetClass: "https://example.org/Lost",
      subject: { convention: "self" },
    });
    expect(() => compileManifest(shapes, config)).toThrow(/no NodeShape.*example.org\/Lost/);
  });

  it("rejects a config with no entity for a shape's target class", () => {
    const config: CodegenConfig = { ...baseConfig, entities: [] };
    expect(() => compileManifest(shapes, config)).toThrow(/no codegen config entity/);
  });

  it("rejects a config that configures a non-existent field (untraceable guard)", () => {
    const config: CodegenConfig = structuredClone(baseConfig);
    const entity = config.entities[0];
    if (!entity || isCompositeConfig(entity)) throw new Error("no flat entity in base config");
    entity.fields = { nope: { emptyStringDrop: true } };
    expect(() => compileManifest(shapes, config)).toThrow(/configures unknown field "nope"/);
  });

  it("rejects a non-identifier entity name (model.d.ts injection guard)", () => {
    const config: CodegenConfig = structuredClone(baseConfig);
    const entity = config.entities[0];
    if (!entity || isCompositeConfig(entity)) throw new Error("no flat entity in base config");
    entity.name = 'Evil"; type X = ';
    expect(() => compileManifest(shapes, config)).toThrow(/not a valid identifier/);
  });
});
