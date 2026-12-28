// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { parseRdf } from "@jeswr/fetch-rdf";
import { isWithinPodRoot } from "@jeswr/pod-access";
import { NamedNodeAs, NamedNodeFrom, SetFrom, TermWrapper } from "@rdfjs/wrapper";
import { DataFactory } from "n3";
import { as, rdf } from "./vocab";

/** Only a notice from this account to a peer's own inbox on the same server.
 * CSS uses a profile and an inbox under each pod. No access to the peer's
 * other resources, or to an inbox above the selected storage, follows from it.
 */
export async function isPeerNotification(request: Request, actor: string, storage: string) {
  if (
    request.method !== "POST" ||
    request.credentials === "omit" ||
    request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "text/turtle"
  )
    return false;
  try {
    const parent = new URL("../", storage);
    const peer = new URL("../", request.url);
    if (
      parent.href === storage ||
      !isWithinPodRoot(parent.href, peer.href, { allowRoot: false }) ||
      new URL("../", peer).href !== parent.href ||
      new URL("inbox/", peer).href !== request.url
    )
      return false;

    const body = request.clone().body;
    if (!body) return false;
    const baseIRI = request.url;
    const dataset = await parseRdf(body, "text/turtle", {
      baseIRI,
      maxBytes: 64 * 1024,
      signal: request.signal,
    });
    // CSS resolves the notification's relative subject when it assigns a name.
    const candidates = [baseIRI, `${baseIRI}#it`].map(
      (subject) => new TermWrapper(subject, dataset, DataFactory),
    );
    const matches = (term: TermWrapper, predicate: string, expected: string) => {
      const values = SetFrom.subjectPredicate(
        term,
        predicate,
        NamedNodeAs.string,
        NamedNodeFrom.string,
      );
      return values.size === 1 && values.has(expected);
    };
    const typed = candidates.filter((term) => matches(term, rdf("type"), as("Announce")));
    return (
      typed.length === 1 &&
      matches(typed[0], as("actor"), actor) &&
      matches(typed[0], as("target"), new URL("profile/card#me", peer).href)
    );
  } catch {
    return false;
  }
}
