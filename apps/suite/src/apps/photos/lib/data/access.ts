// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
import { type AgentRef, readGrants, removeGrant } from "@jeswr/pod-access/roles";
import type { PodSession } from "@/lib/session/pod-session";
import { refusalOf, wacView } from "@/lib/wac-view";

/** Someone other than the owner who can open a file: a person, a group, or anyone at all. */
export type Principal = Extract<AgentRef, { type: "webid" | "group" | "public" }>;
export type AccessSession = Pick<PodSession, "fetch" | "webId" | "storageUrl" | "mode">;

export const keyOf = (principal: Principal) =>
  principal.type === "public" ? "public" : `${principal.type} ${principal.id}`;
export function has(list: readonly Principal[], principal: Principal): boolean {
  const key = keyOf(principal);
  return list.some((item) => keyOf(item) === key);
}
export function union(...lists: (readonly Principal[])[]): Principal[] {
  return [...new Map(lists.flat().map((item) => [keyOf(item), item])).values()];
}
/** Rules are read and written as WAC; on a pod with ACP the view translates them. */
const rules = (session: AccessSession) => wacView(session.fetch, session.storageUrl);
const options = (session: AccessSession) => ({
  fetch: rules(session),
  root: session.storageUrl,
  model: "wac" as const,
  kind: "resource" as const,
});

/** Whether Photos has no part in who can open a file: it is gone, or its rules can't be read here. */
async function outsideWac(session: AccessSession, url: string): Promise<boolean> {
  const head = await rules(session)(url, { method: "HEAD", redirect: "error", cache: "no-store" });
  if (head.status === 404 || head.status === 410) return true;
  if (!head.ok) return false;
  const links = head.headers.get("link") ?? "";
  return (
    links.includes("http://www.w3.org/ns/solid/acp#") ||
    /<[^>]*\.acr>/.test(links) ||
    !/;\s*rel="?[^";,]*\bacl\b/i.test(links)
  );
}
/**
 * Everyone but the owner who can open a file now. A file that
 * is gone, or on a server without rules to read, is shared with nobody from here. An answer
 * that couldn't be read is an error, never "nobody". For additions, even
 * missing rules or an audience Photos cannot represent must stop the write.
 */
export async function sharedWith(
  session: AccessSession,
  url: string,
  intent?: "addition",
): Promise<Principal[]> {
  try {
    const { grants } = await readGrants(url, options(session));
    if (
      intent === "addition" &&
      grants.some(({ agent }) => agent.type === "authenticated" || agent.type === "app")
    )
      throw new Error("Cannot check everyone with access to the album");
    return union(
      grants.flatMap(({ agent }): Principal[] =>
        agent.type === "group" ||
        agent.type === "public" ||
        (agent.type === "webid" && agent.id !== session.webId)
          ? [agent]
          : [],
      ),
    );
  } catch (error) {
    if (intent !== "addition" && (await outsideWac(session, url))) return [];
    throw error;
  }
}
/**
 * The same for changes that follow an edit. On a storage that anyone can read, everyone keeps
 * seeing the photos whatever Photos does, so an edit must not be refused each time. Rules that
 * can't be read, or that say more than Photos can show, are still an error: there may be people
 * among them who would silently keep their access.
 */
export async function sharedFromHere(session: AccessSession, url: string): Promise<Principal[]> {
  try {
    return await sharedWith(session, url);
  } catch (error) {
    if (refusalOf(error) === "open") return [];
    throw error;
  }
}
/** Ends the access of `who` to one file. Resolves only when the server has confirmed it. */
export async function endAccess(
  session: AccessSession,
  file: string,
  who: readonly Principal[],
): Promise<void> {
  for (const agent of who) {
    // Whether it worked is what the rules say afterwards, also when only the answer was lost.
    await removeGrant([file], agent, { ...options(session), webId: session.webId });
  }
  if (!who.length) return;
  const left = await sharedWith(session, file);
  if (who.some((agent) => has(left, agent))) throw new Error("Access could not be removed");
}
