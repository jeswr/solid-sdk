// AUTHORED-BY Claude Sonnet 5.5
/**
 * A preserving edit of an asset description document. Parse-then-rebuild keeps only what
 * the facade models, so it deletes every triple another tool added. This edit instead
 * parses the document into a dataset, changes only the named fields of the asset subject
 * (and of the model's own `#thumbnail` node) through the generated wrapper and the
 * generated entity builders, checks the quad diff, and reserialises everything else as it
 * was (no alias migration).
 */
import { assertSerializedQuads, assertWritableQuads, MigrationError } from "@jeswr/model-runtime";
import type { Quad, Term } from "@rdfjs/types";
import { DataFactory, Store, Writer } from "n3";
import {
  type AssetDescription,
  build,
  documentUrl,
  nodeIri,
  parseAssetDocument,
  type ThumbnailData,
} from "./assets.js";
import model, { entities, type ImageData } from "./generated/model.js";
import { FRAGMENTS, PREFIXES, RDF_TYPE } from "./vocab.js";

/**
 * The fields an edit may change. `undefined` (or an absent key) leaves a field alone and
 * `null` removes it. A string `name` must not be blank; a `thumbnail` value sets the model's
 * own `#thumbnail` node to exactly this `contentUrl` and `encodingFormat` (an omitted
 * `encodingFormat` clears it; a given one must not be blank), and keeps its `width` and
 * `height` only when the normalised `contentUrl` is unchanged. Control characters are
 * stripped, then padding (whitespace and zero-width characters at either end) is trimmed
 * from `name` and `encodingFormat`; a value with nothing else left is invalid. Other
 * format characters (a soft hyphen, a bidi control) are not trimmed. A stored value that
 * is padded is rewritten trimmed when a patch sets the same text.
 */
export interface AssetDocumentPatch {
  name?: string | null;
  thumbnail?: { contentUrl: string; encodingFormat?: string } | null;
}

/** Why an edit was refused; closed, so callers can switch on it. */
export type AssetEditRefusal =
  /** `#it` or `#thumbnail` carries a legacy `http://schema.org/` class: editing would migrate it. */
  | "legacy-aliases"
  /** `#it` has several `schema:name` values, or one that is not a plain string literal. */
  | "ambiguous-name"
  /** `#it` has several `schema:thumbnail` values, or a value that is not the model's node. */
  | "ambiguous-thumbnail"
  /** `<#thumbnail>` is not linked from `#it`, or a field of it holds a blank node, so it is not ours to rewrite. */
  | "foreign-thumbnail"
  /** The document exceeds the read budget of the generated model. */
  | "too-large"
  /** The output could not be written safely; nothing is returned. */
  | "unserialisable"
  /** The edit would have changed a quad outside the patched fields (a bug); nothing is returned. */
  | "invariant";

/**
 * The description cannot be edited safely. Distinct from the `TypeError` thrown for an
 * invalid patch value, so a caller can say "this description cannot be edited safely".
 */
export class AssetEditRefusedError extends Error {
  override readonly name = "AssetEditRefusedError";
  constructor(readonly reason: AssetEditRefusal) {
    super(`this asset description cannot be edited safely: ${reason}`);
  }
}

const refuse = (reason: AssetEditRefusal): never => {
  throw new AssetEditRefusedError(reason);
};

const EDGE = /^[\s\u200b-\u200d\u2060\ufeff]+|[\s\u200b-\u200d\u2060\ufeff]+$/gu;
/** Padding trimmed; `undefined` when nothing but whitespace, zero-width or format characters is left. */
const tidy = (value: string): string | undefined => {
  const t = value.replace(EDGE, "");
  return /[^\s\p{Cf}]/u.test(t) ? t : undefined;
};
const own = (o: object, key: string): boolean => Object.prototype.propertyIsEnumerable.call(o, key);
const PATCH_KEYS = ["name", "thumbnail"];
const THUMB_PATCH_KEYS = ["contentUrl", "encodingFormat"];
const THUMB_FIELDS = ["contentUrl", "encodingFormat", "width", "height"];

function plain(value: unknown, what: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new TypeError(`${what} must be an object`);
  }
  return value as Record<string, unknown>;
}

