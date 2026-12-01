// AUTHORED-BY Claude Sonnet 5.5
/**
 * A preserving edit of an asset description document. Parse-then-rebuild keeps only what
 * the facade models, so it deletes every triple another tool added. This edit instead
 * parses the document into a dataset, changes only the named fields of the asset subject
 * (and of the model's own `#thumbnail` node) through the generated wrapper and the
 * generated entity builders, and reserialises everything else untouched.
 */
import { DataFactory, Store } from "n3";
import {
  type AssetDescription,
  build,
  documentUrl,
  nodeIri,
  only,
  parseAssetDocument,
  type ThumbnailData,
} from "./assets.js";
import { documentToTurtle } from "./documents.js";
import model, { entities, type ImageData } from "./generated/model.js";
import { FRAGMENTS, RDF_TYPE } from "./vocab.js";

/**
 * The fields an edit may change. `undefined` (or an absent key) leaves a field alone and
 * `null` removes it. A `thumbnail` value replaces the model's own `#thumbnail` node: it is
 * set to exactly this `contentUrl` and `encodingFormat` (an omitted `encodingFormat` clears
 * it), and the node's `width` and `height` are kept only when `contentUrl` is unchanged.
 */
export interface AssetDocumentPatch {
  name?: string | null;
  thumbnail?: { contentUrl: string; encodingFormat?: string } | null;
}

type Buildable = Parameters<typeof build>[0];
const PATCH_KEYS = ["name", "thumbnail"];
const THUMB_PATCH_KEYS = ["contentUrl", "encodingFormat"];

function plain(value: unknown, what: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new TypeError(`${what} must be an object`);
  }
  return value as Record<string, unknown>;
}

function checkPatch(patch: unknown): AssetDocumentPatch {
  const p = plain(patch, "patch");
  for (const key of Object.keys(p)) {
    if (!PATCH_KEYS.includes(key)) throw new TypeError(`unknown patch field: ${key}`);
  }
  if (p.name !== undefined && p.name !== null && typeof p.name !== "string") {
    throw new TypeError("name must be a string or null");
  }
  if (p.thumbnail !== undefined && p.thumbnail !== null) {
    const t = plain(p.thumbnail, "thumbnail");
    for (const key of Object.keys(t)) {
      if (!THUMB_PATCH_KEYS.includes(key)) throw new TypeError(`unknown thumbnail field: ${key}`);
    }
    if (typeof t.contentUrl !== "string") throw new TypeError("thumbnail needs a contentUrl");
    if (t.encodingFormat !== undefined && typeof t.encodingFormat !== "string") {
      throw new TypeError("thumbnail encodingFormat must be a string");
    }
  }
  return p as AssetDocumentPatch;
}

interface ManifestField {
  name: string;
  predicate: string;
  aliasPredicates?: string[];
}
interface ManifestEntity {
  name: string;
  typeIris: string[];
  aliasTypeIris?: string[];
  fields: ManifestField[];
}
const image = (model.manifest.entities as unknown as ManifestEntity[]).find(
  (e) => e.name === "Image",
) as ManifestEntity;
const OWN_PREDICATES = new Set(
  image.fields.flatMap((f) => [f.predicate, ...(f.aliasPredicates ?? [])]),
);
const OWN_TYPES = new Set([...image.typeIris, ...(image.aliasTypeIris ?? [])]);

/** Remove only the model's own fields and class of a node; foreign triples stay. */
function clearOwn(store: Store, iri: string): void {
  const subject = DataFactory.namedNode(iri);
  for (const q of store.getQuads(subject, null, null, null)) {
    const own =
      OWN_PREDICATES.has(q.predicate.value) ||
      (q.predicate.value === RDF_TYPE && OWN_TYPES.has(q.object.value));
    if (own) store.removeQuad(q);
  }
}

const key = (q: { subject: object; predicate: object; object: object; graph: object }) =>
  [q.subject, q.predicate, q.object, q.graph]
    .map((t) => {
      const term = t as {
        termType: string;
        value: string;
        language?: string;
        datatype?: { value: string };
      };
      return `${term.termType}|${term.value}|${term.language ?? ""}|${term.datatype?.value ?? ""}`;
    })
    .join(" ");

function sameQuads(a: Store, b: Store): boolean {
  if (a.size !== b.size) return false;
  const have = new Set([...a].map(key));
  return [...b].every((q) => have.has(key(q)));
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

/**
 * Edit an asset description document in place. Returns the reserialised Turtle, or
 * `undefined` when the body is not one of our asset documents (never edited) or the patch
 * changes nothing (callers skip the write). Every quad the patch does not name survives:
 * foreign predicates on `<doc#it>`, other subjects, incoming links, blank nodes and links
 * that leave the document. Invalid patch values throw a `TypeError` and write nothing.
 *
 * Turtle prefixes of the input are not carried over: the output uses this model's prefixes
 * (`schema:`, `prov:`, `rdf:`, `xsd:`); foreign namespaces are written as full IRIs.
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

  const store = new Store([...dataset]);
  const iri = nodeIri(doc, FRAGMENTS.asset);
  const thumbIri = nodeIri(doc, FRAGMENTS.thumbnail);
  const Entity = { image: entities.Image, video: entities.Video, model3d: entities.Model3D }[
    before.kind
  ];
  const asset = new Entity.Wrapper(iri, store, DataFactory);
  const expected: AssetDescription = structuredClone(before);

  if (wanted.name !== undefined) {
    // Validate through the generated builder first (it strips control characters and applies
    // the length and blank guards), then write the normalised value through the wrapper.
    let name: string | undefined;
    if (wanted.name !== null) {
      const probe = build(
        Entity as never as Buildable,
        iri,
        { contentUrl: before.asset.contentUrl, name: wanted.name },
        "name",
      );
      name = (Entity.parse(iri, probe) as { name?: string } | undefined)?.name;
      if (name === undefined)
        throw new TypeError("name was not written because its value is invalid");
    }
    if (name !== before.asset.name) {
      asset.name = name;
      if (name === undefined) delete (expected.asset as { name?: string }).name;
      else (expected.asset as { name?: string }).name = name;
    }
  }

  if (wanted.thumbnail === null) {
    if (before.thumbnail !== undefined) {
      asset.thumbnail = undefined;
      clearOwn(store, thumbIri);
      delete expected.thumbnail;
    }
  } else if (wanted.thumbnail !== undefined) {
    const old = before.thumbnail;
    const sameUrl = old?.contentUrl === wanted.thumbnail.contentUrl;
    const next = only<ThumbnailData>(
      {
        contentUrl: wanted.thumbnail.contentUrl,
        encodingFormat: wanted.thumbnail.encodingFormat,
        width: sameUrl ? old?.width : undefined,
        height: sameUrl ? old?.height : undefined,
      },
      ["contentUrl", "width", "height", "encodingFormat"],
    );
    // Built and read back by the generated entity first, so a bad value throws untouched.
    const built = build(entities.Image, thumbIri, next as ImageData, "thumbnail");
    if (old === undefined || !sameValue(next, old)) {
      clearOwn(store, thumbIri);
      store.addQuads([...built]);
      asset.thumbnail = thumbIri;
      expected.thumbnail = next;
    }
  }

  if (sameQuads(new Store([...dataset]), store)) return undefined;

  const after = parseAssetDocument(doc, store);
  if (after === undefined || !sameValue(after, expected)) {
    throw new TypeError("the edit did not read back: a patch value is invalid");
  }
  return documentToTurtle(store);
}
