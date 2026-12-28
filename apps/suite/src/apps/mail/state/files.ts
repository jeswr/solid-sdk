// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import {
  createSolidDriveClient,
  type DriveClient,
  isMissingItem,
} from "@/apps/drive/lib/client/client";
import { createFolder, uploadFile } from "@/apps/drive/lib/operations/operations";
import { saveBlob } from "@/lib/native/save-file";
import type { AttachmentView, MailClient } from "../lib/client";
import { mailHttpError } from "../lib/model";

type Reader = Pick<MailClient, "binaryFetch">;
interface Storage {
  fetch: typeof globalThis.fetch;
  storageUrl: string;
  webId: string;
  active?(): boolean;
}

/** The bytes of one attachment. */
export async function attachmentBlob(
  client: Pick<MailClient, "binaryFetch" | "draft">,
  { url, draft }: AttachmentView,
  signal: AbortSignal,
): Promise<Blob> {
  signal.throwIfAborted();
  const response = await client.binaryFetch(url, {
    signal,
    ...(draft ? { cache: "no-store" } : {}),
  });
  if (!response.ok) throw mailHttpError(response.status);
  const blob = await response.blob();
  signal.throwIfAborted();
  if (draft) await client.draft(draft.iri, draft.etag);
  return blob;
}

/** A lost PUT response is not a refusal. Check that exact copy before making another. */
async function savedCopy(drive: DriveClient, url: string, file: Blob, signal: AbortSignal) {
  let stored: Blob | undefined;
  try {
    stored = await drive.readLimited(url, file.size, { signal });
  } catch (error) {
    if (isMissingItem(error)) return false;
    throw error;
  }
  if (stored?.size !== file.size) return false;
  const chunk = 64 * 1024;
  for (let start = 0; start < file.size; start += chunk) {
    signal.throwIfAborted();
    const expected = new Uint8Array(await file.slice(start, start + chunk).arrayBuffer());
    const actual = new Uint8Array(await stored.slice(start, start + chunk).arrayBuffer());
    if (!expected.every((byte, index) => byte === actual[index])) return false;
  }
  return true;
}

/**
 * Puts files in "Mail attachments" in Drive, one after another. A file that fails doesn't stop
 * the others; a folder that can't be made stops everything.
 */
export async function saveToDrive<File extends { name: string; url: string }>(
  { fetch, storageUrl, webId, active }: Storage,
  files: readonly File[],
  read: (file: File) => Promise<Blob>,
  { signal, pending }: { signal: AbortSignal; pending: Map<string, string> },
  onStart: (index: number) => void = () => undefined,
): Promise<{ folder: string; failed: { file: File; error: unknown }[] }> {
  const drive = createSolidDriveClient({
    storageUrl,
    webId,
    fetch: (input, init) => {
      signal.throwIfAborted();
      if (active?.() === false) throw new DOMException("Session ended", "AbortError");
      const previous = init?.signal ?? (input instanceof Request ? input.signal : undefined);
      return fetch(input, {
        ...init,
        // A cached miss at a previously free name cannot settle an uncertain upload.
        cache: "no-store",
        signal: previous ? AbortSignal.any([signal, previous]) : signal,
      });
    },
  });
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
    signal.throwIfAborted();
    onStart(index);
    try {
      const blob = await read(file);
      signal.throwIfAborted();
      const confirmed = async () => {
        const destination = pending.get(file.url);
        if (!destination) return false;
        const saved = await savedCopy(drive, destination, blob, signal);
        // If the check itself failed, the next try must check the same destination first.
        pending.delete(file.url);
        return saved;
      };
      if (await confirmed()) continue;
      // Drive chooses the free name, including a suffix when the original is taken.
      const observed: DriveClient = {
        ...drive,
        write: async (url, ...args) => {
          try {
            return await drive.write(url, ...args);
          } catch (error) {
            const status = error instanceof Error && "status" in error ? Number(error.status) : 0;
            if (!(status >= 400 && status < 500)) pending.set(file.url, url);
            throw error;
          }
        },
      };
      try {
        await uploadFile(observed, folder, blob, file.name, "keep-both");
      } catch (error) {
        signal.throwIfAborted();
        if (!(await confirmed())) throw error;
      }
    } catch (error) {
      signal.throwIfAborted();
      failed.push({ file, error });
    }
  }
  return { folder, failed };
}

/**
 * The raw .eml lives in the (access-controlled, cross-origin) pod, where a plain link would
 * carry no credentials and `download` is ignored. Fetch it through the pod-scoped transport
 * (which refuses URLs outside the storage) and use the device's file saver.
 */
export async function downloadMessage(
  client: Reader,
  url: string,
  check?: () => void,
): Promise<void> {
  const response = await client.binaryFetch(url);
  if (!response.ok) throw mailHttpError(response.status);
  // A fixed message type: the browser never renders sender-controlled content.
  const type = "message/rfc822";
  const name = decodeURIComponent(new URL(url).pathname.split("/").pop() || "message.eml");
  const file = new Blob([await response.blob()], { type });
  check?.();
  await saveBlob(file, name, type);
}
