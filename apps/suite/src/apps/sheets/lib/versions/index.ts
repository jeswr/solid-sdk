// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Fable 5.2
import { createPodScopedFetch, refuseRedirects } from "@jeswr/guarded-fetch";
import { readContainerMembers } from "@jeswr/ldp-container";
import { z } from "zod";
import { validateCommentSnapshot } from "../comments/anchors";
import { WorkbookConflictError } from "../contract";
import { assertSnapshot, deserializeSnapshot, type Snapshot } from "../model/snapshot";
import { assertVersionsNotWider } from "./access";
import { readCappedBody, readCappedText } from "./capped";

export { VersionAccessError } from "./access";

const metadataSchema = z.object({
  created: z.iso.datetime(),
  author: z.string().optional(),
  name: z.string().trim().min(1).max(200).optional(),
  /** The snapshot's size as captured: a claim, like `author`, used where the server gives none. */
  bytes: z.number().int().nonnegative().optional(),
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
  /** Delete a version (named ones are never pruned). Absent on histories that cannot. */
  remove?(version: SheetVersion): Promise<void>;
}

/** Sidecars are tiny; snapshots are whole workbooks. Foreign pods control both on the shared path. */
const MAX_SIDECAR_BYTES = 16 * 1024;
/** A version snapshot read from another pod's (view-only) history. */
const MAX_SHARED_SNAPSHOT_BYTES = 32 * 1024 * 1024;
/**
 * A snapshot in the account's own history (sst-sdmh, review M6 / security L5). Editors of a
 * shared workbook can write under `versions/` too, and a sidecar's `author` is only a claim,
 * so a snapshot this account authored cannot be told apart: one cap covers them all. 64 MiB
 * keeps a capture's transient memory and each copy bounded; a larger workbook gets no
 * versions. The workbook itself is read uncapped by the model storage.
 */
const MAX_OWN_SNAPSHOT_BYTES = 64 * 1024 * 1024;
/**
 * Sidecar fetches per listing of another pod's history. Names start with a timestamp, so these
 * are the newest.
 */
const MAX_SHARED_VERSIONS = 500;
/**
 * Sidecar fetches per listing of the account's own history, newest first: high enough that a
 * named version does not drop out in practice (sst-sdmh), bounded so an Editor who floods
 * `versions/` cannot make the owner's listing unbounded (security L5).
 */
const MAX_OWN_VERSIONS = 5000;
/** Automatic versions kept: the newest 50, or fewer when they would exceed the byte budget. */
const MAX_AUTOMATIC_VERSIONS = 50;
/**
 * Bytes of automatic versions kept (review M6). The newest copies are kept while they fit;
 * older ones are pruned. Named versions are never pruned and do not count.
 */
const MAX_AUTOMATIC_BYTES = 512 * 1024 * 1024;
/** Sidecars read at once while listing. */
const SIDECAR_READS_AT_ONCE = 6;
/** A snapshot name exactly as `capture` writes it: `<epoch ms>-<UUID>.json`. */
const SNAPSHOT_NAME = /^(\d{1,16})-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.json$/;
/**
 * A snapshot with no sidecar is an orphan only when it is at least this old. A capture
 * writes its snapshot first and its sidecar second, so a young one may be mid-capture.
 */
const ORPHAN_AGE = 7 * 24 * 60 * 60 * 1000;
/** Orphans examined per prune, so one save never starts an unbounded run of requests. */
const MAX_ORPHANS = 20;
/**
 * How long an access refusal stands for automatic captures (r4 L6). On a pod where the check
 * cannot be established (an ACP pod with an empty ACR on `workbook.json`), every save would
 * otherwise repeat its 3-5 requests; an explicit capture always checks again.
 */
const ACCESS_REFUSAL_TTL = 2 * 60 * 1000;

/** Workbook-specific JSON history; transport and LDP parsing come from the SDK. */
export function createVersionHistory(options: {
  fetch: typeof globalThis.fetch;
  container: string;
  author?: string;
  now?: () => Date;
  readOnly?: boolean;
  /**
   * Before each capture, prove that `versions/` is no more widely shared than `workbook.json`
   * (pr564 F4) and refuse with `VersionAccessError` otherwise.
   */
  verifyAccess?: boolean;
}) {
  const container = new URL(options.container).href;
  const maxSnapshotBytes = options.readOnly ? MAX_SHARED_SNAPSHOT_BYTES : MAX_OWN_SNAPSHOT_BYTES;
  if (!container.endsWith("/")) throw new TypeError("Expected a workbook container");
  const root = new URL("versions/", container).href;
  const http = createPodScopedFetch(container, { fetch: refuseRedirects(options.fetch) });
  const now = options.now ?? (() => new Date());
  let lastSaved: number | undefined;
  let pending: { etag: string | null; time: number; url: string } | undefined;
  /**
   * The version this instance wrote last. Pruning orders by the client's clock, so a device
   * whose clock is behind would otherwise prune, in the same save, the copy it just made.
   */
  let lastCaptured: string | undefined;
  /** One set per running prune: the versions captured since that prune began. */
  const running = new Set<Set<string>>();
  /** Until when automatic captures skip, after the access check refused (fail closed). */
  let refusedUntil: number | undefined;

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
  async function memberUrls(): Promise<string[]> {
    const members = await readContainerMembers(http, root, { scope: container });
    return (members ?? []).map((member) => member.url);
  }
  async function list(members?: string[]): Promise<SheetVersion[]> {
    const versions: SheetVersion[] = [];
    let urls = (members ?? (await memberUrls())).filter(isMetadataUrl);
    const limit = options.readOnly ? MAX_SHARED_VERSIONS : MAX_OWN_VERSIONS;
    if (urls.length > limit) urls = urls.sort((a, b) => b.localeCompare(a)).slice(0, limit);
    let cursor = 0;
    const worker = async () => {
      while (cursor < urls.length) {
        const url = urls[cursor++] as string;
        try {
          versions.push(await readMetadata(url));
        } catch {
          // Malformed, foreign, vanished and unreadable entries do not hide valid versions.
        }
      }
    };
    await Promise.all(Array.from({ length: SIDECAR_READS_AT_ONCE }, worker));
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
    // Validate only: the body itself is what gets stored, never a second serialisation.
    assertSnapshot(value);
    return value;
  }
  async function capture(name?: string, expected?: string) {
    writable();
    const response = await request(new URL("workbook.json", container).href);
    const etag = response.headers.get("etag");
    if (expected !== undefined && etag !== expected) throw new WorkbookConflictError(container);
    const { text: body, bytes } = await readCappedBody(response, maxSnapshotBytes);
    await decode(body);
    // A copy of the workbook must never reach anyone the workbook itself does not (pr564 F4).
    if (options.verifyAccess) {
      try {
        await assertVersionsNotWider(http, container, options.author);
        refusedUntil = undefined;
      } catch (error) {
        // Every failure of the check is a VersionAccessError ("wider" or "unverified").
        refusedUntil = now().getTime() + ACCESS_REFUSAL_TTL;
        throw error;
      }
    }
    const time = now().getTime();
    const stem = `${time}-${crypto.randomUUID()}`;
    const url = `${root}${stem}.meta.json`;
    const metadata: Metadata = metadataSchema.parse({
      created: new Date(time).toISOString(),
      author: options.author,
      name,
      bytes,
    });
    // PUT below versions/ creates its parent on Solid pods, inheriting workbook acl:default.
    // Publish metadata last: an interrupted upload never advertises an incomplete snapshot.
    const headers = { "Content-Type": "application/json", "If-None-Match": "*" };
    await request(`${root}${stem}.json`, { method: "PUT", headers, body });
    await request(url, { method: "PUT", headers, body: JSON.stringify(metadata) });
    lastCaptured = url;
    for (const since of running) since.add(url);
    return { etag, time, url };
  }
  /**
   * `captured` is the version the finished save made. A second capture can land before this
   * background prune has listed, so the save names its own copy; the newest copy and every
   * copy captured while this prune runs are protected as well.
   */
  async function prune(captured = lastCaptured) {
    const since = new Set<string>();
    running.add(since);
    try {
      await pruneExcept((url) => url === captured || url === lastCaptured || since.has(url));
    } finally {
      running.delete(since);
    }
  }
  /**
   * Remove snapshots that no sidecar names (pr564 F7): a capture whose sidecar write failed,
   * or a pruned version whose snapshot delete failed. Each is a whole workbook nobody can
   * list. Only a file named exactly as `capture` names one is considered, and only when
   *  - its sidecar is absent from the listing and still answers 404 or 410 just before;
   *  - both the time in its name and its Last-Modified are at least `ORPHAN_AGE` old, so a
   *    capture between its two writes is never swept (unknown age: kept);
   *  - it has a strong ETag, which the DELETE is conditional on.
   */
  async function sweepOrphans(members: string[], isProtected: (url: string) => boolean) {
    const present = new Set(members);
    const cutoff = now().getTime() - ORPHAN_AGE;
    let examined = 0;
    // Only direct members of the versions folder are candidates.
    for (const url of members.filter((member) => member.startsWith(root))) {
      const named = SNAPSHOT_NAME.exec(url.slice(root.length));
      const sidecar = url.replace(/\.json$/, ".meta.json");
      if (!named || Number(named[1]) > cutoff || present.has(sidecar) || isProtected(sidecar))
        continue;
      if (++examined > MAX_ORPHANS) return;
      try {
        const snapshot = await request(url, { method: "HEAD" });
        const etag = validator(snapshot.headers.get("etag"));
        // A missing header parses as NaN, which the comparison below treats as unknown age.
        const modified = Date.parse(String(snapshot.headers.get("last-modified")));
        if (!(modified <= cutoff)) continue;
        const check = await http(sidecar, { method: "HEAD", cache: "no-store" });
        if (check.status !== 404 && check.status !== 410) continue;
        await request(url, { method: "DELETE", headers: { "If-Match": etag } });
      } catch {
        // Missing validators, permission failures and concurrent writes leave data intact.
      }
    }
  }
  /** The size of a version's snapshot as the server gives it, else as its sidecar claims. */
  async function sizeOf(version: SheetVersion): Promise<number> {
    const claim = Math.min(version.bytes ?? 0, maxSnapshotBytes);
    try {
      const head = await request(version.url.replace(".meta.json", ".json"), { method: "HEAD" });
      const length = Number(head.headers.get("content-length") ?? Number.NaN);
      return length >= 0 ? length : claim;
    } catch {
      // The count limit still applies to a version whose size nobody knows.
      return claim;
    }
  }
  /** How many of `versions`, newest first, fit beside the `others` that stay in any case. */
  async function fitting(
    versions: SheetVersion[],
    others: SheetVersion[],
    size: (version: SheetVersion) => number | undefined | Promise<number>,
  ): Promise<number | undefined> {
    let budget = MAX_AUTOMATIC_BYTES;
    for (const version of others) {
      const bytes = await size(version);
      if (bytes === undefined) return undefined;
      budget -= bytes;
    }
    let keep = 0;
    for (const version of versions.slice(0, Math.max(0, MAX_AUTOMATIC_VERSIONS - others.length))) {
      const bytes = await size(version);
      if (bytes === undefined) return undefined;
      budget -= bytes;
      if (budget < 0) break;
      ++keep;
    }
    return keep;
  }
  async function pruneExcept(isProtected: (url: string) => boolean) {
    const members = await memberUrls();
    const automatic = (await list(members)).filter((version) => version.name === undefined);
    const candidates = automatic.filter((version) => !isProtected(version.url));
    // The protected copies count towards the fifty kept and the byte budget, and stay.
    const kept = automatic.filter((version) => isProtected(version.url));
    const most = Math.min(candidates.length, Math.max(0, MAX_AUTOMATIC_VERSIONS - kept.length));
    // Editors can write sidecars, so a claimed size alone never removes a version: where the
    // claims say that not all fit, or one has no claim, the server is asked for every size.
    let keep = await fitting(candidates, kept, ({ bytes }) => bytes);
    if (keep !== most) keep = (await fitting(candidates, kept, sizeOf)) as number;
    for (const version of candidates.slice(keep)) {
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
    // From the listing taken before the deletes above: a snapshot one of them just failed
    // to remove still has its sidecar there, and is too young to sweep in any case.
    await sweepOrphans(members, isProtected);
  }
  return {
    list: () => list(),
    async load(url: string) {
      const response = await request(metadataUrl(url).replace(".meta.json", ".json"));
      return decode(await readCappedText(response, maxSnapshotBytes));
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
    /**
     * Delete a version the way prune does (pr564 F7): its sidecar first, conditional on the
     * ETag the list showed, so a concurrent rename refuses the delete, then its snapshot,
     * conditional on a fresh strong ETag. A snapshot left behind by a failed second delete is
     * unlisted and the orphan sweep removes it later. A sidecar whose snapshot is already
     * gone (404 or 410) is deleted on its own, so such a version can still be removed.
     */
    async remove(version: SheetVersion) {
      writable();
      const url = metadataUrl(version.url);
      const etag = validator(version.etag);
      const snapshotUrl = url.replace(".meta.json", ".json");
      let snapshotEtag: string | undefined;
      try {
        const snapshot = await request(snapshotUrl, { method: "HEAD" });
        snapshotEtag = validator(snapshot.headers.get("etag"));
      } catch (error) {
        const status = (error as { status?: number }).status;
        if (status !== 404 && status !== 410) throw error;
      }
      await request(url, { method: "DELETE", headers: { "If-Match": etag } });
      if (snapshotEtag === undefined) return;
      await request(snapshotUrl, { method: "DELETE", headers: { "If-Match": snapshotEtag } });
    },
    /** Capture the stored baseline before overwriting it, and acknowledge only accepted saves. */
    async beforeSave(etag: string, always = false) {
      const time = now().getTime();
      // A recent access refusal stands for automatic captures: no version, no re-check.
      const refused = !always && refusedUntil !== undefined && time < refusedUntil;
      if (refused) pending = undefined;
      else if (always || lastSaved === undefined || time - lastSaved >= 30 * 60 * 1000) {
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
        const { url } = pending;
        lastSaved = pending.time;
        pending = undefined;
        return url;
      };
    },
    prune,
  };
}