/** Read only own enumerable keys, and validate every value before anything is touched. */
function checkPatch(patch: unknown): AssetDocumentPatch {
  const p = plain(patch, "patch");
  for (const key of Object.keys(p)) {
    if (!PATCH_KEYS.includes(key)) throw new TypeError(`unknown patch field: ${key}`);
  }
  const out: AssetDocumentPatch = {};
  if (own(p, "name") && p.name !== undefined) {
    const name = typeof p.name === "string" ? tidy(p.name) : p.name;
    if (name === undefined || (name !== null && typeof name !== "string")) {
      throw new TypeError("name must be a non-blank string, or null to remove it");
    }
    out.name = name;
  }
  if (own(p, "thumbnail") && p.thumbnail !== undefined) {
    if (p.thumbnail === null) out.thumbnail = null;
    else {
      const t = plain(p.thumbnail, "thumbnail");
      for (const key of Object.keys(t)) {
        if (!THUMB_PATCH_KEYS.includes(key)) throw new TypeError(`unknown thumbnail field: ${key}`);
      }
      const contentUrl = own(t, "contentUrl") ? t.contentUrl : undefined;
      const format = own(t, "encodingFormat") ? t.encodingFormat : undefined;
      if (typeof contentUrl !== "string") throw new TypeError("thumbnail needs a contentUrl");
      const tidyFormat = typeof format === "string" ? tidy(format) : format;
      if (format !== undefined && tidyFormat === undefined) {
        throw new TypeError("thumbnail encodingFormat must be a non-blank string");
      }
      if (tidyFormat !== undefined && typeof tidyFormat !== "string") {
        throw new TypeError("thumbnail encodingFormat must be a non-blank string");
      }
      out.thumbnail = {
        contentUrl,
        ...(tidyFormat === undefined ? {} : { encodingFormat: tidyFormat }),
      };
    }
  }
  return out;
}

interface ManifestEntity {
  name: string;
  typeIris: string[];
  aliasTypeIris?: string[];
  fields: { name: string; predicate: string }[];
}
const imageEntity = (model.manifest.entities as unknown as ManifestEntity[]).find(
  (e) => e.name === "Image",
) as ManifestEntity;
const predicateOf = (field: string): string =>
  (imageEntity.fields.find((f) => f.name === field) as { predicate: string }).predicate;
const THUMB_PREDICATES = new Set(THUMB_FIELDS.map(predicateOf));
const NAME = predicateOf("name");
const THUMBNAIL = predicateOf("thumbnail");
const OWN_TYPES = new Set(imageEntity.typeIris);
const ALIAS_TYPES = [...(imageEntity.aliasTypeIris ?? [])];
const ASSET_ALIAS_TYPES = (model.manifest.entities as unknown as ManifestEntity[]).flatMap(
  (e) => e.aliasTypeIris ?? [],
);
const XSD_STRING = "http://www.w3.org/2001/XMLSchema#string";

type Buildable = Parameters<typeof build>[0];
const { namedNode } = DataFactory;

const termKey = (t: Term): string =>
  t.termType === "Literal"
    ? `L|${t.value}|${t.language}|${t.datatype.value}`
    : `${t.termType}|${t.value}`;
const key = (q: Quad): string => [q.subject, q.predicate, q.object, q.graph].map(termKey).join(" ");

/** Remove only the model's thumbnail fields and class from a node; foreign triples stay. */
function clearOwn(store: Store, iri: string): void {
  for (const q of store.getQuads(namedNode(iri), null, null, null)) {
    const own1 =
      THUMB_PREDICATES.has(q.predicate.value) ||
      (q.predicate.value === RDF_TYPE && OWN_TYPES.has(q.object.value));
    if (!own1) continue;
    // Removing the only reference to a blank node would orphan its structure.
    if (q.object.termType === "BlankNode") refuse("foreign-thumbnail");
    store.removeQuad(q);
  }
}

function sameValue(a: unknown, b: unknown): boolean {
  if (a instanceof Date || b instanceof Date) {
    return a instanceof Date && b instanceof Date && a.getTime() === b.getTime();
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((m, i) => sameValue(m, b[i]))
    );
  }
  if (typeof a === "object" && typeof b === "object" && a && b) {
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    return ka.length === kb.length && ka.every((k) => sameValue((a as never)[k], (b as never)[k]));
  }
  return a === b;
}

