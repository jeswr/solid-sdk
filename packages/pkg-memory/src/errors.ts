// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
/** The blank-node label cannot be emitted as a Turtle/TriG BLANK_NODE_LABEL. */
export class UnsupportedBlankNodeLabelError extends TypeError {
  constructor() {
    super("Unsupported blank-node label");
    this.name = "UnsupportedBlankNodeLabelError";
  }
}

/**
 * The literal's datatype is outside the supported RDFlib parity contract. The
 * rejected datatype IRI is input-controlled, so it is never carried on the error.
 */
export class UnsupportedLiteralDatatypeError extends TypeError {
  constructor() {
    super("Unsupported literal datatype");
    this.name = "UnsupportedLiteralDatatypeError";
  }
}

/**
 * The literal contains a Python line separator excluded from the parity contract.
 * `codePoint` is always one of the eight rejected separators, never other input.
 */
export class UnsupportedLiteralCharacterError extends TypeError {
  constructor(readonly codePoint: number) {
    super("Unsupported literal line separator");
    this.name = "UnsupportedLiteralCharacterError";
  }
}

/**
 * A supported scalar datatype has a noncanonical or invalid lexical form. `datatype`
 * is always one of the package's own scalar datatype IRIs, never the rejected value.
 */
export class UnsupportedLiteralLexicalFormError extends TypeError {
  constructor(readonly datatype: string) {
    super("Unsupported literal lexical form");
    this.name = "UnsupportedLiteralLexicalFormError";
  }
}

/**
 * More than MAX_CLASSIFIED_NANOPUBLICATIONS heads in one parse, build or classification,
 * refused before any graph is read. Match on the class or `code`, not the message
 * (sst-b0ch M4).
 */
export class TooManyNanopublicationsError extends Error {
  readonly code = "too-many-nanopublications";
  constructor() {
    super("Too many nanopublications");
    this.name = "TooManyNanopublicationsError";
  }
}
