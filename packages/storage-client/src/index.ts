// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Sonnet 5.5
// AUTHORED-BY Claude Opus 5.5
/** @jeswr/storage-client: one storage interface over Solid and LWS (ADR-003). */
export { isAuxiliaryResource } from "./auxiliary.js";
export { createPodClient } from "./client.js";
export {
  type ProblemDetails,
  StorageError,
  type StorageErrorCode,
  type StorageErrorInit,
  toStorageError,
} from "./errors.js";
export { displayNameOf } from "./helpers.js";
export { type WacAllowView, wacAllowOf, wacAllowView } from "./http.js";
export type * from "./types.js";
