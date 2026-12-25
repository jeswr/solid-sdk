// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import { createSolidDriveClient, isMissingItem } from "@/apps/drive/lib/client/client";
import { createFolder, uploadFile } from "@/apps/drive/lib/operations/operations";
import type { AttachmentView, MailClient } from "../lib/client";
import { mailHttpError } from "../lib/model";

type Reader = Pick<MailClient, "binaryFetch">;
interface Storage {
  fetch: typeof globalThis.fetch;
  storageUrl: string;
  webId: string;
}

/** The bytes of one attachment. */
export async function attachmentBlob(
  client: Reader,
  { url }: Pick<AttachmentView, "url">,
): Promise<Blob> {
  const response = await client.binaryFetch(url);
  if (!response.ok) throw mailHttpError(response.status);
  return response.blob();
}

/**
 * Puts files in "Mail attachments" in Drive, one after another. A file that fails doesn't stop
 * the others; a folder that can't be made stops everything.
 */
export async function saveToDrive<File extends { name: string }>(
  { fetch, storageUrl, webId }: Storage,
  files: readonly File[],
  read: (file: File) => Promise<Blob>,
  onStart: (index: number) => void = () => undefined,
): Promise<{ folder: string; failed: { file: File; error: unknown }[] }> {
  const drive = createSolidDriveClient({ fetch, storageUrl, webId });
  const driveRoot = new URL("drive/", storageUrl).href;
  try {
    await drive.stat(driveRoot);
  } catch (error) {
    if (!isMissingItem(error)) throw error;
    await drive.createFolder(driveRoot, { kind: "inherit-verified" });
  }
  const folder = new URL("Mail%20attachments/", driveRoot).href;
  try {
    await drive.stat(folder);
  } catch (error) {
    if (!isMissingItem(error)) throw error;
    await createFolder(drive, driveRoot, "Mail attachments");
  }
  const failed: { file: File; error: unknown }[] = [];
  for (const [index, file] of files.entries()) {
    onStart(index);
    try {
      await uploadFile(drive, folder, await read(file), file.name, "keep-both");
    } catch (error) {
      failed.push({ file, error });
    }
  }
  return { folder, failed };
}

/**
 * The raw .eml lives in the (access-controlled, cross-origin) pod, where a plain link would
 * carry no credentials and `download` is ignored. Fetch it through the pod-scoped transport
 * (which refuses URLs outside the storage) and save it from a blob URL.
 */
export async function downloadMessage(client: Reader, url: string): Promise<void> {
  const response = await client.binaryFetch(url);
  if (!response.ok) throw mailHttpError(response.status);
  // A fixed message type: the browser never renders sender-controlled content.
  const href = URL.createObjectURL(
    new Blob([await response.arrayBuffer()], { type: "message/rfc822" }),
  );
  const link = document.createElement("a");
  link.href = href;
  link.download = decodeURIComponent(new URL(url).pathname.split("/").pop() || "message.eml");
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(href), 1000);
}
