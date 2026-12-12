// AUTHORED-BY Claude Opus 4.8 (Fable unavailable) — re-review/upgrade candidate
//
// The single sanctioned n3.Writer RDF serialiser for the @jeswr suite.
//
// Consolidated from the five near-identical `src/serialize.ts` copies in
// @jeswr/solid-vc, @jeswr/solid-odrl, @jeswr/solid-a2a, @jeswr/federation-client
// and @jeswr/solid-agent-card. Each copy hard-coded a different prefix map and
// four of the five short-circuited an empty graph to `""`; here both are options
// so a single implementation reproduces every consumer's observable output.
//
// AUTHORED-BY Codex GPT-6.1-Sol
// RDF uses n3.Writer or context-free JSON-LD objects — never hand-concatenated.

import type { Quad } from "@rdfjs/types";
import { Writer } from "n3";
import { serializeJsonLd } from "./jsonld.js";
import { injectionSafe, safePrefixes } from "./n3-safe.js";

/**
 * The default RDF media type used when {@link SerializeOptions.format} is omitted.
 *
 * Matches the `format = "text/turtle"` default of every consolidated copy.
 */
export const DEFAULT_FORMAT = "text/turtle" as const;

/**
 * Options for {@link serialize}.
 *
 * The package is deliberately vocab-agnostic: there is no baked-in default
 * prefix map. Each caller supplies its own {@link SerializeOptions.prefixes}
 * (typically the consumer's own vocab prefix constant), so consolidating the
 * five copies does not couple them to one vocabulary.
 */
export interface SerializeOptions {
  /**
   * The RDF media type: `application/ld+json` produces expanded, context-free
   * JSON-LD; other formats are passed straight through to `n3.Writer`
   * (`text/turtle`, `application/n-triples`, `application/n-quads`,
   * `application/trig`, …).
   *
   * Defaults to {@link DEFAULT_FORMAT} (`"text/turtle"`). An unrecognised media
   * type falls back to Turtle — this is `n3.Writer`'s own behaviour, not a check
   * performed here.
   *
   * @defaultValue `"text/turtle"`
   */
  format?: string;

  /**
   * The prefix declarations emitted in the output (for readability of Turtle /
   * TriG; ignored by JSON-LD and the line-based N-Triples / N-Quads formats), as a map of
   * prefix label to namespace IRI. Invalid labels reject with TypeError. Dotted
   * labels, labels colliding with input IRI schemes, and namespaces unsafe for
   * N3's regex are omitted; other namespaces are lexically escaped.
   *
   * Defaults to `{}` (no prefixes) so the caller supplies its vocab prefix map.
   *
   * @defaultValue `{}`
   */
  prefixes?: Readonly<Record<string, string>>;

  /**
   * JSON-LD always emits `[]` for an empty dataset, regardless of this option.
   * For other formats, when `true` (the default), a zero-quad input short-circuits to the empty
   * string `""` instead of letting `n3.Writer` emit a content-free prefix
   * preamble. This is the behaviour of four of the five consolidated copies
   * (`@jeswr/solid-vc`, `@jeswr/solid-odrl`, `@jeswr/solid-a2a`,
   * `@jeswr/solid-agent-card`).
   *
   * Set to `false` to reproduce `@jeswr/federation-client`'s behaviour, which lets
   * `n3.Writer` emit the bare prefix preamble for an empty graph (a non-empty
   * string).
   *
   * @defaultValue `true`
   */
  emptyAsEmptyString?: boolean;
}

