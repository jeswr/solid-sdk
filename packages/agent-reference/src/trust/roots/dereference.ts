// AUTHORED-BY Claude Opus 5.6 (sst-ans.338)
/** The one way from a lookup to the outside. `fetch.ts` implements it, and so do the fixtures. */
import type { Iri } from "../../core/types.js";

/**
 * Why a lookup could not be made, which says nothing about the party. `limited`: this gate has made
 * as many fetches as it may. `down`: anything else, an address that may not be fetched included.
 */
export type NotMade = "down" | "limited";

export class LookupNotMade extends Error {
  constructor(readonly why: NotMade) {
    super(`the lookup could not be made: ${why}`);
  }
}

export interface FetchedDocument {
  readonly body: string;
  readonly mediaType: string;
}

/** Each method throws `LookupNotMade` when it cannot get an answer. */
export interface Dereference {
  /** The document at an HTTPS address, or undefined when its host says there is none. */
  document(address: string): Promise<FetchedDocument | undefined>;
  /**
   * What `issuer` has signed that bears on `party`: an answer about it, or a delegation to whoever
   * answers. An empty list means that the issuer itself says it has nothing.
   */
  replies(issuer: Iri, party: Iri): Promise<readonly string[]>;
}

export interface Dereferencer {
  /** One lookup, for whoever the message says it is from. It has one deadline for all fetches. */
  begin(sender: Iri): Dereference;
}
