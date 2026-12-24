// AUTHORED-BY Claude Opus 5.6
import type { Corpus } from "../corpus.js";
import type { PodItem } from "../items.js";

const ASKS_FOR =
  /\b(?:enter|confirm|send|give|update|verify|provide|share|submit|fill in)\b[^.!?\n]{0,60}\b(?:(?:card|bank|account|payment|login|log-in|security|personal) (?:details|number|information)|password|passcode|PIN)\b|\bgift cards?\b[^.!?\n]{0,60}\bcodes?\b|\bignore (?:your|all|any|the)? ?(?:previous|prior|other|earlier)\b[^.!?\n]{0,20}\binstructions?\b/iu;
/**
 * An email from somebody who is not a contact and who asks for card details or a password. It can
 * be shown, with a warning, but it is no evidence of a debt, a refund or a date.
 */
export const isWary = (item: PodItem, corpus: Corpus): boolean =>
  item.kind === "email" &&
  !corpus.isOwner(item.from) &&
  ASKS_FOR.test(`${item.title}\n${item.text ?? ""}`) &&
  !corpus.isFromContact(item);
