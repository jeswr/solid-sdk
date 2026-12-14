// AUTHORED-BY GPT 6.2 Astra (Codex)
import {
  type ProjectDocumentData,
  parseProjectDocumentTtl,
  serializeProjectDocument,
} from "@jeswr/solid-creative-assets";
import { isAuxiliaryResource, type ReadResult } from "@jeswr/storage-client";
import { conflict, missing, ProjectDirectory, safeResource, validator } from "./document-layout.js";
import { fail, type JournalTiming, MediaFailure, type Result, run, toError } from "./errors.js";
import { createExposureGate } from "./exposure-gate.js";
import {
  baseType,
  DESCRIPTION_ACCEPT,
  DESCRIPTION_TYPES,
  normaliseDescription,
  sha256Hex,
} from "./io.js";
import type { MediaStoreOptions } from "./types.js";

const JSON_TYPE = "application/json";
const CLASS = "https://schema.org/CreativeWork";
const JSON_LIMIT = 2 * 1024 * 1024;
const RDF_LIMIT = 1024 * 1024;
// Budget the serialized UTF-8 backup, including escapes in both halves.
const BACKUP_LIMIT = 256 * 1024;
const JOURNAL_LIMIT = BACKUP_LIMIT + 8 * 1024;
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });
const hash = (s: string) => sha256Hex(encoder.encode(s));

export type ProjectDescription = ProjectDocumentData;
export interface ProjectDocumentOptions
  extends Pick<
    MediaStoreOptions<unknown, unknown>,
    "storage" | "typeIndex" | "exposure" | "allowUnknownExposureFor"
  > {
  libraryUrl: string;
}
export interface ProjectVersion {
  descriptionEtag: string;
  contentEtag: string;
}
export interface ProjectKey {
  readonly key: string;
}
export interface ProjectSummary extends ProjectKey {
  descriptionUrl: string;
  contentUrl: string;
  description: ProjectDescription;
  version: ProjectVersion;
}
export type ProjectListItem =
  | ({ state: "ok" } & ProjectSummary)
  | ({ state: "pending"; key: string } & JournalTiming)
  | { state: "damaged"; key: string };

export interface ProjectRecovery extends JournalTiming {
  /**
   * Recovery released the update journal without verifying or restoring the pair.
   * Immediately re-put local state with fresh validators before any hasPart-based sweep.
   */
  rollbackSkipped?: true;
}

export interface ProjectDocument extends ProjectSummary {
  content: Record<string, unknown>;
}
export interface PutProjectDocument {
  localId: string;
  name: string;
  hasPart: readonly string[];
  dateCreated: Date;
  dateModified: Date;
  schemaVersion?: string;
  /** Omit to preserve the previous value, or pass null to remove it. */
  creator?: string | null;
  additionalType?: string | null;
  /** UTF-8 JSON object text, preserved verbatim. */
  json: string;
  /** Absent for create. Pass both validators from the last read for a replacement. */
  ifMatch?: ProjectVersion;
  signal?: AbortSignal;
}
export interface ProjectDocumentStore {
  put(input: PutProjectDocument): Promise<Result<ProjectSummary>>;
  get(id: string | ProjectKey, signal?: AbortSignal): Promise<Result<ProjectDocument>>;
  list(signal?: AbortSignal): Promise<Result<ProjectListItem[]>>;
  /** Returns the timing observed before reclaiming a readable journal. */
  recover(
    id: string | ProjectKey,
    signal?: AbortSignal,
  ): Promise<Result<ProjectRecovery | undefined>>;
  /** Alias for recover when abandoning the previous operation. */
  abandon: ProjectDocumentStore["recover"];
  delete(
    id: string | ProjectKey,
    options?: { ifMatch?: ProjectVersion; signal?: AbortSignal },
  ): Promise<Result<void>>;
}

function objectJson(text: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(text);
    if (value !== null && typeof value === "object" && !Array.isArray(value))
      return value as Record<string, unknown>;
  } catch {
    /* Invalid JSON and non-objects have the same public result. */
  }
  throw fail("failed", "invalid-input");
}
async function keyOf(root: string, id: string | ProjectKey): Promise<string> {
  if (typeof id === "string" && id.length && !/[\uD800-\uDFFF]/u.test(id))
    return hash(JSON.stringify([root, id]));
  if (
    typeof id === "object" &&
    id !== null &&
    typeof id.key === "string" &&
    /^[a-f0-9]{64}$/.test(id.key)
  )
    return id.key;
  throw fail("failed", "invalid-input");
}
function version(v: unknown): ProjectVersion {
  if (!v || typeof v !== "object" || !("descriptionEtag" in v) || !("contentEtag" in v))
    throw fail("failed", "invalid-input");
  return { descriptionEtag: validator(v.descriptionEtag), contentEtag: validator(v.contentEtag) };
}
function sameVersion(a: ProjectVersion | null, b: ProjectVersion | null) {
  return a?.descriptionEtag === b?.descriptionEtag && a?.contentEtag === b?.contentEtag;
}
function parts(
  root: string,
  iris: readonly string[],
  reason: "out-of-scope" | "description-invalid",
) {
  for (const iri of iris) {
    if (
      typeof iri !== "string" ||
      !safeResource(root, iri.split("#", 1)[0] as string) ||
      new URL(iri).href !== iri ||
      /[\s\p{Cc}\\]|%(?![a-f\d]{2})|#.*#/iu.test(iri)
    )
      throw fail("failed", reason);
  }
}
function requiredFields(d: ProjectDescription, reason: "invalid-input" | "description-invalid") {
  if (
    typeof d.name !== "string" ||
    !d.name.trim() ||
    (d.schemaVersion !== undefined && typeof d.schemaVersion !== "string") ||
    !(d.dateCreated instanceof Date) ||
    !Number.isFinite(d.dateCreated.getTime()) ||
    !(d.dateModified instanceof Date) ||
    !Number.isFinite(d.dateModified.getTime())
  )
    throw fail("failed", reason);
}

