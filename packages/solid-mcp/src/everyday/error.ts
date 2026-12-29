// AUTHORED-BY Claude Opus 5.6
/**
 * A message written for the assistant, saying what went wrong and what to do next. Unlike a
 * backend error it is composed here from fixed text and cleaned names, so it may be shown.
 */
export class EverydayToolError extends Error {
  override readonly name = "EverydayToolError";
}
