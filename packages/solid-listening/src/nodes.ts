// AUTHORED-BY Claude Opus 4.8
/**
 * Typed `@rdfjs/wrapper` VIEWS over the individual nodes of a scrobble document
 * (`Scrobble` / `Track` / `Artist` / `Album` / `PlayedAtInstant`).
 *
 * These public views predate the generated node wrappers. Keep their field names,
 * TermWrapper constructors and ability to address blank nodes. Use the generated
 * model's runtime mappers for XSD values that require special lexical handling.
 */

import { literalMapper } from "@jeswr/model-runtime";
import {
  LiteralAs,
  LiteralFrom,
  NamedNodeAs,
  NamedNodeFrom,
  OptionalAs,
  OptionalFrom,
  SetFrom,
  TermWrapper,
} from "@rdfjs/wrapper";
import {
  ALBUM_CLASS,
  ARTIST_CLASS,
  CORE_AT_TIME,
  CORE_HAD_PARTICIPANT,
  DCT_TITLE,
  FOAF_NAME,
  MEDIA_DURATION_SECONDS,
  MEDIA_IN_ALBUM,
  MEDIA_ISRC,
  MEDIA_MS_PLAYED,
  MEDIA_PERFORMED_BY_ARTIST,
  MEDIA_PLAYED_WORK,
  PLAYBACK_EVENT_CLASS,
  RDF_TYPE,
  TIME_IN_XSD_DATE_TIME,
  TIME_INSTANT_CLASS,
  TRACK_CLASS,
  XSD_DECIMAL,
  xsd,
} from "./vocab.js";

const dateTime = literalMapper(xsd("dateTime"));
const decimal = literalMapper(XSD_DECIMAL);

/**
 * Typed view of the scrobble (`media:PlaybackEvent`) subject. Each accessor
 * reads/writes through the vetted mappers — no quad is ever hand-built.
 */
export class Scrobble extends TermWrapper {
  /** The scrobble subject IRI. */
  get id(): string {
    return this.value;
  }

  /** The `rdf:type` set as a live set of IRI strings. */
  get types(): Set<string> {
    return SetFrom.subjectPredicate(this, RDF_TYPE, NamedNodeAs.string, NamedNodeFrom.string);
  }

  /** Stamp this subject as a `media:PlaybackEvent`. Idempotent; returns `this`. */
  mark(): this {
    this.types.add(PLAYBACK_EVENT_CLASS);
    return this;
  }

  /** Whether this subject is a `media:PlaybackEvent`. */
  get isPlaybackEvent(): boolean {
    return this.types.has(PLAYBACK_EVENT_CLASS);
  }

  /** `media:playedWork` — the played work IRI (→ the Track). */
  get playedWork(): string | undefined {
    return OptionalFrom.subjectPredicate(this, MEDIA_PLAYED_WORK, NamedNodeAs.string);
  }
  set playedWork(value: string | undefined) {
    OptionalAs.object(this, MEDIA_PLAYED_WORK, value, NamedNodeFrom.string);
  }

  /** `core:atTime` — the played-at `time:Instant` node IRI. */
  get atTimeInstant(): string | undefined {
    return OptionalFrom.subjectPredicate(this, CORE_AT_TIME, NamedNodeAs.string);
  }
  set atTimeInstant(value: string | undefined) {
    OptionalAs.object(this, CORE_AT_TIME, value, NamedNodeFrom.string);
  }

  /** `core:hadParticipant` — the listener's WebID IRI. */
  get listener(): string | undefined {
    return OptionalFrom.subjectPredicate(this, CORE_HAD_PARTICIPANT, NamedNodeAs.string);
  }
  set listener(value: string | undefined) {
    OptionalAs.object(this, CORE_HAD_PARTICIPANT, value, NamedNodeFrom.string);
  }

  /** `media:msPlayed` — milliseconds actually played (xsd:integer). */
  get msPlayed(): number | undefined {
    return OptionalFrom.subjectPredicate(this, MEDIA_MS_PLAYED, LiteralAs.number);
  }
  set msPlayed(value: number | undefined) {
    OptionalAs.object(this, MEDIA_MS_PLAYED, value, LiteralFrom.integer);
  }
}

/** Typed view of the `time:Instant` node carrying the played-at `xsd:dateTime`. */
export class PlayedAtInstant extends TermWrapper {
  /** Stamp this subject as a `time:Instant`. Idempotent; returns `this`. */
  mark(): this {
    SetFrom.subjectPredicate(this, RDF_TYPE, NamedNodeAs.string, NamedNodeFrom.string).add(
      TIME_INSTANT_CLASS,
    );
    return this;
  }

