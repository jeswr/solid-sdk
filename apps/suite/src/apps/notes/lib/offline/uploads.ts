// AUTHORED-BY GPT-6.3 Astra
import { isStrongEtag } from "../../../../lib/strong-etag";
import { notesMediaContainer, readCappedBlob } from "../images";
import { MAX_RECORDING_BYTES } from "../recordings";

const PREFIX = "suite.notes.uploads.v1:";
const UPLOAD = /^([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})\.[a-z0-9]+$/;
/** A queued attachment may still have just its local id, with no address. */
export const uploadId = (name: string) => UPLOAD.exec(name)?.[1];

// A server can acknowledge the create without sending a version. Keep a
// checksum in that case, so saving a note never has to download its own file.
async function checksum(blob: Blob) {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", await blob.arrayBuffer()));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export interface UnclaimedUpload {
  url: string;
  etag: string | null;
  hash?: string | undefined;
  bytes: number;
  current: () => boolean;
  forget: () => void;
}

/** Called only on an old, unreferenced file, before the final check for new links. */
export async function originalUploadVersion(
  upload: UnclaimedUpload,
  head: Response,
  http: typeof fetch,
) {
  const etag = head.headers.get("etag");
  if (!isStrongEtag(etag) || String(upload.bytes) !== head.headers.get("content-length"))
    return undefined;
  if (upload.etag !== null) return upload.etag === etag ? etag : undefined;
  // Never adopt a later HEAD's version on the strength of the name or size.
  const copy = await http(upload.url, { cache: "no-store", headers: { "if-match": etag } });
  if (copy.status !== 200 || copy.headers.get("etag") !== etag) {
    void copy.body?.cancel().catch(() => {});
    if (!copy.ok && ![404, 410, 412].includes(copy.status))
      throw Object.assign(new Error("Couldn't check an upload"), { status: copy.status });
    return undefined;
  }
  const file = await readCappedBlob(copy, upload.bytes);
  return file.size === upload.bytes && (await checksum(file)) === upload.hash ? etag : undefined;
}

/**
 * Only a successful create-only PUT can leave a receipt. Never infer ownership from a
 * recovered draft, a matching name, or a file adopted after a lost reply. One key per
 * upload lets other tabs finish their own writes without replacing the whole list.
 */
export function unfinishedUploads(webId: string, podRoot: string, active?: () => boolean) {
  const media = notesMediaContainer(podRoot);
  const key = (name: string) => PREFIX + JSON.stringify([webId, podRoot, name]);
  const start = key("").slice(0, -2);
  function forget(name: string) {
    try {
      localStorage.removeItem(key(name));
    } catch {
      // The checks for references still protect the file.
    }
  }
  return {
    async created(url: string, etag: string | null, file: Blob) {
      const name = url.slice(media.length);
      if (!url.startsWith(media) || !uploadId(name)) return;
      try {
        const version = isStrongEtag(etag) ? { etag } : { etag: null, hash: await checksum(file) };
        if (active?.() === false) return;
        localStorage.setItem(
          key(name),
          JSON.stringify({ ...version, bytes: file.size, at: Date.now() }),
        );
      } catch {
        // With no receipt the file stays for manual clean-up.
      }
    },
    /** Once saved it belongs to the note, even if that note is later deleted for good. */
    saved(body: string) {
      for (const [, name] of body.matchAll(/\/notes\/media\/([a-f0-9-]+\.[a-z0-9]+)/g))
        if (name && uploadId(name)) forget(name);
    },
    due(before: number) {
      const files: UnclaimedUpload[] = [];
      try {
        for (const entry of Object.keys(localStorage)) {
          if (!entry.startsWith(start)) continue;
          const [, , name] = JSON.parse(entry.slice(PREFIX.length));
          if (typeof name !== "string" || !uploadId(name) || entry !== key(name)) continue;
          const text = localStorage.getItem(entry);
          if (!text) continue;
          const { etag, hash, bytes, at } = JSON.parse(text);
          if (
            (isStrongEtag(etag) ||
              (etag === null && typeof hash === "string" && /^[a-f0-9]{64}$/.test(hash))) &&
            Number.isSafeInteger(bytes) &&
            bytes > 0 &&
            bytes <= MAX_RECORDING_BYTES &&
            Number.isSafeInteger(at) &&
            at > 0 &&
            at <= before
          )
            files.push({
              url: media + name,
              etag,
              hash,
              bytes,
              current: () => localStorage.getItem(entry) === text,
              forget: () => forget(name),
            });
        }
      } catch {
        // Unreadable device storage is never evidence of an abandoned upload.
        return [];
      }
      return files;
    },
  };
}
