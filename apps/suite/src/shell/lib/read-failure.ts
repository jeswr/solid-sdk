// AUTHORED-BY Claude Opus 5.6
import { classifyError } from "@jeswr/suite-sdk/errors";

/** Said where the storage answered and refused: a lost connection is something else. */
export const NO_ACCESS = "You don't have access to this";
const NO_ANSWER = "Can't reach your storage";

/** Which `ErrorState` a failed read gets. */
export function readFailure(error: unknown): "forbidden" | "unreachable" {
  // A reader can wrap the storage's own answer, more than once.
  let cause = error;
  for (let depth = 0; depth < 8 && cause; depth++) {
    if (classifyError(cause) === "forbidden") return "forbidden";
    cause = cause instanceof Error ? cause.cause : undefined;
  }
  return "unreachable";
}
/** The same in one line, for a notice or a toast. */
export function readFailureText(error: unknown): string {
  return readFailure(error) === "forbidden" ? NO_ACCESS : NO_ANSWER;
}
