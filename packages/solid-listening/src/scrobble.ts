// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 4.8
/**
 * The listening-history / scrobble model — the thin FACADE over the model GENERATED
 * from the `@jeswr/solid-federation-vocab` media sector (`./generated/`, via
 * `@jeswr/federation-codegen` → the audited `@jeswr/model-runtime`). All the
 * untrusted-input guards, the fail-closed cross-node MUSTs (a titled `media:Track`
 * and a valid `time:Instant` MUST be reachable) and the bounded graph-walk parse
 * now live in the audited runtime — this file only preserves the package's exact
 * public surface (`buildScrobble` / `parseScrobble` / `serializeScrobble` /
 * `parseScrobbleTtl` + `ScrobbleData`) so consumers transition transparently.
 *
 * **Three fork-specific adaptations the sector/runtime can't express here** (the
 * generated composite is faithful to the sector; these bridge it to this fork):
 *  1. `playedAt` defaults to `new Date()` (the sector shape marks it a required
 *     Violation MUST but declares no default — a scrobble omits it as "now").
 *  2. `msPlayed` is truncated to an integer (the runtime's `xsd:integer` mapper
 *     drops a non-integer fail-closed; a scrobbler emits fractional ms).
 *  3. `listener` is a SINGLE `core:hadParticipant` WebID (the sector models it
 *     unbounded, which would project as a set), and blank artist/album names are
 *     dropped — composed here via the typed `Scrobble` view.
 */

import { isSafeAbsoluteIri } from "@jeswr/model-runtime";
import type { DatasetCore, NamedNode, DataFactory as RdfDataFactory, Term } from "@rdfjs/types";
import { SetFrom, TermAs, TermFrom, TermWrapper } from "@rdfjs/wrapper";
import { DataFactory, type Store } from "n3";
import { entities, type ScrobbleData as GeneratedScrobbleData } from "./generated/model.js";
import { httpIriOrUndefined } from "./iri.js";
import { Scrobble } from "./nodes.js";

export { isHttpIri } from "./iri.js";
export { Album, Artist, PlayedAtInstant, Scrobble, Track } from "./nodes.js";

const scrobble = entities.Scrobble;

/**
 * A scrobble as a plain, serialisable object — the shape a fork's importer works
 * with. `trackTitle` is the one required field; everything else is optional
 * metadata a given source service may or may not carry.
 */
export interface ScrobbleData {
  /** `dct:title` on the `media:Track` — the track title (the one required field). */
  trackTitle: string;
  /** `foaf:name` on the `media:Artist` — the artist's display name. */
  artistName?: string;
  /** `dct:title` on the `media:Album` — the album title. */
  albumTitle?: string;
  /** The played-at instant (`time:inXSDDateTime` on the instant). Defaults to `new Date()` on write. */
  playedAt?: Date;
  /** `media:msPlayed` — how long the work was actually played, in **milliseconds** (xsd:integer). */
  msPlayed?: number;
  /** `media:durationSeconds` — the playable duration of the whole track, in **seconds** (xsd:decimal). */
  durationSeconds?: number;
  /** `media:isrc` — the recording's International Standard Recording Code. */
  isrc?: string;
  /** `core:hadParticipant` — the listener's WebID (an http(s) IRI). Dropped if not absolute http(s). */
  listener?: string;
}

/** The conventional subject IRI for the scrobble (`media:PlaybackEvent`) at `resourceUrl`. */
export function scrobbleSubject(resourceUrl: string): string {
  return scrobble.subject(resourceUrl);
}

/** The subject IRIs of the five nodes of one scrobble. */
export interface ScrobbleNodeIris {
  /** The `media:PlaybackEvent`. */
  event: string;
  /** The `media:Track`. */
  track: string;
  /** The `media:Artist` (written only when the scrobble names an artist). */
  artist: string;
  /** The `media:Album` (written only when the scrobble names an album). */
  album: string;
  /** The played-at `time:Instant`. */
  instant: string;
}

/** The conventional subject IRIs of the nodes in a scrobble document. */
export function scrobbleNodeIris(resourceUrl: string): ScrobbleNodeIris {
  return {
    event: `${resourceUrl}#it`,
    track: `${resourceUrl}#track`,
    artist: `${resourceUrl}#artist`,
    album: `${resourceUrl}#album`,
    instant: `${resourceUrl}#playedAt`,
  };
}

