// AUTHORED-BY GPT-6.3 Astra
/** Private links in this person's settings. Looking at this list must never
 * ask even the public part of another pod for the event it names. */
import { readContainerMembers } from "@jeswr/ldp-container";
import { ACP, checkOwnerOnly } from "@jeswr/pod-access";
import { readPolicyEvidence } from "@jeswr/pod-access/requests-solid";
import { createSolidBackend } from "@jeswr/storage-client/solid";
import { eventStorage } from "./access.js";
import { hostedTarget, hostingPaths } from "./hosting-access.js";
import { type HostingContact, hostingContact } from "./hosting-brief.js";
import { getHostingFile, putHostingFile } from "./hosting-documents.js";
import { actionGraph, ensure, hostingId, validHostingWebId, validId } from "./hosting-protocol.js";
import { check, freshTransport, type HostOptions, sameReviewed } from "./hosting-store.js";
import { entities } from "./model.js";

type BookmarkOptions = Omit<HostOptions, "factory"> & { publicFetch: typeof globalThis.fetch };
export interface HostingBookmark {
  url: string;
  etag: string;
  contact: HostingContact;
}

function pointer(url: string, c: HostingContact) {
  return actionGraph(url, {
    actor: c.owner,
    recipient: c.webId,
    event: entities.Event.subject(c.eventUrl),
    assignmentId: c.assignmentId,
  });
}
export function createHostingBookmarks(options: BookmarkOptions) {
  const { storageRoot, owner, sessionGuard, publicFetch } = options;
  ensure(validHostingWebId(owner));
  hostingPaths(storageRoot, hostingId());
  const settings = `${storageRoot}settings/`,
    folder = `${settings}event-hosting/`;
  const fetch = freshTransport(options, storageRoot);
  const storage = eventStorage(createSolidBackend({ fetch, root: storageRoot }));
  let pinned: "wac" | "acp" | undefined;
  async function privateAt(url: string) {
    const head = await storage.head(storageRoot);
    const endpoint = (head.links.get("acl") ?? head.links.get(`${ACP}accessControl`))?.[0]?.target;
    const model = endpoint === `${storageRoot}.acl` ? "wac" : "acp";
    ensure(
      (!pinned || model === pinned) &&
        (model === "wac" || (endpoint === `${storageRoot}.acr` && options.acpDialect === "css")),
    );
    pinned = model;
    const proof = await readPolicyEvidence(url, {
      fetch,
      storageRoot,
      owner,
      model,
      ...(model === "acp" && { acpDialect: "css" }),
    });
    const root = url === storageRoot;
    const rows = [...(!root ? proof.resource : []), ...proof.members];
    ensure(
      (!url.endsWith("/") || proof.members.length === 1) &&
        rows.length > 0 &&
        rows.every(
          (r) =>
            r.agent.type === "webid" &&
            r.agent.id === owner &&
            r.modes.join(" ") === "append control read write",
        ),
    );
    if (root)
      ensure(
        proof.resource.every(
          (r) => (r.agent.type === "webid" && r.agent.id === owner) || r.modes.join(" ") === "read",
        ),
      );
    const check = await checkOwnerOnly({
      url,
      storage,
      ownerWebId: owner,
      accessModel: model,
      acpDialect: options.acpDialect,
      forNewMember: root,
      publicFetch,
    });
    ensure(check.private, "Can’t verify a private place to keep this link.");
    return proof.etag;
  }
  function local(url: string) {
    ensure(url.startsWith(folder) && url.endsWith(".ttl") && validId(url.slice(folder.length, -4)));
  }
  async function makeFolder(url: string, parent: string) {
    const head = await fetch(url, { method: "HEAD" });
    if (head.status === 404) {
      await privateAt(parent);
      check((await fetch(url + (pinned === "wac" ? ".acl" : ".acr"))).status === 404);
      await fetch(url, {
        method: "PUT",
        headers: {
          "content-type": "text/turtle",
          "if-none-match": "*",
          link: '<http://www.w3.org/ns/ldp#BasicContainer>; rel="type"',
        },
        body: "",
      });
    } else check(head.status === 200);
    await privateAt(url);
  }
  async function read(url: string): Promise<HostingBookmark> {
    local(url);
    const verified = await privateAt(url);
    const { dataset, etag } = await getHostingFile(fetch, url, "request");
    const data = entities.HostingAction.parse(url, dataset);
    ensure(
      verified === etag &&
        data &&
        data.event &&
        data.event.endsWith("#it") &&
        data.actor &&
        data.recipient === owner &&
        validId(data.assignmentId),
    );
    const target = hostedTarget(data.event.slice(0, -3));
    ensure(target && !target.assignmentId && target.storageRoot !== storageRoot);
    const contact = hostingContact(
      { ...target, owner: data.actor, assignmentId: data.assignmentId },
      owner,
    );
    check(pointer(url, contact).equals(dataset));
    return { url, etag, contact };
  }
  async function scan() {
    const head = await fetch(folder, { method: "HEAD" });
    if (head.status === 404) return { saved: [], unavailable: false };
    check(head.status === 200);
    await privateAt(settings);
    await privateAt(folder);
    const entries = await readContainerMembers(fetch, folder, {
      scope: folder,
      maxBytes: 1024 * 1024,
      maxQuads: 8192,
    });
    ensure(entries && entries.length <= 256);
    const saved: HostingBookmark[] = [];
    let unavailable = false;
    for (const entry of entries) {
      try {
        saved.push(await read(entry.url));
      } catch {
        sessionGuard();
        unavailable = true;
      }
    }
    return { saved, unavailable };
  }
  async function list(): Promise<HostingBookmark[]> {
    const { saved, unavailable } = await scan();
    ensure(!unavailable, "Can’t check every saved co-host link.");
    return saved;
  }
  async function remember(value: HostingContact) {
    const c = { ...value };
    const target = hostedTarget(c.brief);
    ensure(
      target &&
        target.storageRoot !== storageRoot &&
        sameReviewed(c, hostingContact({ ...target, owner: c.owner }, owner)),
    );
    const known = await list();
    const found = known.find((row) => sameReviewed(row.contact, c));
    if (found) return found;
    ensure(known.length < 256, "Remove an old link to make room.");
    await makeFolder(settings, storageRoot);
    await makeFolder(folder, settings);
    const url = `${folder}${hostingId()}.ttl`;
    check((await fetch(url + (pinned === "wac" ? ".acl" : ".acr"))).status === 404);
    const etag = await putHostingFile(fetch, url, "request", pointer(url, c), null, async () => {
      await privateAt(folder);
      sessionGuard();
    });
    const saved = await read(url);
    check(saved.etag === etag && sameReviewed(saved.contact, c));
    return saved;
  }
  async function forget(row: HostingBookmark) {
    const copy = structuredClone(row);
    local(copy.url);
    await privateAt(folder);
    check(sameReviewed(await read(copy.url), copy));
    await fetch(copy.url, { method: "DELETE", headers: { "if-match": copy.etag } }).catch(
      () => undefined,
    );
    check((await fetch(copy.url, { method: "HEAD" })).status === 404);
  }
  return { list, scan, remember, forget };
}
