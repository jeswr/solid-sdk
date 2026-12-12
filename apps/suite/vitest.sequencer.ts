// AUTHORED-BY Claude Opus 5.5
// Balances `vitest --shard` by measured file durations instead of Vitest's path hash. With
// the hash, one gate shard drew most of the slow files and ran about 14 minutes while the
// other two ran about 8. Every shard computes the same assignment: files sorted by duration
// (longest first, ties by path), each given to the shard with the least total so far. Each
// shard then starts its longest files first, so no slow file starts last and runs alone.
// Durations live in test/durations.json; they only order and split files, never decide a
// result. The file is in this package, so a change to it changes the test task's hash.
import { readFileSync } from "node:fs";
import { relative } from "node:path";
import type { TestSpecification } from "vitest/node";
import { BaseSequencer } from "vitest/node";

/** A file the durations do not list yet (a new test file). */
const UNKNOWN_SECONDS = 3;
/** Import, environment and setup time per file, which the recorded durations leave out. */
const PER_FILE_SECONDS = 2;

const durations = (
  JSON.parse(readFileSync(new URL("./test/durations.json", import.meta.url), "utf8")) as {
    files: Record<string, number>;
  }
).files;

type Weighted = { spec: TestSpecification; path: string; seconds: number };

export class DurationSequencer extends BaseSequencer {
  private weigh(files: TestSpecification[]): Weighted[] {
    const root = this.ctx.config.root;
    return files
      .map((spec) => {
        const path = relative(root, spec.moduleId).split("\\").join("/");
        return { spec, path, seconds: (durations[path] ?? UNKNOWN_SECONDS) + PER_FILE_SECONDS };
      })
      .sort((a, b) => b.seconds - a.seconds || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  }

  override async shard(files: TestSpecification[]): Promise<TestSpecification[]> {
    const { index, count } = this.ctx.config.shard ?? { index: 1, count: 1 };
    const totals = new Array<number>(count).fill(0);
    const picked: TestSpecification[] = [];
    for (const file of this.weigh(files)) {
      let target = 0;
      for (let shard = 1; shard < count; shard++)
        if ((totals[shard] ?? 0) < (totals[target] ?? 0)) target = shard;
      totals[target] = (totals[target] ?? 0) + file.seconds;
      if (target === index - 1) picked.push(file.spec);
    }
    return picked;
  }

  override async sort(files: TestSpecification[]): Promise<TestSpecification[]> {
    return this.weigh(files).map((file) => file.spec);
  }
}
