// AUTHORED-BY Claude Opus 4.8 (Fable unavailable) — re-review/upgrade candidate
// AUTHORED-BY Claude Fable 5.2 (private index first, storage confinement through guarded-fetch,
// fallback reasons, public fetch for an index outside the verified storages)
//
// mailbox-discovery.ts — derive the INBOX MAILBOX DOCUMENT URL the <Inbox
// mailboxUrl /> component needs, from the authenticated session.
//
// A Pod Mail mailbox is a DOCUMENT (`…/mail/folders/inbox.ttl`), not a container
// — so the host must hand the component a document URL, not a bare pod root.
//
// DISCOVERY ORDER (first that yields a usable mail container wins):
//   1. the user's Type Index — read the `solid:publicTypeIndex` (else
//      `solid:privateTypeIndex`) pointer off the WebID profile, fetch that index
//      document, and `locate(schema:EmailMessage)`. A registration points at the
//      app's MAIL ROOT CONTAINER (Pod Mail registers its primary class against
//      `<podRoot>mail/`), so the inbox DOCUMENT is derived as
//      `<mailContainer>folders/inbox.ttl` inside it.
//   2. fallback: the conventional path `folderDocument(podRoot, inbox)` =
//      `<podRoot>mail/folders/inbox.ttl`. The host surfaces a small banner when
//      this fallback is used (no Type-Index registration was found).
//
// All RDF is read through @jeswr/fetch-rdf + typed @rdfjs/wrapper accessors and
// the data layer's `TypeIndexDataset` — never a bespoke parser, never hand-built
// triples (the house rule). The Type-Index POINTER on the profile has no
// @solid/object accessor, so it is read through a tiny typed `TermWrapper`
// subclass below (still a typed accessor, not a hand-walked quad).
import { fetchRdf } from "@jeswr/fetch-rdf";
import { normalizePodBase, podScopedUrl } from "@jeswr/guarded-fetch";
import { Classes, folderDocument, TypeIndexDataset, WellKnownFolders } from "@jeswr/pod-mail";
import type { DatasetCore } from "@rdfjs/types";
import { NamedNodeAs, OptionalFrom, TermWrapper } from "@rdfjs/wrapper";
import { DataFactory } from "n3";

const SOLID = "http://www.w3.org/ns/solid/terms#";

/** A WebID subject, exposing its Type-Index pointers via typed accessors. */
class TypeIndexPointers extends TermWrapper {
  /** `solid:publicTypeIndex` on the WebID, if advertised. */
  get publicTypeIndex(): string | undefined {
    return OptionalFrom.subjectPredicate(this, `${SOLID}publicTypeIndex`, NamedNodeAs.string);
  }
  /** `solid:privateTypeIndex` on the WebID, if advertised. */
  get privateTypeIndex(): string | undefined {
    return OptionalFrom.subjectPredicate(this, `${SOLID}privateTypeIndex`, NamedNodeAs.string);
  }
}

/** The resolved mailbox document + whether it came from the conventional fallback. */
export interface DiscoveredMailbox {
  /** The inbox mailbox DOCUMENT URL passed to `<Inbox mailboxUrl />`. */
  mailboxUrl: string;
  /**
   * True when discovery fell back to the conventional path (no
   * `schema:EmailMessage` Type-Index registration was found). The host shows a
   * banner so the user knows the location was assumed, not discovered.
   */
  isFallback: boolean;
  /** How the URL was derived, for the banner / diagnostics. */
  source: "type-index" | "convention";
  /**
   * Why the convention was used: nothing is registered (`unregistered`), a Type Index could
   * not be read (`unreadable`), or the registration points outside the session's pod root
   * (`outside`). Absent when the mailbox was discovered.
   */
  reason?: "unregistered" | "unreadable" | "outside";
}

/**
 * Whether a registered mail container belongs to the pod at `podRoot`. The decision is
 * guarded-fetch's `podScopedUrl` (same HTTP(S) origin, path prefix on a segment boundary after
 * dot segments are resolved, no credentials, no percent-encoded separator). Three refusals this
 * check always made are kept on top of it: a relative reference, the root written without its
 * trailing slash, and a percent-encoded dot left in the path.
 */
export function isMailContainerInPod(container: string, podRoot: string): boolean {
  const scoped = URL.canParse(container) ? podScopedUrl(podRoot, container) : undefined;
  if (scoped === undefined) return false;
  // `https:other.example/x` parses alone as another host but resolves against the root as a
  // relative path. The address callers go on to use is the one parsed alone, so it must be the
  // address that was checked.
  const given = new URL(container);
  const { origin, pathname } = new URL(scoped);
  return (
    given.origin === origin &&
    given.pathname === pathname &&
    pathname.startsWith(new URL(normalizePodBase(podRoot)).pathname) &&
    !/%2e/i.test(pathname)
  );
}

/** Ensure a container URL ends in a single trailing slash. */
function asContainer(url: string): string {
  return url.endsWith("/") ? url : `${url}/`;
}

