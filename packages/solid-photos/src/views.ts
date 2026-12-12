// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6.2-Astra
/** Generated accessors plus the two RDF-term links outside closed admission. */
import type { DatasetCore, Term } from "@rdfjs/types";
import {
  LiteralAs,
  LiteralFrom,
  NamedNodeAs,
  NamedNodeFrom,
  OptionalAs,
  OptionalFrom,
  SetFrom,
  TermAs,
  TermFrom,
  TermWrapper,
} from "@rdfjs/wrapper";
import { DataFactory } from "n3";
import { formatDuration, parseDuration } from "./duration.js";
import {
  entities,
  type ImageGalleryData,
  type ImageGalleryWrapper,
  type ListItemWrapper,
  type PhotographData,
  type PhotographWrapper,
  type TrashData,
  type TrashWrapper,
} from "./generated/model.js";
import { documentUrl, httpIri } from "./validation.js";
import { GEO, RDF_TYPE, SCHEMA, VIDEO_CLASS } from "./vocab.js";

// Generated optional properties need explicit clearing types for consumers using
// exactOptionalPropertyTypes; field behavior still comes entirely from the runtime.
type PhotoFields = Exclude<keyof PhotographData, "keywords">;
type PhotoAccessors = { [Key in PhotoFields]: PhotographWrapper[Key] };
interface PhotoView
  extends TermWrapper,
    Omit<PhotographWrapper, PhotoFields | "mark">,
    PhotoAccessors {
  mark(): this;
}
const PhotoWrapper = entities.Photograph.Wrapper as new (
  ...args: ConstructorParameters<typeof entities.Photograph.Wrapper>
) => PhotoView;
type GalleryFields = Exclude<keyof ImageGalleryData, "legacyMembers">;
type GalleryView = TermWrapper &
  Omit<ImageGalleryWrapper, GalleryFields> & {
    [Key in GalleryFields]: ImageGalleryWrapper[Key];
  };
const GalleryWrapper = entities.ImageGallery.Wrapper as new (
  ...args: ConstructorParameters<typeof entities.ImageGallery.Wrapper>
) => GalleryView;
type TrashView = TermWrapper &
  Omit<TrashWrapper, keyof TrashData> & {
    [Key in keyof Required<TrashData>]: TrashWrapper[Key];
  };
const TrashWrapperBase = entities.Trash.Wrapper as new (
  ...args: ConstructorParameters<typeof entities.Trash.Wrapper>
) => TrashView;

export class PhotographDoc extends PhotoWrapper {
  override mark(kind?: "video"): this {
    if (kind === "video") this.types.add(VIDEO_CLASS);
    else super.mark();
    return this;
  }
  get durationSeconds(): number | undefined {
    const duration = super.duration;
    return duration === undefined ? undefined : parseDuration(duration);
  }
  set durationSeconds(value: number | undefined) {
    super.duration = value === undefined ? undefined : formatDuration(value);
  }
  override get contentUrl(): string | undefined {
    return super.contentUrl;
  }
  override set contentUrl(value: string | undefined) {
    super.contentUrl = value === undefined ? undefined : httpIri(value);
  }
  override get thumbnailUrl(): string | undefined {
    return super.thumbnailUrl;
  }
  override set thumbnailUrl(value: string | undefined) {
    super.thumbnailUrl = value === undefined ? undefined : httpIri(value);
  }
  // Generator gap: BlankNodeOrIRI values are not admitted. Preserve the RDF term.
  get geoRef(): Term | undefined {
    return OptionalFrom.subjectPredicate(this, `${SCHEMA}geo`, TermAs.term);
  }
  set geoRef(value: string | Term | undefined) {
    OptionalAs.object(
      this,
      `${SCHEMA}geo`,
      typeof value === "string" ? DataFactory.namedNode(httpIri(value)) : value,
      TermFrom.itself,
    );
  }
}

/** Receipt-only tombstones use the generated PROV property without marking an Entity. */
export class RestoreReceipt extends TrashWrapperBase {
  override get restoreActivity(): string | undefined {
    return super.restoreActivity;
  }
  override set restoreActivity(value: string | undefined) {
    super.restoreActivity = value === undefined ? undefined : httpIri(value);
  }
}

export class ImageGalleryDoc extends GalleryWrapper {
  override get coverUrl(): string | undefined {
    return super.coverUrl;
  }
  override set coverUrl(value: string | undefined) {
    super.coverUrl = value === undefined ? undefined : httpIri(value);
  }
  // Generator gap: repeated child nodes and BlankNodeOrIRI links need a term set.
  get elements(): Set<Term> {
    return SetFrom.subjectPredicate(this, `${SCHEMA}itemListElement`, TermAs.term, TermFrom.itself);
  }
}

export class TrashDoc extends RestoreReceipt {
  override get originalUrl(): string | undefined {
    return super.originalUrl;
  }
  override set originalUrl(value: string | undefined) {
    super.originalUrl = value === undefined ? undefined : documentUrl(value);
  }
  override get actor(): string | undefined {
    return super.actor;
  }
  override set actor(value: string | undefined) {
    super.actor = value === undefined ? undefined : httpIri(value);
  }
  override get restoreActivity(): string | undefined {
    return super.restoreActivity;
  }
  override set restoreActivity(value: string | undefined) {
    super.restoreActivity = value === undefined ? undefined : httpIri(value);
  }
}

