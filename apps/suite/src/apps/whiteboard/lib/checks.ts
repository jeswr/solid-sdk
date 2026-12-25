// AUTHORED-BY Claude Opus 5.6
/** What others may have written in a board file is checked before it is used. */
export const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
export const isName = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= 256;
export const isPlace = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= 1e7;
/** Someone's web address, which their name is looked up from. */
export function isPerson(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 2000) return false;
  try {
    return /^https?:$/.test(new URL(value).protocol);
  } catch {
    return false;
  }
}
/** Where a board file keeps its votes. It is here so that comments and votes can share it. */
export const ROUNDS_KEY = "whiteboardVotes";