/** Run a read fail-closed — any throw drops to `undefined` (untrusted pod data). */
function tryRead<T>(fn: () => T | undefined): T | undefined {
  try {
    return fn();
  } catch {
    return undefined;
  }
}

/** Trim a name, returning `undefined` for a blank/whitespace-only/non-string value. */
function nameOrUndefined(value: string | undefined): string | undefined {
  const trimmed = typeof value === "string" ? value.trim() : undefined;
  return trimmed ? trimmed : undefined;
}

/** Check the sign before truncating so a negative fraction cannot become zero. */
function integerMs(value: number | undefined): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Math.trunc(value)
    : undefined;
}

/** Apply the fork adaptations (default `playedAt`, truncate `msPlayed`, drop blank names). */
function adapt(data: ScrobbleData): GeneratedScrobbleData {
  return {
    trackTitle: data.trackTitle,
    playedAt: data.playedAt ?? new Date(),
    msPlayed: integerMs(data.msPlayed),
    durationSeconds: data.durationSeconds,
    isrc: data.isrc || undefined,
    artistName: nameOrUndefined(data.artistName),
    albumTitle: nameOrUndefined(data.albumTitle),
  };
}

/** The listener WebID is untrusted (it becomes a linkable WebID): compose only http(s). */
function writeListener(event: string, dataset: DatasetCore, value: string | undefined): void {
  const listener = httpIriOrUndefined(value);
  if (listener !== undefined) new Scrobble(event, dataset, DataFactory).listener = listener;
}

/**
 * Build the RDF `Store` for a scrobble from a plain {@link ScrobbleData} object via
 * the generated composite model, applying the three fork adaptations (default
 * `playedAt`, truncate `msPlayed`, single `listener` + drop-blank artist/album).
 */
export function buildScrobble(resourceUrl: string, data: ScrobbleData): Store {
  const store = scrobble.build(resourceUrl, adapt(data));
  writeListener(scrobbleNodeIris(resourceUrl).event, store, data.listener);
  return store;
}

/**
 * The resource the generated composite builds a scrobble at before {@link addScrobble}
 * moves it. A `urn:` never collides with a written link: every other IRI the model writes
 * is either one of its own node subjects or an http(s) listener WebID.
 */
const SCRATCH_RESOURCE = "urn:jeswr:solid-listening:scratch";

// SetFrom uses its TermWrapper as the subject. Detach that term at the factory
// boundary so even a dataset that retains its inputs gets ordinary N3 terms,
// with no reference back to the caller's dataset.
const detachedFactory: RdfDataFactory = {
  ...DataFactory,
  quad(subject, ...terms) {
    return DataFactory.quad(
      subject.termType === "NamedNode" ? DataFactory.fromTerm(subject) : subject,
      ...terms,
    );
  },
};

/**
 * Describe one scrobble at caller-chosen node subjects inside an existing dataset, for
 * documents that hold many scrobbles (such as a monthly history shard), where the
 * one-per-resource fragments of {@link buildScrobble} would collide.
 *
 * The scrobble is built by the GENERATED composite ({@link buildScrobble}, with its
 * adaptations) in a scratch store and moved onto `iris` term-for-term through
 * `@rdfjs/wrapper`, so `addScrobble(store, scrobbleNodeIris(url), data)` adds exactly
 * the quads of `buildScrobble(url, data)`. There is one subject match per written
 * node (at most five). Its cost depends on the caller's dataset indexes.
 *
 * The five subjects must be distinct safe absolute IRIs. A subject this scrobble writes
 * may already be described in `dataset` only exactly as this scrobble describes it, so
 * several scrobbles can share one track, artist or album node; any other existing
 * description throws before anything is copied. Unused subjects (no artist or album
 * named) are never written.
 */
