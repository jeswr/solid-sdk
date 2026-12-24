// AUTHORED-BY Claude Opus 5.6
import { parseRdf } from "@jeswr/fetch-rdf";
import { refuseRedirects } from "@jeswr/guarded-fetch";
import { createAccessClient } from "@jeswr/pod-access";
import { readAccessModes } from "@jeswr/pod-access/roles";
import { objectTerms } from "@jeswr/rdf-serialize/wrapper";
import { createPodClient } from "@jeswr/storage-client";
import type { DatasetCore } from "@rdfjs/types";
import { TermWrapper } from "@rdfjs/wrapper";
import { DataFactory } from "n3";
import { normaliseField } from "@/apps/home/lib/forms/field-types";
import { saveFormEdits } from "@/apps/home/lib/forms/write";
import { containerExists } from "@/lib/existing-container";
import { isEmptyContainer, privateContainerCheck } from "@/lib/private-container";
import { sessionCapabilitiesCache } from "@/lib/session/capabilities-cache";
import type { PodSession } from "@/lib/session/types";
import { wacView } from "@/lib/wac-view";

const INBOX = "http://www.w3.org/ns/ldp#inbox";
const CONTAINER = '<http://www.w3.org/ns/ldp#BasicContainer>; rel="type"';
const FIELD = normaliseField({ label: "Inbox", predicate: INBOX, kind: "url", mode: "iri" });

type SolidSession = Extract<PodSession, { mode: "solid" }>;
interface Profile {
  document: string;
  dataset: DatasetCore;
  etag: string | null;
}

/** Whether the profile names an inbox, or `folder` as one. */
function namesInbox({ dataset }: Profile, webId: string, folder?: string): boolean {
  const named = [...objectTerms(new TermWrapper(webId, dataset, DataFactory), INBOX)];
  return folder === undefined ? named.length > 0 : named.some(({ value }) => value === folder);
}

async function readProfile(webId: string, http: typeof fetch): Promise<Profile> {
  const document = webId.split("#")[0] as string;
  const response = await http(document, {
    headers: { accept: "text/turtle", "cache-control": "no-cache" },
  });
  if (!response.ok) throw new Error("The profile couldn't be read");
  return {
    document,
    etag: response.headers.get("etag"),
    dataset: await parseRdf(await response.text(), response.headers.get("content-type"), {
      baseIRI: document,
    }),
  };
}

interface Folder {
  url: string;
  /** Made just now for this alone, under a name nothing else would look for. */
  spare: boolean;
  /** Left open for delivery by an earlier attempt that couldn't finish. */
  open: boolean;
}

/** The owner's own `inbox/` when it is new, or empty and open to nobody but senders; else a new one. */
async function inboxFolder(session: SolidSession, http: typeof fetch): Promise<Folder> {
  const check = privateContainerCheck(session, "Inbox");
  for (const name of ["inbox", `inbox-${crypto.randomUUID().slice(0, 8)}`]) {
    const url = new URL(`${name}/`, session.storageUrl).href;
    const response = await http(url, {
      method: "PUT",
      headers: { "content-type": "text/turtle", "if-none-match": "*", link: CONTAINER },
      body: "",
    });
    if (!response.ok && !containerExists(response)) break;
    // Whatever is in a folder already was put there for another reason: it is left alone.
    if (!response.ok && !(await isEmptyContainer(session, url))) continue;
    try {
      if (!response.ok && (await isOpenForDelivery(session, url)))
        return { url, spare: false, open: true };
      await check(url, response.ok);
      return { url, spare: response.ok && name !== "inbox", open: false };
    } catch (error) {
      // An empty folder that others can open already. One just made here must be private.
      if (response.ok) throw error;
    }
  }
  throw new Error("An inbox couldn't be made");
}

const inboxRoles = (session: SolidSession) => ({
  fetch: refuseRedirects(wacView(session.fetch, session.storageUrl)),
  root: session.storageUrl,
  webId: session.webId,
  model: "wac" as const,
  kind: "folder" as const,
});

/** Whether anyone may add to the folder, and nobody but its owner may do anything else in it. */
async function isOpenForDelivery(session: SolidSession, url: string): Promise<boolean> {
  const { resource, members } = await readAccessModes(url, inboxRoles(session));
  const others = (rules: typeof resource) =>
    rules.filter(
      ({ agent, modes }) => modes.length && !(agent.type === "webid" && agent.id === session.webId),
    );
  const [only, ...more] = others(resource);
  if (only?.agent.type !== "public" || only.modes.join() !== "append") return false;
  if (more.length || others(members).length) return false;
  const visitor = await refuseRedirects(session.publicFetch)(url, {
    credentials: "omit",
    cache: "no-store",
  });
  return !visitor.ok;
}

