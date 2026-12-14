// AUTHORED-BY Claude Opus 5.5
// Types for scripts/test-shards.mjs, used by the Vitest configs and test/test-shards.test.ts.
export declare const root: string;
export declare const SUITES: Record<
  "main" | "e0" | "browser",
  { readonly include: string[]; readonly exclude: string[] }
>;
export declare const durations: Record<string, number>;
export declare const REGENERATION_SECONDS: number;
export declare const ARTEFACTS: readonly string[];
export declare const WITHHELD: string;
export declare function namesGenerated(content: string): boolean;
export declare function readerModules(): string[];
export declare function readsGenerated(file: string): boolean;
export declare function suiteFiles(suite: keyof typeof SUITES): string[];
export interface Plan {
  /** Each file's shard, 0-based. */
  readonly shardOf: Map<string, number>;
  /** Planned seconds per shard, the regeneration included. */
  readonly totals: number[];
  /** How many shards (the first ones) regenerate. */
  readonly regenerating: number;
}
export declare function plan(count: number): Plan;
export declare function parseShard(
  value: string | undefined,
): { index: number; count: number } | undefined;
export declare function regenerates(shard: { index: number; count: number }): boolean;
export declare function generatedReaders(shard: { index: number; count: number }): string[];
export declare function restoreGenerated(directory?: string): void;
export declare function withholdGenerated(directory?: string): () => void;
