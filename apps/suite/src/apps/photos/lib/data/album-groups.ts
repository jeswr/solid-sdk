// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
import { removeGrant } from "@jeswr/pod-access/roles";
import type { GroupDirectory } from "@jeswr/suite-groups";
import type { PhotoStorage } from "../model";
import type { StoredAlbum } from "./albums";

/** Upload's item, original and thumbnail names (see model/upload.ts and purgePhoto's check). */
const ITEM = /^([a-zA-Z0-9][a-zA-Z0-9_-]*)\.ttl$/;
const ORIGINAL = /^(jpg|png|webp|tif|heic|avif)$/;

/**
 * What a viewer needs to see these photos: each photo's item document, original and thumbnail,
 * when they live in this library. Album membership is only a reference, so sharing an album
 * alone shares none of these.
 */
export async function photoResources(
  io: Pick<PhotoStorage, "root" | "loadPhoto">,
  refs: readonly string[],
): Promise<string[]> {
  const urls = new Set<string>();
  const items = `${io.root}items/`;
  for (const ref of new Set(refs)) {
    const item = new URL(ref);
    item.hash = "";
    // Photos imported by reference (e.g. Google Photos) are not in this pod's library, and a
    // name upload never writes (encoded, nested, with a query) is skipped, never refused, so
    // one bad reference can't stop the rest of the album from being shared.
    const id = item.href.startsWith(items) && ITEM.exec(item.href.slice(items.length))?.[1];
    if (!id) continue;
    const { photo } = await io.loadPhoto(item.href);
    if (!photo) continue;
    urls.add(item.href);
    // The item document names its binaries, which anyone who can edit it could change: only
    // this item's own original and thumbnail count, never another photo's or another document.
    const original = `${io.root}originals/${id}.`;
    if (
      photo.contentUrl.startsWith(original) &&
      ORIGINAL.test(photo.contentUrl.slice(original.length))
    )
      urls.add(photo.contentUrl);
    if (photo.thumbnailUrl === `${io.root}thumbs/${id}.webp`) urls.add(photo.thumbnailUrl);
  }
  return [...urls];
}

/** Photos added to an album become visible to the groups that album is shared with. */
export async function shareAddedPhotos(
  directory: Pick<GroupDirectory, "extend">,
  io: Pick<PhotoStorage, "root" | "loadPhoto">,
  album: string,
  refs: readonly string[],
): Promise<string[]> {
  const resources = await photoResources(io, refs);
  // Album and contents both stay inside the Photos library.
  return resources.length ? directory.extend(album, resources, { within: io.root }) : [];
}

/** The library id of a photo reference or of one of its files; undefined outside the library. */
function photoId(root: string, url: string): string | undefined {
  if (!url.startsWith(root)) return undefined;
  const path = url.slice(root.length).replace(/#.*$/, "");
  return /^(?:items|originals|thumbs)\/([a-zA-Z0-9][a-zA-Z0-9_-]*)\.[a-z]+$/.exec(path)?.[1];
}

/** Photos looked at for access that did not come from the album, per change. */
const CHECK_LIMIT = 100;

/** Who can still open photos that left an album its groups could see. */
export interface AccessLeft {
  /** Groups that can open them through another album. */
  elsewhere: string[];
  /** Groups with access the album did not give: the owner's to keep or remove. */
  direct: { group: string; refs: string[] }[];
  /** Groups whose access could not be checked or removed. */
  unconfirmed: string[];
}

/**
 * Photos that left an album stop being visible to its groups, unless another album shared with
 * the group holds them or the owner gave the access directly. `groups` had access to the album.
 */
export async function unshareRemovedPhotos(
  directory: Pick<GroupDirectory, "retract" | "holders">,
  io: Pick<PhotoStorage, "root">,
  album: string,
  refs: readonly string[],
  groups: readonly string[],
  albums: readonly Pick<StoredAlbum, "url" | "members">[],
): Promise<AccessLeft> {
  const left = new Map(
    refs.flatMap((ref) => {
      const id = photoId(io.root, ref);
      return id ? [[id, ref] as const] : [];
    }),
  );
  const id = (url: string) => photoId(io.root, url) ?? "";
  const result = await directory.retract(album, {
    resource: (url) => left.has(id(url)),
    // An album that isn't loaded may still hold the photo; the directory checks who can open it.
    holds: (collection, url) => {
      const other = albums.find((entry) => entry.url === collection);
      return !other || other.members.some((ref) => id(ref) === id(url));
    },
  });
  const elsewhere = new Set(result.kept.map(({ group }) => group));
  const unconfirmed = new Set(result.failed.map(({ group }) => group));
  const settled = new Set(
    [
      // The photo's document decides below whether the group still has access of its own.
      ...result.removed.filter(({ url }) => url.startsWith(`${io.root}items/`)),
      ...result.kept,
      ...result.failed,
    ].map(({ group, url }) => JSON.stringify([group, id(url)])),
  );
  const direct = new Map<string, string[]>();
  let checked = 0;
  for (const [photo, ref] of left) {
    const open = groups.filter((group) => !settled.has(JSON.stringify([group, photo])));
    if (!open.length) continue;
    if (++checked > CHECK_LIMIT) {
      for (const group of open) unconfirmed.add(group);
      break;
    }
    try {
      const holders = await directory.holders(ref.replace(/#.*$/, ""));
      for (const group of open)
        if (holders.includes(group)) direct.set(group, [...(direct.get(group) ?? []), ref]);
    } catch {
      for (const group of open) unconfirmed.add(group);
    }
  }
  return {
    elsewhere: [...elsewhere],
    direct: [...direct].map(([group, refs]) => ({ group, refs })),
    unconfirmed: [...unconfirmed],
  };
}

/** Remove groups' own access to photos (document, original and thumbnail) at the owner's word. */
export async function removePhotoAccess(
  io: Pick<PhotoStorage, "root" | "loadPhoto">,
  session: { fetch: typeof globalThis.fetch; webId: string; storageUrl: string },
  access: AccessLeft["direct"],
): Promise<void> {
  for (const { group, refs } of access) {
    const result = await removeGrant(
      await photoResources(io, refs),
      { type: "group", id: group },
      { fetch: session.fetch, webId: session.webId, root: session.storageUrl, model: "wac" },
    );
    if (result.failed.length) throw result.failed[0]?.error;
  }
}
