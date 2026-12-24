// AUTHORED-BY Claude Opus 5.6
// Points links in copied data at the new pod. Only RDF terms that are links change; a file that
// needs no change, that is signed, or that cannot be read as RDF here keeps its exact bytes.
import { extractMediaType, parseRdf, SUPPORTED_RDF_MEDIA_TYPES } from "@jeswr/fetch-rdf";
import { serialize } from "@jeswr/rdf-serialize";
import type { Quad, Term } from "@rdfjs/types";
import { DataFactory } from "n3";
import { targetUrlFor } from "./target-url.js";

const SEC = "https://w3id.org/security#";
const SOLID = "http://www.w3.org/ns/solid/terms#";
const ANY_URI = "http://www.w3.org/2001/XMLSchema#anyURI";
/** A changed statement would break the signature over it. */
const SIGNED = new Set(
  ["proof", "jws", "proofValue", "signature", "signatureValue"].map((name) => SEC + name),
);
/** Who someone is, or who a group lets in: never moved to another WebID. */
const IDENTITY = new Set([
  `${SOLID}oidcIssuer`,
  "http://www.w3.org/ns/auth/cert#key",
  "http://www.w3.org/2006/vcard/ns#hasMember",
]);
const TEXT = /^text\/|^application\/(?:json|xml|javascript)$|\+(?:json|xml)$/;

export interface LinkRewrite {
  sourceRoot: string;
  /** Folder that takes the place of the source root. */
  targetRoot: string;
  /** Point links into the source pod at the target. */
  links: boolean;
  /** Where each planned item goes, when that is not simply the same path. */
  places?: ReadonlyMap<string, string>;
  /** Replace the person's own old WebID with the new one. */
  webId?: { from: string; to: string };
}

const isRdf = (type: string) => SUPPORTED_RDF_MEDIA_TYPES.some((rdf) => rdf === type);
/** The same statement, whatever labels the parser gave its blank nodes. */
const same = (a: Term, b: Term | undefined) =>
  a.termType === "BlankNode" ? b?.termType === "BlankNode" : a.equals(b);

export async function rewriteLinks(
  bytes: Uint8Array,
  contentType: string,
  sourceUrl: string,
  targetUrl: string,
  options: LinkRewrite,
): Promise<{ bytes: Uint8Array; oldLinks: boolean }> {
  const { sourceRoot, targetRoot, links, places, webId } = options;
  const type = extractMediaType(contentType) ?? "";
  const rdf = isRdf(type);
  if (!rdf && !TEXT.test(type)) return { bytes, oldLinks: false };
  const text = new TextDecoder().decode(bytes);
  const unchanged = { bytes, oldLinks: links && text.includes(sourceRoot) };
  if (!rdf) return unchanged;
  try {
    const read = [...(await parseRdf(text, contentType, { baseIRI: sourceUrl }))];
    // Read where it is going, relative links already lead to the new pod.
    const atTarget = [...(await parseRdf(text, contentType, { baseIRI: targetUrl }))];
    if (read.some((quad) => SIGNED.has(quad.predicate.value))) return unchanged;
    const person = read.some((quad) => IDENTITY.has(quad.predicate.value)) ? undefined : webId;
    const place = (url: string): string => {
      if (!links || !url.startsWith(sourceRoot)) return url;
      const end = url.search(/[?#]/);
      const document = end < 0 ? url : url.slice(0, end);
      const planned = places?.get(document);
      return planned
        ? planned + url.slice(document.length)
        : targetUrlFor(url, sourceRoot, targetRoot);
    };
    const map = <T extends Term>(term: T): T => {
      if (term.termType === "NamedNode")
        return DataFactory.namedNode(
          term.value === person?.from ? person.to : place(term.value),
        ) as Term as T;
      if (term.termType === "Literal" && term.datatype.value === ANY_URI)
        return DataFactory.literal(place(term.value), term.datatype) as Term as T;
      return term;
    };
    const wanted = read.map((quad) =>
      DataFactory.quad(
        map(quad.subject) as never,
        map(quad.predicate) as never,
        map(quad.object) as never,
        map(quad.graph) as never,
      ),
    );
    if (
      wanted.length === atTarget.length &&
      wanted.every((quad, index) =>
        (["subject", "predicate", "object", "graph"] as const).every((position) =>
          same(quad[position], atTarget[index]?.[position]),
        ),
      )
    )
      return unchanged;
    const output = await serialize(wanted as Quad[], { format: type });
    return {
      bytes: new TextEncoder().encode(output),
      oldLinks: links && output.includes(sourceRoot),
    };
  } catch {
    // JSON-LD that relies on a context from elsewhere (never fetched), or terms no writer accepts.
    return unchanged;
  }
}
