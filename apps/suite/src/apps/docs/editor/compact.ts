// AUTHORED-BY Codex
// AUTHORED-BY Codex GPT-6
import { SolidUpdateStore } from "@jeswr/y-solid";
import { mergeUpdates } from "yjs";
import { mapConcurrent } from "../../../lib/parallel";
import { type DriveClient, DriveError } from "../../drive/lib/client/client";
import { assertUpdateIdentities } from "../lib/model/update-store";

import { liveFolder } from "./live-words";

/** An ETag the server checks a change against. A weak one, or none, never holds anything still. */
const strong = (etag: string | null | undefined): etag is string =>
  !!etag && !etag.startsWith("W/");
const sameBytes = (one: Uint8Array | null, other: Uint8Array) =>
  one?.length === other.length && one.every((byte, index) => byte === other[index]);

/**
 * Fold immutable Yjs updates before Drive has to copy and verify each one.
 * Preserve pending CRDT structs with mergeUpdates (rather than re-encoding a Doc).
 * A verified, durable merged update precedes every source deletion. Where the server can't hold a
 * version still (a weak ETag, or none), both are read again right before it and compared.
 * Concurrent appends are outside this snapshot and remain in the log.
 */
export async function compactDocumentLog(
  client: DriveClient,
  container: string,
  http: typeof fetch,
): Promise<void> {
  const children = await client.list(container).catch((error: unknown) => {
    if (error instanceof DriveError && error.kind === "not-found") return [];
    throw error;
  });
  const folder = liveFolder(container);
  // What open pages say to each other is no part of the document.
  const entries = children.filter(({ url }) => url !== folder);
  if (entries.length < 2 || entries.some((child) => child.kind !== "file")) return;
  const versions = new Map<string, string>();
  const store = new SolidUpdateStore({
    container,
    fetch: async (input, init) => {
      const response = await http(input, init);
      const etag = response.headers.get("etag");
      if (response.ok && strong(etag)) versions.set(String(input), etag);
      return response;
    },
  });
  const stored = await mapConcurrent(
    entries,
    async ({ url }) => {
      const update = await store.readUpdate(url);
      if (!update) throw new DriveError("not-found", 404, url);
      return { url, etag: versions.get(url), update };
    },
    64,
  );
  let merged: Uint8Array;
  try {
    assertUpdateIdentities(stored.map(({ update }) => update));
    merged = mergeUpdates(stored.map(({ update }) => update));
  } catch {
    // Unrecognised/corrupt resources must still be recoverable through Drive.
    return;
  }
  const destination = `${container}${Date.now()}-${crypto.randomUUID()}`;
  await client.write(
    destination,
    new Blob([new Uint8Array(merged)]),
    {
      contentType: "application/octet-stream",
      ifNoneMatch: "*",
    },
    { kind: "protect-ancestors" },
  );
  if (!sameBytes(await store.readUpdate(destination), merged))
    throw new DriveError("conflict", 409, destination);
  const etag = versions.get(destination);
  const verify = async () => {
    if (!etag) {
      if (!sameBytes(await store.readUpdate(destination), merged))
        throw new DriveError("conflict", 412, destination);
      return;
    }
    const verified = await http(destination, { method: "HEAD", headers: { "if-match": etag } });
    if (!verified.ok || verified.headers.get("etag") !== etag)
      throw new DriveError("conflict", 412, destination);
  };
  await mapConcurrent(
    stored,
    async (source) => {
      await verify();
      if (!source.etag && !sameBytes(await store.readUpdate(source.url), source.update))
        throw new DriveError("conflict", 412, source.url);
      const removed = await http(source.url, {
        method: "DELETE",
        ...(source.etag ? { headers: { "if-match": source.etag } } : {}),
      });
      if (!removed.ok) throw new DriveError("conflict", removed.status, source.url);
    },
    64,
  );
}
