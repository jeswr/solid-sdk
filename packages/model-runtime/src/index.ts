// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 4.8
// AUTHORED-BY Claude Opus 5.5
/**
 * `@jeswr/model-runtime` — the ONE audited generic runtime for the
 * federation-codegen pipeline. It interprets a JSON shape-manifest to parse /
 * validate / read / write RDF over `@rdfjs/wrapper`, carrying the full guard
 * inventory the six hand-written `@jeswr` data-model packages (solid-bookmark,
 * solid-task-model, solid-drawing, solid-chat-interop, solid-memory,
 * solid-health-diary) each duplicated.
 *
 * **Data, not code (design §7.1).** A generated model is a fixed-template shim
 * that inlines a pure-data manifest and calls {@link defineModel}. All behaviour —
 * every guard, every accessor — lives here and is audited once. The manifest is
 * validated FAIL-CLOSED before interpretation ({@link validateManifest}); it may
 * never carry executable, regex-source, template, or path-expression content.
 *
 * securityCritical: this package is the shared interpreter of federation-sourced
 * schemas for every domain; it is the highest-consequence package in the design.
 *
 * @packageDocumentation
 */

export { compareTerms, type OrderKind, orderKind } from "./compare.js";
export {
  compareExactDecimals,
  type DatatypeMapper,
  type DecimalMapping,
  EXACT_DECIMAL_MAX_LENGTH,
  exactDecimalMapper,
  exactDecimalWithinBounds,
  expandDatatype,
  fieldLiteralMapper,
  iriMapper,
  isExactDecimalLexical,
  isExactIntegerLexical,
  isKnownDatatype,
  isXsdDate,
  isXsdDateTime,
  isXsdDateTimeStamp,
  isXsdDuration,
  type JsType,
  literalMapper,
  readLiteral,
  VALIDATED_DATATYPES,
  XSD,
} from "./datatypes.js";
export {
  httpIriOrUndefined,
  isHttpIri,
  isSafeAbsoluteIri,
  isTimeOfDay,
  isTurtlePrefixName,
  isUpperAlpha3,
  matchesStringPattern,
  type StringPattern,
  sanitizeText,
  subjectIri,
  tryRead,
} from "./guards.js";
export {
  COMPARISON_RELATIONS,
  type ComparisonRelation,
  type ConstraintSeverity,
  type ConstraintTerm,
  comparisonProblem,
  constraintTerm,
  type EntityInvariant,
  type HasValueConstraint,
  type InvariantExpression,
  LIST_OPERATORS,
  MAX_FIELD_ATOMS,
  type ValueTest,
  validateConstraintTerm,
  validateValueTest,
} from "./invariants.js";
export {
  type AnyManifestEntity,
  type CompositeManifestEntity,
  isCompositeEntity,
  MANIFEST_VERSION,
  MAX_ORDERED_ITEMS,
  type ManifestEntity,
  ManifestError,
  type ManifestField,
  type ManifestFieldGuards,
  type ManifestNode,
  type ManifestOrdered,
  type ManifestScalar,
  type ModelManifest,
  RUNTIME_MAJOR,
  validateManifest,
} from "./manifest.js";
export {
  applyScalarGuards,
  type ClassWalkBudget,
  type DefineModelOptions,
  defineModel,
  type EntityData,
  type EntityWrapper,
  type EntityWrapperConstructor,
  hasDatasetClassForSchema as hasDatasetClass,
  type LinkOrText,
  MigrationError,
  type Model,
  type ModelEntity,
  resetOrderedField,
} from "./model.js";
export {
  createParseScope,
  type ParseOptions,
  type ParseScope,
  type ParseScopeOptions,
} from "./parse-scope.js";
export { assertSerializedQuads, assertWritableQuads } from "./rdf.js";
