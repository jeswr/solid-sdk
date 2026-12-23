// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
import { PrivateContainerError } from "@/lib/private-container-error";
import { MailError, OwnerAddressLimitError } from "../model";
import { SearchQueryError } from "../search";
export class MailFileError extends Error {
  readonly code = "unsupported-file";
  constructor(message = "Choose an .mbox, .mbx or Takeout .zip mailbox export.") {
    super(message);
    this.name = "MailFileError";
  }
}
export function mailErrorMessage(error: unknown): string {
  if (
    error instanceof SearchQueryError ||
    error instanceof MailFileError ||
    error instanceof OwnerAddressLimitError ||
    error instanceof PrivateContainerError
  )
    return error.message;
  if (error instanceof RangeError && error.message === "Mail message exceeds import limit")
    return "This message exceeds the 25 MiB import limit and was skipped.";
  if (error instanceof MailError)
    return {
      "not-found": "This item isn't here any more",
      forbidden: "You don't have access to this",
      conflict: "This mail changed elsewhere. Refresh and try again.",
      "no-validator": "This storage can't safely update mail. Refresh and try again.",
      http: "Can't reach your storage. Try again.",
    }[error.code];
  if (error instanceof TypeError) return error.message;
  return "Couldn't finish the mail operation. Try again.";
}
export function isMissing(error: unknown): boolean {
  return typeof error === "object" && error !== null && "status" in error && error.status === 404;
}
