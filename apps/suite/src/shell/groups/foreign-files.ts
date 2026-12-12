// AUTHORED-BY Claude Opus 5.5

import { createPodClient } from "@jeswr/storage-client";
import type { GroupsSession } from "./client";

/**
 * Files in the public groups folder that are not group documents (sst-kk3o). Securing the folder
 * deletes only the documents readers would trust (`.ttl`), so anything else someone else put there
 * while it was open stays, publicly readable under the folder's access, until the owner removes it.
 * Groups never read these files. Access and metadata documents are not listed.
 */
export function isForeignEntry(folder: string, url: string): boolean {
  if (!url.startsWith(folder) || url === folder) return false;
  const name = url.slice(folder.length);
  if (name.replace(/\/$/, "").includes("/")) return false;
  return !name.endsWith(".ttl") && !/\.(acl|acr|meta)$/.test(name);
}
async function storage(session: GroupsSession) {
  return (await createPodClient({ fetch: session.fetch, storage: session.storageUrl })).storage;
}
/** The folder's direct entries that are not group documents, sorted. */
export async function foreignFiles(session: GroupsSession, folder: string): Promise<string[]> {
  const client = await storage(session);
  const found: string[] = [];
  for await (const entry of client.listAll(folder))
    if (isForeignEntry(folder, entry.url)) found.push(entry.url);
  return found.sort();
}
/**
 * Remove one listed foreign entry, conditional on what is there now: an entry that changed (or
 * that has no validator) since it was checked is not deleted. A group document is never removed
 * here; the unverified-folder flow decides those.
 */
export async function removeForeignFile(
  session: GroupsSession,
  folder: string,
  url: string,
): Promise<void> {
  if (!isForeignEntry(folder, url)) throw new Error("Only other files in the groups folder");
  const client = await storage(session);
  const { etag } = await client.head(url);
  if (!etag) throw new Error("This file could not be removed safely. Reload and try again.");
  await client.delete(url, { ifMatch: etag });
}
