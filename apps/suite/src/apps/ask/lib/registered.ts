// AUTHORED-BY Claude Opus 5.6
import { fetchRdf } from "@jeswr/fetch-rdf";
import { NS } from "@jeswr/suite-vocab";
import { DiscoveryBudget } from "@/apps/home/lib/model/discovery-budget";
import { readTypeIndexes } from "@/apps/home/lib/model/type-index";
import type { PodSession } from "@/lib/session/pod-session";
import type { Registered } from "./items";
import { documentOf } from "./items/source";

const INDEXES = new Set([
  `${NS.VCARD}AddressBook`,
  `${NS.WF}Tracker`,
  `${NS.MEETING}LongChat`,
  `${NS.POD_CHAT}ChatRoom`,
]);
const PROFILE_TIMEOUT_MS = 10_000;
const PROFILE_MAX_BYTES = 1_048_576;

/**
 * The folders that the owner's Type Index names for a class of thing, for a pod that keeps its
 * contacts or calendar somewhere else than this suite does. None, when there is no index to read.
 */
export async function registeredFolders(
  session: Pick<PodSession, "webId" | "fetch">,
  storage: string,
  signal: AbortSignal,
): Promise<Registered[]> {
  try {
    const profile = new URL(session.webId);
    profile.hash = "";
    const limited = AbortSignal.any([signal, AbortSignal.timeout(PROFILE_TIMEOUT_MS)]);
    const { dataset } = await fetchRdf(profile.href, {
      fetch: session.fetch,
      signal: limited,
      maxBytes: PROFILE_MAX_BYTES,
    });
    const { locations } = await readTypeIndexes(session.fetch, session.webId, dataset, storage, {
      budget: new DiscoveryBudget({ signal: limited }),
    });
    return locations.map(({ forClass, container, instance }) => {
      if (container) return { forClass, container };
      // An address book, a tracker or a chat is the file that describes the folder it is in.
      const file = documentOf(instance as string);
      return {
        forClass,
        container: INDEXES.has(forClass) ? new URL("./", file).href : file,
        itself: true,
      };
    });
  } catch {
    // The suite's own folders are known without it.
    return [];
  }
}