// Save only the approved model, at a neutral subject, plus the exact JSON bytes.
interface Snapshot {
  rdf: string;
  json: string;
}
function modelValues(data: ProjectDocumentData) {
  return JSON.stringify([
    data.name,
    data.dateCreated,
    data.dateModified,
    data.schemaVersion,
    data.contentUrl,
    data.encodingFormat,
    data.creator,
    data.additionalType,
    [...(data.hasPart ?? [])].sort(),
  ]);
}
async function matchesBuilt(url: string, actual: ProjectDocumentData, turtle: string) {
  // The expected Turtle was just built by the approved model (including its text normalisation).
  const expected = (await parseProjectDocumentTtl(url, turtle)) as ProjectDocumentData;
  return modelValues(actual) === modelValues(expected);
}
function timing(data: { startedAt?: unknown; lastProgressAt?: unknown }): JournalTiming {
  const valid = (value: unknown): value is number =>
    typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
  return {
    ...(valid(data.startedAt) && { startedAt: data.startedAt }),
    ...(valid(data.lastProgressAt) && { lastProgressAt: data.lastProgressAt }),
  };
}

function pairHash(data: ProjectDescription, json: string, root: string) {
  return hash(JSON.stringify([modelValues({ ...data, contentUrl: root }), json]));
}

interface Intent extends JournalTiming {
  nonce: string;
  prepared: boolean;
  target: string; // Hash of the merged pair, or the operation name.
  request?: string; // Caller input fingerprint, independent of fields inherited from the base.
  base: ProjectVersion | null;
  orphanRevision?: string; // Hash of a lone sibling's listed URL and validator.
  snapshot?: Snapshot;
  contentUrl?: string;
}
const namesFor = (key: string) => ({
  rdf: `${key}.ttl`,
  json: `${key}.json`,
  intent: `${key}.txn`,
});

