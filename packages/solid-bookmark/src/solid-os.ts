// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
import {
  addHttpIriTriple,
  addIriTriple,
  addLiteralTriple,
  objectTerms,
} from "@jeswr/rdf-serialize/wrapper";
import type { DatasetCore } from "@rdfjs/types";
import { DatasetWrapper, TermWrapper } from "@rdfjs/wrapper";
import { DataFactory, Store } from "n3";
import { Bookmark, type BookmarkData, bookmarkSubject, parseBookmark } from "./bookmark.js";
import { httpIriOrUndefined } from "./iri.js";
import type { BookmarkPatch, StoredBookmark } from "./pod.js";
import {
  BOOKMARK_CLASS,
  DCT_CREATED,
  DCT_DESCRIPTION,
  DCT_TITLE,
  dct,
  LEGACY_BOOK_NS,
  RDF_TYPE,
  SCHEMA_URL,
} from "./vocab.js";

// solid-ui 5.1.0, src/chat/bookmarks.js:107–114. A document can describe many
// bookmarks. The fragment identifies the row, never the HTTP write target.
const BOOK = "http://www.w3.org/2002/01/bookmark#";
export const SOLID_OS_BOOKMARK = `${BOOK}Bookmark`;
const RECALLS = `${BOOK}recalls`;
const TOPIC = `${BOOK}hasTopic`;
const REFERENCES = dct("references");
const MAKER = "http://xmlns.com/foaf/0.1/maker";

const literals = (node: TermWrapper, predicate: string) =>
  [...objectTerms(node, predicate)].filter((term) => term.termType === "Literal");

class BookmarkDocument extends DatasetWrapper {
  localSubjects(url: string) {
    return [...this.instancesOf(SOLID_OS_BOOKMARK, TermWrapper)].filter(
      (node) => node.termType === "NamedNode" && node.value.startsWith(`${url}#`),
    );
  }
}

/** Keep a document URL for a normal suite item, including one written in both forms. */
export function bookmarksIn(
  url: string,
  dataset: DatasetCore,
  etag: string | null,
  rowsOnly = false,
): StoredBookmark[] {
  const native = parseBookmark(url, dataset);
  const subjects = new BookmarkDocument(dataset, DataFactory).localSubjects(url);
  const items: StoredBookmark[] = [];
  const primary = bookmarkSubject(url);
  if (native) {
    const shared = subjects.some((subject) => subject.value !== primary);
    items.push({ url: rowsOnly || shared ? primary : url, etag, data: native });
  }
  for (const subject of subjects) {
    const targets = [...objectTerms(subject, RECALLS)];
    const [target] = targets;
    const link =
      targets.length === 1 && target?.termType === "NamedNode"
        ? httpIriOrUndefined(target.value)
        : undefined;
    if (!link) continue;
    if (native && subject.value === primary) {
      // A SolidOS edit changes recalls. A later explicit URL edit updates both.
      native.url = link;
      continue;
    }
    const common = new Bookmark(subject.value, dataset, DataFactory);
    const data: BookmarkData = { url: link, archived: common.archived };
    const title = literals(subject, DCT_TITLE)[0]?.value;
    const description = literals(subject, DCT_DESCRIPTION)[0]?.value;
    const created = literals(subject, DCT_CREATED)[0]?.value;
    const tags = [...new Set(literals(subject, TOPIC).map((tag) => tag.value))].sort();
    if (title !== undefined) data.title = title;
    if (description !== undefined) data.description = description;
    if (created && Number.isFinite(Date.parse(created))) data.created = new Date(created);
    if (common.modified) data.modified = common.modified;
    if (common.notes !== undefined) data.notes = common.notes;
    if (tags.length) data.tags = tags;
    items.push({ url: subject.value, etag, data });
  }
  return items;
}

export function addSolidOsFields(
  url: string,
  dataset: DatasetCore,
  data: BookmarkData,
  profile: string,
) {
  const subject = new TermWrapper(bookmarkSubject(url), dataset, DataFactory);
  addIriTriple(new TermWrapper(url, dataset, DataFactory), REFERENCES, subject.value);
  addIriTriple(subject, RDF_TYPE, SOLID_OS_BOOKMARK);
  addIriTriple(subject, RECALLS, data.url);
  addHttpIriTriple(subject, MAKER, profile);
  for (const tag of data.tags ?? []) addLiteralTriple(subject, TOPIC, tag);
}

/** Only the displayed literal has been edited. Retain its language and all alternatives. */
export function editBookmarkText(
  node: Bookmark,
  key: "title" | "description",
  value: string | undefined,
) {
  const predicate = key === "title" ? DCT_TITLE : DCT_DESCRIPTION;
  const values = objectTerms(node, predicate);
  const before = [...values];
  const selected = before.find((term) => term.termType === "Literal");
  node[key] = value;
  if (selected?.language && node[key] !== undefined) {
    const replacement = DataFactory.literal(node[key], selected.language);
    values.clear();
    values.add(new TermWrapper(replacement, node.dataset, DataFactory));
  }
  if (!before.some((term) => term !== selected)) return node;
  // N3 reuses the IDs of removed literals. Add alternatives to a fresh store so
  // readers that display the first value still show the text just edited.
  const updated = new Bookmark(node.value, new Store([...node.dataset]), DataFactory);
  const alternatives = objectTerms(updated, predicate);
  for (const term of before) if (term !== selected) alternatives.add(term);
  return updated;
}

/** Update the W3C predicates only when the person changed the corresponding fields. */
export function editSolidOsFields(node: Bookmark, patch: BookmarkPatch) {
  if (![...objectTerms(node, RDF_TYPE)].some((type) => type.value === SOLID_OS_BOOKMARK)) return;
  if (patch.url) {
    const links = objectTerms(node, RECALLS);
    if (links.size > 1) throw new Error("This bookmark has more than one address.");
    links.clear();
    addIriTriple(node, RECALLS, patch.url);
  }
  if (patch.tags) {
    const tags = new Set(patch.tags.map((tag) => tag.trim()).filter(Boolean));
    // A topic may also be a resource with its own description.
    for (const term of literals(node, TOPIC)) {
      if (!tags.has(term.value)) objectTerms(node, TOPIC).delete(term);
    }
    for (const term of literals(node, TOPIC)) tags.delete(term.value);
    for (const tag of tags) addLiteralTriple(node, TOPIC, tag);
  }
}

/** Remove the entry and its link, never the collection or another app's annotations. */
export function unlinkBookmark(url: string, node: Bookmark) {
  const native = node.isBookmark;
  objectTerms(new TermWrapper(url, node.dataset, DataFactory), REFERENCES).delete(node);
  for (const type of objectTerms(node, RDF_TYPE)) {
    if (
      type.termType === "NamedNode" &&
      [SOLID_OS_BOOKMARK, BOOKMARK_CLASS, `${LEGACY_BOOK_NS}Bookmark`].includes(type.value)
    )
      objectTerms(node, RDF_TYPE).delete(type);
  }
  objectTerms(node, RECALLS).clear();
  if (!objectTerms(node, RDF_TYPE).size) {
    if (native) {
      objectTerms(node, SCHEMA_URL).clear();
      node.tags.clear();
    }
    for (const predicate of [DCT_TITLE, DCT_DESCRIPTION, DCT_CREATED, TOPIC]) {
      for (const term of literals(node, predicate)) objectTerms(node, predicate).delete(term);
    }
    node.notes = undefined;
    node.modified = undefined;
    node.archived = undefined;
    objectTerms(node, MAKER).clear();
  }
}
