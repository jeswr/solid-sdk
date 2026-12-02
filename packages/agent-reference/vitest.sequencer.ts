// AUTHORED-BY Claude Opus 5.5
// Balances `vitest --shard` by measured file durations instead of Vitest's path hash, so
// one CI runner does not draw several of this suite's ten-minute files. Every shard computes
// the same assignment: files sorted by duration (longest first, ties by path), each given
// to the shard with the least total so far. Durations live in test/durations.json.
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { readFileSync } from "fs";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { relative } from "path";
import type { TestSpecification } from "vitest/node";
import { BaseSequencer } from "vitest/node";

const UNKNOWN_SECONDS = 10;
const durations = (
  JSON.parse(readFileSync(new URL("./test/durations.json", import.meta.url), "utf8")) as {
    files: Record<string, number>;
  }
).files;

export class DurationSequencer extends BaseSequencer {
  override async shard(files: TestSpecification[]): Promise<TestSpecification[]> {
    const { index, count } = this.ctx.config.shard ?? { index: 1, count: 1 };
    const root = this.ctx.config.root;
    const weighted = files
      .map((spec) => {
        const path = relative(root, spec.moduleId).split("\\").join("/");
        return { spec, path, seconds: durations[path] ?? UNKNOWN_SECONDS };
      })
      .sort((a, b) => b.seconds - a.seconds || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    const totals = new Array<number>(count).fill(0);
    const picked: TestSpecification[] = [];
    for (const file of weighted) {
      let target = 0;
      for (let shard = 1; shard < count; shard++)
        if (totals[shard]! < totals[target]!) target = shard;
      totals[target]! += file.seconds;
      if (target === index - 1) picked.push(file.spec);
    }
    return picked;
  }
}
