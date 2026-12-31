// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
import { Tracker, trackerSubject } from "@jeswr/solid-task-model";
import { NamedNodeAs, OptionalFrom, TermWrapper } from "@rdfjs/wrapper";
import { DataFactory } from "n3";
import { MissingEtagError } from "./errors.js";
import { readResource } from "./pod-data.js";
import { isWithinPod } from "./pod-scope.js";
import { addRegistration } from "./type-index-manage.js";
import { ensureTypeRegistrations } from "./type-index-write.js";
import { typeIndexLinks, TypeRegistration } from "./type-index.js";

interface Account {
  podRoot: string;
  webId: string;
  profileDocumentUrl?: string;
  fetchImpl?: typeof fetch;
}

/** Indexes and tracker documents are pod data. Keep all requests on this pod,
 * even if an entry names a different owner or the server redirects it. */
function inPod(document: string, root: string): boolean {
  if (!isWithinPod(document, root)) return false;
  const url = new URL(document);
  return (
    url.href === document &&
    !url.username &&
    !url.password &&
    !/[?#]/.test(document) &&
    !document.endsWith("/")
  );
}

export function issueDocument(id: string, root: string): string | undefined {
  const [document, fragment, rest] = id.split("#");
  if (!fragment || rest !== undefined || !inPod(document, root)) return undefined;
  return /(?:\/(?:state|store)|_state)\.ttl$/.test(document) ? document : undefined;
}

export function trackerFetch(account: Account): typeof fetch {
  const send = account.fetchImpl ?? globalThis.fetch;
  return (input, init) => send(input, { ...init, redirect: "error" });
}

async function indexes(account: Account) {
  const { webId, podRoot } = account;
  const fetchImpl = trackerFetch(account);
  const read = async (url?: string) => {
    if (!url || !inPod(url, podRoot)) return undefined;
    try {
      return (await readResource(url, fetchImpl)).dataset;
    } catch {
      // An inaccessible index or board must not hide local issues.
      return undefined;
    }
  };
  const profileUrl = account.profileDocumentUrl ?? webId.split("#")[0];
  const profile = await read(profileUrl);
  if (!profile) return;
  const links = typeIndexLinks(webId, profile);
  const prefs = OptionalFrom.subjectPredicate(
    new TermWrapper(webId, profile, DataFactory),
    "http://www.w3.org/ns/pim/space#preferencesFile",
    NamedNodeAs.string,
  );
  const preferences = await read(prefs);
  const settings = preferences && typeIndexLinks(webId, preferences);
  return { read, links, prefs, settings, profileUrl };
}

/** Local issues must never take the public fallback used by general imports. */
export async function registerPrivateIssues(
  account: Account,
  registration: { forClass: string; container: string },
) {
  const found = await indexes(account);
  if (!found) return;
  const { links, settings, prefs, profileUrl } = found;
  const privateIndex = settings?.privateIndex ?? links.privateIndex;
  const send = trackerFetch(account);
  if (privateIndex) {
    if (
      !inPod(privateIndex, account.podRoot) ||
      privateIndex === links.publicIndex ||
      privateIndex === settings?.publicIndex
    )
      return;
    await addRegistration({
      indexUrl: privateIndex,
      registration,
      fetchImpl(input, init) {
        if (
          init?.method === "PUT" &&
          !/^"[^"]*"$/.test(new Headers(init.headers).get("if-match") ?? "")
        )
          throw new MissingEtagError();
        return send(input, init);
      },
    });
    return;
  }
  if (links.publicIndex || prefs) return;
  // Preserve first-use bootstrap, pinning the requests in case the profile
  // changed between reads and the general importer selects a public index.
  const target = new URL("settings/privateTypeIndex.ttl", account.podRoot).href;
  await ensureTypeRegistrations({
    ...account,
    registrations: [registration],
    fetchImpl(input, init) {
      const url = String(input);
      if (url !== target && url !== profileUrl) throw new TypeError("The index changed.");
      return send(input, init);
    },
  });
}

/** Only an index registration can authorise a board. Never follow an issue's
 * own wf:tracker link to find a place to write. */
export async function registeredTrackers(account: Account, state?: string): Promise<Tracker[]> {
  const found = await indexes(account);
  if (!found) return [];
  const { read, settings, links } = found;
  const { podRoot } = account;
  const boards = new Set<string>();
  for (const url of new Set([settings?.privateIndex, links.privateIndex, links.publicIndex])) {
    const dataset = await read(url);
    if (!dataset) continue;
    // solid-ui 5.1.0 writes forClass and instance without a TypeRegistration type.
    for (const { subject } of dataset.match(
      null,
      DataFactory.namedNode("http://www.w3.org/ns/solid/terms#forClass"),
      DataFactory.namedNode("http://www.w3.org/2005/01/wf/flow#Tracker"),
    )) {
      const iri = new TypeRegistration(subject, dataset, DataFactory).instance;
      if (!iri) continue;
      const doc = iri.replace(/#this$/, "");
      if (!doc.endsWith(".ttl") || !inPod(doc, podRoot)) continue;
      if (state && new URL(".", state).href !== new URL(".", doc).href) continue;
      boards.add(doc);
    }
  }
  const trackers: Tracker[] = [];
  for (const doc of boards) {
    const dataset = await read(doc);
    if (!dataset) continue;
    const tracker = new Tracker(trackerSubject(doc), dataset, DataFactory);
    if (tracker.isTracker && tracker.stateDocument && (!state || tracker.stateDocument === state))
      trackers.push(tracker);
  }
  return trackers;
}
