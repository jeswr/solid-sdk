// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
import { createPodScopedFetch, refuseRedirects } from "@jeswr/guarded-fetch";
import { readContainerMembers } from "@jeswr/ldp-container";
import { z } from "zod";
import { validateCommentSnapshot } from "../comments/anchors";
import { WorkbookConflictError } from "../contract";
import { deserializeSnapshot, type Snapshot, serializeSnapshot } from "../model/snapshot";

const metadataSchema = z.object({
  created: z.iso.datetime(),
  author: z.string().optional(),
  name: z.string().trim().min(1).max(200).optional(),
});
type Metadata = z.infer<typeof metadataSchema>;
export interface SheetVersion extends Metadata {
  readonly url: string;
  readonly etag: string | null;
}
export interface VersionHistory {
  list(): Promise<SheetVersion[]>;
  load(url: string): Promise<Snapshot>;
  name(version: SheetVersion, name: string): Promise<void>;
  capture(name: string): Promise<void>;
}

/** Sidecars are tiny; snapshots are whole workbooks. Foreign pods control both on the shared path. */
const MAX_SIDECAR_BYTES = 16 * 1024;
const MAX_SNAPSHOT_BYTES = 32 * 1024 * 1024;
/** Sidecar fetches per listing. Names start with a timestamp, so these are the newest. */
const MAX_VERSIONS = 500;

class BodyTooLargeError extends Error {
  constructor(max: number) {
    super(`Version body exceeds ${max} bytes`);
  }
}

async function discard(stream: { cancel(): Promise<void> } | null) {
  try {
    await stream?.cancel();
  } catch {
    // Releasing an already-failed stream is best effort.
  }
}

/** Read a body under a byte cap: Content-Length first, then while streaming, never after. */
async function readCappedText(response: Response, max: number): Promise<string> {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > max) {
    await discard(response.body);
    throw new BodyTooLargeError(max);
  }
  const reader = response.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await discard(reader);
      throw new BodyTooLargeError(max);
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

