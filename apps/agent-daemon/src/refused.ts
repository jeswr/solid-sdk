// biome-ignore-all lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
// AUTHORED-BY Claude Opus 5.6
import type { RefusedMemories } from "@jeswr/agent-memory/contract";
import { join } from "path";
import { z } from "zod";
import { readPrivate, writePrivate } from "./local.js";

const FILE = "refused.json";
/** Room for more refusals than a person could make by hand. */
const MAX_BYTES = 16 * 1024 * 1024;
const digests = z.array(z.string().regex(/^sha-256:[a-f0-9]{64}$/));
/** Version 1 listed only the terms that were refused; what it lists still counts. */
const schema = z.discriminatedUnion("version", [
  z.strictObject({ version: z.literal(1), refused: digests }),
  z.strictObject({
    version: z.literal(2),
    refused: digests,
    addresses: z.array(z.string()),
  }),
]);
const isDigest = (key: string) => key.startsWith("sha-256:");
const parse = (text: string): string[] => {
  const file = schema.parse(JSON.parse(text));
  return file.version === 1 ? file.refused : [...file.refused, ...file.addresses];
};
const print = (known: ReadonlySet<string>): string =>
  JSON.stringify(
    schema.parse({
      version: 2,
      refused: [...known].filter(isDigest),
      addresses: [...known].filter((key) => !isDigest(key)),
    }),
  );

/**
 * Every memory the owner has refused or made the agent forget, by its address and by the exact
 * terms that were refused. The refusals in the pod can be deleted by whoever can write there, so
 * each verified one is also kept on this computer and never dropped. Anything that can't be read or saved rejects: the caller then recalls nothing.
 */
export function createRefusedMemories(options: {
  /** Existing private (0700) local directory. */
  readonly directory: string;
  /** The refusals in the pod now, with their signatures checked. */
  readonly current: () => Promise<RefusedMemories>;
}): { load(): Promise<{ has(addressOrDigest: string): boolean }> } {
  const { directory, current } = options;
  let kept: Set<string> | undefined;
  let saved = 0;
  let tail: Promise<unknown> = Promise.resolve();
  async function refresh() {
    if (!kept) {
      const text = await readPrivate(join(directory, FILE), MAX_BYTES);
      kept = new Set(text === undefined ? [] : parse(text));
      saved = kept.size;
    }
    const known = kept;
    const found = await current();
    for (const [key, { verified }] of found) if (verified) known.add(key);
    // Also after an earlier write failed: what this process has seen is only safe once on disk.
    if (known.size !== saved) {
      await writePrivate(directory, FILE, print(known));
      saved = known.size;
    }
    return { has: (key: string) => known.has(key) || found.has(key) };
  }
  return {
    load() {
      const next = tail.then(refresh);
      tail = next.catch(() => undefined);
      return next;
    },
  };
}
