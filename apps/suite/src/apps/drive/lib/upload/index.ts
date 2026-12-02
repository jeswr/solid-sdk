// AUTHORED-BY Codex GPT-6.1-Sol
export { MAX_UPLOAD_CHUNKS, planChunks } from "./chunks";
export { LARGE_UPLOAD_BYTES, LARGE_UPLOAD_WARNING, largeUploadWarning } from "./limits";
export { encodeUploadPath, keepBothName, normalizeUploadName, suffixedName } from "./names";
export { planUploads } from "./planner";
export { diffFolderTree } from "./tree";
export type {
  ConflictPolicy,
  DroppedEntry,
  ExistingEntry,
  FolderChange,
  PlannedFile,
  UploadChunk,
  UploadKind,
  UploadPath,
  UploadPlan,
  UploadPlanInput,
} from "./types";
export { UploadPlanningError, type UploadPlanningErrorCode } from "./validation";
