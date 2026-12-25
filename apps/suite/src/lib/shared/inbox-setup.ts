// AUTHORED-BY Claude Opus 5.6
/**
 * The inbox where other people's apps leave a notice, such as "a document was shared with you".
 * Other people can write there, so it is made only when its owner asks for it, and `turnOffInbox`
 * closes it again. Anyone can add a notice; only the owner can list, read or remove them.
 */
import { parseRdf } from "@jeswr/fetch-rdf";
import { refuseRedirects } from "@jeswr/guarded-fetch";
import { createAccessClient } from "@jeswr/pod-access";
import { type PrincipalModes, readAccessModes, setGrants } from "@jeswr/pod-access/roles";
import { createMemoryCache } from "@jeswr/storage-capabilities/cache";
import { createPodClient } from "@jeswr/storage-client";
import type { DatasetCore } from "@rdfjs/types";
import { DataFactory } from "n3";
import { type FieldSpec, normaliseField } from "@/apps/home/lib/forms/field-types";
import { saveFormEdits } from "@/apps/home/lib/forms/write";
import { containerExists } from "@/lib/existing-container";
import type { PodSession } from "@/lib/session/types";
import { refusalMessage, wacView } from "@/lib/wac-view";

const LDP_INBOX = "http://www.w3.org/ns/ldp#inbox";
const LDP_CONTAINS = "http://www.w3.org/ns/ldp#contains";
const CONTAINER = '<http://www.w3.org/ns/ldp#BasicContainer>; rel="type"';
const FIELD: FieldSpec = normaliseField({
  label: "Inbox",
  predicate: LDP_INBOX,
  kind: "url",
  mode: "iri",
});

export type InboxSetupProblem = "profile" | "other" | "shared" | "not-private" | "failed";
const PROBLEMS: Record<InboxSetupProblem, string> = {
  profile: "Your profile can't be changed from here, so other people's apps couldn't find it.",
  other: "Another app set up an inbox for you, so it can only be changed there.",
  shared: "The inbox folder in your storage is already shared in another way.",
  "not-private": "Your storage didn't keep notices private when we checked, so it stays off.",
  failed: "That didn't work. Try again.",
};
export class InboxSetupError extends Error {
  constructor(
    readonly problem: InboxSetupProblem,
    options?: ErrorOptions,
  ) {
    super(refusalMessage(options?.cause) ?? PROBLEMS[problem], options);
    this.name = "InboxSetupError";
  }
}

const listeners = new Set<() => void>();
/** Runs `listener` when this tab has turned the inbox on or off. */
export function onInboxChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Whether this account could have an inbox: the profile that names it must be in its storage. */
export function canHaveInbox(session: Pick<PodSession, "mode" | "webId" | "storageUrl">): boolean {
  return session.mode !== "demo" && session.webId.startsWith(session.storageUrl);
}

async function profileOf(session: PodSession) {
  const url = session.webId.split("#")[0] as string;
  const fetch = refuseRedirects(session.fetch);
  const response = await fetch(url, { headers: { accept: "text/turtle" }, cache: "no-store" });
  if (!response.ok) throw new Error(`Profile answered ${response.status}`);
  const dataset: DatasetCore = await parseRdf(
    await response.text(),
    response.headers.get("content-type"),
    { baseIRI: url },
  );
  const named = [
    ...dataset.match(DataFactory.namedNode(session.webId), DataFactory.namedNode(LDP_INBOX)),
  ].map(({ object }) => object.value);
  return {
    named,
    async name(inbox: string) {
      const saved = await saveFormEdits(
        url,
        dataset,
        session.webId,
        [FIELD],
        { [FIELD.id]: inbox },
        { etag: response.headers.get("etag"), fetchImpl: fetch },
      );
      if (!saved.ok) throw new InboxSetupError(saved.reason === "forbidden" ? "profile" : "failed");
    },
  };
}

async function folderAccess(session: PodSession, url: string) {
  const { webId, storageUrl: root } = session;
  const fetch = refuseRedirects(wacView(session.fetch, root));
  // Its own cache: seen through `wacView` an ACP pod looks like a WAC one, and what the apps share
  // (`openPodClient`) decides how every one of them checks a private folder.
  const { storage } = await createPodClient({
    fetch,
    storage: root,
    capabilities: createMemoryCache(),
  });
  const roles = { fetch, root, webId, kind: "folder" as const };
  // The role functions below refuse whatever isn't Web Access Control before this client writes.
  const grants = createAccessClient({
    storage: {
      ...storage,
      features: {
        ...storage.features,
        accessControl: {
          state: "available",
          evidence: "pod-access:setGrants(wac)",
          detail: { model: "wac" },
        },
      },
    },
  });
  const others = (found: readonly PrincipalModes[]) =>
    found.filter(
      ({ agent, modes }) => modes.length && !(agent.type === "webid" && agent.id === webId),
    );
  return {
    /** `open`: anyone can add and do nothing else. `closed`: the owner's alone. */
    async read(): Promise<"open" | "closed" | "shared"> {
      const { resource, members } = await readAccessModes(url, roles);
      const outside = others(resource);
      if (others(members ?? []).length) return "shared";
      if (!outside.length) return "closed";
      const [only] = outside;
      return outside.length === 1 && only?.agent.type === "public" && only.modes.join() === "append"
        ? "open"
        : "shared";
    },
    /** Nothing in it, and no rules but those of the folders above. */
    async untouched() {
      const { governedBy } = await readAccessModes(url, roles);
      if (governedBy === url) return false;
      const listing = await fetch(url, { headers: { accept: "text/turtle" }, cache: "no-store" });
      if (!listing.ok) return false;
      const dataset = await parseRdf(await listing.text(), listing.headers.get("content-type"), {
        baseIRI: url,
      });
      return !dataset.match(null, DataFactory.namedNode(LDP_CONTAINS)).size;
    },
    async seal() {
      const owner = { type: "webid" as const, id: webId };
      const { failed } = await setGrants(
        [url],
        [{ agent: owner, role: "manager", inherited: false, source: url }],
        { ...roles, ownOnly: true },
      );
      if (failed[0]) throw failed[0].error;
    },
    open: () =>
      grants.share(url, { agent: { public: true }, modes: ["append"] }, { inherit: false }),
    close: () => grants.revoke(url, { public: true }),
  };
}

