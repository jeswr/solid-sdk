// AUTHORED-BY Claude Opus 5.5
/**
 * 06-tasks §5.7: assigning a task to someone else sends an LDN `as:Announce` to their inbox
 * (actor = the assigner, object = the task, target = the tracker, summary "{name} assigned you
 * '{title}'") through the SDK notify API. Delivery is best effort: the assignment itself is
 * already saved, and a recipient without an inbox simply is not notified.
 *
 * Inbox discovery and the POST go to the assignee's site, outside the user's pod, so they use
 * the session's credential-free `publicFetch` (as profile reads do): LDN inboxes accept
 * public appends, and no session token reaches another origin. Sessions without one never
 * announce.
 *
 * Discovery and delivery deliberately share that one fetch (sst-pbcm review). An authenticated
 * delivery leg would send the session's access token and a DPoP proof to whatever inbox the
 * recipient's profile names, on any origin, for no gain on servers whose inboxes accept public
 * appends; the recipient cannot trust the `as:actor` of an unauthenticated notice either way.
 * The SDK client keeps its SSRF guards (HTTPS only, no redirects, bounded bodies and time) on
 * both legs.
 */
import {
  assignmentAnnounce,
  type CreateNotifyOptions,
  createNotify,
  type Notify,
} from "@jeswr/pod-access/notify";
import type { PodSession } from "@/lib/session/types";

export type AnnounceSession = Pick<PodSession, "webId" | "displayName" | "mode" | "storageUrl"> & {
  readonly publicFetch?: typeof fetch;
};

/** In-browser demo pods have no reachable inboxes (`caps.notifyAgents` false). */
export function canAnnounce(
  session: Pick<AnnounceSession, "mode" | "publicFetch"> | undefined,
): boolean {
  return session !== undefined && session.mode !== "demo" && session.publicFetch !== undefined;
}

export async function announceAssignment(
  session: AnnounceSession,
  assignment: { assignee: string | undefined; task: string; tracker: string; title: string },
  notifier: (options: CreateNotifyOptions) => Notify = createNotify,
): Promise<boolean> {
  const { assignee } = assignment;
  const { publicFetch } = session;
  if (!assignee || assignee === session.webId || !publicFetch || !canAnnounce(session))
    return false;
  try {
    const notify = notifier({
      webId: session.webId,
      fetch: publicFetch,
      ownStorageRoots: [session.storageUrl],
    });
    const result = await notify(assignee, {
      ...assignmentAnnounce(
        assignment.task,
        assignment.tracker,
        session.displayName || "Someone",
        assignment.title || "Untitled",
      ),
      actor: session.webId,
    });
    return result.delivered;
  } catch {
    return false;
  }
}
