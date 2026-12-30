// AUTHORED-BY Claude Opus 5.6
const spec = "https://answerableagents.org/ns/spec/";

export interface ClauseDocument {
  /** File name in docs/specs/agent, without its extension. The clause file has the same name. */
  name: string;
  /** The version of the specification that the clauses belong to. */
  iri: string;
  /**
   * True when answerable-profiles.ttl describes that version. Otherwise the clause file
   * describes it.
   */
  published: boolean;
  /** True until the clause file exists. A document that is not pending must have its file. */
  pending?: true;
}

const layer = (name: string, id: string, version: string): ClauseDocument => ({
  name,
  iri: `${spec}layer/${id}/${version}`,
  published: true,
});
const draft = (name: string, version: string): ClauseDocument => ({
  name,
  iri: `${spec}${name.replace(/^\d+[a-z]?-/, "")}/${version}`,
  published: false,
});

/** The documents with numbered clauses, apart from the two that answerable-clauses.ttl holds. */
export const clauseDocuments: readonly ClauseDocument[] = [
  draft("02-reference-architecture", "0.6"),
  draft("03-derived-data", "0.5"),
  draft("04-unstructured-content", "0.5"),
  draft("05-model-and-wire", "0.1"),
  layer("10-transport", "transport", "0.5"),
  layer("11-data-access", "data-access", "0.5"),
  layer("12-identity", "identity", "0.5"),
  layer("13-shared-meaning", "meaning", "0.5"),
  { ...layer("14-delegated-authority", "authority", "0.5"), pending: true },
  { ...layer("15-authenticity", "authenticity", "0.5"), pending: true },
  { ...layer("16-trust-framework", "trust", "0.5"), pending: true },
  { ...layer("16b-reliance", "reliance", "0.5"), pending: true },
  { ...layer("17-usage-control", "usage-control", "0.5"), pending: true },
  { ...layer("18-commitments", "commitments", "0.6"), pending: true },
  { ...layer("19-accountability", "accountability", "0.6"), pending: true },
  { ...draft("20-baseline", "0.5"), pending: true },
  { ...draft("21-trust-roots", "0.1"), pending: true },
  { ...draft("30-profile-mortgage", "0.5"), pending: true },
  { ...draft("40-conformance", "0.5"), pending: true },
];

/** These two have their clauses in answerable-clauses.ttl, which check-formal.mjs checks. */
export const coreDocuments = ["01-core", "06-decision-semantics"] as const;