/** Leaves a notice as a stranger would, and looks for it as one: the rules alone prove nothing. */
async function keepsNoticesPrivate(session: PodSession, url: string): Promise<boolean> {
  if (session.mode === "demo") return false;
  const visit = refuseRedirects(session.publicFetch);
  const sees = async (target: string) =>
    (await visit(target, { credentials: "omit", cache: "no-store" })).ok;
  const slug = `check-${crypto.randomUUID()}.ttl`;
  const sent = await visit(url, {
    method: "POST",
    credentials: "omit",
    headers: { "content-type": "text/turtle", slug },
    body: "",
  });
  if (!sent.ok) return false;
  const named = new URL(sent.headers.get("location") ?? slug, url).href;
  // Never delete, or ask with the account for, anything but a new document in this folder.
  if (!named.startsWith(url) || named === url) return false;
  try {
    return !(await sees(url)) && !(await sees(named));
  } finally {
    await refuseRedirects(session.fetch)(named, { method: "DELETE" }).catch(() => {});
  }
}

const asSetupError = (cause: unknown) =>
  cause instanceof InboxSetupError ? cause : new InboxSetupError("failed", { cause });
const changed = () => {
  for (const listener of listeners) listener();
};

/** The inbox to use: the one the profile names, if it is a folder here, or else a new one. */
function inboxOf({ storageUrl }: PodSession, named: readonly string[]): string {
  const [url = `${storageUrl}inbox/`, second] = named;
  if (second || !url.startsWith(storageUrl) || url === storageUrl || !url.endsWith("/"))
    throw new InboxSetupError("other");
  return url;
}

/** Whether the folder is still there: its owner may have deleted it, and the profile kept its name. */
async function folderIsThere({ fetch }: PodSession, url: string): Promise<boolean> {
  const answer = await refuseRedirects(fetch)(url, { method: "HEAD", cache: "no-store" });
  if (!answer.ok && answer.status !== 404 && answer.status !== 410)
    throw new Error(`Inbox answered ${answer.status}`);
  return answer.ok;
}

/**
 * `on`: anyone can leave a notice that only the owner reads. `off`: nobody can. `other`: an app
 * set it up in a way of its own, which is that app's to change. Rejects when it can't be told.
 */
export async function inboxState(session: PodSession): Promise<"on" | "off" | "other"> {
  try {
    const { named } = await profileOf(session);
    const url = inboxOf(session, named);
    if (!named.length || !(await folderIsThere(session, url))) return "off";
    const access = await (await folderAccess(session, url)).read();
    return access === "open" ? "on" : access === "closed" ? "off" : "other";
  } catch (cause) {
    const error = asSetupError(cause);
    if (error.problem === "other") return "other";
    throw error;
  }
}

/** Make the inbox and name it in the profile. Call only when its owner asked for it. */
export async function setUpInbox(session: PodSession): Promise<void> {
  if (!canHaveInbox(session)) throw new InboxSetupError("profile");
  try {
    const profile = await profileOf(session);
    const url = inboxOf(session, profile.named);
    const made = await refuseRedirects(session.fetch)(url, {
      method: "PUT",
      headers: { "content-type": "text/turtle", "if-none-match": "*", link: CONTAINER },
      body: "",
    });
    if (!made.ok && !containerExists(made)) throw new Error(`Inbox answered ${made.status}`);
    const access = await folderAccess(session, url);
    const before = await access.read();
    // A new folder may inherit access for others; one that was there was shared on purpose.
    // (An earlier try that stopped at once leaves one with nothing in it and no rules of its own.)
    if (before === "shared" && !made.ok && !(await access.untouched()))
      throw new InboxSetupError("shared");
    if (before !== "open") await access.seal();
    // Named before it opens: if this stops halfway, Settings still knows of it and can close it.
    if (!profile.named.length) await profile.name(url);
    try {
      if (before !== "open") await access.open();
      if ((await access.read()) !== "open" || !(await keepsNoticesPrivate(session, url)))
        throw new InboxSetupError("not-private");
    } catch (cause) {
      if (before !== "open") await access.close();
      if (!profile.named.length) await (await profileOf(session)).name("");
      throw cause;
    }
  } catch (cause) {
    throw asSetupError(cause);
  } finally {
    // Also when it failed: what was undone may not all have been.
    changed();
  }
}

/** Stop taking notices, from every app. Those already there stay until their owner removes them. */
export async function turnOffInbox(session: PodSession): Promise<void> {
  try {
    const profile = await profileOf(session);
    const url = inboxOf(session, profile.named);
    if (profile.named.length && (await folderIsThere(session, url))) {
      const access = await folderAccess(session, url);
      if ((await access.read()) === "open") await access.close();
      // Others still have access that this didn't give: the app that gave it can take it away.
      if ((await access.read()) !== "closed") throw new InboxSetupError("other");
    }
    if (profile.named.length) await profile.name("");
  } catch (cause) {
    throw asSetupError(cause);
  } finally {
    changed();
  }
}
