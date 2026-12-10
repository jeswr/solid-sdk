// AUTHORED-BY Claude Opus 5.5
/**
 * App-managed version index (04-drive DRV-13): one `prov:Entity` subject per
 * snapshot in `<drive>/.versions/<id>/index.ttl`, mirroring the trash index of
 * §5.3. Each snapshot is a `prov:specializationOf` the live file and a
 * `prov:wasRevisionOf` the snapshot before it. Read and written through
 * `@rdfjs/wrapper` accessors and serialised with `n3.Writer`; only existing
 * vocabularies are used.
 */

import type { DatasetCore } from "@rdfjs/types";
import {
  DatasetWrapper,
  LiteralAs,
  LiteralFrom,
  NamedNodeAs,
  NamedNodeFrom,
  OptionalAs,
  OptionalFrom,
  SetFrom,
  TermWrapper,
} from "@rdfjs/wrapper";
import { DataFactory, Store, Writer } from "n3";

const PROV = "http://www.w3.org/ns/prov#";
const DCT = "http://purl.org/dc/terms/";
const POSIX = "http://www.w3.org/ns/posix/stat#";
const RDF_TYPE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";
const ENTITY = `${PROV}Entity`;

/** One kept copy of a file, as the UI consumes it. */
export interface FileVersion {
  /** Where the copy (or the server's memento) lives. */
  readonly url: string;
  readonly createdAt: Date;
  readonly size?: number;
  readonly contentType?: string;
  /** The WebID that saved the copy. */
  readonly author?: string;
  /** The copy this one revised. */
  readonly revisionOf?: string;
}

/** The record's single-valued fields, their predicates and RDF term mappings. */
const FIELDS = {
  specializationOf: [`${PROV}specializationOf`, NamedNodeAs.string, NamedNodeFrom.string],
  revisionOf: [`${PROV}wasRevisionOf`, NamedNodeAs.string, NamedNodeFrom.string],
  generatedAt: [`${PROV}generatedAtTime`, LiteralAs.date, LiteralFrom.dateTime],
  attributedTo: [`${PROV}wasAttributedTo`, NamedNodeAs.string, NamedNodeFrom.string],
  format: [`${DCT}format`, LiteralAs.string, LiteralFrom.string],
  size: [`${POSIX}size`, LiteralAs.number, LiteralFrom.integer],
} as const;

interface FieldValues {
  specializationOf: string;
  revisionOf: string;
  generatedAt: Date;
  attributedTo: string;
  format: string;
  size: number;
}

type Field = keyof FieldValues;
type AsTerm = Parameters<typeof OptionalFrom.subjectPredicate>[2];
type FromValue = Parameters<typeof OptionalAs.object>[3];

export class VersionRecord extends TermWrapper {
  get types(): Set<string> {
    return SetFrom.subjectPredicate(this, RDF_TYPE, NamedNodeAs.string, NamedNodeFrom.string);
  }
  /** Read one field; a wrong-typed or repeated value throws. */
  field<K extends Field>(key: K): FieldValues[K] | undefined {
    const [predicate, as] = FIELDS[key];
    return OptionalFrom.subjectPredicate(this, predicate, as as AsTerm) as
      | FieldValues[K]
      | undefined;
  }
  /** Replace one field; `undefined` removes it. */
  assign<K extends Field>(key: K, value: FieldValues[K] | undefined): void {
    const [predicate, , from] = FIELDS[key];
    OptionalAs.object(this, predicate, value, from as FromValue);
  }
  /** Remove every statement about this record. */
  clear(): void {
    const subject = DataFactory.namedNode(this.value);
    for (const quad of [...this.dataset.match(subject, null, null)]) this.dataset.delete(quad);
  }
}

export class VersionIndex extends DatasetWrapper {
  get records(): VersionRecord[] {
    return [...this.instancesOf(ENTITY, VersionRecord)];
  }
  record(url: string): VersionRecord {
    return new VersionRecord(url, this, DataFactory);
  }
}

export function emptyVersionIndex(): VersionIndex {
  return new VersionIndex(new Store(), DataFactory);
}

export function versionIndexFrom(dataset: DatasetCore): VersionIndex {
  return new VersionIndex(dataset, DataFactory);
}

/**
 * The copies of `file` held in `folder`, newest first. Records about another
 * file, outside the folder, or with an unreadable time are skipped.
 */
export function versionEntries(index: VersionIndex, folder: string, file: string): FileVersion[] {
  const out: FileVersion[] = [];
  for (const record of index.records) {
    try {
      const at = record.field("generatedAt");
      if (
        record.field("specializationOf") !== file ||
        !record.value.startsWith(folder) ||
        record.value.slice(folder.length).includes("/") ||
        !at ||
        Number.isNaN(at.getTime())
      )
        continue;
      const size = record.field("size");
      const format = record.field("format");
      const attributedTo = record.field("attributedTo");
      const revisionOf = record.field("revisionOf");
      out.push({
        url: record.value,
        createdAt: at,
        ...(size !== undefined ? { size } : {}),
        ...(format ? { contentType: format } : {}),
        ...(attributedTo ? { author: attributedTo } : {}),
        ...(revisionOf ? { revisionOf } : {}),
      });
    } catch {
      // A wrong-typed literal makes one record unreadable, never the whole history.
    }
  }
  return out.sort(
    (a, b) =>
      b.createdAt.getTime() - a.createdAt.getTime() ||
      Number(a.url > b.url) - Number(a.url < b.url),
  );
}

export function addVersionRecord(
  index: VersionIndex,
  file: string,
  version: Omit<FileVersion, "revisionOf"> & { readonly revisionOf: string | undefined },
): void {
  const record = index.record(version.url);
  record.clear();
  record.types.add(ENTITY);
  record.assign("specializationOf", file);
  record.assign("revisionOf", version.revisionOf);
  record.assign("generatedAt", version.createdAt);
  record.assign("attributedTo", version.author);
  record.assign("format", version.contentType);
  record.assign("size", version.size);
}

/**
 * Drop records and keep the revision chain intact: a survivor that revised a
 * removed copy now revises the nearest survivor before it.
 */
export function removeVersionRecords(index: VersionIndex, urls: readonly string[]): void {
  const removed = new Map<string, string | undefined>();
  for (const url of urls) removed.set(url, index.record(url).field("revisionOf"));
  for (const url of urls) index.record(url).clear();
  for (const record of index.records) {
    let previous = record.field("revisionOf");
    const seen = new Set<string>();
    while (previous !== undefined && removed.has(previous) && !seen.has(previous)) {
      seen.add(previous);
      previous = removed.get(previous);
    }
    // A cycle of removed copies leaves no survivor to revise.
    if (previous !== undefined && removed.has(previous)) previous = undefined;
    if (previous !== record.field("revisionOf")) record.assign("revisionOf", previous);
  }
}

export function serializeVersionIndex(index: VersionIndex): Promise<string> {
  const writer = new Writer({
    format: "text/turtle",
    prefixes: { prov: PROV, dct: DCT, posix: POSIX },
  });
  writer.addQuads([...index]);
  return new Promise((resolve, reject) =>
    writer.end((error, result) => (error ? reject(error) : resolve(result))),
  );
}
