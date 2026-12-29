// AUTHORED-BY Claude Fable 5.2
/** Above this size a single-request upload is likely to be cut off (04-drive §4.1.6). */
export const LARGE_UPLOAD_BYTES = 100 * 1024 * 1024;
export const LARGE_UPLOAD_WARNING = "Large uploads may fail on this storage";

/** The warning for a file this size, unless the storage can resume an interrupted upload. */
export function largeUploadWarning(size: number, resumable = false): string | undefined {
  return !resumable && size > LARGE_UPLOAD_BYTES ? LARGE_UPLOAD_WARNING : undefined;
}
