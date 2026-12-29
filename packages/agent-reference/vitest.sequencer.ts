// AUTHORED-BY Claude Opus 5.5
// Balances `vitest --shard` by measured file durations instead of Vitest's path hash, so
// one CI runner does not draw several of this suite's ten-minute files, and keeps every file
// that reads the regenerated traces on the shards that regenerate them. The plan lives in
// scripts/test-shards.mjs, which scripts/traces.mjs also reads to decide whether a shard
// regenerates the traces at all.
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { relative } from "path";
import type { TestSpecification } from "vitest/node";
import { BaseSequencer } from "vitest/node";
import { plan, SUITES, suiteFiles } from "./scripts/test-shards.mjs";

export class DurationSequencer extends BaseSequencer {
  override async shard(files: TestSpecification[]): Promise<TestSpecification[]> {
    const { index, count } = this.ctx.config.shard ?? { index: 1, count: 1 };
    const root = this.ctx.config.root;
    const paths = files.map((spec) => relative(root, spec.moduleId).split("\\").join("/"));
    // The plan covers every suite's files exactly as their configs glob them; a run over any
    // other set (a file filter) would not match what the traces step decided.
    const sorted = JSON.stringify([...paths].sort());
    if (!Object.keys(SUITES).some((suite) => JSON.stringify(suiteFiles(suite)) === sorted))
      throw new Error(
        "Sharded runs must cover a whole suite of scripts/test-shards.mjs (no file filters)",
      );
    const { shardOf } = plan(count);
    return files.filter((_, i) => shardOf.get(paths[i] as string) === index - 1);
  }
}
