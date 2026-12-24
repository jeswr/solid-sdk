// biome-ignore-all lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
// AUTHORED-BY Claude Opus 5.6
import type { RefusedMemories } from "@jeswr/agent-memory/contract";
import { join } from "path";
import { z } from "zod";
import { readPrivate, writePrivate } from "./local.js";

const FILE = "refused.json";
/** Room for more refusals than a person could make by hand. */
const MAX_BYTES = 16 * 1024 * 1024;
const schema = z.strictObject({
  version: z.literal(1),
  refused: z.array(z.string().regex(/^sha-256:[a-f0-9]{64}$/)),
});

/**
 * Every memory the owner has refused or made the agent forget. The refusals in the pod can be
 * deleted by whoever can write there, so each verified one is also kept on this computer and
 * never dropped. Anything that can't be read or saved rejects: the caller then recalls nothing.
 */
export function createRefusedMemories(options: {
  /** Existing private (0700) local directory. */
  readonly directory: string;
  /** The refusals in the pod now, with their signatures checked. */
  readonly current: () => Promise<RefusedMemories>;
}): { load(): Promise<{ has(termsDigest: string): boolean }> } {
  const { directory, current } = options;
  let kept: Set<string> | undefined;
  let saved = 0;
  let tail: Promise<unknown> = Promise.resolve();
  async function refresh() {
    if (!kept) {
      const text = await readPrivate(join(directory, FILE), MAX_BYTES);
      kept = new Set(text === undefined ? [] : schema.parse(JSON.parse(text)).refused);
      saved = kept.size;
    }
    const known = kept;
    const found = await current();
    for (const [digest, { verified }] of found) if (verified) known.add(digest);
    // Also after an earlier write failed: what this process has seen is only safe once on disk.
    if (known.size !== saved) {
      await writePrivate(
        directory,
        FILE,
        JSON.stringify(schema.parse({ version: 1, refused: [...known] })),
      );
      saved = known.size;
    }
    return { has: (digest: string) => known.has(digest) || found.has(digest) };
  }
  return {
    load() {
      const next = tail.then(refresh);
      tail = next.catch(() => undefined);
      return next;
    },
  };
}
