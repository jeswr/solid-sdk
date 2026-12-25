// AUTHORED-BY GPT-6.3 Astra
/** A receipt describes a write or an intent. Never persist bodies, permissions or sessions. */
export interface MoveRow {
  sourceUrl: string;
  targetUrl: string;
  stage:
    | "creating"
    | "locking"
    | "locked"
    | "copying"
    | "copied"
    | "sharing"
    | "shared"
    | "verified";
  acl?: string;
  aclEtag?: string;
  etag?: string;
  sourceVersion?: string;
  hash?: string;
  contentType?: string;
  /** False on a replacement for which the person chose to keep the target rules. */
  pending?: boolean;
}
export interface MoveJournal {
  previous: ReadonlyMap<string, MoveRow>;
  put(row: MoveRow): Promise<void>;
}
