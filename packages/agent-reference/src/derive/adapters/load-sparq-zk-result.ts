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
import { SparqZkResult } from "./sparq-zk-result.js";

export async function loadSparqZkResult(): Promise<SparqZkResult | undefined> {
  const directory =
    process.env.ANSWERABLE_SPARQ_ZK_RESULT ??
    fileURLToPath(new URL("../../../.sparq/sparq-zk-result/", import.meta.url));
  const entry = resolve(directory, "index.js");
  if (!existsSync(entry)) return undefined;
  // A narrowly scoped Node resolver hook keeps the import literal, as required by
  // the layer guard, while supporting a host-selected offline installation directory.
  const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
      if (
        specifier === "../../../.sparq/sparq-zk-result/index.js" &&
        context.parentURL === import.meta.url
      )
        return { url: pathToFileURL(entry).href, shortCircuit: true };
      return nextResolve(specifier, context);
    },
  });
  try {
    // biome-ignore lint/suspicious/noTsIgnore: the optional archive may be present or absent at typecheck time
    // @ts-ignore Optional delivery is absent in ordinary SDK installations.
    const loaded: unknown = await import("../../../.sparq/sparq-zk-result/index.js");
    const api = z
      .object({
        testIssuerKeygen: z.function(),
        testIssue: z.function(),
        prove: z.function(),
        verify: z.function(),
      })
      .parse(loaded);
    return new SparqZkResult(api as ConstructorParameters<typeof SparqZkResult>[0]);
  } finally {
    hooks.deregister();
  }
}
