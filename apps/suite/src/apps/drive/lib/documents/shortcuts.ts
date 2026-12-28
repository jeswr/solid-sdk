// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
/**
 * Documents in folders. Docs, Sheets, Slides and Notes each keep their documents in a folder of
 * their own, so a Drive folder holds a small file that points to one: a bookmark, which other
 * apps can read too. Drive shows the document in its place, and moves only that file.
 */
import { RdfFetchError } from "@jeswr/fetch-rdf";
import { isDirectChild } from "@jeswr/suite-sdk/shared";
import { NS } from "@jeswr/suite-vocab";
import { withBrowserLock } from "@/lib/browser-lock";
import { mayOpenAddress } from "@/lib/other-pods/address";
import { mapConcurrent } from "@/lib/parallel";
import type { PodSession } from "@/lib/session/types";
import { type DocumentApp, type DriveClient, DriveError, type DriveItem } from "../client/client";
import { isOwnStorage } from "../client/ownership";
import { sameGraph } from "../client/rdf";
import { isCheckedTag } from "../client/server-gaps";
import { isShortcut, nameOf, SHORTCUT_ENDING } from "../files/paths";
import { childUrl } from "../operations/operations";
import { type AppDocument, documentApp, documentNoun, listDocuments } from "./documents";

/** Names tried before giving up on finding a free one. */
const ATTEMPTS = 50;

/** What a shortcut is called until the document it points to is known. */
export const shortcutName = (url: string): string => nameOf(url).slice(0, -SHORTCUT_ENDING.length);

/** The item to act on: the document that a shortcut stands for, or the item itself. */
export function subjectOf<T extends DriveItem>(item: T): T | DriveItem {
  if (!item.target || !item.app) return item;
  const folder = item.target.endsWith("/");
  return {
    url: item.target,
    name: item.name,
    kind: folder ? "folder" : "file",
    ...(folder ? { workbook: true as const } : { app: item.app }),
    ...(item.excerpt ? { excerpt: item.excerpt } : {}),
    ...(item.modified ? { modified: item.modified } : {}),
  };
}

/** The app whose document is at this address of the person's own storage. */
export function appOfDocument(url: string, storageUrl: string): DocumentApp | undefined {
  if (!isOwnStorage(url, storageUrl)) return undefined;
  if (url.endsWith("/"))
    return isDirectChild(url.slice(0, -1), new URL("sheets/", storageUrl).href)
      ? "sheets"
      : undefined;
  return documentApp({ url, kind: "file" }, storageUrl);
}

/** Where a shortcut points, or `undefined` when the file is no shortcut. */
export async function readShortcut(client: DriveClient, url: string): Promise<string | undefined> {
  return (await readBookmark(client, url))?.url;
}

async function readBookmark(client: DriveClient, url: string) {
  const read = await client.readRdf(url);
  if (!read) return undefined;
  const { parseBookmark } = await import("@jeswr/solid-bookmark");
  // The file names itself by the address it was written at, and it may have been moved since.
  const [named, ...others] = new Set(
    [...read.dataset]
      .filter(({ predicate }) => predicate.value === `${NS.RDF}type`)
      .map(({ subject }) => subject)
      .filter(({ termType }) => termType === "NamedNode")
      .map(({ value }) => value.split("#", 1)[0] as string),
  );
  const bookmark = parseBookmark(others.length === 0 && named ? named : url, read.dataset);
  return bookmark && { ...bookmark, version: read };
}

/** Remove just the pointer the person saw. A fresh HEAD alone could authorize
 * deleting a different document's pointer placed at that address in the meantime. */
export async function removePlacement(client: DriveClient, item: DriveItem): Promise<void> {
  const { url, target } = item;
  if (
    !target ||
    !isShortcut(url) ||
    !isOwnStorage(url, client.storageUrl) ||
    !appOfDocument(target, client.storageUrl)
  )
    throw new DriveError("failed", 400, url);
  const bookmark = await readBookmark(client, url);
  if (bookmark?.url !== target || (item.etag && item.etag !== bookmark.version.etag))
    throw new DriveError("conflict", 412, url);
  const { etag, verifyHeaders, dataset } = bookmark.version;
  if (!etag || etag.startsWith("W/") || !verifyHeaders)
    throw new DriveError("missing-validator", 409, url);
  await client.remove(url, {
    ifMatch: etag,
    verifyHeaders: (headers) => {
      item.verifyHeaders?.(headers);
      return verifyHeaders(headers);
    },
    ...(isCheckedTag(etag)
      ? {
          commit: {
            identityChecks: [
              async () => {
                const again = await client.readRdf(url);
                if (again?.etag !== etag || !sameGraph(dataset, again.dataset))
                  throw new DriveError("conflict", 412, url);
              },
            ],
          },
        }
      : {}),
  });
}

