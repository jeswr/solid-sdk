// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
import { createPassage, createSnippet, LEAD, type SearchSnippet, SNIPPET } from "./snippet";
import { queryTerms, SearchIndexError, tokenizePieces, validateText } from "./text";

export interface SearchDocument {
  id: string;
  title: string;
  body: string;
}

export interface SearchHit {
  document: SearchDocument;
  score: number;
  snippet: SearchSnippet;
}

/** A document with its words found, ready to go into an index at once. */
export interface PreparedDocument {
  readonly document: SearchDocument;
  /** Words in the title and the text. */
  readonly length: number;
  /** Each different word, and at the same place how often it is used. */
  readonly terms: readonly string[];
  readonly frequencies: readonly number[];
  /** The words of the text in order, as places in `terms`, and where each one starts. */
  readonly words: Uint32Array;
  readonly starts: Uint32Array;
}

/**
 * A search looks for the passage with the most of the words within this many characters, up to the
 * end of the last: what a snippet shows from its first match on.
 */
const PASSAGE = SNIPPET - LEAD;
/** What is read of a text when only the title matches: its beginning is shown. */
const OPENING = 400;

function record(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  return (
    value !== null &&
    typeof value === "object" &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null) &&
    Reflect.ownKeys(value).length === keys.length &&
    keys.every((key) => {
      const property = Object.getOwnPropertyDescriptor(value, key);
      return (
        property !== undefined && property.enumerable === true && Object.hasOwn(property, "value")
      );
    })
  );
}

function validateId(id: unknown): asserts id is string {
  validateText(id);
  if (id.length === 0) throw new SearchIndexError("invalid-input", "Document id must not be empty");
}

/** Yields between the pieces of a long text. */
function* prepare(document: SearchDocument): Generator<void, PreparedDocument> {
  if (!record(document, ["id", "title", "body"])) {
    throw new SearchIndexError("invalid-input", "Expected exactly id, title and body");
  }
  validateId(document.id);
  validateText(document.title);
  validateText(document.body);
  const places = new Map<string, number>();
  const frequencies: number[] = [];
  const count = (term: string, weight: number) => {
    let place = places.get(term);
    if (place === undefined) {
      place = places.size;
      places.set(term, place);
      frequencies.push(0);
    }
    (frequencies[place] as number) += weight;
    return place;
  };
  let length = 0;
  for (const tokens of tokenizePieces(document.title))
    for (const { term } of tokens) {
      count(term, 3);
      length++;
    }
  const words: number[] = [];
  const starts: number[] = [];
  for (const tokens of tokenizePieces(document.body)) {
    for (const { term, start } of tokens) {
      words.push(count(term, 1));
      starts.push(start);
    }
    yield;
  }
  return {
    document: { ...document },
    length: length + words.length,
    terms: [...places.keys()],
    frequencies,
    words: Uint32Array.from(words),
    starts: Uint32Array.from(starts),
  };
}

function prepareNow(document: SearchDocument): PreparedDocument {
  const steps = prepare(document);
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
  }
}

type Match = { frequency: number; places: number[] };

/** Where the passage starts that has the most of the words looked for, the first of its equals. */
function passageStart(
  { words, starts, terms }: PreparedDocument,
  matches: readonly Match[],
): number | undefined {
  const wanted = new Map<number, number>();
  for (const [group, { places }] of matches.entries())
    for (const place of places) wanted.set(place, group);
  const hits: { at: number; group: number }[] = [];
  const within = new Map<number, number>();
  let first = 0;
  let best: number | undefined;
  let most = 0;
  for (let word = 0; word < words.length; word++) {
    const group = wanted.get(words[word] as number);
    if (group === undefined) continue;
    const at = starts[word] as number;
    hits.push({ at, group });
    within.set(group, (within.get(group) ?? 0) + 1);
    const end = at + (terms[words[word] as number] as string).length;
    for (let hit = hits[first]; hit && hit.at < Math.min(at, end - PASSAGE); hit = hits[++first]) {
      const left = (within.get(hit.group) as number) - 1;
      if (left) within.set(hit.group, left);
      else within.delete(hit.group);
    }
    if (within.size <= most) continue;
    most = within.size;
    best = (hits[first] as { at: number }).at;
    if (most === matches.length) break;
  }
  return best;
}

/**
 * Local plain-text index. Use one instance per account; callers own cache population,
 * permissions and persistence. add/update are strict and atomic; remove is idempotent.
 * Search uses AND, final-term prefix matching, title/body weights 3/1, BM25 k1=1.2,
 * b=0.75 and positive log1p IDF. Length is the unweighted word count. Prefix expansions
 * form one term group (combined tf, union df). Equal scores sort by opaque id (UTF-16).
 * The snippet shows the passage of the text that has the most of the words.
 */
