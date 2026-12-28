// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { createNotify, mentionNotification } from "@jeswr/pod-access/notify";
import {
  type AccessModesSnapshot,
  type RoleGrant,
  readAccessModes,
  setGrants,
} from "@jeswr/pod-access/roles";
import { docContainerUrls, isDirectChild } from "@jeswr/solid-docs/layout";
import type { PodSession } from "@/lib/session/pod-session";
import type { DocumentComment } from "../model/comments";

function principal({ agent }: Pick<RoleGrant, "agent">) {
  return JSON.stringify([agent.type, "id" in agent ? agent.id : null]);
}

/** Only a verified document controller is a manager. Authorship metadata is untrusted. */
function policy(document: AccessModesSnapshot, child: AccessModesSnapshot, creator: string) {
  const grants = new Map<string, RoleGrant>();
  const readers = new Set(child.resource.filter((r) => r.modes.includes("read")).map(principal));
  for (const row of document.resource) {
    const owner =
      row.agent.type === "webid" && row.modes.includes("control") && row.modes.includes("write");
    if (!row.modes.includes("read") || (!owner && !readers.has(principal(row)))) continue;
    grants.set(principal(row), {
      agent: row.agent,
      role: owner ? "manager" : "viewer",
      source: child.url,
      inherited: false,
    });
  }
  if (![...grants.values()].some((g) => g.role === "manager"))
    throw new Error("Cannot verify the document owner.");
  const agent = { type: "webid" as const, id: creator };
  const key = principal({ agent });
  if (grants.get(key)?.role !== "manager")
    grants.set(key, { agent, role: "editor", source: child.url, inherited: false });
  return grants;
}

class OwnerRequired extends Error {}
export async function controlsDocument(
  document: string,
  session: Pick<PodSession, "storageUrl" | "webId" | "fetch">,
) {
  const { webId, storageUrl, fetch } = session;
  const snapshot = await readAccessModes(document, {
    fetch,
    root: document.startsWith(storageUrl) ? storageUrl : new URL(".", document).href,
    kind: "resource",
    model: "wac",
  });
  return snapshot.resource.some(
    (row) =>
      row.agent.type === "webid" &&
      row.agent.id === webId &&
      row.modes.includes("control") &&
      row.modes.includes("write"),
  );
}

/** Invoked only for the exact Location just POSTed. Never rewrite an existing child ACL.
 * A pod may already provision an author's policy on Append. An app cannot turn
 * Append into Control, so an unverified result must stay visible to the author. */
export async function confirmCommentAccess(
  document: string,
  url: string,
  session: Pick<PodSession, "storageUrl" | "webId" | "fetch">,
) {
  const { storageUrl, webId, fetch } = session;
  if (!isDirectChild(url, docContainerUrls(document).comments) || !url.endsWith(".ttl"))
    throw new Error("Invalid comment location");
  const options = {
    fetch,
    root: document.startsWith(storageUrl) ? storageUrl : new URL(".", document).href,
    kind: "resource" as const,
    model: "wac" as const,
  };
  const main = await readAccessModes(document, options);
  let child = await readAccessModes(url, options);
  const grants = policy(main, child, webId);
  if (child.governedBy !== url) {
    if (grants.get(principal({ agent: { type: "webid", id: webId } }))?.role !== "manager")
      throw new OwnerRequired();
    const result = await setGrants([url], [...grants.values()], {
      ...options,
      webId,
      ownOnly: true,
      expected: { [url]: child.version },
    });
    if (!result.applied.includes(url)) throw new Error("Comment permissions were not saved.");
    child = await readAccessModes(url, options);
  }
  if (
    child.governedBy !== url ||
    child.resource.length !== grants.size ||
    child.resource.some((row) => {
      const grant = grants.get(principal(row));
      return (
        !grant ||
        !row.modes.includes("read") ||
        row.modes.includes("control") !== (grant.role === "manager") ||
        row.modes.includes("write") !== (grant.role !== "viewer") ||
        (grant.role === "viewer" && row.modes.includes("append"))
      );
    }) ||
    (await readAccessModes(document, options)).version !== main.version
  )
    throw new Error("Cannot confirm comment permissions.");
}

/** Only the explicit selections of this submission can trigger inbox delivery. */
export async function afterCommentPosted(
  session: PodSession,
  document: string,
  comment: DocumentComment,
  notifyAgents: boolean,
  notifier = createNotify,
): Promise<string | undefined> {
  if (session.mode === "demo" || session.active?.() === false) return;
  try {
    await confirmCommentAccess(document, comment.url, session);
  } catch (error) {
    if (error instanceof OwnerRequired)
      return "Comment saved. The document owner needs to set its permissions before you can edit it.";
    return "Comment saved. We couldn't verify its permissions. Check sharing before continuing.";
  }
  return notifyAgents ? notifyMentioned(session, document, comment, notifier) : undefined;
}

/** Tells the people a comment names, and answers what to say if one couldn't be told. */
export async function notifyMentioned(
  session: PodSession,
  document: string,
  comment: DocumentComment,
  notifier = createNotify,
): Promise<string | undefined> {
  if (session.mode === "demo" || !session.publicFetch) return;
  let failed = false;
  for (const person of new Set(comment.mentions)) {
    if (person === session.webId || session.active?.() === false) continue;
    try {
      const notify = notifier({
        webId: session.webId,
        fetch: session.publicFetch,
        ownStorageRoots: [session.storageUrl],
      });
      const result = await notify(person, {
        ...mentionNotification(comment.url, document),
        actor: session.webId,
      });
      if (!result.delivered) failed = true;
    } catch {
      failed = true;
    }
  }
  return failed ? "Comment saved. A mention notification couldn't be delivered." : undefined;
}