/** A file name that says what the document is called. */
function fileStem(title: string): string {
  const words = title
    // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters have no place in a name
    .replace(/[/\\?#%:*"<>|\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[. ]+|[. ]+$/g, "");
  return [...words].slice(0, 80).join("").trim();
}

/** Put a document into a folder. Answers the shortcut's address; one already there will do. */
export async function placeDocument(
  client: DriveClient,
  folder: string,
  document: { readonly url: string; readonly title?: string | undefined },
): Promise<{ url: string; already: boolean }> {
  // Two tabs putting the same file in this folder must both check the latest list.
  return withBrowserLock(`solid-drive:place:${folder}`, () => placeOnce(client, folder, document));
}

async function placeOnce(
  client: DriveClient,
  folder: string,
  document: { readonly url: string; readonly title?: string | undefined },
) {
  const app = appOfDocument(document.url, client.storageUrl);
  if (!app) throw new DriveError("failed", 400, document.url);
  const target = async (url: string) => {
    try {
      return await readShortcut(client, url);
    } catch (error) {
      // An interrupted read might hide the very shortcut we are retrying.
      if (!isAnswer(error)) throw error;
      return undefined;
    }
  };
  const listed = await client.list(folder);
  const targets = await mapConcurrent(
    listed.filter((item) => isShortcut(item.url)),
    async ({ url }) => ({ url, target: await target(url) }),
  );
  const there = targets.find(({ target }) => target === document.url);
  if (there) return { url: there.url, already: true };
  const { serializeBookmark } = await import("@jeswr/solid-bookmark");
  const title = document.title?.trim();
  const stem = fileStem(title ?? "") || documentNoun(app);
  const taken = new Set(listed.map(({ url }) => url));
  for (let n = 1; n <= ATTEMPTS; n += 1) {
    const url = childUrl(folder, `${stem}${n === 1 ? "" : ` ${n}`}${SHORTCUT_ENDING}`);
    if (taken.has(url)) continue;
    const body = await serializeBookmark(url, {
      url: document.url,
      ...(title ? { title } : {}),
      created: new Date(),
    });
    try {
      await client.write(
        url,
        new Blob([body], { type: "text/turtle" }),
        { contentType: "text/turtle", ifNoneMatch: "*" },
        { kind: "protect-ancestors" },
      );
      return { url, already: false };
    } catch (error) {
      if (!(error instanceof DriveError && error.kind === "conflict")) throw error;
      // The other writer may be on another device, outside this browser's lock.
      if ((await target(url)) === document.url) return { url, already: true };
    }
  }
  throw new DriveError("conflict", 412, folder);
}

export interface Placed {
  /** By the shortcut's address: the document it stands for. */
  readonly documents: ReadonlyMap<string, AppDocument>;
  /** Shortcuts to a document that is gone, such as one in Trash. It takes its place on return. */
  readonly gone: ReadonlySet<string>;
  /** Shortcuts that nothing is known about for now, because the storage didn't answer properly. */
  readonly unread: ReadonlySet<string>;
}

/**
 * Only the bookmark itself is inside the folder the reader agreed to open. Use its title,
 * never list the sender's app folders or follow a target to get its name. Opening it goes
 * through Drive's foreign document page, which checks the file and asks for its own consent.
 */
export async function foreignPlaced(
  client: DriveClient,
  shortcuts: readonly DriveItem[],
  session: Pick<PodSession, "storageUrl" | "mode">,
): Promise<Placed> {
  const documents = new Map<string, AppDocument>();
  const unread = new Set<string>();
  const folder = client.storageUrl;
  if (!isOwnStorage(folder, session.storageUrl)) {
    await mapConcurrent(shortcuts, async (item) => {
      if (!isShortcut(item.url) || !isDirectChild(item.url, folder)) return;
      const bookmark = await readBookmark(client, item.url).catch(() => {
        unread.add(item.url);
        return undefined;
      });
      if (!bookmark) return;
      const { url, title } = bookmark;
      if (isOwnStorage(url, session.storageUrl) || !mayOpenAddress(session, url)) return;
      // A top-level app folder beside the sender's Drive. On a multi-user host the
      // storage path has to match too, not just the hostname.
      const root = new URL(url.endsWith("/") ? "../.." : "..", url).href;
      const drive = folder.indexOf("/drive/", new URL(folder).origin.length);
      if (!isOwnStorage(item.url, root) || (drive >= 0 && root !== folder.slice(0, drive + 1)))
        return;
      const app = appOfDocument(url, root);
      if (!app) return;
      documents.set(item.url, {
        url,
        app,
        folder,
        name: title?.trim() || shortcutName(item.url),
        kind: app === "sheets" ? "folder" : "file",
        ...(app === "sheets" ? { workbook: true } : {}),
        ...(item.modified ? { modified: item.modified } : {}),
      });
    });
  }
  return { documents, unread, gone: new Set() };
}

/** What a server says when the same request may do better later, or after signing in again. */
const PASSING = new Set([401, 408, 425, 429]);

/**
 * Whether a failed read says something about the file: it is refused, gone or not RDF at all. A
 * Community Solid Server answers 501 for a file that it can't turn into RDF.
 */
export const isAnswer = (error: unknown): boolean =>
  error instanceof DriveError
    ? error.status === 501 ||
      (error.status >= 400 && error.status < 500 && !PASSING.has(error.status))
    : error instanceof RdfFetchError &&
      error.contentType !== undefined &&
      // The connection was lost part way.
      !(error.cause instanceof TypeError);

/** The documents that these shortcuts stand for, still under their file names. */
export async function findPlaced(
  client: DriveClient,
  shortcuts: readonly DriveItem[],
  /** A sharing decision needs every answer. A listing can show what it knows so far. */
  { strict = false, signal }: { strict?: boolean; signal?: AbortSignal | undefined } = {},
): Promise<Placed> {
  const unread = new Set<string>();
  const targets = await mapConcurrent(shortcuts, async ({ url }) => {
    signal?.throwIfAborted();
    const target = await readShortcut(client, url).catch((error: unknown) => {
      if (strict) throw error;
      if (!isAnswer(error)) unread.add(url);
      return undefined;
    });
    return { url, target };
  });
  signal?.throwIfAborted();
  const wanted = targets.filter(
    (row): row is { url: string; target: string } =>
      row.target !== undefined && appOfDocument(row.target, client.storageUrl) !== undefined,
  );
  if (wanted.length === 0) return { documents: new Map(), gone: new Set(), unread };
  const { items, failed } = await listDocuments(
    client,
    (folder) => wanted.some(({ target }) => target.startsWith(folder)),
    strict,
    signal,
  );
  if (strict && failed.length) throw failed[0]?.error;
  const known = new Map(items.map((item) => [item.url, item]));
  const documents = new Map<string, AppDocument>();
  const gone = new Set<string>();
  for (const { url, target } of wanted) {
    const document = known.get(target);
    const failure = failed.find(({ folder }) => target.startsWith(folder));
    if (document) documents.set(url, document);
    // A folder that can't be read says nothing about what is in it.
    else if (!failure) gone.add(url);
    else if (!isAnswer(failure.error)) unread.add(url);
  }
  return { documents, gone, unread };
}

/** The shortcut as a row: the document's own name, app and date, under the shortcut's address. */
export function asPlaced<T extends DriveItem>(shortcut: T, document: DriveItem): T {
  const { app, modified, size, excerpt } = document;
  const {
    modified: _modified,
    size: _size,
    ...own
  } = shortcut as T & { modified?: unknown; size?: unknown };
  return {
    ...own,
    name: document.name,
    app: document.workbook ? "sheets" : app,
    target: document.url,
    ...(modified ? { modified } : {}),
    ...(size !== undefined ? { size } : {}),
    ...(excerpt ? { excerpt } : {}),
  } as T;
}
