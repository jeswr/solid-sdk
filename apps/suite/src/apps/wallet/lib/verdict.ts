// AUTHORED-BY Claude Opus 5.6
import type { CredentialCheck } from "@jeswr/solid-wallet";

/** What a credential check means for its owner. Only a complete, passing check is `good`. */
export interface Verdict {
  tone: "good" | "bad" | "unknown";
  title: string;
  body: string;
  /** A few words for the card in the list. */
  brief: string;
}
const VERDICTS: Record<CredentialCheck["state"], Verdict> = {
  verified: {
    tone: "good",
    title: "Signed by its issuer, unchanged and in date",
    body: "Wallet checked the signature just now.",
    brief: "Signature checked",
  },
  invalid: {
    tone: "bad",
    title: "The signature doesn't match",
    body: "It was changed after it was signed, or it isn't from the issuer it names. Ask the issuer for a new copy.",
    brief: "Signature doesn't match",
  },
  expired: {
    tone: "bad",
    title: "This credential has expired",
    body: "Its end date has passed. Ask the issuer for a new one.",
    brief: "Expired",
  },
  revoked: {
    tone: "bad",
    title: "The issuer has cancelled this credential",
    body: "It no longer counts, even though its dates may still be good.",
    brief: "Cancelled by its issuer",
  },
  suspended: {
    tone: "bad",
    title: "The issuer has put this credential on hold",
    body: "Ask the issuer why, or check again later.",
    brief: "On hold",
  },
  "not-yet-valid": {
    tone: "bad",
    title: "This credential hasn't started yet",
    body: "Its start date is still ahead.",
    brief: "Not started yet",
  },
  unknown: {
    tone: "unknown",
    title: "Couldn't check this credential",
    body: "So Wallet can't say whether it is genuine.",
    brief: "Couldn't be checked",
  },
};
export const verdict = (state: CredentialCheck["state"]): Verdict => VERDICTS[state];