/** Workbook-specific JSON history; transport and LDP parsing come from the SDK. */
export function createVersionHistory(options: {
  fetch: typeof globalThis.fetch;
  container: string;
  author?: string;
  now?: () => Date;
  readOnly?: boolean;
}) {
  const container = new URL(options.container).href;
  if (!container.endsWith("/")) throw new TypeError("Expected a workbook container");
  const root = new URL("versions/", container).href;
  const http = createPodScopedFetch(container, { fetch: refuseRedirects(options.fetch) });
  const now = options.now ?? (() => new Date());
  let lastSaved: number | undefined;
  let pending: { etag: string | null; time: number } | undefined;
  /**
   * The version this instance wrote last. Pruning orders by the client's clock, so a device
   * whose clock is behind would otherwise prune, in the same save, the copy it just made.
   */
  let lastCaptured: string | undefined;

  const isMetadataUrl = (url: string) =>
    url.startsWith(root) && /^[\w-]+\.meta\.json$/.test(url.slice(root.length));
  function metadataUrl(url: string) {
    // Only our direct, canonical JSON sidecars can designate a snapshot.
    if (!isMetadataUrl(url)) throw new TypeError("Invalid spreadsheet version URL");
    return url;
  }
  function writable() {
    if (options.readOnly) throw new Error("View-only spreadsheets cannot change versions");
  }
  function validator(etag: string | null): string {
    if (etag === null || !/^"[^"\r\n]*"$/.test(etag))
      throw new Error("Version resource has no strong ETag");
    return etag;
  }
  async function request(url: string, init?: RequestInit) {
    const response = await http(url, { cache: "no-store", ...init });
    if (!response.ok)
      throw Object.assign(new Error(`Version request failed (${response.status})`), {
        status: response.status,
      });
    return response;
  }
  async function readMetadata(url: string): Promise<SheetVersion> {
    const response = await request(metadataUrl(url));
    return {
      ...metadataSchema.parse(JSON.parse(await readCappedText(response, MAX_SIDECAR_BYTES))),
      url,
      etag: response.headers.get("etag"),
    };
  }
  async function list(): Promise<SheetVersion[]> {
    const members = await readContainerMembers(http, root, { scope: container });
    const versions: SheetVersion[] = [];
    let urls = (members ?? []).map((member) => member.url).filter(isMetadataUrl);
    if (urls.length > MAX_VERSIONS)
      urls = urls.sort((a, b) => b.localeCompare(a)).slice(0, MAX_VERSIONS);
    for (const url of urls) {
      try {
        versions.push(await readMetadata(url));
      } catch {
        // Malformed, foreign, vanished and unreadable entries do not hide valid versions.
      }
    }
    return versions.sort(
      (a, b) => Date.parse(b.created) - Date.parse(a.created) || b.url.localeCompare(a.url),
    );
  }
  async function decode(body: string): Promise<Snapshot> {
    let value: Snapshot = JSON.parse(body);
    if (value === null || typeof value !== "object" || Array.isArray(value))
      return deserializeSnapshot(body);
    value = validateCommentSnapshot(value);
    if (value.charts !== undefined)
      value = (await import("../charts/spec")).validateChartSnapshot(value);
    serializeSnapshot(value);
    return value;
  }
  async function capture(name?: string, expected?: string) {
    writable();
    const response = await request(new URL("workbook.json", container).href);
    const etag = response.headers.get("etag");
    if (expected !== undefined && etag !== expected) throw new WorkbookConflictError(container);
    const body = await readCappedText(response, MAX_SNAPSHOT_BYTES);
    await decode(body);
    const time = now().getTime();
    const stem = `${time}-${crypto.randomUUID()}`;
    const url = `${root}${stem}.meta.json`;
    const metadata: Metadata = metadataSchema.parse({
      created: new Date(time).toISOString(),
      author: options.author,
      name,
    });
    // PUT below versions/ creates its parent on Solid pods, inheriting workbook acl:default.
    // Publish metadata last: an interrupted upload never advertises an incomplete snapshot.
    const headers = { "Content-Type": "application/json", "If-None-Match": "*" };
    await request(`${root}${stem}.json`, { method: "PUT", headers, body });
    await request(url, { method: "PUT", headers, body: JSON.stringify(metadata) });
    lastCaptured = url;
    return { etag, time };
  }
  async function prune() {
    const automatic = (await list()).filter((version) => version.name === undefined);
    const candidates = automatic.filter((version) => version.url !== lastCaptured);
    // The protected copy still counts towards the fifty automatic versions kept.
    for (const version of candidates.slice(50 - (automatic.length - candidates.length))) {
      try {
        const url = version.url.replace(".meta.json", ".json");
        const snapshot = await request(url, { method: "HEAD" });
        const etag = validator(snapshot.headers.get("etag"));
        // Claim the sidecar first. A concurrent name changes its ETag and prevents pruning.
        await request(version.url, {
          method: "DELETE",
          headers: { "If-Match": validator(version.etag) },
        });
        await request(url, { method: "DELETE", headers: { "If-Match": etag } });
      } catch {
        // Missing validators, permission failures and concurrent writes leave data intact.
      }
    }
  }
  return {
    list,
    async load(url: string) {
      const response = await request(metadataUrl(url).replace(".meta.json", ".json"));
      return decode(await readCappedText(response, MAX_SNAPSHOT_BYTES));
    },
    async name(version: SheetVersion, name: string) {
      writable();
      const { url, etag } = version;
      metadataUrl(url);
      const current = await readMetadata(url);
      if (current.etag !== etag) throw new Error("This version changed. Refresh version history.");
      const metadata = metadataSchema.parse({ ...current, name });
      await request(url, {
        method: "PUT",
        headers: { "Content-Type": "application/json", "If-Match": validator(etag) },
        body: JSON.stringify(metadata),
      });
    },
    async capture(name: string) {
      await capture(name);
    },
    /** Capture the stored baseline before overwriting it, and acknowledge only accepted saves. */
    async beforeSave(etag: string, always = false) {
      const time = now().getTime();
      if (always || lastSaved === undefined || time - lastSaved >= 30 * 60 * 1000) {
        try {
          if (always || pending?.etag !== etag) pending = await capture(undefined, etag);
        } catch (error) {
          pending = undefined;
          if (always || error instanceof WorkbookConflictError) throw error;
          // Automatic history is best effort. Leave it due so the next save retries.
        }
      }
      return () => {
        if (!pending) return false;
        lastSaved = pending.time;
        pending = undefined;
        return true;
      };
    },
    prune,
  };
}
