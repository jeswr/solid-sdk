// AUTHORED-BY Claude Opus 5.5
// Vitest global setup for every run of `pnpm test`. On a CI shard that skipped the
// regeneration (scripts/test-shards.mjs) it moves the generated artefacts aside while the
// tests run, so a test that reads them there fails loudly instead of reading the committed
// copies, which differ from what a regeneration writes. Teardown puts them back.
import { parseShard, regenerates, withholdGenerated } from "./scripts/test-shards.mjs";

export default function setup(): (() => void) | undefined {
  const shard = parseShard(process.env.AGENT_REFERENCE_SHARD);
  if (!shard || regenerates(shard)) return undefined;
  return withholdGenerated();
}