  /** `time:inXSDDateTime` — the instant, as a JS `Date`. */
  get dateTime(): Date | undefined {
    return OptionalFrom.subjectPredicate(this, TIME_IN_XSD_DATE_TIME, (term) =>
      term.datatype.value === xsd("dateTime") ? (dateTime.as(term) as Date) : LiteralAs.date(term),
    );
  }
  set dateTime(value: Date | undefined) {
    OptionalAs.object(
      this,
      TIME_IN_XSD_DATE_TIME,
      value,
      dateTime.from as typeof LiteralFrom.dateTime,
    );
  }
}

/** Typed view of the `media:Track` subject. */
export class Track extends TermWrapper {
  get types(): Set<string> {
    return SetFrom.subjectPredicate(this, RDF_TYPE, NamedNodeAs.string, NamedNodeFrom.string);
  }

  mark(): this {
    this.types.add(TRACK_CLASS);
    return this;
  }

  get isTrack(): boolean {
    return this.types.has(TRACK_CLASS);
  }

  /** `dct:title` — the track title. */
  get title(): string | undefined {
    return OptionalFrom.subjectPredicate(this, DCT_TITLE, LiteralAs.string);
  }
  set title(value: string | undefined) {
    OptionalAs.object(this, DCT_TITLE, value, LiteralFrom.string);
  }

  /** `media:performedByArtist` — the artist IRI (→ the Artist). */
  get artist(): string | undefined {
    return OptionalFrom.subjectPredicate(this, MEDIA_PERFORMED_BY_ARTIST, NamedNodeAs.string);
  }
  set artist(value: string | undefined) {
    OptionalAs.object(this, MEDIA_PERFORMED_BY_ARTIST, value, NamedNodeFrom.string);
  }

  /** `media:inAlbum` — the album IRI (→ the Album). */
  get album(): string | undefined {
    return OptionalFrom.subjectPredicate(this, MEDIA_IN_ALBUM, NamedNodeAs.string);
  }
  set album(value: string | undefined) {
    OptionalAs.object(this, MEDIA_IN_ALBUM, value, NamedNodeFrom.string);
  }

  /** `media:durationSeconds` — the track length in seconds (xsd:decimal). */
  get durationSeconds(): number | undefined {
    return OptionalFrom.subjectPredicate(this, MEDIA_DURATION_SECONDS, LiteralAs.number);
  }
  set durationSeconds(value: number | undefined) {
    // Validate before OptionalAs replaces the existing value.
    if (value !== undefined && !Number.isFinite(value)) {
      throw new RangeError("durationSeconds must be finite");
    }
    OptionalAs.object(
      this,
      MEDIA_DURATION_SECONDS,
      value,
      decimal.from as typeof LiteralFrom.double,
    );
  }

  /** `media:isrc` — the recording's ISRC. */
  get isrc(): string | undefined {
    return OptionalFrom.subjectPredicate(this, MEDIA_ISRC, LiteralAs.string);
  }
  set isrc(value: string | undefined) {
    OptionalAs.object(this, MEDIA_ISRC, value, LiteralFrom.string);
  }
}

/** Typed view of the `media:Artist` subject. */
export class Artist extends TermWrapper {
  mark(): this {
    SetFrom.subjectPredicate(this, RDF_TYPE, NamedNodeAs.string, NamedNodeFrom.string).add(
      ARTIST_CLASS,
    );
    return this;
  }

  /** `foaf:name` — the artist display name. */
  get name(): string | undefined {
    return OptionalFrom.subjectPredicate(this, FOAF_NAME, LiteralAs.string);
  }
  set name(value: string | undefined) {
    OptionalAs.object(this, FOAF_NAME, value, LiteralFrom.string);
  }
}

/** Typed view of the `media:Album` subject. */
export class Album extends TermWrapper {
  mark(): this {
    SetFrom.subjectPredicate(this, RDF_TYPE, NamedNodeAs.string, NamedNodeFrom.string).add(
      ALBUM_CLASS,
    );
    return this;
  }

  /** `dct:title` — the album title. */
  get title(): string | undefined {
    return OptionalFrom.subjectPredicate(this, DCT_TITLE, LiteralAs.string);
  }
  set title(value: string | undefined) {
    OptionalAs.object(this, DCT_TITLE, value, LiteralFrom.string);
  }
}
