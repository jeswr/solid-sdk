// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
export const SEARCH_FIELDS = [
  "text",
  "from",
  "to",
  "subject",
  "has",
  "is",
  "in",
  "label",
  "before",
  "after",
] as const;
export type SearchField = (typeof SEARCH_FIELDS)[number];

export interface SearchTerm {
  readonly type: "term";
  readonly field: SearchField;
  readonly value: string;
}

export type SearchClause = SearchTerm | { readonly type: "not"; readonly term: SearchTerm };

/** Canonical OR of AND groups; a sole empty AND represents an empty query. */
export interface SearchQuery {
  readonly type: "or";
  readonly clauses: readonly {
    readonly type: "and";
    readonly terms: readonly SearchClause[];
  }[];
}

/** Text supplied by the data layer; no RDF, address resolution or body loading. */
export interface MessageSummary {
  readonly from: string;
  readonly to: readonly string[];
  readonly subject: string;
  readonly body: string;
  /** The names of its folders and labels, for `in:` and `label:`. */
  readonly folders: readonly string[];
  readonly hasAttachment: boolean;
  readonly unread: boolean;
  readonly starred: boolean;
  /** Integer Unix milliseconds in UTC years 0001–9999. */
  readonly dateSent: number;
}
