// AUTHORED-BY Codex GPT-6.2 Sol
import { z } from "zod";
import {
  existsSync,
  fileURLToPath,
  pathToFileURL,
  process,
  registerHooks,
  resolve,
} from "../../platform/index.js";
import { SparqZkQuery } from "./sparq-zk-query.js";

export async function loadSparqZkQuery(
  backend: "native" | "wasm" = "native",
): Promise<SparqZkQuery | undefined> {
  const directory =
    process.env.ANSWERABLE_SPARQ_ZK_QUERY ??
    fileURLToPath(new URL("../../../.sparq/sparq-zk-query/", import.meta.url));
  const entry = resolve(directory, "index.js");
  if (!existsSync(entry)) return undefined;
  const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
      if (context.parentURL === import.meta.url) {
        if (specifier === "../../../.sparq/sparq-zk-query/index.js")
          return { url: pathToFileURL(entry).href, shortCircuit: true };
        if (specifier === "../../../.sparq/sparq-zk-query/wasm/sparq_zk_query_wasm.cjs")
          return {
            url: pathToFileURL(resolve(directory, "wasm/sparq_zk_query_wasm.cjs")).href,
            shortCircuit: true,
          };
      }
      return nextResolve(specifier, context);
    },
  });
  try {
    // biome-ignore lint/suspicious/noTsIgnore: the optional archive may be absent at typecheck time
    // @ts-ignore Optional delivery is absent in ordinary SDK installations.
    const loaded: unknown = await import("../../../.sparq/sparq-zk-query/index.js");
    const api = z
      .object({
        testIssuerKeygen: z.function(),
        testIssue: z.function(),
        request: z.function(),
        prove: z.function(),
        verify: z.function(),
      })
      .parse(loaded);
    const host: unknown = await import(
      // biome-ignore lint/suspicious/noTsIgnore: the optional archive may be absent at typecheck time
      // @ts-ignore Optional fixture commitment host from the pinned archive.
      "../../../.sparq/sparq-zk-query/wasm/sparq_zk_query_wasm.cjs"
    );
    const wasm = z
      .object({
        hostCall: z.function({
          input: [z.literal("prepareProof"), z.string()],
          output: z.string(),
        }),
      })
      .parse(host);
    return new SparqZkQuery(
      api as ConstructorParameters<typeof SparqZkQuery>[0],
      backend,
      (input) => wasm.hostCall("prepareProof", input),
    );
  } finally {
    hooks.deregister();
  }
}
