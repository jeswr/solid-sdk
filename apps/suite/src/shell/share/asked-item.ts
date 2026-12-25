// AUTHORED-BY Claude Opus 5.6
/**
 * What an access request is really about, read from the owner's own file rather than taken from
 * the request: its name and kind, where it opens, and the other files its app needs to open it.
 */
import { fetchRdf } from "@jeswr/fetch-rdf";
import { refuseRedirects } from "@jeswr/guarded-fetch";
import type { Companion } from "@jeswr/pod-access/requests-solid";
import { appItemPage } from "@/lib/app-item";
import { encodeRef } from "@/lib/refs";
import type { PodSession } from "@/lib/session/types";

export type AskedThing =
  | "document"
  | "note"
  | "spreadsheet"
  | "presentation"
  | "project"
  | "album"
  | "photo"
  | "folder"
  | "file";
export interface AskedItem {
  url: string;
  thing: AskedThing;
  /** The name its app shows, else the file's own name. */
  name: string;
  /** Where the owner opens it. */
  href: string;
  /** Nothing is there any more. */
  missing?: true;
}
/** The files an app needs couldn't be read, so an approval could leave the person half-way in. */
export class AskedPartsError extends Error {
  constructor(options?: ErrorOptions) {
    super("The parts of this item couldn't be checked", options);
    this.name = "AskedPartsError";
  }
}

type Reader = Pick<PodSession, "fetch" | "storageUrl" | "webId" | "mode">;
const MAX_NAME = 80;
/** A thing's own text: without line breaks or characters that hide or reorder it. */
function readableName(value: string): string {
  const text = value
    .replace(/\p{Cf}/gu, "")
    .replace(/[\s\p{Cc}]+/gu, " ")
    .trim();
  const points = Array.from(text);
  return points.length > MAX_NAME ? `${points.slice(0, MAX_NAME - 1).join("")}…` : text;
}
/** The last part of the address, as the owner's file list shows it. */
function fileName(url: string): string {
  const part = new URL(url).pathname.split("/").filter(Boolean).at(-1) ?? url;
  try {
    return readableName(decodeURIComponent(part)) || part;
  } catch {
    return part;
  }
}
type Role = Companion["role"];
interface Kind {
  thing: AskedThing;
  href: string;
  /** Undefined when the file isn't what its place suggests. */
  title?(): Promise<string | undefined>;
  companions?(role: Role): Promise<Companion[]>;
}
const viewers = (urls: Iterable<string>): Companion[] =>
  [...new Set(urls)].map((url) => ({ url, role: "viewer" }));

