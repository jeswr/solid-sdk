// AUTHORED-BY GPT-6.3 Astra
import { parseDocument } from "@jeswr/solid-docs/document";
import { workbookLayout } from "@jeswr/solid-sheets";
import { isStrongEtag } from "@/lib/strong-etag";
import type { DocumentChoice } from "../../../docs/lib/sharing/identity";
import type { DocumentApp, DriveClient } from "../client/client";
import { isCheckedTag } from "../client/server-gaps";
import { documentText } from "./documents";
import { appOfDocument } from "./shortcuts";

/** The shortcut is only a pointer. Take the name and identity together, before
 * offering access. A version of a workbook refers to its snapshot, never the
 * surrounding folder, whose date can change with every permission update. */
export async function readSelection(
  client: DriveClient,
  url: string,
  app: DocumentApp,
): Promise<{ identity?: DocumentChoice; title?: string | undefined }> {
  if (appOfDocument(url, client.storageUrl) !== app) return {};
  const version = (etag: string | undefined) =>
    isStrongEtag(etag) && !isCheckedTag(etag) ? { identity: { etag } } : {};
  if (app === "sheets") return version((await client.stat(workbookLayout(url).snapshot)).etag);
  const read = await client.readRdf(url);
  if (!read) return {};
  if (app === "slides")
    return { ...version(read.etag), title: documentText(read.dataset, url).title };
  const data = parseDocument(url, read.dataset);
  if (!data) return {};
  const { instanceId, creator, title } = data;
  // Older notes can be checked against their exact version. An older Docs
  // document can acquire an instance ID when it is opened in Docs.
  if (!instanceId) return { title, ...(app === "notes" && version(read.etag)) };
  return { identity: { instanceId, creator }, title };
}

/** An unreadable selection must not hold up a move. It can grant nothing. */
export function captureSelection(
  client: DriveClient,
  url: string,
  app: DocumentApp,
): ReturnType<typeof readSelection> {
  return readSelection(client, url, app).catch(() => ({}));
}