function serialise(store: Store): Promise<string> {
  const quads = [...store];
  try {
    assertWritableQuads(quads);
  } catch {
    return Promise.reject(new AssetEditRefusedError("unserialisable"));
  }
  const writer = new Writer({ prefixes: { ...PREFIXES } });
  writer.addQuads(quads);
  return new Promise<string>((resolve, reject) => {
    writer.end((error, result) => {
      try {
        if (error) throw error;
        assertSerializedQuads(quads, result);
        resolve(result);
      } catch {
        reject(new AssetEditRefusedError("unserialisable"));
      }
    });
  });
}

/**
 * Edit an asset description document in place. Returns the reserialised Turtle (always
 * Turtle: write it back as `text/turtle`, even when `body` was JSON-LD), or `undefined`
 * when the body is not one of our asset documents (never edited) or the patch changes
 * nothing (callers skip the write).
 *
 * Every quad outside the patched fields is kept as it was: foreign predicates on `<doc#it>`,
 * other subjects, incoming links, links that leave the document, blank nodes and legacy
 * `http://schema.org/` terms elsewhere. The quad diff is checked before anything is returned.
 * The edit throws `TypeError` for an invalid patch value or document URL, and
 * {@link AssetEditRefusedError} (with a closed `reason`) when this description cannot be
 * edited safely. A body the RDF parser rejects, including named-graph input (TriG, N-Quads,
 * JSON-LD `@graph`), rejects with the parser's error, as `parseAssetDocumentTtl` does.
 * Input prefixes are not carried over: the output uses this model's prefixes.
 */
export async function editAssetDocument(
  url: string,
  body: string,
  contentType: string,
  patch: AssetDocumentPatch,
): Promise<string | undefined> {
  const doc = documentUrl(url);
  const wanted = checkPatch(patch);
  const { parseRdf } = await import("@jeswr/fetch-rdf");
  const dataset = await parseRdf(body, contentType ?? "text/turtle", { baseIRI: doc });
  const before = parseAssetDocument(doc, dataset);
  if (before === undefined) return undefined;
  try {
    return await edit(doc, dataset, before, wanted);
  } catch (error) {
    if (error instanceof MigrationError) throw new AssetEditRefusedError("too-large");
    throw error;
  }
}

