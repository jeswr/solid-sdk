// AUTHORED-BY Codex GPT-6.1-Sol
/** Pod Manager's UI error adapter; discovery, serialization and delivery live in the SDK. */
import { createNotify, type NotificationDraft } from "@jeswr/pod-access/notify";
import {
  InvalidTargetError,
  NoInboxError,
  NotificationSendError,
  ProfileUnreadableError,
} from "./errors.js";

export type ActivityType = NotificationDraft["type"];
export interface SendNotificationArgs {
  recipientWebId: string;
  actorWebId: string;
  /** The sender's storages: an inbox inside one is refused, whoever's profile names it. */
  ownStorageRoots: readonly string[];
  type?: ActivityType;
  object?: string;
  target?: string;
  summary?: string;
  content?: string;
  provenance?: NotificationDraft["provenance"];
}

export async function sendNotification(
  args: SendNotificationArgs,
  fetchImpl?: typeof fetch,
): Promise<{ inbox: string }> {
  const draft: NotificationDraft = {
    type: args.type ?? "Announce",
    object: args.object,
    target: args.target,
    summary: args.summary?.trim() || undefined,
    content: args.content?.trim() || undefined,
    provenance: args.provenance,
  };
  // Both the configured WebID and activity actor come from the session.
  const result = await createNotify({
    webId: args.actorWebId,
    fetch: fetchImpl ?? globalThis.fetch,
    ownStorageRoots: args.ownStorageRoots,
  })(args.recipientWebId, {
    ...draft,
    actor: args.actorWebId,
  });
  if (result.delivered && result.inbox) return { inbox: result.inbox };
  if (result.reason === "profile-unreadable")
    throw new ProfileUnreadableError(args.recipientWebId, result.status);
  if (result.reason === "no-inbox" || result.reason === "lws-no-ldn") {
    throw new NoInboxError(args.recipientWebId);
  }
  if (result.reason === "invalid-target")
    throw new InvalidTargetError(result.inbox ?? args.recipientWebId, "blocked-host");
  throw new NotificationSendError(result.inbox ?? args.recipientWebId, result.status ?? 0);
}