/**
 * Serialise RDF quads to a string with `n3.Writer` or JSON-LD objects — the single sanctioned
 * serialiser for the `@jeswr` suite (RDF is never hand-concatenated).
 *
 * Defaults to Turtle with no prefixes and the empty-graph short-circuit enabled.
 * Pass {@link SerializeOptions} to choose an RDF media type, supply a prefix map,
 * or opt out of the empty-graph short-circuit.
 *
 * JSON-LD relabels blank nodes per document and preserves literal lexical values.
 * It rejects malformed RDF terms and directional literals with a TypeError.
 * Contexts are never accepted, emitted or fetched.
 * N3 formats rebuild validated RDF/JS terms, reject unsafe IRIs and language tags,
 * relabel unsafe blank nodes consistently, and filter prefixes to preserve IRI identity.
 *
 * @param quads - The RDF/JS quads to validate and serialise.
 * @param options - Optional {@link SerializeOptions}.
 * @returns A promise resolving to the serialised RDF string, or rejecting with
 *   a validation TypeError or the error `n3.Writer` reports on failure.
 *
 * @example
 * ```ts
 * import { serialize } from "@jeswr/rdf-serialize";
 *
 * const ttl = await serialize(quads, {
 *   prefixes: { schema: "https://schema.org/" },
 * });
 * ```
 */
export function serialize(quads: readonly Quad[], options?: SerializeOptions): Promise<string> {
  const format = options?.format?.split(";", 1)[0]?.trim().toLowerCase() || DEFAULT_FORMAT;
  if (format === "application/ld+json") {
    return new Promise((resolve) => resolve(serializeJsonLd(quads)));
  }
  const prefixes = options?.prefixes ?? {};
  const emptyAsEmptyString = options?.emptyAsEmptyString ?? true;

  return new Promise((resolve, reject) => {
    const safe = injectionSafe(quads);
    if (
      /^(?:(?:text\/)?turtle|(?:application\/)?n-?triples)$/.test(format) &&
      safe.some((q) => q.graph.termType !== "DefaultGraph")
    ) {
      throw new TypeError(`${format} cannot represent a named graph. Use TriG or N-Quads.`);
    }
    const checkedPrefixes = safePrefixes(safe, prefixes);
    // Validate even an empty input's prefixes before omitting its content-free preamble.
    if (emptyAsEmptyString && safe.length === 0) {
      resolve("");
      return;
    }
    const writer = new Writer({ format, prefixes: checkedPrefixes });
    writer.addQuads(safe);
    writer.end((error: Error | null, result: string) => {
      if (error) {
        reject(error);
      } else {
        resolve(result);
      }
    });
  });
}

/**
 * Backward-compatible POSITIONAL serialiser, matching the exact call shape the
 * five consolidated copies exposed: `serialize(quads, format)`.
 *
 * Provided so a Phase-2 consumer rewire is frictionless — a consumer keeps its
 * existing `serialize(quads, format)` signature by re-exporting a thin local
 * wrapper that calls this helper with its own prefix map (and, for
 * `@jeswr/federation-client`, `emptyAsEmptyString = false`).
 *
 * @param quads - The quads to serialise.
 * @param format - The RDF media type. Defaults to {@link DEFAULT_FORMAT}.
 * @param prefixes - The prefix map. Defaults to `{}` (no prefixes).
 * @param emptyAsEmptyString - Whether a zero-quad input short-circuits to `""`.
 *   Defaults to `true` (the 4-of-5 majority behaviour); pass `false` for the
 *   `@jeswr/federation-client` bare-preamble behaviour.
 * @returns A promise resolving to the serialised RDF string.
 *
 * @example
 * ```ts
 * // A consumer's thin local wrapper preserving its own public surface:
 * import { legacySerialize } from "@jeswr/rdf-serialize";
 * import { PREFIXES } from "./vocab.js";
 *
 * export function serialize(quads: readonly Quad[], format = "text/turtle") {
 *   return legacySerialize(quads, format, PREFIXES);
 * }
 * ```
 */
export function legacySerialize(
  quads: readonly Quad[],
  format: string = DEFAULT_FORMAT,
  prefixes: Readonly<Record<string, string>> = {},
  emptyAsEmptyString = true,
): Promise<string> {
  return serialize(quads, { format, prefixes, emptyAsEmptyString });
}
