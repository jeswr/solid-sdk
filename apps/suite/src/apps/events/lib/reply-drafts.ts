// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6
import { RSVP_RESPONSE, type RsvpData } from "@jeswr/solid-events";

/** The controls as typed. None of these values says a reply has been sent. */
export interface ReplyDraft {
  response: RsvpData["response"];
  scope: "every" | "one";
  name: string;
  extra: string;
  comment: string;
  /** Remember the typed name. Permission to share it is never persisted. */
  sharedName?: string;
}
export type ReplyDrafts = Map<string | undefined, ReplyDraft>;

/** A form in this tab, separate from the confirmed receipts in local storage. The account's
 * form prefix also makes sign-out warn before discarding the work. */
export const replyDraftKey = (webId: string | undefined, url: string) =>
  `events:form:${webId ?? "anonymous"}\0reply\0${url}`;

export function readReplyDrafts(key: string) {
  try {
    const { guestKey, rows } = JSON.parse(sessionStorage.getItem(key) ?? "null");
    if (typeof guestKey !== "string" || !guestKey || !Array.isArray(rows)) return undefined;
    const drafts: ReplyDrafts = new Map();
    for (const [day, draft] of rows) {
      if (
        (day !== null && (typeof day !== "string" || !/^\d{4}-\d\d-\d\d$/.test(day))) ||
        !Object.values(RSVP_RESPONSE).includes(draft.response) ||
        !["every", "one"].includes(draft.scope) ||
        (draft.sharedName !== undefined && typeof draft.sharedName !== "string") ||
        ![draft.name, draft.extra, draft.comment].every((field) => typeof field === "string")
      )
        return undefined;
      drafts.set(day ?? undefined, draft);
    }
    return { guestKey, drafts };
  } catch {
    return undefined;
  }
}

export function keepReplyDrafts(key: string, guestKey: string, drafts: ReplyDrafts): boolean {
  try {
    if (drafts.size) sessionStorage.setItem(key, JSON.stringify({ guestKey, rows: [...drafts] }));
    else sessionStorage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}
