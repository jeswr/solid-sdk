// AUTHORED-BY Claude Opus 5.5
// Vitest global setup for every run of `pnpm test`. On a CI shard that skipped the
// regeneration (scripts/test-shards.mjs) it moves the generated artefacts aside while the
// tests run, so a test that reads them there fails loudly instead of reading the committed
// copies, which differ from what a regeneration writes. Teardown puts them back.
// AGENT_REFERENCE_SHARD is for CI's one-package runners only: while a shard withholds the
// artefacts, other packages that read them (agent-explorer's trace tests) would fail.
import {
  parseShard,
  regenerates,
  restoreGenerated,
  withholdGenerated,
} from "./scripts/test-shards.mjs";

export default function setup(): (() => void) | undefined {
  // Heal a run that was killed while it held the artefacts aside, whatever this run is.
  restoreGenerated();
  const shard = parseShard(process.env.AGENT_REFERENCE_SHARD);
  if (!shard || regenerates(shard)) return undefined;
  return withholdGenerated();
}