export function addScrobble(
  dataset: DatasetCore,
  iris: ScrobbleNodeIris,
  data: ScrobbleData,
): void {
  const { event, track, artist, album, instant } = iris;
  const subjects = [event, track, artist, album, instant];
  if (new Set(subjects).size !== subjects.length)
    throw new TypeError("scrobble node subjects must be distinct");
  for (const subject of subjects)
    if (!isSafeAbsoluteIri(subject))
      throw new TypeError("scrobble node subjects must be safe absolute IRIs");

  const from = scrobbleNodeIris(SCRATCH_RESOURCE);
  const rename = new Map<string, NamedNode>([
    [from.event, DataFactory.namedNode(event)],
    [from.track, DataFactory.namedNode(track)],
    [from.artist, DataFactory.namedNode(artist)],
    [from.album, DataFactory.namedNode(album)],
    [from.instant, DataFactory.namedNode(instant)],
  ]);

  // Plan the additions without building a second indexed store. Only the
  // generated links can name scratch subjects. Preserve raw literal identity.
  const pending = new Map<NamedNode, { predicate: Term; object: Term }[]>();
  for (const quad of buildScrobble(SCRATCH_RESOURCE, data)) {
    const subject = rename.get(quad.subject.value);
    if (subject === undefined || quad.graph.termType !== "DefaultGraph")
      throw new TypeError("unexpected generated scrobble quad");
    const target = quad.object.termType === "NamedNode" ? rename.get(quad.object.value) : undefined;
    let fields = pending.get(subject);
    if (!fields) {
      fields = [];
      pending.set(subject, fields);
    }
    fields.push({ predicate: quad.predicate, object: target ?? quad.object });
  }

  // Compare complete descriptions, including the graph. Iterate the indexed
  // match directly: asking N3 for match.size materialises a filtered store.
  for (const [subject, fields] of pending) {
    let count = 0;
    for (const quad of dataset.match(subject)) {
      if (
        quad.graph.termType !== "DefaultGraph" ||
        !fields.some(
          ({ predicate, object }) => predicate.equals(quad.predicate) && object.equals(quad.object),
        )
      )
        throw new TypeError("scrobble node subject is already described differently");
      count++;
    }
    if (count === 0) continue;
    if (count !== fields.length)
      throw new TypeError("scrobble node subject is already described differently");
    pending.delete(subject);
  }
  for (const [subject, fields] of pending) {
    const anchor = new TermWrapper(subject, dataset, detachedFactory);
    for (const { predicate, object } of fields)
      SetFrom.subjectPredicate(anchor, predicate.value, TermAs.term, TermFrom.itself).add(object);
  }
}

/** Serialise a `Store` to Turtle with the model's prefixes. */
export function storeToTurtle(store: Store): Promise<string> {
  return scrobble.storeToTurtle(store);
}

/** Build + serialise a scrobble to a Turtle document in one call. */
export function serializeScrobble(resourceUrl: string, data: ScrobbleData): Promise<string> {
  return storeToTurtle(buildScrobble(resourceUrl, data));
}

/**
 * Read a {@link ScrobbleData} back from an RDF dataset (the inverse of
 * {@link buildScrobble}). Returns `undefined` unless the subject is a usable
 * scrobble (a `media:PlaybackEvent` reaching a titled `media:Track` and a valid
 * played-at `time:Instant` — the generated composite's fail-closed cross-node
 * MUSTs). The listener is read + http(s)-filtered here (the sector projects
 * `core:hadParticipant` as an unbounded set).
 */
export function parseScrobble(resourceUrl: string, dataset: DatasetCore): ScrobbleData | undefined {
  const data = scrobble.parse(resourceUrl, dataset);
  if (data === undefined) return undefined;
  // A malformed `xsd:dateTime` surfaces as an Invalid Date (the runtime keeps it);
  // a scrobble with no valid played-at is not usable — reject fail-closed.
  if (data.playedAt instanceof Date && Number.isNaN(data.playedAt.getTime())) return undefined;
  const result = data as ScrobbleData;
  const listener = httpIriOrUndefined(
    tryRead(() => new Scrobble(scrobbleNodeIris(resourceUrl).event, dataset, DataFactory).listener),
  );
  if (listener !== undefined) result.listener = listener;
  return result;
}

/**
 * Parse a fetched RDF document into {@link ScrobbleData} via `@jeswr/fetch-rdf`'s
 * `parseRdf` (the suite RDF parse seam). A missing/`null` `contentType` is coalesced
 * to `text/turtle`; the resource URL doubles as the base IRI.
 */
export async function parseScrobbleTtl(
  resourceUrl: string,
  body: string,
  contentType: string | null = "text/turtle",
): Promise<ScrobbleData | undefined> {
  const { parseRdf } = await import("@jeswr/fetch-rdf");
  const dataset = await parseRdf(body, contentType ?? "text/turtle", { baseIRI: resourceUrl });
  return parseScrobble(resourceUrl, dataset);
}
