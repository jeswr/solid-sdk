// AUTHORED-BY Codex GPT-6.1-Sol
/** Adapter contracts and host ports. */

export {
  createOwnerOnlyDestinationChecks,
  createOwnerOnlyDestinationVerifier,
} from "@jeswr/pod-access";
/** Recognise a dropped export file, and open one file of a dropped ZIP. */
export { openArchiveMember } from "./core/archive-member.js";
/** Shared source-run limits and typed partial-run budget failures. */
export { DEFAULT_RUN_LIMITS, RunBudgetExceededError, type RunLimits } from "./core/budget.js";
export * from "./core/connections-store.js";
/** Typed connector failures. */
export * from "./core/errors.js";
/** File import contract and runner. */
export * from "./core/file-import.js";
/** What a file holds, before any of it is added. */
export * from "./core/file-preview.js";
export * from "./core/health.js";
/** API import runner and reports. */
export * from "./core/import-runner.js";
/** Opt-in two-way sync contracts, host ports and runner. */
export type { RecordCounts, StoredRecordOptions } from "./core/import-session.js";
/** Fetch-backed Pod writer factory. */
export * from "./core/pod-writer.js";
export {
  createSessionPrivateDestinationChecks,
  createSessionPrivateDestinationVerifier,
} from "./core/private-destination.js";
/** Remove what a demo run wrote, and nothing else. */
export {
  holdsSampleData,
  removeSampleData,
  type SampleDocument,
  type SampleRemoval,
} from "./core/sample-data.js";
export * from "./core/scheduler.js";
export * from "./core/state.js";
export * from "./core/state-store.js";
/** Conditional storage-client-backed Pod writer. */
export {
  createStoragePodWriter,
  createWacImportStorage,
  type StoragePodWriterOptions,
} from "./core/storage-pod-writer.js";
/** What a replacement would drop, for the host's question. */
export type { ReplacementChoice, ReplacementLoss } from "./core/stored-records.js";
export * from "./core/sync/index.js";
export * from "./core/types.js";
export * from "./detect/index.js";
/** How to get each export file from its service. */
export * from "./export-guides.js";
/** File adapter registry. */
export * from "./file-adapters.js";
/** Catalog and host-injected configuration. */
export * from "./registry.js";