async function deliveryGrants(session: SolidSession) {
  const { fetch } = inboxRoles(session);
  const { storage } = await createPodClient({
    fetch,
    storage: session.storageUrl,
    capabilities: await sessionCapabilitiesCache(session),
  });
  const detail = { model: "wac" as const };
  const accessControl = { state: "available" as const, evidence: "inbox", detail };
  return createAccessClient({
    storage: { ...storage, features: { ...storage.features, accessControl } },
  });
}

/** Stops strangers adding to a folder that isn't the account's inbox after all. */
async function closeForDelivery(session: SolidSession, url: string): Promise<void> {
  await (await deliveryGrants(session)).revoke(url, { public: true });
}

/** Lets anyone add to the folder, and checks that this is all they can do. */
async function openForDelivery(session: SolidSession, url: string): Promise<void> {
  const grants = await deliveryGrants(session);
  // Reading the rules first refuses a server whose rules can't be shown exactly.
  await readAccessModes(url, inboxRoles(session));
  try {
    await grants.share(url, { agent: { public: true }, modes: ["append"] }, { inherit: false });
    if (!(await isOpenForDelivery(session, url))) throw new Error("The inbox didn't stay private");
  } catch (error) {
    await grants.revoke(url, { public: true }).catch(() => undefined);
    throw error;
  }
}

/**
 * Undoes what an attempt left behind: a folder strangers can add to that nothing reads, and an empty
 * one made for this alone. The server refuses to delete a folder that something was delivered to.
 */
async function giveBack(session: SolidSession, { url, spare }: Folder): Promise<void> {
  await closeForDelivery(session, url).catch(() => undefined);
  if (spare) await session.fetch(url, { method: "DELETE" }).catch(() => undefined);
}

/** Names the folder in the profile. True when the profile names it, or another inbox, afterwards. */
async function nameInbox(
  session: SolidSession,
  http: typeof fetch,
  folder: Folder,
): Promise<boolean> {
  // Read again: making the folder took a while, and another tab may have done the same.
  const profile = await readProfile(session.webId, http);
  if (!namesInbox(profile, session.webId)) {
    const saved = await saveFormEdits(
      profile.document,
      profile.dataset,
      session.webId,
      [FIELD],
      { [FIELD.id]: folder.url },
      { etag: profile.etag, fetchImpl: session.fetch },
    ).catch(() => ({ ok: false }));
    if (saved.ok) return true;
  }
  // Not saved, or somebody else was first, perhaps with this same folder. When that can't be read
  // the folder stays as it is: the profile may name it, and closing it would stop every delivery.
  const now = await readProfile(session.webId, http);
  if (!namesInbox(now, session.webId, folder.url)) await giveBack(session, folder);
  return namesInbox(now, session.webId);
}

async function make(session: PodSession): Promise<boolean> {
  // The demo has an inbox of its own, and an extension decides what its grant covers.
  if (session.mode !== "solid") return session.mode === "demo";
  const own = session.webId.startsWith(session.storageUrl);
  const http = refuseRedirects(own ? session.fetch : session.publicFetch);
  if (namesInbox(await readProfile(session.webId, http), session.webId)) return true;
  if (!own) return false;
  const folder = await inboxFolder(session, http);
  try {
    if (!folder.open) await openForDelivery(session, folder.url);
  } catch (error) {
    await giveBack(session, folder);
    throw error;
  }
  return nameInbox(session, http, folder);
}

const attempts = new WeakMap<typeof fetch, Promise<boolean>>();

/**
 * Makes sure other people can reach this account: requests for access, answers to requests and
 * shares are delivered to the inbox its profile names, and a new account on Community Solid Server
 * has none. The inbox is a folder in the person's own storage that anyone may add to, and that only
 * they can list, read or delete from. A profile that names one is never changed.
 *
 * Call it only for something the person does that needs an answer from others: asking for access,
 * sharing, or turning requests on. True when the profile names an inbox afterwards.
 */
export function ensureInbox(session: PodSession): Promise<boolean> {
  const running = attempts.get(session.fetch);
  if (running) return running;
  const attempt = make(session).catch(() => false);
  attempts.set(session.fetch, attempt);
  void attempt.then((ready) => {
    if (!ready) attempts.delete(session.fetch);
  });
  return attempt;
}

/** Whether the account's profile names an inbox. Undefined when that couldn't be read. */
export async function hasInbox(session: PodSession): Promise<boolean | undefined> {
  const own = session.webId.startsWith(session.storageUrl);
  const http = own || session.mode === "demo" ? session.fetch : session.publicFetch;
  try {
    return namesInbox(await readProfile(session.webId, refuseRedirects(http)), session.webId);
  } catch {
    return undefined;
  }
}