export class SearchIndex {
  readonly #documents = new Map<string, PreparedDocument>();
  /** For each word, the documents that have it and its place in their `terms`. */
  readonly #postings = new Map<string, Map<string, number>>();
  #totalLength = 0;

  get size(): number {
    return this.#documents.size;
  }

  /** Find the words of a document that may be very long, waiting for `pause` between its parts. */
  static async prepare(
    document: SearchDocument,
    pause: () => Promise<void>,
  ): Promise<PreparedDocument> {
    const steps = prepare(document);
    for (;;) {
      const step = steps.next();
      if (step.done) return step.value;
      await pause();
    }
  }

  add(document: SearchDocument): void {
    this.addPrepared(prepareNow(document));
  }

  addPrepared(prepared: PreparedDocument): void {
    if (this.#documents.has(prepared.document.id)) {
      throw new SearchIndexError("duplicate-id", "Document already exists");
    }
    this.#insert(prepared);
  }

  update(document: SearchDocument): void {
    const prepared = prepareNow(document);
    if (!this.#documents.has(document.id)) {
      throw new SearchIndexError("not-found", "Document does not exist");
    }
    this.remove(document.id);
    this.#insert(prepared);
  }

  #insert(indexed: PreparedDocument): void {
    const id = indexed.document.id;
    this.#documents.set(id, indexed);
    this.#totalLength += indexed.length;
    for (const [place, term] of indexed.terms.entries()) {
      let posting = this.#postings.get(term);
      if (!posting) {
        posting = new Map();
        this.#postings.set(term, posting);
      }
      posting.set(id, place);
    }
  }

  remove(id: string): boolean {
    validateId(id);
    const indexed = this.#documents.get(id);
    if (!indexed) return false;
    for (const term of indexed.terms) {
      const posting = this.#postings.get(term) as Map<string, number>;
      posting.delete(id);
      if (posting.size === 0) this.#postings.delete(term);
    }
    this.#totalLength -= indexed.length;
    this.#documents.delete(id);
    return true;
  }

  search(query: string): SearchHit[] {
    const terms = queryTerms(query);
    if (terms.length === 0 || this.size === 0) return [];
    const groups = terms.map((queryTerm, index) => {
      const group = new Map<string, Match>();
      for (const [term, posting] of this.#postings) {
        if (index === terms.length - 1 ? term.startsWith(queryTerm) : term === queryTerm) {
          for (const [id, place] of posting) {
            const { frequencies } = this.#documents.get(id) as PreparedDocument;
            const match = group.get(id) ?? { frequency: 0, places: [] };
            match.frequency += frequencies[place] as number;
            match.places.push(place);
            group.set(id, match);
          }
        }
      }
      return group;
    });
    const hits: SearchHit[] = [];
    const first = groups[0] as Map<string, Match>;
    for (const id of first.keys()) {
      const matches = groups.flatMap((group) => group.get(id) ?? []);
      if (matches.length < groups.length) continue;
      const indexed = this.#documents.get(id) as PreparedDocument;
      let score = 0;
      for (const [position, group] of groups.entries()) {
        const tf = (matches[position] as Match).frequency;
        const idf = Math.log1p((this.size - group.size + 0.5) / (group.size + 0.5));
        const norm = 1.2 * (0.25 + 0.75 * (indexed.length / (this.#totalLength / this.size)));
        score += (idf * tf * 2.2) / (tf + norm);
      }
      const { body, title } = indexed.document;
      const at = passageStart(indexed, matches);
      hits.push({
        document: { ...indexed.document },
        score,
        // Made only when it is read: many searches show none, or those of the first few.
        get snippet() {
          return at === undefined
            ? createSnippet(body ? body.slice(0, OPENING).toWellFormed() : title, query)
            : createPassage(body, query, at);
        },
      });
    }
    return hits.sort((a, b) => b.score - a.score || (a.document.id < b.document.id ? -1 : 1));
  }

  /** Versioned JSON source data, with no trusted derived postings or statistics. */
  serialize(): string {
    return JSON.stringify({
      version: 1,
      documents: [...this.#documents.values()].map(({ document }) => document),
    });
  }

  static restore(json: string): SearchIndex {
    try {
      validateText(json);
      const value: unknown = JSON.parse(json);
      if (
        !record(value, ["version", "documents"]) ||
        value.version !== 1 ||
        !Array.isArray(value.documents)
      ) {
        throw new SearchIndexError("invalid-snapshot", "Unsupported search snapshot");
      }
      const index = new SearchIndex();
      for (const document of value.documents) index.add(document);
      return index;
    } catch {
      throw new SearchIndexError("invalid-snapshot", "Invalid search snapshot");
    }
  }
}
