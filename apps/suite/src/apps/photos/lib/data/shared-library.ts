// AUTHORED-BY Claude Opus 5.6
import { RedirectRefusedError, refuseRedirects } from "@jeswr/guarded-fetch";
import { isNotRdf } from "@/lib/not-rdf";
import type { PodSession } from "@/lib/session/pod-session";
import { type PhotoStorageOptions, photoStorage } from "../model";
import type { LibraryPhoto } from "./library";
import { collect, statusOf } from "./shared";
import { documentOf, photosFolder } from "./shared-link";

/** Why a shared album or photo can't be shown; `other` is a file that isn't one. */
export class SharedLinkError extends Error {
  constructor(readonly reason: "private" | "denied" | "missing" | "other" | "unreachable") {
    super(reason);
    this.name = "SharedLinkError";
  }
}
export interface SharedPhotos {
  readonly title: string;
  readonly description?: string;
  readonly photos: LibraryPhoto[];
  /** Photos in the album that this reader can't open. */
  readonly hidden: number;
  /** Reads pictures from the owner's Photos folder, and from nowhere else. */
  readonly source: { readonly fetch: typeof fetch; readonly storageUrl: string };
}
/** Reads without the person's sign-in, so another server can't tell who opened a link. */
export const anonymousFetch: typeof fetch = (input, init) =>
  fetch(input, { ...init, credentials: "omit", redirect: "error" });

/** The demo's own people: their storage is in this browser, and nothing is asked of a server. */
export function inDemo(url: string, session: Pick<PodSession, "mode">) {
  return session.mode === "demo" && new URL(url).hostname.endsWith(".demo.pod");
}
/** A link can be read at once in the demo and on the person's own server. */
export function opensAtOnce(url: string, session: Pick<PodSession, "mode" | "storageUrl">) {
  return inDemo(url, session) || new URL(url).origin === new URL(session.storageUrl).origin;
}
/** Nothing is ever written through a shared link: every destination check refuses. */
export const READ_ONLY: PhotoStorageOptions = { verifyDestination: async () => false };
export async function readSharedPhotos(
  url: string,
  kind: "albums" | "items",
  transport: typeof fetch,
  signedIn: boolean,
): Promise<SharedPhotos> {
  const folder = photosFolder(url, kind);
  if (!folder) throw new SharedLinkError("missing");
  const http = refuseRedirects(transport);
  const io = photoStorage(http, new URL("../", folder).href, READ_ONLY);
  const source = { fetch: http, storageUrl: folder };
  const load = async (item: string): Promise<LibraryPhoto[]> => {
    const { photo, etag } = await io.loadPhoto(item);
    // A shared photo's files are its own; an address elsewhere is never followed.
    if (!photo?.contentUrl.startsWith(folder)) return [];
    const { thumbnailUrl, ...rest } = photo;
    return [
      {
        ...rest,
        ...(thumbnailUrl?.startsWith(folder) ? { thumbnailUrl } : {}),
        url: item,
        ref: `${item}#it`,
        etag,
        readOnly: true,
      },
    ];
  };
  try {
    if (kind === "items") {
      const photos = await load(documentOf(url));
      if (!photos[0]) throw new SharedLinkError("other");
      return { title: photos[0].name, photos, hidden: 0, source };
    }
    const { album } = await io.loadAlbum(url);
    if (!album) throw new SharedLinkError("other");
    const items = `${folder}items/`;
    const listed = album.members.filter(
      (ref) => ref.startsWith(items) && photosFolder(ref, "items") === folder,
    );
    const { items: photos } = await collect(listed.map(documentOf), load);
    return {
      title: album.name,
      ...(album.description ? { description: album.description } : {}),
      photos,
      hidden: album.members.length - photos.length,
      source,
    };
  } catch (error) {
    if (error instanceof SharedLinkError) throw error;
    const status = statusOf(error);
    if (status === 401 || status === 403)
      throw new SharedLinkError(signedIn ? "denied" : "private");
    if (status === 404 || status === 410 || error instanceof RedirectRefusedError)
      throw new SharedLinkError("missing");
    throw new SharedLinkError(isNotRdf(error) ? "other" : "unreachable");
  }
}