async function edit(
  doc: string,
  dataset: Iterable<Quad>,
  before: AssetDescription,
  wanted: AssetDocumentPatch,
): Promise<string | undefined> {
  const original = [...dataset];
  const store = new Store(original);
  const iri = nodeIri(doc, FRAGMENTS.asset);
  const thumbIri = nodeIri(doc, FRAGMENTS.thumbnail);
  const Entity = { image: entities.Image, video: entities.Video, model3d: entities.Model3D }[
    before.kind
  ];
  const asset = new Entity.Wrapper(iri, store, DataFactory);
  const expected: AssetDescription = structuredClone(before);
  const hasAlias = (subject: string): boolean =>
    [...ASSET_ALIAS_TYPES, ...ALIAS_TYPES].some(
      (t) => store.countQuads(namedNode(subject), namedNode(RDF_TYPE), namedNode(t), null) > 0,
    );
  const writable = (subject: string): void => {
    if (hasAlias(subject)) refuse("legacy-aliases");
  };

  if (wanted.name !== undefined) {
    const names = store.getQuads(namedNode(iri), namedNode(NAME), null, null);
    const plainName = (o: Quad["object"]): boolean =>
      o.termType === "Literal" && o.language === "" && o.datatype.value === XSD_STRING;
    if (names.length > 1 || names.some((q) => !plainName(q.object))) refuse("ambiguous-name");
    // Validate through the generated builder first (it strips control characters and applies
    // the model's guards), then write the normalised value through the wrapper.
    let name: string | undefined;
    if (wanted.name !== null) {
      const probe = build(
        Entity as never as Buildable,
        iri,
        { contentUrl: before.asset.contentUrl, name: wanted.name },
        "name",
      );
      const written = (Entity.parse(iri, probe) as { name?: string } | undefined)?.name;
      name = written === undefined ? undefined : tidy(written);
      if (name === undefined) {
        throw new TypeError("name was not written because its value is invalid");
      }
    }
    if (name !== before.asset.name || (name === undefined && names.length > 0)) {
      writable(iri);
      asset.name = name;
      if (name === undefined) delete (expected.asset as { name?: string }).name;
      else (expected.asset as { name?: string }).name = name;
    }
  }

  if (wanted.thumbnail !== undefined) {
    const links = store.getQuads(namedNode(iri), namedNode(THUMBNAIL), null, null);
    const ours =
      links.length === 1 &&
      links[0]?.object.value === thumbIri &&
      links[0].object.termType === "NamedNode";
    const nodeExists = store.countQuads(namedNode(thumbIri), null, null, null) > 0;
    if (wanted.thumbnail === null) {
      if (ours) {
        writable(iri);
        writable(thumbIri);
        asset.thumbnail = undefined;
        clearOwn(store, thumbIri);
        delete expected.thumbnail;
      } else if (links.length > 1) refuse("ambiguous-thumbnail");
      // a foreign thumbnail is not the model's: removal leaves it alone
    } else {
      if (links.length > 1) refuse("ambiguous-thumbnail");
      // A link to anything but our node, or our node without a link to it, is not ours.
      if (!ours && (links.length > 0 || nodeExists)) refuse("foreign-thumbnail");
      const old = before.thumbnail;
      const probe = build(
        entities.Image,
        thumbIri,
        {
          contentUrl: wanted.thumbnail.contentUrl,
          encodingFormat: wanted.thumbnail.encodingFormat,
        } as ImageData,
        "thumbnail",
      );
      const norm = entities.Image.parse(thumbIri, probe) as ImageData;
      // The builder strips control characters, which can leave padding or nothing at all:
      // trim again, as for `name`, and refuse a format with nothing left.
      if (norm.encodingFormat !== undefined) {
        const format = tidy(norm.encodingFormat);
        if (format === undefined) {
          throw new TypeError(
            "thumbnail.encodingFormat was not written because its value is invalid",
          );
        }
        norm.encodingFormat = format;
      }
      const same = old?.contentUrl === norm.contentUrl;
      const built = build(
        entities.Image,
        thumbIri,
        {
          ...norm,
          ...(same && old?.width !== undefined ? { width: old.width } : {}),
          ...(same && old?.height !== undefined ? { height: old.height } : {}),
        },
        "thumbnail",
      );
      const next = pickThumbnail(entities.Image.parse(thumbIri, built) as ImageData);
      if (old === undefined || !sameValue(next, old)) {
        writable(iri);
        if (ours) writable(thumbIri);
        clearOwn(store, thumbIri);
        store.addQuads([...built]);
        asset.thumbnail = thumbIri;
        expected.thumbnail = next;
      }
    }
  }

  const after = [...store];
  const was = new Set(original.map(key));
  const now = new Set(after.map(key));
  if (was.size === now.size && [...was].every((k) => now.has(k))) return undefined;

  assertDiff(original, after, iri, thumbIri, was, now);
  const reread = parseAssetDocument(doc, store);
  if (reread === undefined || !sameValue(reread, expected)) {
    // The patch values were validated first, so a mismatch is the document's problem.
    return refuse("invariant");
  }
  return serialise(store);
}

/** Only `#it`'s name and thumbnail link and the thumbnail node's own fields may differ. */
function assertDiff(
  original: Quad[],
  after: Quad[],
  iri: string,
  thumbIri: string,
  was: Set<string>,
  now: Set<string>,
): void {
  const allowed = (q: Quad): boolean =>
    q.graph.termType === "DefaultGraph" &&
    ((q.subject.value === iri &&
      q.subject.termType === "NamedNode" &&
      (q.predicate.value === NAME || q.predicate.value === THUMBNAIL)) ||
      (q.subject.value === thumbIri &&
        q.subject.termType === "NamedNode" &&
        (THUMB_PREDICATES.has(q.predicate.value) ||
          (q.predicate.value === RDF_TYPE && OWN_TYPES.has(q.object.value)))));
  const removed = original.filter((q) => !now.has(key(q)));
  const added = after.filter((q) => !was.has(key(q)));
  if (![...removed, ...added].every(allowed)) refuse("invariant");
}

function pickThumbnail(t: ImageData): ThumbnailData {
  return {
    contentUrl: t.contentUrl,
    ...(t.width === undefined ? {} : { width: t.width }),
    ...(t.height === undefined ? {} : { height: t.height }),
    ...(t.encodingFormat === undefined ? {} : { encodingFormat: t.encodingFormat }),
  };
}