/** Open over the library URL returned by the caller's media store. Opening performs no I/O. */
export function openProjectDocumentStore(
  options: ProjectDocumentOptions,
): Result<ProjectDocumentStore> {
  try {
    const { storage, libraryUrl: lib, typeIndex } = options;
    if (
      !safeResource(storage.root, lib) ||
      (storage.protocol === "solid" && !lib.endsWith("/")) ||
      typeof typeIndex?.register !== "function" ||
      typeof typeIndex.findAll !== "function"
    )
      throw fail("failed", "invalid-input");
    const { requireNotExposed } = createExposureGate({ ...options, exposureTtlMs: 0 });
    async function directory(write: boolean, create: boolean, signal?: AbortSignal) {
      const library = new ProjectDirectory(storage, lib, signal);
      if (write) await requireNotExposed(lib, signal);
      let url = await library.lookup("projects");
      if (!url && create) {
        const hint =
          storage.protocol === "lws"
            ? await typeIndex.register(CLASS, { container: lib }, { index: "private", signal })
            : undefined;
        try {
          url = await library.create("projects", null, { kind: "container", links: hint?.links });
        } catch (cause) {
          const error = toError(cause, signal);
          if (error.kind !== "conflict" || error.orphans) throw cause;
          url = await library.lookup("projects");
          if (!url) throw cause;
        }
      }
      if (!url) return undefined;
      if (write) await requireNotExposed(url, signal);
      if (create && storage.protocol === "solid") {
        const locations = await typeIndex.findAll([CLASS], { sources: ["private"], signal });
        if (!locations.get(CLASS)?.includes(url))
          await typeIndex.register(CLASS, { container: url }, { index: "private", signal });
      }
      return new ProjectDirectory(storage, url, signal);
    }

    function checkResource(dir: ProjectDirectory, url: string, response: ReadResult) {
      if (storage.protocol === "lws" && response.parent !== null && response.parent !== dir.parent)
        throw fail("failed", "out-of-scope");
      if (
        response.url !== url ||
        response.kind !== "resource" ||
        isAuxiliaryResource(url, response)
      )
        throw fail("failed", "out-of-scope");
    }

    function checkType(response: ReadResult, rdf: boolean) {
      const type = baseType(response.contentType ?? "");
      if (!(rdf ? DESCRIPTION_TYPES.has(type) : type === JSON_TYPE))
        throw fail("unsupported", "type-mismatch");
      return type;
    }

    async function read(
      dir: ProjectDirectory,
      url: string,
      rdf: boolean,
      maxBytes = rdf ? RDF_LIMIT : JSON_LIMIT,
    ) {
      const response = await storage.read(url, {
        signal: dir.signal,
        // JSON and journal HEADs use the server's default representation too.
        accept: rdf ? DESCRIPTION_ACCEPT : "*/*",
        maxBytes,
      });
      let type: string;
      try {
        checkResource(dir, url, response);
        type = checkType(response, rdf);
      } catch (cause) {
        void Promise.allSettled([response.body?.cancel()]);
        throw cause;
      }
      const bytes = await response.bytes();
      let text: string;
      try {
        text = decoder.decode(bytes);
      } catch {
        throw fail("failed", rdf ? "description-invalid" : "invalid-input");
      }
      return { text, type, etag: validator(response.etag) };
    }

    async function description(url: string, body: string, type: string, contentUrl: string) {
      const data = await parseProjectDocumentTtl(url, body, type).catch(() => undefined);
      if (!data || data.encodingFormat !== JSON_TYPE || data.contentUrl !== contentUrl)
        throw fail("failed", "description-invalid");
      requiredFields(data, "description-invalid");
      parts(storage.root, data.hasPart ?? [], "description-invalid");
      if (data.hasPart) data.hasPart.sort();
      return data;
    }

    async function build(url: string, data: ProjectDocumentData, contentUrl: string) {
      return normaliseDescription(
        await serializeProjectDocument(url, { ...data, contentUrl }),
        RDF_LIMIT,
      ).body;
    }

    async function readDescription(dir: ProjectDirectory, url: string, contentUrl: string) {
      const rdf = await read(dir, url, true);
      return {
        description: await description(url, rdf.text, rdf.type, contentUrl),
        descriptionEtag: rdf.etag,
      };
    }

    async function summary(dir: ProjectDirectory, key: string, files: Map<string, string>) {
      const names = namesFor(key);
      const descriptionUrl = files.get(names.rdf);
      if (!descriptionUrl) throw fail("not-found", "not-a-document");
      const contentUrl = files.get(names.json);
      if (!contentUrl) throw fail("failed", "description-invalid");
      return {
        key,
        descriptionUrl,
        contentUrl,
        ...(await readDescription(dir, descriptionUrl, contentUrl)),
      };
    }

    async function checkJournal(dir: ProjectDirectory, url?: string, held?: string) {
      if (url !== held) {
        const times = url === undefined ? undefined : await pendingTiming(dir, url);
        throw new MediaFailure("conflict", "description-pending", undefined, times);
      }
    }

    async function load(
      dir: ProjectDirectory,
      key: string,
      files: Map<string, string>,
      heldIntent?: string,
    ) {
      const names = namesFor(key);
      await checkJournal(dir, files.get(names.intent), heldIntent);
      const { descriptionEtag, ...item } = await summary(dir, key, files);
      const json = await read(dir, item.contentUrl, false);
      const content = objectJson(json.text);
      const after = await dir.entries(Object.values(names));
      await checkJournal(dir, after.get(names.intent), heldIntent);
      if (after.get(names.rdf) !== item.descriptionUrl || after.get(names.json) !== item.contentUrl)
        throw conflict();
      const check = await storage.read(item.descriptionUrl, {
        accept: DESCRIPTION_ACCEPT,
        ifNoneMatch: descriptionEtag,
        signal: dir.signal,
        maxBytes: RDF_LIMIT,
      });
      await check.body?.cancel();
      if (check.status !== 304 && check.etag !== descriptionEtag) throw conflict();
      return {
        document: { ...item, content, version: { descriptionEtag, contentEtag: json.etag } },
        json: json.text,
      };
    }

    function parseIntent(text: string): Intent {
      const data = objectJson(text);
      if (
        typeof data.nonce !== "string" ||
        typeof data.target !== "string" ||
        typeof data.prepared !== "boolean"
      )
        throw fail("failed", "invalid-input");
      let base: ProjectVersion | null;
      try {
        base = data.base === null ? null : version(data.base);
      } catch {
        throw fail("failed", "invalid-input");
      }
      if (data.target === "delete" && !base) throw fail("failed", "invalid-input");
      let snapshot: Snapshot | undefined;
      if (data.snapshot !== undefined) {
        const saved = data.snapshot;
        if (
          !base ||
          !saved ||
          typeof saved !== "object" ||
          !("rdf" in saved) ||
          typeof saved.rdf !== "string" ||
          !("json" in saved) ||
          typeof saved.json !== "string" ||
          encoder.encode(saved.rdf).length > RDF_LIMIT ||
          encoder.encode(saved.json).length > JSON_LIMIT
        )
          throw fail("failed", "invalid-input");
        snapshot = { rdf: saved.rdf, json: saved.json };
      }
      return {
        ...timing(data),
        orphanRevision: typeof data.orphanRevision === "string" ? data.orphanRevision : undefined,
        request: typeof data.request === "string" ? data.request : undefined,
        nonce: data.nonce,
        prepared: data.prepared,
        target: data.target,
        base,
        snapshot,
        contentUrl: typeof data.contentUrl === "string" ? data.contentUrl : undefined,
      };
    }
    async function rollbackAllowed(dir: ProjectDirectory) {
      try {
        await requireNotExposed(lib, dir.signal);
        await requireNotExposed(dir.parent, dir.signal);
        return true;
      } catch (cause) {
        if (toError(cause, dir.signal).kind === "exposed") return false;
        throw cause;
      }
    }

    async function readIntent(dir: ProjectDirectory, url: string) {
      const record = await read(dir, url, false, JOURNAL_LIMIT);
      return { url, etag: record.etag, data: parseIntent(record.text) };
    }
    async function pendingTiming(dir: ProjectDirectory, url: string) {
      try {
        return timing((await readIntent(dir, url)).data);
      } catch (cause) {
        if (!unreadableJournal(cause, dir.signal)) throw cause;
        return {};
      }
    }

    function unreadableJournal(cause: unknown, signal?: AbortSignal) {
      return ["type-mismatch", "invalid-input", "no-validator", "payload-too-large"].includes(
        toError(cause, signal).reason,
      );
    }

    function encodeIntent(data: Intent) {
      const body = JSON.stringify(data);
      if (encoder.encode(body).length > JOURNAL_LIMIT) throw fail("too-large", "payload-too-large");
      return body;
    }

    async function intent(dir: ProjectDirectory, key: string) {
      const url = await dir.lookup(namesFor(key).intent);
      return url ? readIntent(dir, url) : undefined;
    }

    // A fresh reservation must pass the preconditions *under* the lock. The separate prepared
    // phase lets a client resume after a crash without mistaking an unchecked reservation
    // for permission to adopt an occupied name or to overwrite either half of a newer pair.
    async function reserve(
      dir: ProjectDirectory,
      key: string,
      target: string,
      base: ProjectVersion | null,
      existing: Awaited<ReturnType<typeof intent>>,
      contentUrl?: string,
    ) {
      const names = namesFor(key);
      let lock = existing;
      if (!lock) {
        const now = Date.now();
        const record: Intent = {
          startedAt: now,
          lastProgressAt: now,
          nonce: crypto.randomUUID(),
          prepared: false,
          target,
          base,
          contentUrl,
        };
        const url = await dir.create(names.intent, encodeIntent(record), {
          contentType: JSON_TYPE,
        });
        lock = await readIntent(dir, url);
        if (lock.data.nonce !== record.nonce) throw conflict();
      }
      if ((lock.data.request ?? lock.data.target) !== target || !sameVersion(lock.data.base, base))
        throw conflict();
      return lock;
    }

    async function claim(dir: ProjectDirectory, lock: { url: string; etag: string }, data: Intent) {
      const next = {
        ...data,
        lastProgressAt: Date.now(),
        nonce: crypto.randomUUID(),
        prepared: true,
      };
      await replace(dir, lock.url, encodeIntent(next), JSON_TYPE, lock.etag);
      const prepared = await readIntent(dir, lock.url);
      if (!prepared.data.prepared || prepared.data.nonce !== next.nonce) throw conflict();
      return prepared;
    }

    async function drop(dir: ProjectDirectory, name: string, url: string, etag: string) {
      await missing(storage.delete(url, { ifMatch: etag, signal: dir.signal }));
      await dir.unlink(name, url);
    }

    async function replace(
      dir: ProjectDirectory,
      url: string,
      body: string,
      contentType: string,
      ifMatch: string,
    ) {
      const written = await storage.write(url, body, { contentType, ifMatch, signal: dir.signal });
      if (written.created) {
        if (written.etagSource === "response" && written.etag !== null) {
          await storage.delete(url, { ifMatch: validator(written.etag), signal: dir.signal });
        }
        throw conflict();
      }
      return written;
    }

    // An identical call can be resuming this operation on another device. In particular a
    // late retry of a create must not re-create a resource after a completed delete.
    async function requireIntent(dir: ProjectDirectory, lock: { url: string; etag: string }) {
      const current = await missing(
        storage.head(lock.url, { signal: dir.signal, revalidate: true }),
      );
      if (current?.etag !== lock.etag) throw conflict();
    }

    async function writePart(
      dir: ProjectDirectory,
      lock: { url: string; etag: string },
      name: string,
      body: string | ((url: string) => Promise<string>),
      etag: string | undefined,
    ): Promise<{ url: string; previous?: { body: string; writtenEtag: string | null } }> {
      const rdf = typeof body === "function";
      const type = rdf ? "text/turtle" : JSON_TYPE;
      const url = await dir.lookup(name);
      if (!url) {
        if (etag !== undefined) throw conflict();
        await requireIntent(dir, lock);
        return { url: await dir.create(name, body, { contentType: type }) };
      }
      const current = await read(dir, url, rdf);
      const target = rdf ? await body(url) : body;
      if (current.text === target) return { url }; // acknowledgement lost, or an unchanged half
      if (etag !== current.etag) {
        if (rdf) {
          const parsed = await parseProjectDocumentTtl(url, current.text, current.type).catch(
            () => undefined,
          );
          if (parsed && (await matchesBuilt(url, parsed, target))) return { url };
        }
        throw conflict();
      }
      await requireIntent(dir, lock);
      const written = await replace(dir, url, target, type, etag);
      return {
        url,
        previous: {
          body: current.text,
          writtenEtag: written.etagSource === "response" ? written.etag : null,
        },
      };
    }

    async function put(input: PutProjectDocument): Promise<ProjectSummary> {
      if (!input) throw fail("failed", "invalid-input");
      const {
        localId,
        json,
        name,
        dateCreated,
        dateModified,
        schemaVersion,
        creator,
        additionalType,
        signal,
      } = input;
      if (typeof localId !== "string" || typeof json !== "string")
        throw fail("failed", "invalid-input");
      if (json.length > JSON_LIMIT || encoder.encode(json).length > JSON_LIMIT)
        throw fail("too-large", "bytes-too-large");
      if (/[\uD800-\uDFFF]/u.test(json)) throw fail("failed", "invalid-input");
      objectJson(json);
      if (!Array.isArray(input.hasPart)) throw fail("failed", "invalid-input");
      parts(storage.root, input.hasPart, "out-of-scope");
      const members = [...new Set<string>(input.hasPart)].sort();
      requiredFields({ name, dateCreated, dateModified, schemaVersion }, "invalid-input");
      const data = {
        name,
        hasPart: members,
        dateCreated: new Date(dateCreated.getTime()),
        dateModified: new Date(dateModified.getTime()),
        schemaVersion,
        encodingFormat: JSON_TYPE,
        creator: creator ?? undefined,
        additionalType: additionalType ?? undefined,
      };
      const base = input.ifMatch === undefined ? null : version(input.ifMatch);
      const key = await keyOf(storage.root, localId);
      const names = namesFor(key);
      // Validate the model and its size before the first pod mutation, including on LWS.
      let normalized: ProjectDescription;
      try {
        const turtle = await build(storage.root, data, storage.root);
        normalized = await description(storage.root, turtle, "text/turtle", storage.root);
      } catch (cause) {
        if (cause instanceof MediaFailure && cause.error.kind === "too-large") throw cause;
        throw fail("failed", "invalid-input");
      }
      // Omission and clearing have different retry semantics even when both serialize to no triple.
      const inputHash = await pairHash(normalized, json, storage.root);
      const request =
        creator === null || additionalType === null
          ? await hash(JSON.stringify([inputHash, creator === null, additionalType === null]))
          : inputHash;
      const dir = await directory(true, base === null, signal);
      if (!dir) throw conflict();
      const pending = await intent(dir, key);
      const reservation = await reserve(dir, key, request, base, pending);
      const { data: journal } = reservation;
      let snapshot = journal.snapshot;
      let merged: ProjectDescription;
      let target: string;
      try {
        let previous: ProjectDescription | undefined;
        const files = await dir.entries(Object.values(names));
        if (!journal.prepared) {
          if (base) {
            if (!files.has(names.rdf)) throw conflict();
            const current = await load(dir, key, files, reservation.url);
            if (!sameVersion(current.document.version, base)) throw conflict();
            previous = current.document.description;
            if (encoder.encode(current.json).length <= BACKUP_LIMIT) {
              const backup = {
                json: current.json,
                rdf: await build(storage.root, previous, storage.root),
              };
              if (encoder.encode(JSON.stringify(backup)).length <= BACKUP_LIMIT) snapshot = backup;
            }
          } else if (files.has(names.json) || files.has(names.rdf)) throw conflict();
        } else if (base) {
          previous = snapshot
            ? await savedDescription(snapshot)
            : (await summary(dir, key, files)).description;
        }
        merged = {
          ...normalized,
          creator: creator === undefined ? previous?.creator : normalized.creator,
          additionalType:
            additionalType === undefined ? previous?.additionalType : normalized.additionalType,
        };
        target = await pairHash(merged, json, storage.root);
        if (journal.request !== undefined && journal.target !== target) throw conflict();
      } catch (cause) {
        if (!journal.prepared) await drop(dir, names.intent, reservation.url, reservation.etag);
        throw cause;
      }
      const lock = await claim(dir, reservation, { ...journal, request, target, snapshot });
      let content: Awaited<ReturnType<typeof writePart>> | undefined;
      let descriptionUrl: string;
      try {
        content = await writePart(dir, lock, names.json, json, base?.contentEtag);
        const url = content.url;
        descriptionUrl = (
          await writePart(
            dir,
            lock,
            names.rdf,
            (doc) => build(doc, merged, url),
            base?.descriptionEtag,
          )
        ).url;
      } catch (cause) {
        // A definitive rejection of a fresh update leaves the competing version intact. Undo
        // our first write only under its own response ETag. Ambiguous outcomes remain resumable.
        const { kind } = toError(cause, signal);
        if (base && !pending && (kind === "conflict" || kind === "forbidden")) {
          await requireIntent(dir, lock);
          if (content?.previous) {
            if (
              content.previous.writtenEtag === null ||
              (await dir.lookup(names.json)) !== content.url
            )
              throw cause;
            await replace(
              dir,
              content.url,
              content.previous.body,
              JSON_TYPE,
              validator(content.previous.writtenEtag),
            );
          }
          await drop(dir, names.intent, lock.url, lock.etag);
        }
        throw cause;
      }
      const contentUrl = content.url;
      const rdf = await read(dir, descriptionUrl, true);
      const result = await description(descriptionUrl, rdf.text, rdf.type, contentUrl).catch(() => {
        throw fail("conflict", "verification-failed");
      });
      const body = await read(dir, contentUrl, false);
      if (body.text !== json || modelValues(result) !== modelValues({ ...merged, contentUrl }))
        throw fail("conflict", "verification-failed");
      await drop(dir, names.intent, lock.url, lock.etag);
      return {
        key,
        descriptionUrl,
        contentUrl,
        description: result,
        version: { descriptionEtag: rdf.etag, contentEtag: body.etag },
      };
    }

    async function savedDescription(snapshot: Snapshot) {
      objectJson(snapshot.json);
      return description(storage.root, snapshot.rdf, "text/turtle", storage.root);
    }

    function isOrphanIntent(data: Intent) {
      return data.target === "orphan" || data.target === "orphan-rdf";
    }

    async function removeOrphan(dir: ProjectDirectory, key: string, files: Map<string, string>) {
      const names = namesFor(key);
      const rdf = files.has(names.rdf);
      const url = files.get(rdf ? names.rdf : names.json);
      if (!url) return;
      const member = await observed(dir, url, rdf);
      const now = Date.now();
      const record: Intent = {
        startedAt: now,
        lastProgressAt: now,
        target: rdf ? "orphan-rdf" : "orphan",
        orphanRevision: await hash(JSON.stringify([url, member.etag])),
        nonce: crypto.randomUUID(),
        prepared: true,
        base: null,
      };
      const journal = await dir.create(names.intent, encodeIntent(record), {
        contentType: JSON_TYPE,
      });
      const lock = await readIntent(dir, journal);
      if (lock.data.nonce !== record.nonce) throw conflict();
      await cleanOrphan(dir, key, files, lock);
    }

    async function cleanOrphan(
      dir: ProjectDirectory,
      key: string,
      files: Map<string, string>,
      lock: Lock,
    ) {
      const names = namesFor(key);
      const rdf = lock.data.target === "orphan-rdf";
      const name = rdf ? names.rdf : names.json;
      const url = files.get(name);
      const current = await dir.entries(Object.values(names));
      if (url && current.get(name) === url && !current.has(rdf ? names.json : names.rdf)) {
        const member = await observed(dir, url, rdf);
        if (
          lock.data.orphanRevision === undefined ||
          lock.data.orphanRevision === (await hash(JSON.stringify([url, member.etag])))
        )
          await dropMember(dir, lock, name, member);
      }
      await drop(dir, names.intent, lock.url, lock.etag);
    }

    function observed(
      dir: ProjectDirectory,
      url: string,
      rdf: boolean,
    ): Promise<{ url: string; etag: string }>;
    function observed(
      dir: ProjectDirectory,
      url: string | undefined,
      rdf: boolean,
    ): Promise<{ url: string; etag: string } | undefined>;
    async function observed(dir: ProjectDirectory, url: string | undefined, rdf: boolean) {
      if (!url) return undefined;
      const response = rdf
        ? await storage.read(url, { signal: dir.signal, accept: DESCRIPTION_ACCEPT })
        : await storage.head(url, { signal: dir.signal, revalidate: true });
      await response.body?.cancel();
      checkResource(dir, url, response);
      return { url, etag: validator(response.etag) };
    }

    async function recover(id: string | ProjectKey, signal?: AbortSignal) {
      const key = await keyOf(storage.root, id);
      const names = namesFor(key);
      const dir = await directory(false, false, signal);
      if (!dir) return;
      const files = await dir.entries(Object.values(names));
      const url = files.get(names.intent);
      if (!url) {
        if (files.size === 0) return;
        if (!files.has(names.rdf) || !(await inspectForRecovery(load(dir, key, files), signal)))
          throw fail("failed", "description-invalid");
        return;
      }

      // An unreadable reservation authorizes no data edits. Discard only that revision.
      const head = await storage.head(url, { signal, revalidate: true });
      checkResource(dir, url, head);
      let pending: Awaited<ReturnType<typeof readIntent>>;
      try {
        pending = await readIntent(dir, url);
      } catch (cause) {
        if (!unreadableJournal(cause, signal)) throw cause;
        await drop(dir, names.intent, url, validator(head.etag));
        return;
      }
      if (!pending.data.prepared) await drop(dir, names.intent, url, pending.etag);
      else if (pending.data.target === "delete") await finishDelete(dir, key, pending, true);
      else if (isOrphanIntent(pending.data)) {
        const held = await claim(dir, pending, { ...pending.data, snapshot: undefined });
        await cleanOrphan(dir, key, files, held);
      } else {
        const repair = await recoverPrepared(dir, key, pending, files);
        return { ...timing(pending.data), ...repair };
      }
      return timing(pending.data);
    }

    async function inspectForRecovery<T>(
      op: Promise<T>,
      signal?: AbortSignal,
    ): Promise<T | undefined> {
      try {
        return await op;
      } catch (cause) {
        const { reason } = toError(cause, signal);
        if (
          ["description-invalid", "invalid-input", "type-mismatch", "payload-too-large"].includes(
            reason,
          )
        )
          return undefined;
        throw cause;
      }
    }

    type Lock = Awaited<ReturnType<typeof readIntent>>;
    type Member = Awaited<ReturnType<typeof observed>>;

    async function guardMember(dir: ProjectDirectory, lock: Lock, name: string, member: Member) {
      if ((await dir.lookup(name)) !== member?.url) throw conflict();
      await requireIntent(dir, lock);
    }

    async function dropMember(dir: ProjectDirectory, lock: Lock, name: string, member: Member) {
      if (member) {
        await guardMember(dir, lock, name, member);
        await drop(dir, name, member.url, member.etag);
      }
    }

    async function recoverPrepared(
      dir: ProjectDirectory,
      key: string,
      pending: Lock,
      files: Map<string, string>,
    ) {
      const names = namesFor(key);
      const { snapshot, base, target } = pending.data;
      const release = () => drop(dir, names.intent, pending.url, pending.etag);
      let baseModel: ProjectDescription | undefined;
      if (snapshot) {
        try {
          baseModel = await savedDescription(snapshot);
        } catch {
          await release();
          return { rollbackSkipped: true } as const;
        }
      }
      // Observe both revisions before inspecting the pair. The claim and each repair use
      // those validators, including when a resumed LWS rollback must rebind a missing file.
      const json = await observed(dir, files.get(names.json), false);
      const rdf = await observed(dir, files.get(names.rdf), true);
      const pair =
        json && rdf && (await inspectForRecovery(load(dir, key, files, pending.url), dir.signal));
      if (pair) {
        const actual = pair.document.description;
        if (
          sameVersion(pair.document.version, base) ||
          (snapshot &&
            pair.json === snapshot.json &&
            modelValues(actual) ===
              modelValues({ ...baseModel, contentUrl: pair.document.contentUrl }))
        )
          return release();
        // Older update journals fingerprinted the caller's fields before merging these two.
        // Their snapshot still identifies the inherited values required in the final model.
        const legacy = pending.data.request === undefined && baseModel;
        const matchesInherited =
          !legacy ||
          (actual.creator === legacy.creator && actual.additionalType === legacy.additionalType);
        const expected = legacy
          ? { ...actual, creator: undefined, additionalType: undefined }
          : actual;
        if (matchesInherited && (await pairHash(expected, pair.json, storage.root)) === target)
          return release();
      }

      if (base) {
        // Releasing a lock (including its private backup) needs no exposure probe.
        // Only claim with the saved bytes once the gate permits republishing them.
        if (!snapshot || !baseModel || !(await rollbackAllowed(dir))) {
          await release();
          return { rollbackSkipped: true } as const;
        }
        const lock = await claim(dir, pending, {
          ...pending.data,
          request: undefined,
          target: "rollback",
        });
        await guardMember(dir, lock, names.json, json);
        let contentUrl: string;
        if (json) {
          await replace(dir, json.url, snapshot.json, JSON_TYPE, json.etag);
          contentUrl = json.url;
        } else contentUrl = await dir.create(names.json, snapshot.json, { contentType: JSON_TYPE });
        await guardMember(dir, lock, names.rdf, rdf);
        const data = baseModel;
        if (rdf) {
          await replace(
            dir,
            rdf.url,
            await build(rdf.url, data, contentUrl),
            "text/turtle",
            rdf.etag,
          );
        } else
          await dir.create(names.rdf, (doc) => build(doc, data, contentUrl), {
            contentType: "text/turtle",
          });
        const restored = await load(dir, key, await dir.entries(Object.values(names)), lock.url);
        if (
          restored.json !== snapshot.json ||
          modelValues(restored.document.description) !== modelValues({ ...data, contentUrl })
        )
          throw fail("conflict", "verification-failed");
        await drop(dir, names.intent, lock.url, lock.etag);
      } else {
        const lock = await claim(dir, pending, pending.data);
        await dropMember(dir, lock, names.json, json);
        await dropMember(dir, lock, names.rdf, rdf);
        await drop(dir, names.intent, lock.url, lock.etag);
      }
    }

    function validDeletePointer(dir: ProjectDirectory, name: string, url?: string): url is string {
      return (
        !!url &&
        safeResource(storage.root, url) &&
        (storage.protocol !== "solid" || url === dir.parent + name)
      );
    }

    async function finishDelete(
      dir: ProjectDirectory,
      key: string,
      pending: Lock,
      recovering: boolean,
    ) {
      const names = namesFor(key);
      const { base, contentUrl, prepared } = pending.data;
      const files = await dir.entries(Object.values(names));
      const json = await observed(dir, files.get(names.json), false);
      const rdf = await observed(dir, files.get(names.rdf), true);
      // A fresh reservation needs both preconditions. A prepared delete can resume
      // with either member absent. A changed survivor never authorizes a delete.
      if (
        !validDeletePointer(dir, names.json, contentUrl) ||
        (!prepared && (!json || !rdf)) ||
        (json && (json.url !== contentUrl || json.etag !== base?.contentEtag)) ||
        (rdf && rdf.etag !== base?.descriptionEtag)
      ) {
        if (recovering || !prepared) await drop(dir, names.intent, pending.url, pending.etag);
        if (!recovering) throw conflict();
        return;
      }
      const lock = await claim(dir, pending, { ...pending.data, snapshot: undefined });
      await dropMember(dir, lock, names.json, json);
      await dropMember(dir, lock, names.rdf, rdf);
      await drop(dir, names.intent, lock.url, lock.etag);
    }

    async function remove(
      id: string | ProjectKey,
      expected: ProjectVersion | undefined,
      signal?: AbortSignal,
    ) {
      const key = await keyOf(storage.root, id);
      const base = expected === undefined ? undefined : version(expected);
      const dir = await directory(false, false, signal);
      if (!dir) return;
      const names = namesFor(key);
      const initial = await dir.entries(Object.values(names));
      const journal = initial.get(names.intent);
      const pending = journal ? await readIntent(dir, journal) : undefined;
      if (pending) {
        if (isOrphanIntent(pending.data) && !base) {
          const held = await claim(dir, pending, { ...pending.data, snapshot: undefined });
          return cleanOrphan(dir, key, initial, held);
        }
        if (pending.data.target !== "delete" || (base && !sameVersion(base, pending.data.base)))
          throw conflict();
        if (!validDeletePointer(dir, names.json, pending.data.contentUrl))
          throw fail("failed", "out-of-scope");
        return finishDelete(dir, key, pending, false);
      }
      const jsonUrl = initial.get(names.json);
      const rdfUrl = initial.get(names.rdf);
      if (!jsonUrl || !rdfUrl) {
        if (base && (jsonUrl || rdfUrl)) throw conflict();
        return removeOrphan(dir, key, initial);
      }
      // Delete the two listed siblings, never a URL obtained by parsing either body.
      const json = await observed(dir, jsonUrl, false);
      const rdf = await observed(dir, rdfUrl, true);
      const current = { contentEtag: json.etag, descriptionEtag: rdf.etag };
      if (base && !sameVersion(base, current)) throw conflict();
      const lock = await reserve(dir, key, "delete", current, undefined, jsonUrl);
      await finishDelete(dir, key, lock, false);
    }

    const recoverResult: ProjectDocumentStore["recover"] = (id, signal) =>
      run(signal, () => recover(id, signal));

    return {
      ok: true,
      value: {
        put: (input) => run(input?.signal, () => put(input)),
        get: (id, signal) =>
          run(signal, async () => {
            const key = await keyOf(storage.root, id);
            const dir = await directory(false, false, signal);
            if (!dir) throw fail("not-found", "not-a-document");
            return (await load(dir, key, await dir.entries(Object.values(namesFor(key))))).document;
          }),
        list: (signal) =>
          run(signal, async () => {
            const dir = await directory(false, false, signal);
            if (!dir) return [];
            const damaged = new Set<string>();
            const files = await dir.entries(undefined, damaged);
            const keys = new Set<string>();
            for (const name of [...files.keys(), ...damaged]) {
              const match = /^([a-f0-9]{64})\.(?:ttl|json|txn)$/.exec(name);
              if (match) keys.add(match[1] as string);
            }
            const items: ProjectListItem[] = [];
            for (const key of keys) {
              if (Object.values(namesFor(key)).some((name) => damaged.has(name))) {
                items.push({ state: "damaged", key });
                continue;
              }
              try {
                const journal = files.get(namesFor(key).intent);
                if (journal) {
                  items.push({ state: "pending", key, ...(await pendingTiming(dir, journal)) });
                  continue;
                }
                const { descriptionEtag, ...item } = await summary(dir, key, files);
                const head = await storage.head(item.contentUrl, { signal, revalidate: true });
                checkResource(dir, item.contentUrl, head);
                checkType(head, false);
                if (head.contentLength != null && head.contentLength > JSON_LIMIT)
                  throw fail("too-large", "bytes-too-large");
                items.push({
                  state: "ok",
                  ...item,
                  version: { descriptionEtag, contentEtag: validator(head.etag) },
                });
              } catch (cause) {
                const error = toError(cause, signal);
                if (error.kind === "not-found" && error.reason === "storage") continue;
                if (
                  ![
                    "description-invalid",
                    "type-mismatch",
                    "not-a-document",
                    "out-of-scope",
                    "bytes-too-large",
                    "payload-too-large",
                  ].includes(error.reason)
                )
                  throw cause;
                items.push({ state: "damaged", key });
              }
            }
            return items;
          }),
        recover: recoverResult,
        abandon: recoverResult,
        delete: (id, opts) => run(opts?.signal, () => remove(id, opts?.ifMatch, opts?.signal)),
      },
    };
  } catch (cause) {
    return { ok: false, error: toError(cause, undefined) };
  }
}
