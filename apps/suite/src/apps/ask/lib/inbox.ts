// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6
import { fetchRdf } from "@jeswr/fetch-rdf";
import { NS } from "@jeswr/suite-vocab";
import type { DatasetCore } from "@rdfjs/types";
import { SetFrom, TermAs, TermFrom, TermWrapper } from "@rdfjs/wrapper";
import { DataFactory } from "n3";
import type { PodSession } from "@/lib/session/pod-session";

/**
 * Inboxes accept writes from anyone, so their contents are not "from your pod" in the sense
 * Ask cites. Excludes any resource under a container named `inbox`
 * (but not the list of that name in Tasks), and under the profile's
 * `ldp:inbox` wherever it lives. Other append-only containers need ACL reads (not done here).
 */
export function inInbox(url: string, inboxes: readonly string[] = []): boolean {
  const resource = new URL(url);
  resource.hash = "";
  const containers = resource.pathname.split("/").slice(0, -1);
  if (
    containers.some(
      (segment, at) => segment.toLowerCase() === "inbox" && !isTaskList(containers, at),
    )
  )
    return true;
  return inboxes.some((inbox) => {
    const container = new URL(inbox);
    container.hash = "";
    const prefix = container.href.endsWith("/") ? container.href : `${container.href}/`;
    return resource.href === container.href || resource.href.startsWith(prefix);
  });
}

/** Tasks calls its first list "Inbox". Only the owner writes to it. */
const isTaskList = (containers: readonly string[], at: number): boolean =>
  /\/(?:pod-)?tasks\/projects\/inbox$/u.test(containers.slice(0, at + 1).join("/"));

interface InboxDiscovery {
  urls: readonly string[];
  unidentified: boolean;
  /** The profile itself, for what it says about the owner. */
  profile?: DatasetCore;
}

const PROFILE_TIMEOUT_MS = 10_000;
const PROFILE_MAX_BYTES = 1_048_576;

class InboxOwner extends TermWrapper {
  get inboxes() {
    return [...SetFrom.subjectPredicate(this, `${NS.LDP}inbox`, TermAs.term, TermFrom.itself)];
  }
}

/**
 * Keep every usable `ldp:inbox` from the session's profile. Flag an unreadable profile or
 * unusable value so the caller can warn about gaps. The session's fetch supports HTTP and
 * private-network pods.
 */
export async function profileInboxes(
  session: Pick<PodSession, "webId" | "fetch">,
  signal: AbortSignal,
): Promise<InboxDiscovery> {
  try {
    const profile = new URL(session.webId);
    profile.hash = "";
    const { dataset } = await fetchRdf(profile.href, {
      fetch: session.fetch,
      signal: AbortSignal.any([signal, AbortSignal.timeout(PROFILE_TIMEOUT_MS)]),
      maxBytes: PROFILE_MAX_BYTES,
    });
    const urls: string[] = [];
    let unidentified = false;
    for (const term of new InboxOwner(session.webId, dataset, DataFactory).inboxes) {
      if (term.termType === "NamedNode" && URL.canParse(term.value)) urls.push(term.value);
      else unidentified = true;
    }
    return { urls, unidentified, profile: dataset };
  } catch {
    // Containers named inbox are still excluded.
    return { urls: [], unidentified: true };
  }
}
