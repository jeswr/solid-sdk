// AUTHORED-BY GPT-6.3 Astra
import type { SuiteAccount } from "@/shell/session/types";
import { draftHandoff } from "./draft-handoff";
import type { PodSession } from "./session/types";

type Owner = Pick<PodSession, "mode" | "webId" | "storageUrl" | "active"> & { accountId?: string };
type Suggestion =
  | { name: string; description: string; people?: string }
  | { title: string; description: string };
type Form = "event" | "task";

// Each app mounts its own PodSession. Only the signed-in account spans the navigation.
const ownerOf = ({ mode, webId, storageUrl, accountId }: Owner) =>
  JSON.stringify([mode, webId, storageUrl, accountId]);
const drafts = draftHandoff<Suggestion, string>();
export const MAIL_PARAM = "fromMail";
const request = (form: Form, id: string) =>
  new URLSearchParams({
    ...(form === "task" && { create: "task" }),
    [MAIL_PARAM]: id,
  }).toString();

/** Even the subject and the link back may identify the sender. */
export function mailDraftLink(session: Owner, fields: Suggestion): string {
  const form = "name" in fields ? "event" : "task";
  const path = form === "event" ? "/calendar/e/new" : "/tasks/inbox";
  if (session.active?.() === false) return path;
  const id = drafts.give(ownerOf(session), fields);
  return `${path}?${request(form, id)}`;
}

/** Read once into the form, then clear on commit. A render may be repeated or abandoned.
 * Never mix private fields with a changed link, for example one with another guest. */
export function readMailDraft(session: Owner, form: Form, params: URLSearchParams) {
  const id = params.get(MAIL_PARAM);
  if (!id || session.active?.() === false || params.toString() !== request(form, id)) return;
  const owner = ownerOf(session);
  const suggestion = drafts.read(owner, id);
  if (!suggestion || "name" in suggestion !== (form === "event")) return;
  const fields: Pick<URLSearchParams, "get" | "getAll" | "has"> = new URLSearchParams(suggestion);
  return { fields, clear: () => drafts.clear(owner, id) };
}

export function forgetMailDraft({ kind, webId, storageUrl, id }: SuiteAccount) {
  drafts.clear(
    ownerOf({ mode: kind, webId, storageUrl, ...(kind === "solid" && { accountId: id }) }),
  );
}
