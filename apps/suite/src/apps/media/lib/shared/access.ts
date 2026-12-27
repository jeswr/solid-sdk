// AUTHORED-BY Codex GPT-6
import { parseRdf } from "@jeswr/fetch-rdf";
import { checkOwnerOnlyAuto, checkPresetAccess } from "@jeswr/pod-access";
import { isSecuring, setGrants } from "@jeswr/pod-access/roles";
import {
  type MediaList,
  type MediaListData,
  type MediaRecord,
  parseMediaList,
  serializeSharedMediaList,
} from "@jeswr/solid-media-log";
import type { StorageClient } from "@jeswr/storage-client";
import { privateContainerCheck } from "@/lib/private-container";
import { openPodClient } from "@/lib/session/pod-client";
import type { PodSession } from "@/lib/session/pod-session";
import { ShareError } from "@/shell/share/types";
import { descriptionOf, digestIn, MAX_SHARED_BYTES } from "./address";
import {
  assertSelected,
  binding,
  closingHere,
  folderDigest,
  InactiveFolder,
  ownDigest,
  sharedRoot,
} from "./binding";
import { contentsOf } from "./contents";

/** Folder access can't take away a permission written on a child in its own right. */
async function checkInherited(session: PodSession, url: string, storage: StorageClient) {
  if (!(await checkPresetAccess({ storage, url, ownerWebId: session.webId, acpDialect: "detect" })))
    throw new ShareError("unsupported");
}

export async function checkMember(session: PodSession, url: string, opened?: StorageClient) {
  const storage = opened ?? (await openPodClient(session)).storage;
  await checkInherited(session, url, storage);
  const folder = new URL(".", url).href;
  // A successful revocation can be the only record of an interrupted ending.
  if (
    digestIn(folder) &&
    (await isSecuring(folder, {
      fetch: session.fetch,
      root: session.storageUrl,
      webId: session.webId,
      kind: "folder",
    }))
  )
    throw new InactiveFolder();
}

/**
 * Apply the same check to individual people, general access and groups. Group changes have
 * their own writer. Neither writer may touch an ancestor, another list or a listed child.
 */
function forFolder(session: PodSession, folder: string, check?: () => Promise<void>): typeof fetch {
  return async (input, init) => {
    const request = input instanceof Request ? input : undefined;
    const method = (init?.method ?? request?.method ?? "GET").toUpperCase();
    if (method !== "GET" && method !== "HEAD" && method !== "OPTIONS") {
      const url = request?.url ?? String(input);
      if (method !== "PUT" || (url !== `${folder}.acl` && url !== `${folder}.acr`))
        throw new ShareError("unsupported");
      await check?.();
      if (session.active?.() === false) throw new ShareError("forbidden");
      const reply = await session.fetch(input, { ...init, redirect: "manual" });
      if (reply.ok && ![200, 201, 204, 205].includes(reply.status)) throw new ShareError("network");
      return reply;
    }
    return session.fetch(input, init);
  };
}

/** Never share a note or title added on a different device behind the open dialog.
 * Titles already removed there stay off the list. */
export function chosenList(list: MediaList, current: MediaListData | undefined) {
  const shown = new Map(list.data.items.map((item) => [item.id, item]));
  if (
    current?.purpose !== "collection" ||
    current.title !== list.data.title ||
    current.description !== list.data.description ||
    current.items.some(({ id, item, note, name }) => {
      const other = shown.get(id);
      return other?.item !== item || other.note !== note || other.name !== name;
    })
  )
    throw new TypeError("This list changed. Refresh it before sharing.");
  return current;
}

export interface Choice {
  list: MediaList;
  records: readonly MediaRecord[];
}

/** Without the choice shown to the owner, this adapter can only read access. */
export function sharingSession(session: PodSession, folder: string, choice?: Choice): PodSession {
  const check = privateContainerCheck(session, "Media");
  return {
    ...session,
    fetch: forFolder(session, folder, async () => {
      if (!choice) throw new ShareError("unsupported");
      const { list, records } = choice;
      const { storage } = await openPodClient(session);
      const digest = folderDigest(storage, folder);
      if ((await ownDigest(storage, list.url)) !== digest) throw new ShareError("unsupported");
      const url = descriptionOf(folder);
      await Promise.all([
        check(sharedRoot(storage), false),
        checkMember(session, binding(storage, digest).url, storage),
        checkMember(session, url, storage),
      ]);
      const read = (where: string) =>
        storage.readRdf(where, { maxBytes: MAX_SHARED_BYTES, revalidate: true });
      const [source, { dataset }] = await Promise.all([read(list.url), read(url)]);
      const data = chosenList(list, parseMediaList(list.url, source.dataset));
      const allowed = await serializeSharedMediaList(
        url,
        contentsOf(data, records, session.storageUrl),
      );
      const expected = await parseRdf(allowed, "text/turtle", { baseIRI: url });
      // A successful parse alone could hide a second, unrelated subject or a private note.
      // The shared-list writer uses stable named nodes, so compare the complete graphs.
      if (
        dataset.size !== expected.size ||
        [...expected].some((statement) => !dataset.has(statement))
      )
        throw new ShareError("unsupported");
      await assertSelected(storage, folder);
      if (closingHere(session.webId, session.storageUrl).load().has(folder))
        throw new ShareError("unsupported");
    }),
  };
}

async function ownerOnly(session: PodSession, folder: string, ending: boolean): Promise<void> {
  const { storage } = await openPodClient(session);
  folderDigest(storage, folder);
  const { webId, storageUrl: root } = session;
  const { failed } = await setGrants(
    [folder],
    [{ agent: { type: "webid", id: webId }, role: "manager", inherited: false, source: folder }],
    // Change the access document's version even if no grant is visible yet.
    // A first grant already in flight must fail its If-Match after this write.
    {
      fetch: forFolder(session, folder),
      root,
      webId,
      kind: "folder",
      ownOnly: true,
      securing: ending,
    },
  );
  if (failed.length) throw new ShareError("forbidden");
  await privateContainerCheck(session, "Media")(folder, false);
  // The demo check establishes only which backend answered. Verify its effective
  // folder rule too, so a write that didn't actually revoke a viewer isn't enough.
  if (
    session.mode === "demo" &&
    !(await checkOwnerOnlyAuto({ storage, url: folder, ownerWebId: webId })).private
  )
    throw new ShareError("forbidden");
  await checkInherited(session, descriptionOf(folder), storage);
}

/** Remove all grants on this folder, even when deleting its description failed. */
export function closeToOthers(session: PodSession, folder: string) {
  return ownerOnly(session, folder, true);
}

/** The real container check installs an owner-only policy on creation. The demo
 * check only verifies the backend, so install its policy before the first file
 * goes in, too. Reading the audience can then stay a read. */
export function privateSharingFolder(session: PodSession) {
  const check = privateContainerCheck(session, "Media");
  return (url: string, created: boolean) =>
    created && digestIn(url) && session.mode === "demo"
      ? ownerOnly(session, url, false)
      : check(url, created);
}
