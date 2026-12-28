// AUTHORED-BY Codex GPT-6
import { isStrongEtag } from "@/lib/strong-etag";
import { MailError, type MailStore, mailHttpError } from "./io.js";

/** Stop reading as soon as an attachment exceeds the allowed size. */
export async function cappedBlob(response: Response, limit: number): Promise<Blob | undefined> {
  const body = response.body;
  if (!body) return new Blob([]);
  if (Number(response.headers.get("content-length")) > limit) {
    void body.cancel().catch(() => {});
    return undefined;
  }
  const reader = body.getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
    size += chunk.value.byteLength;
    if (size > limit) {
      void reader.cancel().catch(() => {});
      return undefined;
    }
    chunks.push(chunk.value);
  }
  return new Blob(chunks);
}

// Never take a new version for a cleanup retry. A draft reuses file names.
const uploaded = new WeakMap<MailStore, Map<string, string | null>>();

export async function rememberUpload(
  store: MailStore,
  url: string,
  version: string | null,
  data: Blob,
  contentType: string,
) {
  if (!isStrongEtag(version)) {
    // CSS gives no version on PUT. A subsequent GET must still hold this file,
    // including its type, before the draft can point to it.
    const read = await store.fetch(url, { cache: "no-store", signal: AbortSignal.timeout(30_000) });
    if (
      read.status !== 200 ||
      (read.url && read.url !== url) ||
      read.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !==
        contentType.toLowerCase()
    ) {
      void read.body?.cancel().catch(() => {});
      throw new MailError("conflict", 412);
    }
    const stored = await cappedBlob(read, data.size);
    if (stored?.size !== data.size) throw new MailError("conflict", 412);
    const bytes = new Uint8Array(await stored.arrayBuffer());
    if (new Uint8Array(await data.arrayBuffer()).some((value, index) => bytes[index] !== value))
      throw new MailError("conflict", 412);
    const tag = read.headers.get("etag");
    version = isStrongEtag(tag) ? tag : null;
  }
  const versions = uploaded.get(store) ?? new Map<string, string | null>();
  versions.set(url, version);
  uploaded.set(store, versions);
  return version;
}

export function forgetUpload(store: MailStore, url: string) {
  uploaded.get(store)?.delete(url);
}

/** What the storage holds now. Undefined for a missing file, null for one without a version. */
export async function storedVersion(
  store: MailStore,
  url: string,
): Promise<string | null | undefined> {
  for (const method of ["HEAD", "GET"]) {
    const read = await store.fetch(url, {
      method,
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    });
    void read.body?.cancel().catch(() => {});
    if (read.url && read.url !== url) return null;
    if (read.status === 404) return undefined;
    if (read.status !== 200 && read.status !== 405 && read.status !== 501)
      throw mailHttpError(read.status);
    const version = read.headers.get("etag");
    if (read.status === 200 && isStrongEtag(version)) return version;
  }
  return null;
}

/** Undefined for a missing file, null for one that cannot safely be deleted. */
export async function fileVersion(
  store: MailStore,
  url: string,
  failed?: (error: unknown) => void,
): Promise<string | null | undefined> {
  const known = uploaded.get(store)?.get(url);
  if (known !== undefined) return known;
  try {
    return await storedVersion(store, url);
  } catch (error) {
    failed?.(error);
    return null;
  }
}

/** Whether the file is gone. Keep an unverified or replaced file and say so. */
export async function clearFile(
  store: MailStore,
  url: string,
  version: string | null | undefined,
  remove: (url: string, etag: string) => Promise<void>,
) {
  if (version === undefined) return true;
  if (version === null) return false;
  try {
    await remove(url, version);
    forgetUpload(store, url);
    return true;
  } catch {
    return false;
  }
}
