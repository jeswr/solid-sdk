// AUTHORED-BY Codex
// AUTHORED-BY Codex GPT-6
import { createPodScopedFetch } from "@jeswr/guarded-fetch";
import type { PodSession } from "@/lib/session/pod-session";
import { createSolidDriveClient, DriveError } from "../../drive/lib/client/client";
import {
  deleteForever as driveDeleteForever,
  restoreItems,
  trashItems,
} from "../../drive/lib/operations/operations";
import type { TrashEntry } from "../../drive/lib/operations/trash-index";
import {
  DOCUMENT_BUDGET,
  docContainerUrls,
  isDirectChild,
  parseDocument,
  readRdf,
} from "../lib/model";
import { DocumentReplacedError } from "../lib/model/incarnation";
import { compactDocumentLog } from "./compact";
import { comparingVersions } from "./version-fetch";

const podFetch = (session: PodSession) =>
  comparingVersions(createPodScopedFetch(session.storageUrl, { fetch: session.fetch }));
function clientFor(session: PodSession) {
  return createSolidDriveClient({
    storageUrl: session.storageUrl,
    webId: session.webId,
    fetch: podFetch(session),
  });
}
function driveRoot(session: PodSession) {
  return new URL("drive/", session.storageUrl).href;
}
function assertDocument(url: string, session: PodSession) {
  if (!isDirectChild(url, new URL("docs/", session.storageUrl).href))
    throw new Error("Expected a document in Docs");
  return docContainerUrls(url);
}
function assertRecords(entries: readonly TrashEntry[], session: PodSession) {
  for (const entry of entries) {
    const url = entry.original.endsWith("/")
      ? `${entry.original.slice(0, -1)}.ttl`
      : entry.original;
    assertDocument(url, session);
  }
}
/**
 * One Drive batch durably records both intents before removing either source. Both records carry
 * the document's `title`, and name each other as their pair, so that Trash can show them as one.
 */
export async function deleteDocument(
  url: string,
  session: PodSession,
  title?: string,
  expected?: string | { etag: string | null },
) {
  const layout = assertDocument(url, session);
  const client = clientFor(session);
  const [document, companion] = await Promise.all([
    client.stat(url),
    client.stat(layout.container).catch((error: unknown) => {
      if (error instanceof DriveError && error.kind === "not-found") return undefined;
      throw error;
    }),
  ]);
  // Check the actual document before compacting its updates or starting either
  // move. Drive then pins the source versions as it copies and removes them.
  if (expected !== undefined) {
    if (!document.etag || document.etag.startsWith("W/")) throw new DocumentReplacedError();
    if (typeof expected === "string") {
      const { dataset, etag } = await readRdf(url, podFetch(session), DOCUMENT_BUDGET);
      if (parseDocument(url, dataset)?.instanceId !== expected || document.etag !== etag)
        throw new DocumentReplacedError();
    } else if (document.etag !== expected.etag) throw new DocumentReplacedError();
  }
  // Check the folder once, after Drive has pinned every companion file.
  // A new occupant can now own those files. The snapshot's DELETE is final
  // and its address need not answer any more requests.
  let checked = false;
  const beforeDelete = async () => {
    if (session.active?.() === false) throw new DocumentReplacedError();
    if (checked) return;
    const siblings = await client.list(new URL(".", url).href);
    if (siblings.some((item) => item.url === url)) throw new DocumentReplacedError();
    checked = true;
  };
  const items = companion ? [document, { ...companion, beforeDelete }] : [document];
  if (items.length > 1) await compactDocumentLog(client, layout.updateLog, podFetch(session));
  // Trash lists what an app made by its title; the files keep their own names.
  const named = title
    ? items.map((item) => ({ ...item, name: title, app: "docs" as const }))
    : items;
  return trashItems(client, driveRoot(session), named, { webId: session.webId, now: new Date() });
}
/** Undo uses the exact Drive records returned by the delete batch. */
export async function restoreDocument(entries: readonly TrashEntry[], session: PodSession) {
  assertRecords(entries, session);
  return restoreItems(clientFor(session), driveRoot(session), entries);
}
/** Only Trash can permanently delete a document, after an explicit confirmation. */
export async function deleteForever(
  entries: readonly TrashEntry[],
  session: PodSession,
  confirmed: boolean,
) {
  if (!confirmed) throw new Error("Confirm Delete forever first");
  assertRecords(entries, session);
  return driveDeleteForever(clientFor(session), driveRoot(session), entries);
}