/** What the app that keeps items at this address makes of it. Its code is loaded only here. */
function kindOf(url: string, session: Reader): Kind {
  const http = refuseRedirects(session.fetch);
  const read = async () => (await fetchRdf(url, { fetch: http })).dataset;
  const place = url.startsWith(session.storageUrl)
    ? url.slice(session.storageUrl.length).split("/")
    : [];
  const [app = "", section = "", item = ""] = place;
  const ttl = url.endsWith(".ttl");
  const direct = place.length === 2;
  const ref = encodeRef(url);
  const text = async () => {
    const { parseDocument } = await import("@jeswr/solid-docs/document");
    return parseDocument(url, await read());
  };
  if ((app === "docs" || app === "pod-docs") && direct && ttl)
    return {
      thing: "document",
      href: `/docs/d/${ref}`,
      title: async () => (await text())?.title,
      companions: async (role) => {
        const { documentGroupTargets, loadDocumentSharing } = await import(
          "@/apps/docs/lib/sharing/document-sharing"
        );
        const sharing = await loadDocumentSharing(session, url);
        // Someone else's comment is theirs to change, whoever may edit the document.
        return documentGroupTargets(sharing).flatMap((part) =>
          part === url
            ? []
            : [{ url: part, role: sharing.annotationAuthors?.has(part) ? "viewer" : role }],
        );
      },
    };
  if (app === "notes" && ttl && (direct || place.length === 3))
    return {
      thing: "note",
      href: `/notes/n/${ref}`,
      title: async () => (await text())?.title,
      companions: async () => {
        const { NoteSharingAdapter } = await import("@/apps/notes/lib/sharing");
        const body = (await text())?.body ?? "";
        return viewers(new NoteSharingAdapter({ url, body }, session).images);
      },
    };
  if (app === "slides" && direct && ttl) {
    const deck = async () => {
      const { parseDeck } = await import("@jeswr/solid-slides");
      return parseDeck(url, await read());
    };
    return {
      thing: "presentation",
      href: (appItemPage(url, session.storageUrl) as { href: string }).href,
      title: async () => (await deck())?.name,
      companions: async () => {
        const [{ deckImages }, { isUploadedTo }, found] = await Promise.all([
          import("@/apps/slides/lib/sharing"),
          import("@jeswr/solid-slides"),
          deck(),
        ]);
        // As in the Share dialog: only pictures uploaded to this presentation.
        return viewers(
          found
            ? deckImages(found, session.storageUrl).filter((picture) => isUploadedTo(url, picture))
            : [],
        );
      },
    };
  }
  if (app === "tasks" && section === "projects" && place.length === 3 && ttl)
    return {
      thing: "project",
      href: `/tasks/p/${ref}`,
      title: async () => {
        const [{ TaskTracker }, { DataFactory }, dataset] = await Promise.all([
          import("@/apps/tasks/lib/model/tracker"),
          import("n3"),
          read(),
        ]);
        const tracker = new TaskTracker(`${url}#this`, dataset, DataFactory);
        return tracker.isTracker ? tracker.title : undefined;
      },
      companions: async (role) => {
        const { projectFolder } = await import("@/apps/tasks/lib/model/rdf");
        return [{ url: projectFolder(url), role }];
      },
    };
  if (app === "sheets" && section && place.length === 3 && item === "")
    return {
      thing: "spreadsheet",
      href: `/sheets/s/${ref}`,
      title: async () => {
        const { readWorkbookDataset, workbookLayout } = await import("@jeswr/solid-sheets");
        const { dataset } = await fetchRdf(workbookLayout(url).index, { fetch: http });
        return readWorkbookDataset(url, dataset).title;
      },
    };
  if (app === "photos" && (section === "albums" || section === "items") && item) {
    const library = async () => {
      const [{ photoStorage }, { READ_ONLY }] = await Promise.all([
        import("@/apps/photos/lib/model"),
        import("@/apps/photos/lib/data/shared-library"),
      ]);
      return photoStorage(http, session.storageUrl, READ_ONLY);
    };
    const files = async (refs: readonly string[]) => {
      const { photoResources } = await import("@/apps/photos/lib/data/album-groups");
      return viewers((await photoResources(await library(), refs)).filter((file) => file !== url));
    };
    const album = async () => (await (await library()).loadAlbum(url)).album;
    return section === "albums"
      ? {
          thing: "album",
          href: `/photos/a/${ref}`,
          title: async () => (await album())?.name,
          companions: async () => files((await album())?.members ?? []),
        }
      : {
          thing: "photo",
          href: `/photos/p/${encodeRef(`${url}#it`)}`,
          title: async () => (await (await library()).loadPhoto(url)).photo?.name,
          companions: async () => files([url]),
        };
  }
  return plainKind(url);
}

/** What it is to Drive: a folder's address always ends in a slash, and sharing one shares it all. */
function plainKind(url: string): Pick<Kind, "thing" | "href"> {
  const ref = encodeRef(url);
  return url.endsWith("/")
    ? { thing: "folder", href: `/drive/f/${ref}` }
    : { thing: "file", href: `/drive/p/${ref}` };
}

const UNTITLED = "Untitled ";
const names = new WeakMap<typeof fetch, Map<string, Promise<AskedItem>>>();

async function readItem(session: Reader, url: string): Promise<AskedItem> {
  const kind = kindOf(url, session);
  const { thing, href } = kind;
  const response = await refuseRedirects(session.fetch)(url, {
    method: "HEAD",
    cache: "no-store",
  });
  if (response.status === 404 || response.status === 410)
    return { url, thing, href, name: fileName(url), missing: true };
  if (!kind.title) return { url, thing, href, name: fileName(url) };
  try {
    const title = await kind.title();
    if (title === undefined) throw new Error("Not what its folder suggests");
    return { url, thing, href, name: readableName(title) || `${UNTITLED}${thing}` };
  } catch {
    // Shown as the file or folder it is, rather than under a name nothing gave it.
    return { url, ...plainKind(url), name: fileName(url) };
  }
}

/** The real thing at an address a request names. Rejects when it couldn't be looked up. */
export function readAskedItem(session: Reader, url: string): Promise<AskedItem> {
  let known = names.get(session.fetch);
  if (!known) {
    known = new Map();
    names.set(session.fetch, known);
  }
  const reading = known.get(url);
  if (reading) return reading;
  const next = readItem(session, url);
  known.set(url, next);
  // Shared by everything that shows it at the same time; a later look reads it again.
  const forget = () => setTimeout(() => known.get(url) === next && known.delete(url), 5_000);
  next.then(forget, () => known.delete(url));
  return next;
}

/** The other files the item's app needs, as its own Share dialog would share them. */
export async function askedCompanions(
  session: Reader,
  url: string,
  role: Role,
): Promise<Companion[]> {
  try {
    return (await kindOf(url, session).companions?.(role)) ?? [];
  } catch (cause) {
    throw new AskedPartsError({ cause });
  }
}
