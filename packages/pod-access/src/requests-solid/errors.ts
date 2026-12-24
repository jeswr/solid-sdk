// AUTHORED-BY Codex GPT-6.1-Sol
/** Unknown/mixed models or an ACP dialect/shape the roles layer cannot safely write. */
export class UnsupportedAccessModelError extends Error {
  constructor(readonly model: "acp" | "unknown") {
    super(`Cannot materialise access requests on an ${model} access model`);
    this.name = "UnsupportedAccessModelError";
  }
}

/** Something this approval would share is not at its address any more. Nothing was written. */
export class RequestTargetMissingError extends Error {
  constructor(readonly target: string) {
    super(`${target} no longer exists, so it can't be shared`);
    this.name = "RequestTargetMissingError";
  }
}

/** The decision no longer grants exactly the scope shown on the consent screen. */
export class DecisionPreviewConflictError extends Error {
  constructor() {
    super("The decision differs from its preview; review the updated targets and roles first");
    this.name = "DecisionPreviewConflictError";
  }
}

/** The owner withdrew this approval (its records say so), so finishing it would re-grant access. */
export class ApprovalRevokedError extends Error {
  constructor() {
    super(
      "This approval was revoked after it was recorded, so it will not be finished. Deny the request to clear it, then ask for a new one if you still want to share",
    );
    this.name = "ApprovalRevokedError";
  }
}

/** Editing this would let the requester change who the owner is, or who may open their things. */
export class RequestControlDocumentError extends Error {
  constructor(readonly target: string) {
    super(`${target} controls who has access, so editing it can't be approved from a request`);
    this.name = "RequestControlDocumentError";
  }
}

/** The request names files and kinds of data together without saying which it means. */
export class MixedRequestError extends Error {
  constructor() {
    super("This request asks for files and kinds of data at once, so it can't be approved");
    this.name = "MixedRequestError";
  }
}
