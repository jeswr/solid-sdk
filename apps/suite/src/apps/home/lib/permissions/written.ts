// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { isomorphic } from "rdf-isomorphic";
import { parseResource, readResource } from "../model/rdf";

/** A successful PUT alone doesn't establish which rules are now in effect. In
 * particular CSS needn't send a new ETag. Compare graphs, including denials,
 * without relying on blank node labels or how the server serializes the rules. */
export async function rulesWereSaved(fetch: typeof globalThis.fetch, url: string, body: string) {
  const { dataset } = await readResource(
    (input, init) => fetch(input, { ...init, cache: "no-store" }),
    url,
  );
  const intended = await parseResource(body, "text/turtle", url);
  return isomorphic([...intended], [...dataset]);
}