// Generator gap: generated Wrapper constructors require named subjects. These
// minimal views read existing blank-node points and ListItems without re-identifying
// them. All newly built nodes and all named ListItem fields use generated accessors.
class BlankListItem extends TermWrapper {
  get types(): Set<string> {
    return SetFrom.subjectPredicate(this, RDF_TYPE, NamedNodeAs.string, NamedNodeFrom.string);
  }
  get item(): string | undefined {
    return OptionalFrom.subjectPredicate(this, `${SCHEMA}item`, NamedNodeAs.string);
  }
  set item(value: string | undefined) {
    OptionalAs.object(
      this,
      `${SCHEMA}item`,
      value === undefined ? undefined : httpIri(value),
      NamedNodeFrom.string,
    );
  }
  get position(): number | undefined {
    return OptionalFrom.subjectPredicate(this, `${SCHEMA}position`, LiteralAs.number);
  }
  set position(value: number | undefined) {
    OptionalAs.object(this, `${SCHEMA}position`, value, LiteralFrom.integer);
  }
}

/** Preserve the public class and blank-node identity; named fields delegate. */
export class ListItemDoc extends BlankListItem {
  private get generated(): ListItemWrapper | undefined {
    return this.termType !== "NamedNode"
      ? undefined
      : new entities.ListItem.Wrapper(
          this.factory.namedNode(this.value),
          this.dataset,
          this.factory,
        );
  }
  override get types(): Set<string> {
    return this.generated?.types ?? super.types;
  }
  override get item(): string | undefined {
    const doc = this.generated;
    return doc ? doc.item : super.item;
  }
  override set item(value: string | undefined) {
    const doc = this.generated;
    if (doc) doc.item = value === undefined ? undefined : httpIri(value);
    else super.item = value;
  }
  override get position(): number | undefined {
    const doc = this.generated;
    return doc ? doc.position : super.position;
  }
  override set position(value: number | undefined) {
    const doc = this.generated;
    if (doc) doc.position = value;
    else super.position = value;
  }
  /**
   * The position as any numeric literal, the reading blank ListItems always get. Album reads
   * use it so a named item written `1.0` reads like the same blank item (pr531 F7); the
   * album still requires a whole number of at least one.
   */
  get numericPosition(): number | undefined {
    return super.position;
  }
}

/**
 * Tolerant read view for write-back. The generated readers drop language-tagged text,
 * decimal/`xsd:date` values and ambiguous singletons; the hand-written model returned
 * their lexical value (the first for a singleton). An edit rebuilds the whole document,
 * so the Suite reads through this view to keep that metadata. Literals only: IRIs and
 * blank nodes never become text or numbers.
 */
export class LenientPhoto extends TermWrapper {
  private literals(predicate: string): string[] {
    return [...SetFrom.subjectPredicate(this, predicate, TermAs.term, TermFrom.itself)]
      .filter((term) => term.termType === "Literal")
      .map((term) => term.value);
  }
  private terms(predicate: string): Term[] {
    return [...SetFrom.subjectPredicate(this, predicate, TermAs.term, TermFrom.itself)];
  }
  text(predicate: string): string | undefined {
    return this.literals(predicate)[0];
  }
  textSet(predicate: string): string[] {
    return this.literals(predicate);
  }
  /** A repeated duration historically used its first object, with exact datatype identity. */
  firstTypedLiteral(predicate: string, datatype: string): string | undefined {
    return OptionalFrom.subjectPredicate(this, predicate, (term) =>
      term.termType === "Literal" && term.datatype.value === datatype ? term.value : undefined,
    );
  }
  /**
   * First object that is a finite numeric literal of any numeric datatype with a
   * non-empty lexical form; `integer` also requires a whole number.
   */
  number(predicate: string, integer = false): number | undefined {
    for (const term of this.terms(predicate)) {
      const value = optionalNumber(term, this);
      if (value !== undefined && (!integer || Number.isInteger(value))) return value;
    }
    return undefined;
  }
  /**
   * First object that is a valid date or dateTime literal (`xsd:date` included). A zoneless
   * value reads as UTC, like the strict reader.
   */
  date(predicate: string): Date | undefined {
    for (const term of this.terms(predicate)) {
      if (term.termType !== "Literal") continue;
      const lexical = term.value.trim();
      if (!lexical) continue;
      const zoneless = /^\d{4}-\d{2}-\d{2}(T[\d:.]+)?$/.test(lexical);
      const value = new Date(zoneless && lexical.includes("T") ? `${lexical}Z` : lexical);
      if (Number.isFinite(value.getTime())) return value;
    }
    return undefined;
  }
  /** First named-node object, for IRI fields with more than one value. */
  iri(predicate: string): string | undefined {
    return this.terms(predicate).find((term) => term.termType === "NamedNode")?.value;
  }
}
function optionalNumber(term: Term, anchor: TermWrapper): number | undefined {
  if (term.termType !== "Literal" || !term.value.trim()) return undefined;
  try {
    const value = LiteralAs.number(new TermWrapper(term, anchor.dataset, anchor.factory));
    return Number.isFinite(value) ? value : undefined;
  } catch {
    return undefined;
  }
}
export function lenientPhoto(subject: string, dataset: DatasetCore): LenientPhoto {
  return new LenientPhoto(DataFactory.namedNode(subject), dataset, DataFactory);
}

class CapturePoint extends TermWrapper {
  // Numeric datatype unions in imported geo data are outside closed admission.
  get lat(): number | undefined {
    return OptionalFrom.subjectPredicate(this, `${GEO}lat`, LiteralAs.number);
  }
  get long(): number | undefined {
    return OptionalFrom.subjectPredicate(this, `${GEO}long`, LiteralAs.number);
  }
}
export function capturePoint(subject: Term, dataset: DatasetCore): CapturePoint {
  return new CapturePoint(subject, dataset, DataFactory);
}
