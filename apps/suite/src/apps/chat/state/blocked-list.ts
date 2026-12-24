// AUTHORED-BY Claude Opus 5.6
import { AddressSet } from "@/lib/chat-blocked";
import type { PodSession } from "@/lib/session/pod-session";
import { loadBlocked } from "../lib/model/blocked";
import { ChatLocalState } from "./local-state";

/**
 * The WebIDs this account has blocked in Chat, for anything else that shows what people send: drop
 * an item whose sender is in it. Reads the pod's list and adds anyone blocked on this device only.
 * It never rejects: where the pod can't be read, this device's last copy answers.
 */
export async function loadBlockedWebIds(
  session: Pick<PodSession, "fetch" | "storageUrl" | "webId">,
): Promise<ReadonlySet<string>> {
  const { fetch, storageUrl, webId } = session;
  const local = new ChatLocalState(webId);
  const stored = await loadBlocked(fetch, storageUrl, webId).then(
    ({ people }) => people.map((person) => person.webId),
    () => local.blocked(storageUrl),
  );
  return new AddressSet([...stored, ...local.blockedHere(storageUrl)]);
}