/**
 * The conventional inbox mailbox document for a pod root —
 * `<podRoot>mail/folders/inbox.ttl` (via the data layer's `folderDocument`),
 * marked as a fallback. Used both as the in-discovery fallback and by the host's
 * discovery-failure catch path, so an authenticated user is NEVER stranded
 * without an `<Inbox>` to render (roborev MEDIUM).
 */
export function conventionalMailbox(
  podRoot: string,
  reason: NonNullable<DiscoveredMailbox["reason"]> = "unregistered",
): DiscoveredMailbox {
  return {
    mailboxUrl: folderDocument(podRoot, WellKnownFolders.inbox),
    isFallback: true,
    source: "convention",
    reason,
  };
}

/**
 * Derive the inbox mailbox DOCUMENT inside a discovered mail ROOT container.
 * Pod Mail's layout is `<mailRoot>folders/<slug>.ttl`, so the inbox document is
 * `<mailContainer>folders/inbox.ttl`. Built with `new URL` (never string concat)
 * so the container's own path is honoured.
 */
function inboxDocInContainer(mailContainer: string): string {
  return new URL(`folders/${WellKnownFolders.inbox}.ttl`, asContainer(mailContainer)).toString();
}

/**
 * Read a Type-Index document and return every container registered for
 * `schema:EmailMessage` (empty when none is, or when the document does not
 * exist), or `"unreadable"` when the fetch/parse fails for any other reason
 * (401, 403, 5xx, network) — "could not look" is not "nothing registered". A
 * registration may use `solid:instance` (a single resource) or
 * `solid:instanceContainer` (a container); Pod Mail registers a container, so
 * we prefer `container` and accept `instance`'s parent as a last resort. Never
 * throws — discovery failure degrades to the convention.
 */
async function mailContainersFromIndex(
  indexUrl: string,
  fetchImpl?: typeof fetch,
): Promise<string[] | "unreadable"> {
  let dataset: DatasetCore;
  try {
    ({ dataset } = await fetchRdf(indexUrl, fetchImpl ? { fetch: fetchImpl } : undefined));
  } catch (error) {
    const status = (error as { status?: unknown } | null)?.status;
    return status === 404 || status === 410 ? [] : "unreadable";
  }
  const index = new TypeIndexDataset(dataset, DataFactory);
  const containers: string[] = [];
  for (const entry of index.locate(Classes.EmailMessage)) {
    if (entry.container !== undefined) containers.push(entry.container);
    // A single-instance registration: the mail container is its parent.
    else if (entry.instance !== undefined && URL.canParse(entry.instance))
      containers.push(new URL("./", entry.instance).toString());
  }
  return containers;
}

/**
 * Discover the inbox mailbox document for a session. Tries the PRIVATE then the
 * public Type Index for a `schema:EmailMessage` registration; on any failure or
 * absence, returns the conventional `<podRoot>mail/folders/inbox.ttl` with
 * `isFallback: true` and the `reason`.
 *
 * The private index comes first because only the owner can write it. A
 * registration is data (a public index with a loose ACL can be written by
 * others) and its target is then read with the session's authenticated fetch as
 * "Your inbox", so a container is accepted only inside `podRoot`.
 *
 * `profileDataset` is the already-fetched WebID profile dataset (the host reads
 * it once for the session); we read the Type-Index pointer off it via a typed
 * accessor rather than re-fetching. `fetchImpl` is the authenticated fetch (omit
 * to use the public global fetch). It is used only for an index inside one of
 * `credentialRoots`: the profile names the indexes, so one anywhere else is read
 * with `publicFetch` (default: the global fetch), never with the session fetch.
 *
 * `credentialRoots` are the storages the sign-in core has verified for this account
 * (never storages the profile merely claims); it defaults to `podRoot` alone. A
 * private index on a storage that is not among them counts as unreadable. They
 * decide only which fetch reads an index: a registered mail container is still
 * accepted only inside `podRoot`.
 */
export async function discoverMailbox(
  webId: string,
  podRoot: string,
  profileDataset: DatasetCore,
  fetchImpl?: typeof fetch,
  publicFetch?: typeof fetch,
  credentialRoots: readonly string[] = [podRoot],
): Promise<DiscoveredMailbox> {
  const pointers = new TypeIndexPointers(webId, profileDataset, DataFactory);
  const indexUrls = [pointers.privateTypeIndex, pointers.publicTypeIndex].filter(
    (u): u is string => typeof u === "string" && u.length > 0,
  );
  let reason: NonNullable<DiscoveredMailbox["reason"]> = "unregistered";
  for (const indexUrl of indexUrls) {
    const containers = await mailContainersFromIndex(
      indexUrl,
      credentialRoots.some((root) => isMailContainerInPod(indexUrl, root))
        ? fetchImpl
        : publicFetch,
    );
    if (containers === "unreadable") {
      reason = "unreadable";
      continue;
    }
    for (const container of containers) {
      if (isMailContainerInPod(container, podRoot))
        return {
          mailboxUrl: inboxDocInContainer(container),
          isFallback: false,
          source: "type-index",
        };
      reason = "outside";
    }
  }
  // No usable registration → the conventional inbox document.
  return conventionalMailbox(podRoot, reason);
}
