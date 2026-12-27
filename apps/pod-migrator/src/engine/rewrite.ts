// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
// Points links in copied data at the new pod. Only RDF terms that are links change; a file that
// needs no change, that is signed, or that cannot be read as RDF here keeps its exact bytes.
// Turtle and TriG are written again, with their prefixes but without their comments. In JSON-LD
// only the addresses change.
import { extractMediaType, parseRdf, SUPPORTED_RDF_MEDIA_TYPES } from "@jeswr/fetch-rdf";
import { serialize } from "@jeswr/rdf-serialize";
import type { Quad, Term } from "@rdfjs/types";
import { DataFactory, Parser } from "n3";
import { targetUrlFor } from "./target-url.js";

const SEC = "https://w3id.org/security#";
const SOLID = "http://www.w3.org/ns/solid/terms#";
const ANY_URI = "http://www.w3.org/2001/XMLSchema#anyURI";
const SIGNATURES = ["proof", "jws", "proofValue", "signature", "signatureValue"];
/** A changed statement would break the signature over it. */
const SIGNED = new Set(SIGNATURES.map((name) => SEC + name));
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
  places?: Pick<ReadonlyMap<string, string>, "get">;
  /** Replace the person's own old WebID with the new one. */
  webId?: { from: string; to: string };
  /** The person's old WebID: it stays as it is where `webId` does not replace it. */
  owner?: string;
}

const isRdf = (type: string) => SUPPORTED_RDF_MEDIA_TYPES.some((rdf) => rdf === type);
/** The same statement, whatever labels the parser gave its blank nodes. */
const same = (a: Term, b: Term | undefined) =>
  a.termType === "BlankNode" ? b?.termType === "BlankNode" : a.equals(b);

/** The names a Turtle or TriG document gives to the starts of its addresses. */
function prefixesOf(text: string, type: string, place: (url: string) => string) {
  const prefixes: Record<string, string> = {};
  if (type === "text/turtle" || type === "application/trig")
    // Relative ones can't be kept: they mean something else in the new place.
    new Parser({ format: type }).parse(text, null, (prefix, { value }) => {
      if (URL.canParse(value)) prefixes[prefix] = place(value);
    });
  return prefixes;
}

/** The documents that a linked data file names, itself included. Rejects for anything else. */
export async function linkedDocuments(response: Response, url: string): Promise<Set<string>> {
  const quads = await parseRdf(await response.text(), response.headers.get("content-type"), {
    baseIRI: url,
  });
  return new Set(
    [...quads].flatMap(({ subject, predicate, object, graph }) =>
      [subject, predicate, object, graph].map(({ value }) => value.split(/[?#]/, 1)[0] as string),
    ),
  );
}

const JSON_STRING = /"(?:[^"\\]|\\.)*"/g;
/** Every string and key of a JSON-LD document, those in its contexts apart. */
function stringsOf(json: string) {
  const data = new Set<string>();
  const context = new Set<string>();
  let signed = false;
  const visit = (value: unknown, into: Set<string>): void => {
    if (typeof value === "string") into.add(value);
    else if (Array.isArray(value)) for (const item of value) visit(item, into);
    else if (value)
      for (const [key, item] of Object.entries(value)) {
        into.add(key);
        signed ||= into === data && SIGNATURES.includes(key);
        visit(item, key === "@context" ? context : into);
      }
  };
  visit(JSON.parse(json), data);
  return { data, context, signed };
}
/**
 * Changes only whole strings that are addresses, and nothing around them. Undefined when the file
 * has a signature, or an address that is not part of what the file says as linked data: nobody can
 * tell what that is for. The caller checks that the result says what it should.
 */
function replaceInJson(json: string, quads: readonly Quad[], map: (url: string) => string) {
  const texts = new Set<string>();
  const addresses = new Set<string>();
  for (const term of quads.flatMap((quad) => [
    quad.subject,
    quad.predicate,
    quad.object,
    quad.graph,
  ]))
    (term.termType === "Literal" && term.datatype.value !== ANY_URI ? texts : addresses).add(
      term.value,
    );
  const { data, context, signed } = stringsOf(json);
  if (signed) return undefined;
  let explained = true;
  const output = json.replace(JSON_STRING, (string) => {
    const value = JSON.parse(string) as string;
    const next = texts.has(value) ? value : map(value);
    if (next === value) return string;
    // The start of addresses that a context gives a name is no address of its own.
    explained &&= addresses.has(value) || (context.has(value) && !data.has(value));
    return JSON.stringify(next);
  });
  return explained ? output : undefined;
}

export async function rewriteLinks(
  bytes: Uint8Array,
  contentType: string,
  sourceUrl: string,
  targetUrl: string,
  options: LinkRewrite,
): Promise<{ bytes: Uint8Array; oldLinks: boolean }> {
  const { sourceRoot, targetRoot, links, places, webId, owner } = options;
  const type = extractMediaType(contentType) ?? "";
  const rdf = isRdf(type);
  if (!rdf && !TEXT.test(type)) return { bytes, oldLinks: false };
  const text = new TextDecoder().decode(bytes);
  /** The old WebID may stay on purpose, so it is no link that was missed. */
  const mentions = (output: string) =>
    links && (owner ? output.replaceAll(owner, "") : output).includes(sourceRoot);
  const unchanged = { bytes, oldLinks: mentions(text) };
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
      // Only what its own document says about it moves with that document.
      if (url === owner && document !== sourceUrl) return url;
      const planned = places?.get(document);
      return planned
        ? planned + url.slice(document.length)
        : targetUrlFor(url, sourceRoot, targetRoot);
    };
    const address = (url: string) => (url === person?.from ? person.to : place(url));
    const map = <T extends Term>(term: T): T => {
      if (term.termType === "NamedNode")
        return DataFactory.namedNode(address(term.value)) as Term as T;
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
    const says = (quads: readonly Quad[]) =>
      wanted.length === quads.length &&
      wanted.every((quad, index) =>
        (["subject", "predicate", "object", "graph"] as const).every((position) =>
          same(quad[position], quads[index]?.[position]),
        ),
      );
    if (says(atTarget)) return unchanged;
    let output: string;
    if (type === "application/ld+json") {
      const replaced = replaceInJson(text, read, address);
      if (
        replaced === undefined ||
        !says([...(await parseRdf(replaced, contentType, { baseIRI: targetUrl }))])
      )
        return unchanged;
      output = replaced;
    } else
      output = await serialize(wanted as Quad[], {
        format: type,
        prefixes: prefixesOf(text, type, place),
      });
    return { bytes: new TextEncoder().encode(output), oldLinks: mentions(output) };
  } catch {
    // JSON-LD that relies on a context from elsewhere (never fetched), or terms no writer accepts.
    return unchanged;
  }
}
